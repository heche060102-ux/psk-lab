/* PSK Lab · 浏览器端 PSK 数值仿真内核
 * ---------------------------------------------------------------
 * 与 psk-core.py 使用同一套数学模型和参数约定，完全在浏览器本地计算：
 *   发送端：格雷映射 → 单位圆星座 → 64 点/符号矩形脉冲成形 → 通带调制
 *   信道  ：AWGN（Es = 1，复基带每实维方差 N0/2 = 1/(2·SNR)）
 *   接收端：理想同步相干相关器 → 最小欧氏距离判决 → 格雷逆映射 → BER/SER
 *
 * 说明：静态版生成独立的高斯噪声样本，因此同一 seed 可复现同一组样本，
 * 但不会与 NumPy 的 PCG64 生成逐样本相同的随机序列。
 */
(function (root, factory) {
  const engine = factory();
  if (typeof module === 'object' && module.exports) module.exports = engine;
  root.PSKStaticEngine = engine;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SPS = 64;
  const MAX_BITS = 96;
  const SNR_MIN_DB = -4;
  const SNR_MAX_DB = 24;
  const CARRIER_MIN = 2;
  const CARRIER_MAX = 8;
  const WAVEFORM_SYMBOLS = 8;
  const TABLE_SYMBOLS = 16;
  const CLOUD_PER_SYMBOL = 8;
  const SPECTRUM_MAX_RATIO = 16;
  const DEFAULTS = {
    modulation: 'QPSK',
    bits: '101101001011011010010111',
    snr_db: 9,
    carrier_ratio: 4
  };

  const SCHEME_INFO = {
    BPSK: { M: 2, bits_per_symbol: 1, accent: '#c15428', accent_soft: '#faebdd' },
    QPSK: { M: 4, bits_per_symbol: 2, accent: '#0d7f78', accent_soft: '#dff1ed' },
    '8PSK': { M: 8, bits_per_symbol: 3, accent: '#b3496e', accent_soft: '#f9e8ed' }
  };

  // -----------------------------------------------------------------------
  // 通用数学工具
  // -----------------------------------------------------------------------
  const clamp = (value, lo, hi) => Math.min(Math.max(value, lo), hi);
  const round = (value, digits) => {
    const factor = 10 ** (digits === undefined ? 4 : digits);
    return Math.round((value + Number.EPSILON) * factor) / factor;
  };
  const TAU = Math.PI * 2;

  function grayEncode(value) {
    const v = value >>> 0;
    return (v ^ (v >>> 1)) >>> 0;
  }

  function grayDecode(gray) {
    let g = gray >>> 0;
    let binary = g;
    while (g) {
      g >>>= 1;
      binary ^= g;
    }
    return binary >>> 0;
  }

  function popcount(value) {
    let v = value >>> 0;
    let count = 0;
    while (v) { v &= v - 1; count += 1; }
    return count;
  }

  // 高斯误差函数补函数（Numerical Recipes 近似，绝对误差约 1e-7）
  function erfc(x) {
    const z = Math.abs(x);
    const t = 1 / (1 + 0.5 * z);
    const ans = t * Math.exp(
      -z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418
        + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587
          + t * (-0.82215223 + t * 0.17087277))))))))
    );
    return x >= 0 ? ans : 2 - ans;
  }

  // 可复现的 32 位随机数发生器（Mulberry32）
  function makeRng(seed) {
    let state = seed >>> 0;
    return function next() {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gaussianPair(rng) {
    let u1 = rng();
    const u2 = rng();
    if (u1 < 1e-12) u1 = 1e-12;
    const radius = Math.sqrt(-2 * Math.log(u1));
    const theta = TAU * u2;
    return [radius * Math.cos(theta), radius * Math.sin(theta)];
  }

  function randomSeed() {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0];
    }
    return Math.floor(Math.random() * 4294967296) >>> 0;
  }

  // -----------------------------------------------------------------------
  // 元数据、星座与理论界
  // -----------------------------------------------------------------------
  function buildPoints(M) {
    const k = Math.round(Math.log2(M));
    const points = [];
    for (let m = 0; m < M; m += 1) {
      const phase = TAU * m / M;
      points.push({
        index: m,
        bits: grayEncode(m).toString(2).padStart(k, '0'),
        phase_deg: round(phase * 180 / Math.PI, 3),
        i: round(Math.cos(phase), 6),
        q: round(Math.sin(phase), 6)
      });
    }
    return points;
  }

  function theoreticalBerUnionBound(M, snrDb) {
    const k = Math.round(Math.log2(M));
    const esn0 = 10 ** (Number(snrDb) / 10);
    if (esn0 <= 0) return 0.5;
    let total = 0;
    for (let m = 0; m < M; m += 1) {
      for (let other = 0; other < M; other += 1) {
        if (m === other) continue;
        const delta = TAU * (m - other) / M;
        const distanceTerm = Math.max(0, 1 - Math.cos(delta));
        const argument = Math.sqrt(esn0 * distanceTerm);
        const pairError = 0.5 * erfc(argument / Math.SQRT2);
        const hamming = popcount(grayEncode(m) ^ grayEncode(other));
        total += hamming * pairError;
      }
    }
    return Math.min(0.5, total / (k * M));
  }

  function getTheoryCurves() {
    const snr = [];
    for (let v = SNR_MIN_DB; v <= SNR_MAX_DB; v += 1) snr.push(v);
    const curves = {};
    Object.keys(SCHEME_INFO).forEach((name) => {
      curves[name] = snr.map((v) => theoreticalBerUnionBound(SCHEME_INFO[name].M, v));
    });
    return { snr_db: snr, curves };
  }

  // -----------------------------------------------------------------------
  // 参数校验
  // -----------------------------------------------------------------------
  function normaliseInputs(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const mode = String(opts.modulation || DEFAULTS.modulation).toUpperCase();
    if (!SCHEME_INFO[mode]) throw new Error('不支持的调制方式，请选择 BPSK、QPSK 或 8PSK。');

    if (typeof opts.bits !== 'string' && opts.bits !== undefined && opts.bits !== null) {
      // 与 Flask 接口兼容：只接受字符串形式的比特流
      throw new Error('比特流必须是字符串。');
    }
    const bits = String(opts.bits === undefined || opts.bits === null ? DEFAULTS.bits : opts.bits).replace(/\s+/g, '');
    if (!bits) throw new Error('请输入至少 1 个比特。');
    if (bits.length > MAX_BITS) throw new Error(`比特流最长为 ${MAX_BITS} 位，当前为 ${bits.length} 位。`);
    if (/[^01]/.test(bits)) throw new Error('比特流只能包含 0 和 1。');

    const snrDb = Number(opts.snr_db === undefined || opts.snr_db === null ? DEFAULTS.snr_db : opts.snr_db);
    if (!Number.isFinite(snrDb) || snrDb < SNR_MIN_DB || snrDb > SNR_MAX_DB) {
      throw new Error(`信噪比需在 ${SNR_MIN_DB} dB 到 ${SNR_MAX_DB} dB 之间。`);
    }

    const carrierRaw = Number(opts.carrier_ratio === undefined || opts.carrier_ratio === null ? DEFAULTS.carrier_ratio : opts.carrier_ratio);
    if (!Number.isFinite(carrierRaw) || !Number.isInteger(carrierRaw)) throw new Error('载波频率比必须是整数。');
    if (carrierRaw < CARRIER_MIN || carrierRaw > CARRIER_MAX) {
      throw new Error(`载波频率比需在 ${CARRIER_MIN} 到 ${CARRIER_MAX} 之间。`);
    }

    let seed;
    if (opts.seed === undefined || opts.seed === null) {
      seed = randomSeed();
    } else {
      seed = Number(opts.seed);
      if (!Number.isFinite(seed) || seed < 0 || seed > 4294967295) {
        throw new Error('随机种子需在 0 到 4294967295 之间。');
      }
      seed = Math.trunc(seed) >>> 0;
    }
    return { mode, bits, snrDb, carrier: carrierRaw, seed };
  }

  // -----------------------------------------------------------------------
  // 单边幅度谱：Hann 窗 + 只计算 0~16 倍符号率范围内所需的 DFT 频点
  // -----------------------------------------------------------------------
  function magnitudeSpectrum(signal, symbols, sps) {
    const N = signal.length;
    const cosTable = new Float64Array(N);
    const sinTable = new Float64Array(N);
    for (let n = 0; n < N; n += 1) {
      const angle = TAU * n / N;
      cosTable[n] = Math.cos(angle);
      sinTable[n] = Math.sin(angle);
    }
    const windowed = new Float64Array(N);
    for (let n = 0; n < N; n += 1) {
      const w = 0.5 - 0.5 * Math.cos(TAU * n / (N - 1));
      windowed[n] = signal[n] * w;
    }
    // rfft 频率是 k / symbols；保留频率 <= 16。N/2 为奈奎斯特上限。
    const maxBin = Math.min(Math.floor(N / 2), Math.floor(SPECTRUM_MAX_RATIO * symbols));
    const mags = new Array(maxBin + 1);
    for (let k = 0; k <= maxBin; k += 1) {
      let re = 0;
      let im = 0;
      let idx = 0;
      for (let n = 0; n < N; n += 1) {
        const value = windowed[n];
        re += value * cosTable[idx];
        im -= value * sinTable[idx];
        idx += k;
        if (idx >= N) idx -= N;
      }
      mags[k] = Math.hypot(re, im);
    }
    let peak = 0;
    for (let k = 0; k < mags.length; k += 1) if (mags[k] > peak) peak = mags[k];
    if (!(peak > 0)) peak = 1;
    const freq = new Array(maxBin + 1);
    const db = new Array(maxBin + 1);
    for (let k = 0; k <= maxBin; k += 1) {
      freq[k] = round(k / symbols, 4);
      db[k] = round(clamp(20 * Math.log10(Math.max(mags[k] / peak, 1e-8)), -60, 0), 2);
    }
    return { freq, db };
  }

  // -----------------------------------------------------------------------
  // 完整仿真
  // -----------------------------------------------------------------------
  function simulatePsk(options) {
    const input = normaliseInputs(options);
    const { mode, bits: cleanBits, snrDb: snr, carrier, seed } = input;
    const info = SCHEME_INFO[mode];
    const M = info.M;
    const k = info.bits_per_symbol;
    const sps = SPS;
    const points = buildPoints(M);

    // 1) 比特分组与末尾补零
    const padding = (k - (cleanBits.length % k)) % k;
    const paddedBits = cleanBits + '0'.repeat(padding);
    const groups = [];
    for (let i = 0; i < paddedBits.length; i += k) groups.push(paddedBits.slice(i, i + k));
    const nSymbols = groups.length;
    const nSamples = nSymbols * sps;

    // 2) 格雷逆映射与单位圆星座点
    const symbolLabels = groups.map((group) => parseInt(group, 2));
    const symbolIndices = symbolLabels.map((label) => grayDecode(label));
    const txSymRe = new Float64Array(nSymbols);
    const txSymIm = new Float64Array(nSymbols);
    for (let i = 0; i < nSymbols; i += 1) {
      const phase = TAU * symbolIndices[i] / M;
      txSymRe[i] = Math.cos(phase);
      txSymIm[i] = Math.sin(phase);
    }

    // 3~5) 矩形脉冲成形、通带调制、AWGN 与相干解调
    const snrLinear = 10 ** (snr / 10);
    const n0 = 1 / snrLinear;
    const sigma = Math.sqrt(n0 / 2);
    // 通带实采样噪声标准差：复基带每实维 sigma，搬移到通带后需 √K 倍保持相关器输出方差不变。
    const passbandSigma = Math.sqrt(n0 * sps / 4);
    const rng = makeRng(seed);
    const txPassband = new Float64Array(nSamples);
    const rxPassband = new Float64Array(nSamples);
    const cosStep = new Float64Array(sps);
    const sinStep = new Float64Array(sps);
    for (let l = 0; l < sps; l += 1) {
      const theta = TAU * carrier * l / sps;
      cosStep[l] = Math.cos(theta);
      sinStep[l] = Math.sin(theta);
    }
    for (let s = 0; s < nSymbols; s += 1) {
      const baseRe = txSymRe[s];
      const baseIm = txSymIm[s];
      for (let l = 0; l < sps; l += 1) {
        const n = s * sps + l;
        const cr = cosStep[l];
        const ci = sinStep[l];
        const txp = baseRe * cr - baseIm * ci;
        txPassband[n] = txp;
        const noise = gaussianPair(rng);
        rxPassband[n] = txp + passbandSigma * noise[0];
      }
    }

    // 6) 相干相关器（积分清除）
    const rxSymRe = new Float64Array(nSymbols);
    const rxSymIm = new Float64Array(nSymbols);
    for (let s = 0; s < nSymbols; s += 1) {
      let re = 0;
      let im = 0;
      const base = s * sps;
      for (let l = 0; l < sps; l += 1) {
        const r = rxPassband[base + l];
        re += r * cosStep[l];
        im -= r * sinStep[l];
      }
      rxSymRe[s] = (2 / sps) * re;
      rxSymIm[s] = (2 / sps) * im;
    }

    // 7) 最小欧氏距离判决与格雷逆映射
    const idealRe = new Float64Array(M);
    const idealIm = new Float64Array(M);
    for (let m = 0; m < M; m += 1) {
      idealRe[m] = Math.cos(TAU * m / M);
      idealIm[m] = Math.sin(TAU * m / M);
    }
    const decidedIndices = new Int32Array(nSymbols);
    let symbolErrors = 0;
    for (let s = 0; s < nSymbols; s += 1) {
      let best = 0;
      let bestDist = Infinity;
      for (let m = 0; m < M; m += 1) {
        const dr = rxSymRe[s] - idealRe[m];
        const di = rxSymIm[s] - idealIm[m];
        const dist = dr * dr + di * di;
        if (dist < bestDist) { bestDist = dist; best = m; }
      }
      decidedIndices[s] = best;
      if (best !== symbolIndices[s]) symbolErrors += 1;
    }
    const labelByIndex = [];
    for (let m = 0; m < M; m += 1) labelByIndex.push(grayEncode(m).toString(2).padStart(k, '0'));
    let rxBits = '';
    for (let s = 0; s < nSymbols; s += 1) rxBits += labelByIndex[decidedIndices[s]];
    let bitErrors = 0;
    for (let i = 0; i < paddedBits.length; i += 1) if (paddedBits[i] !== rxBits[i]) bitErrors += 1;
    const totalBits = paddedBits.length;
    const ser = symbolErrors / nSymbols;
    const ber = bitErrors / totalBits;
    const theoryBer = theoreticalBerUnionBound(M, snr);
    const ebn0Db = snr - 10 * Math.log10(k);

    // ---- 返回给前端的展示数据 ----
    const showSymbols = Math.min(nSymbols, WAVEFORM_SYMBOLS);
    const showSamples = showSymbols * sps;
    const waveform = {
      t: Array.from({ length: showSamples }, (_, i) => round(i / sps, 4)),
      tx: Array.from({ length: showSamples }, (_, i) => round(txPassband[i], 4)),
      rx: Array.from({ length: showSamples }, (_, i) => round(rxPassband[i], 4)),
      shown_symbols: showSymbols,
      total_symbols: nSymbols,
      symbols: Array.from({ length: showSymbols }, (_, i) => ({
        bits: groups[i],
        phase_deg: round(points[symbolIndices[i]].phase_deg, 1)
      }))
    };

    const spectrum = magnitudeSpectrum(txPassband, nSymbols, sps);

    // 复数星座云：用于可视化的独立随机样本，不参与误码统计
    const cloud = [];
    const cloudStep = Math.max(1, Math.floor(sps / CLOUD_PER_SYMBOL));
    for (let s = 0; s < nSymbols; s += 1) {
      for (let l = 0; l < sps; l += cloudStep) {
        if (cloud.length >= nSymbols * CLOUD_PER_SYMBOL) break;
        const noise = gaussianPair(rng);
        cloud.push([round(txSymRe[s] + sigma * noise[0], 4), round(txSymIm[s] + sigma * noise[1], 4)]);
      }
    }
    const constellation = {
      ideal: points,
      cloud,
      decisions: Array.from({ length: nSymbols }, (_, s) => [round(rxSymRe[s], 4), round(rxSymIm[s], 4)]),
      cloud_count: cloud.length,
      noise_sigma: round(sigma, 4)
    };

    const table = [];
    for (let i = 0; i < Math.min(nSymbols, TABLE_SYMBOLS); i += 1) {
      const txBits = groups[i];
      const rxBitsRow = rxBits.slice(i * k, (i + 1) * k);
      const rxAngle = ((Math.atan2(rxSymIm[i], rxSymRe[i]) * 180 / Math.PI) % 360 + 360) % 360;
      table.push({
        index: i + 1,
        tx_bits: txBits,
        rx_bits: rxBitsRow,
        ideal_phase_deg: round(points[symbolIndices[i]].phase_deg, 1),
        rx_phase_deg: round(rxAngle, 1),
        error: Array.from(txBits).reduce((sum, bit, pos) => sum + (bit !== rxBitsRow[pos] ? 1 : 0), 0)
      });
    }

    // 实时示波器需要全部符号的采样，不只是前 8 个符号的静态标注。
    const liveWave = {
      tx: Array.from(txPassband, (value) => round(value, 4)),
      rx: Array.from(rxPassband, (value) => round(value, 4)),
      symbols: Array.from({ length: nSymbols }, (_, i) => ({
        bits: groups[i],
        phase_deg: round(points[symbolIndices[i]].phase_deg, 1)
      })),
      samples_per_symbol: sps,
      symbol_count: nSymbols
    };

    return {
      params: {
        modulation: mode,
        bits: cleanBits,
        padded_bits: paddedBits,
        snr_db: snr,
        carrier_ratio: carrier,
        sample_rate_per_symbol: sps,
        seed,
        runtime: 'browser-javascript'
      },
      scheme: {
        name: mode,
        full_name: { BPSK: '二进制相移键控', QPSK: '四相相移键控', '8PSK': '八相相移键控' }[mode],
        M,
        bits_per_symbol: k,
        eta: k / 2,
        phase_spacing_deg: 360 / M,
        min_distance: round(2 * Math.sin(Math.PI / M), 4),
        accent: info.accent
      },
      counts: {
        input_bits: cleanBits.length,
        padding,
        bits_total: totalBits,
        symbols: nSymbols,
        bit_errors: bitErrors,
        symbol_errors: symbolErrors
      },
      metrics: {
        ber,
        ser,
        theory_ber: theoryBer,
        ebn0_db: ebn0Db,
        spectral_efficiency: k / 2,
        snr_db: snr,
        noise_sigma: round(sigma, 4),
        passband_noise_sigma: round(passbandSigma, 4)
      },
      bits_out: rxBits,
      constellation,
      waveform,
      live_wave: liveWave,
      spectrum,
      symbol_table: table,
      ber_curves: getTheoryCurves()
    };
  }

  return {
    constants: { SPS, MAX_BITS, SNR_MIN_DB, SNR_MAX_DB, CARRIER_MIN, CARRIER_MAX },
    defaults: DEFAULTS,
    schemeInfo: SCHEME_INFO,
    grayEncode,
    grayDecode,
    erfc,
    theoreticalBerUnionBound,
    getTheoryCurves,
    simulatePsk
  };
});
