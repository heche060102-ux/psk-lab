"""PSK 调制解调仿真内核。

模型约定
--------
* 星座点位于单位圆上，平均每符号能量 Es = 1。
* 载波频率 ``carrier_ratio`` 以“每符号周期内的载波周期数”表示，取 2–8 的整数，
  从而在矩形脉冲、相干相关解调下，每个符号内载波保持整数个周期。
* 信道为加性高斯白噪声（AWGN）。界面中的 SNR 统一指 Es/N0（每符号信噪比）。
  每个符号在通带上取 64 个采样点，通带样本噪声方差取 N0·64/4；这样经过
  相关解调（等效匹配滤波）后，复基带噪声每个实维度的方差为 N0/2。
* 接收端采用理想同步的相干解调（积分清除 / 相关器）和最小欧氏距离判决。
* 理论误码率采用格雷映射下的成对错误概率联合界（union bound）。
"""

from __future__ import annotations

import math
import secrets
from functools import lru_cache
from typing import Any

import numpy as np

# ---------------------------------------------------------------------------
# 常量
# ---------------------------------------------------------------------------
SAMPLE_RATE_PER_SYMBOL = 64
MAX_BITS = 96
MIN_BITS = 1
SNR_MIN_DB = -4.0
SNR_MAX_DB = 24.0
CARRIER_MIN = 2
CARRIER_MAX = 8
WAVEFORM_SYMBOLS = 8
TABLE_SYMBOLS = 16
CLOUD_PER_SYMBOL = 8
SPECTRUM_MAX_RATIO = 16.0

DEFAULT_MODULATION = "QPSK"
DEFAULT_BITS = "101101001011011010010111"
DEFAULT_SNR_DB = 9.0
DEFAULT_CARRIER = 4


# ---------------------------------------------------------------------------
# 格雷映射与星座图
# ---------------------------------------------------------------------------
def gray_encode(value: int) -> int:
    """二进制数 -> 格雷码（从相位索引到比特标签）。"""
    return value ^ (value >> 1)


def gray_decode(gray: int) -> int:
    """格雷码 -> 二进制数（从比特标签到相位索引）。"""
    binary = gray
    while gray:
        gray >>= 1
        binary ^= gray
    return binary


def _build_points(modulation: int) -> list[dict[str, Any]]:
    """按逆时针方向构造 M-PSK 的格雷映射星座点。"""
    bits_per_symbol = int(round(math.log2(modulation)))
    points: list[dict[str, Any]] = []
    for m in range(modulation):
        label = gray_encode(m)
        phase = 2.0 * math.pi * m / modulation
        points.append(
            {
                "index": m,
                "bits": format(label, f"0{bits_per_symbol}b"),
                "phase_deg": round(math.degrees(phase), 3),
                "i": round(math.cos(phase), 6),
                "q": round(math.sin(phase), 6),
            }
        )
    return points


SCHEME_META: dict[str, dict[str, Any]] = {
    "BPSK": {
        "name": "BPSK",
        "full_name": "二进制相移键控",
        "M": 2,
        "bits_per_symbol": 1,
        "tagline": "最稳健的相位键控",
        "summary": "只用 0° 与 180° 两个相位，相邻点距离最大。抗噪能力最强，适合深空遥测、低速信标等对可靠性要求极高的场景。",
        "use_cases": ["深空遥测", "低速信标"],
        "accent": "#c15428",
        "accent_soft": "#faebdd",
    },
    "QPSK": {
        "name": "QPSK",
        "full_name": "四相相移键控",
        "M": 4,
        "bits_per_symbol": 2,
        "tagline": "效率与可靠性的平衡点",
        "summary": "四个相位分别位于四个象限轴上，每个符号携带 2 bit。相比 BPSK 频带利用率翻倍，误码性能依然友好，是卫星与无线通信中的经典选择。",
        "use_cases": ["卫星通信", "无线控制信道"],
        "accent": "#0d7f78",
        "accent_soft": "#dff1ed",
    },
    "8PSK": {
        "name": "8PSK",
        "full_name": "八相相移键控",
        "M": 8,
        "bits_per_symbol": 3,
        "tagline": "更高频谱效率，更严苛的噪声约束",
        "summary": "八个相位均匀分布在单位圆上，每个符号携带 3 bit。频谱效率进一步提升，但相邻点距离变小，在相同 Es/N0 下更容易发生误判。",
        "use_cases": ["卫星链路", "高速微波中继"],
        "accent": "#b3496e",
        "accent_soft": "#f9e8ed",
    },
}

def _build_schemes() -> dict[str, dict[str, Any]]:
    schemes: dict[str, dict[str, Any]] = {}
    for name, meta in SCHEME_META.items():
        M = meta["M"]
        entry = dict(meta)
        entry["points"] = _build_points(M)
        entry["phase_spacing_deg"] = 360.0 / M
        entry["min_distance"] = round(2.0 * math.sin(math.pi / M), 4)
        entry["spectral_efficiency"] = meta["bits_per_symbol"] / 2.0
        entry["default_bits"] = DEFAULT_BITS
        schemes[name] = entry
    return schemes


SCHEMES = _build_schemes()


# ---------------------------------------------------------------------------
# 理论误码率
# ---------------------------------------------------------------------------
def theoretical_ber_union_bound(M: int, esn0_db: float) -> float:
    """M-PSK 在格雷映射下的误比特率联合界（对于 BPSK 为精确值）。

    P_b <= 1/(kM) * sum_m sum_{m' != m} Hamming(g(m), g(m'))
             * Q(sqrt(Es/N0 * (1 - cos(2*pi*(m-m')/M))))
    其中 Q(x) = 0.5 * erfc(x / sqrt(2))。
    """
    k = int(round(math.log2(M)))
    esn0 = 10.0 ** (float(esn0_db) / 10.0)
    if esn0 <= 0.0:
        return 0.5
    labels = [gray_encode(m) for m in range(M)]
    total = 0.0
    for m in range(M):
        for other in range(M):
            if m == other:
                continue
            delta = 2.0 * math.pi * (m - other) / M
            distance_term = max(0.0, 1.0 - math.cos(delta))
            argument = math.sqrt(esn0 * distance_term)
            pair_error = 0.5 * math.erfc(argument / math.sqrt(2.0))
            hamming = (labels[m] ^ labels[other]).bit_count()
            total += hamming * pair_error
    return float(min(0.5, total / (k * M)))


@lru_cache(maxsize=4)
def get_theory_curves() -> dict[str, Any]:
    """前端 BER 曲线使用的静态理论数据（Es/N0 从 -4 dB 到 24 dB）。"""
    snr_values = [float(v) for v in range(int(SNR_MIN_DB), int(SNR_MAX_DB) + 1)]
    curves: dict[str, list[float]] = {}
    for name, meta in SCHEME_META.items():
        M = meta["M"]
        curves[name] = [theoretical_ber_union_bound(M, value) for value in snr_values]
    return {"snr_db": snr_values, "curves": curves}


# ---------------------------------------------------------------------------
# 元数据
# ---------------------------------------------------------------------------
def get_meta() -> dict[str, Any]:
    """启动页面时注入前端的配置与图鉴数据。"""
    return {
        "schemes": SCHEMES,
        "defaults": {
            "modulation": DEFAULT_MODULATION,
            "bits": DEFAULT_BITS,
            "snr_db": DEFAULT_SNR_DB,
            "carrier_ratio": DEFAULT_CARRIER,
        },
        "limits": {
            "min_bits": MIN_BITS,
            "max_bits": MAX_BITS,
            "snr_min_db": SNR_MIN_DB,
            "snr_max_db": SNR_MAX_DB,
            "carrier_min": CARRIER_MIN,
            "carrier_max": CARRIER_MAX,
            "samples_per_symbol": SAMPLE_RATE_PER_SYMBOL,
        },
        "ber_curves": get_theory_curves(),
    }


# ---------------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------------
def _clean_bits(raw_bits: Any) -> str:
    if not isinstance(raw_bits, str):
        raise ValueError("比特流必须是字符串。")
    bits = "".join(raw_bits.split())
    if not bits:
        raise ValueError("请输入至少 1 个比特。")
    if len(bits) > MAX_BITS:
        raise ValueError(f"比特流最长为 {MAX_BITS} 位，当前为 {len(bits)} 位。")
    if any(ch not in "01" for ch in bits):
        raise ValueError("比特流只能包含 0 和 1。")
    return bits


def _normalise_inputs(
    modulation: Any, bits: Any, snr_db: Any, carrier_ratio: Any, seed: Any
) -> tuple[str, str, float, int, int]:
    mode = str(modulation or DEFAULT_MODULATION).upper()
    if mode not in SCHEMES:
        raise ValueError("不支持的调制方式，请选择 BPSK、QPSK 或 8PSK。")

    clean_bits = _clean_bits(bits)

    try:
        snr = float(snr_db)
    except (TypeError, ValueError) as exc:
        raise ValueError("信噪比必须是数字。") from exc
    if not math.isfinite(snr) or snr < SNR_MIN_DB or snr > SNR_MAX_DB:
        raise ValueError(f"信噪比需在 {SNR_MIN_DB:g} dB 到 {SNR_MAX_DB:g} dB 之间。")

    try:
        carrier_float = float(carrier_ratio)
    except (TypeError, ValueError) as exc:
        raise ValueError("载波频率比必须是整数。") from exc
    if not math.isfinite(carrier_float) or not carrier_float.is_integer():
        raise ValueError("载波频率比必须是整数。")
    carrier = int(carrier_float)
    if carrier < CARRIER_MIN or carrier > CARRIER_MAX:
        raise ValueError(f"载波频率比需在 {CARRIER_MIN} 到 {CARRIER_MAX} 之间。")

    if seed is None:
        seed_int = secrets.randbits(32)
    else:
        if isinstance(seed, bool):
            raise ValueError("随机种子必须是整数。")
        try:
            seed_float = float(seed)
        except (TypeError, ValueError) as exc:
            raise ValueError("随机种子必须是整数。") from exc
        if not math.isfinite(seed_float) or not seed_float.is_integer():
            raise ValueError("随机种子必须是整数。")
        seed_int = int(seed_float)
        if seed_int < 0 or seed_int > 0xFFFFFFFF:
            raise ValueError("随机种子需在 0 到 4294967295 之间。")

    return mode, clean_bits, snr, carrier, seed_int


def _round_pairs(values: np.ndarray, digits: int = 4) -> list[list[float]]:
    return [[round(float(v.real), digits), round(float(v.imag), digits)] for v in values]


# ---------------------------------------------------------------------------
# 主仿真
# ---------------------------------------------------------------------------
def simulate_psk(
    modulation: str = DEFAULT_MODULATION,
    bits: str = DEFAULT_BITS,
    snr_db: float = DEFAULT_SNR_DB,
    carrier_ratio: int = DEFAULT_CARRIER,
    seed: int | None = None,
) -> dict[str, Any]:
    """运行一次完整的 PSK 调制—AWGN 信道—相干解调仿真。

    返回 JSON 可序列化的字典，包括：KPI、星座图、时域波形、频谱、
    逐符号判决表、理论 BER 曲线以及本次运行使用的参数。
    """
    mode, clean_bits, snr, carrier, seed_int = _normalise_inputs(
        modulation, bits, snr_db, carrier_ratio, seed
    )
    scheme = SCHEMES[mode]
    M = scheme["M"]
    k = scheme["bits_per_symbol"]
    sps = SAMPLE_RATE_PER_SYMBOL

    # 1) 分组并按需在末尾补 0（不足一个符号时）
    pad = (-len(clean_bits)) % k
    padded_bits = clean_bits + "0" * pad
    groups = [padded_bits[i : i + k] for i in range(0, len(padded_bits), k)]
    symbol_labels = np.array([int(group, 2) for group in groups], dtype=int)
    # 2) 格雷逆映射：比特标签 -> 相位索引 -> 单位圆上的复星座点
    symbol_indices = np.array([gray_decode(int(label)) for label in symbol_labels], dtype=int)
    phase_indices = 2.0 * np.pi * symbol_indices / M
    tx_symbols = np.exp(1j * phase_indices)
    n_symbols = len(tx_symbols)
    n_samples = n_symbols * sps

    # 3) 矩形脉冲成形 + 通带调制：s(t) = Re{ d(t) · exp(j2π fc t) }
    sample_index = np.arange(n_samples, dtype=float)
    time_axis = sample_index / sps
    rotator = np.exp(1j * 2.0 * np.pi * carrier * time_axis)
    baseband = np.repeat(tx_symbols, sps)
    tx_passband = np.real(baseband * rotator)

    # 4) AWGN，按通带离散采样注入噪声。
    # 复包络符号能量 Es = 1 时，实通带信号 s(t)=Re{d·exp(jωt)} 的样本平均能量为 1/2。
    # 相关解调 (2/sps)Σr[n]exp(-jωn) 会对 sps 个样本的噪声做相干累加；
    # 为使解调后复噪声每个实维度方差恰为 N0/2，通带单样本噪声方差应为 N0·sps/4。
    snr_linear = 10.0 ** (snr / 10.0)
    n0 = 1.0 / snr_linear
    sigma = math.sqrt(n0 / 2.0)
    passband_sigma = math.sqrt(n0 * sps / 4.0)
    rng = np.random.default_rng(seed_int)
    rx_passband = tx_passband + passband_sigma * rng.standard_normal(n_samples)

    # 5) 相干解调（积分清除）：2/sps · Σ r[n] · exp(-j2π fc n/sps)
    rotator_matrix = rotator.reshape(n_symbols, sps)
    rx_symbols = (2.0 / sps) * np.sum(
        rx_passband.reshape(n_symbols, sps) * np.conj(rotator_matrix), axis=1
    )

    # 6) 最小欧氏距离判决，并解映射回比特
    ideal_points = np.exp(1j * 2.0 * np.pi * np.arange(M) / M)
    distances = np.abs(rx_symbols[:, None] - ideal_points[None, :]) ** 2
    decided_indices = np.argmin(distances, axis=1)
    label_by_index = [format(gray_encode(m), f"0{k}b") for m in range(M)]
    rx_bits = "".join(label_by_index[int(index)] for index in decided_indices)

    bit_errors = sum(a != b for a, b in zip(padded_bits, rx_bits))
    symbol_errors = int(np.count_nonzero(decided_indices != symbol_indices))
    total_bits = len(padded_bits)
    ber = bit_errors / total_bits
    ser = symbol_errors / n_symbols
    theory_ber = theoretical_ber_union_bound(M, snr)

    # ---- 展示数据 ---------------------------------------------------------
    # 时域：只返回前 8 个符号，保证波形与比特标注清晰可读
    show_symbols = min(n_symbols, WAVEFORM_SYMBOLS)
    show_samples = show_symbols * sps
    waveform = {
        "t": np.round(np.arange(show_samples, dtype=float) / sps, 4).tolist(),
        "tx": np.round(tx_passband[:show_samples], 4).tolist(),
        "rx": np.round(rx_passband[:show_samples], 4).tolist(),
        "shown_symbols": show_symbols,
        "total_symbols": n_symbols,
        "symbols": [
            {
                "bits": padded_bits[i * k : (i + 1) * k],
                "phase_deg": round(float(scheme["points"][int(symbol_indices[i])]["phase_deg"]), 1),
            }
            for i in range(show_symbols)
        ],
    }

    # 实时示波器数据：保留整段发送/接收通带波形，供前端循环滚动显示。
    # 与上面的 waveform（只取前 8 个符号、供静态图表和报告使用）互不影响。
    live_wave = {
        "samples_per_symbol": sps,
        "tx": np.round(tx_passband, 4).tolist(),
        "rx": np.round(rx_passband, 4).tolist(),
        "symbols": [
            {
                "index": i + 1,
                "bits": padded_bits[i * k : (i + 1) * k],
                "phase_deg": round(float(scheme["points"][int(symbol_indices[i])]["phase_deg"]), 1),
            }
            for i in range(n_symbols)
        ],
    }

    # 频谱：发送信号加 Hann 窗后的单边幅度谱，归一化到 0 dB
    window = np.hanning(n_samples)
    spectrum_magnitude = np.abs(np.fft.rfft(tx_passband * window))
    peak = float(np.max(spectrum_magnitude))
    if peak <= 0.0:
        peak = 1.0
    freqs = np.fft.rfftfreq(n_samples, d=1.0 / sps)
    keep = freqs <= SPECTRUM_MAX_RATIO + 1e-9
    spectrum_db = 20.0 * np.log10(np.maximum(spectrum_magnitude[keep] / peak, 1e-8))
    spectrum_db = np.clip(spectrum_db, -60.0, 0.0)
    spectrum = {
        "freq": np.round(freqs[keep], 4).tolist(),
        "db": np.round(spectrum_db, 2).tolist(),
    }

    # 星座图：理想点 + 接收样本云 + 符号判决点。
    # 云点用于展示相关解调输出统计分布：与判决点同分布（每实维度方差 N0/2），
    # 但独立抽样，避免把逐符号判决点重复绘制成虚假的“云”。
    cloud_tx = np.repeat(tx_symbols, CLOUD_PER_SYMBOL)
    cloud = cloud_tx + sigma * (
        rng.standard_normal(cloud_tx.size) + 1j * rng.standard_normal(cloud_tx.size)
    )
    constellation = {
        "ideal": scheme["points"],
        "cloud": _round_pairs(cloud),
        "decisions": _round_pairs(rx_symbols),
        "cloud_count": int(len(cloud)),
        "cloud_per_symbol": CLOUD_PER_SYMBOL,
        "noise_sigma": round(sigma, 4),
    }

    # 逐符号判决表（最多前 16 行，前端可继续截取展示）
    table: list[dict[str, Any]] = []
    for i in range(min(n_symbols, TABLE_SYMBOLS)):
        tx_bits = padded_bits[i * k : (i + 1) * k]
        rx_bits_i = rx_bits[i * k : (i + 1) * k]
        rx_angle = math.degrees(math.atan2(float(rx_symbols[i].imag), float(rx_symbols[i].real))) % 360.0
        table.append(
            {
                "index": i + 1,
                "tx_bits": tx_bits,
                "rx_bits": rx_bits_i,
                "ideal_phase_deg": round(float(scheme["points"][int(symbol_indices[i])]["phase_deg"]), 1),
                "rx_phase_deg": round(rx_angle, 1),
                "error": sum(a != b for a, b in zip(tx_bits, rx_bits_i)),
            }
        )

    return {
        "params": {
            "modulation": mode,
            "bits": clean_bits,
            "padded_bits": padded_bits,
            "snr_db": snr,
            "carrier_ratio": carrier,
            "sample_rate_per_symbol": sps,
            "seed": seed_int,
        },
        "scheme": {
            "name": scheme["name"],
            "full_name": scheme["full_name"],
            "tagline": scheme["tagline"],
            "M": M,
            "bits_per_symbol": k,
            "eta": scheme["spectral_efficiency"],
            "phase_spacing_deg": scheme["phase_spacing_deg"],
            "min_distance": scheme["min_distance"],
            "accent": scheme["accent"],
        },
        "counts": {
            "input_bits": len(clean_bits),
            "padding": pad,
            "bits_total": total_bits,
            "symbols": n_symbols,
            "bit_errors": bit_errors,
            "symbol_errors": symbol_errors,
        },
        "metrics": {
            "ber": ber,
            "ser": ser,
            "theory_ber": theory_ber,
            "ebn0_db": snr - 10.0 * math.log10(k),
            "spectral_efficiency": k / 2.0,
            "snr_db": snr,
            "noise_sigma": round(sigma, 4),
            "passband_noise_sigma": round(passband_sigma, 4),
        },
        "bits_out": rx_bits,
        "constellation": constellation,
        "waveform": waveform,
        "live_wave": live_wave,
        "spectrum": spectrum,
        "symbol_table": table,
        "ber_curves": get_theory_curves(),
    }
