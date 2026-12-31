/* ==========================================================================
   PSK Lab · Canvas 2D 图表引擎
   提供星座图、时域波形、发送频谱、BER 曲线以及图鉴中的静态星座图。
   所有图表在绘制时读取元素的实际 CSS 尺寸，并适配高分屏（devicePixelRatio）。
   ========================================================================== */
(function () {
  'use strict';

  const FONT_SANS = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif';
  const FONT_MONO = '"Cascadia Code", "JetBrains Mono", Consolas, monospace';

  const COLORS = {
    ink: '#1f2a27',
    soft: '#56615c',
    muted: '#7d8984',
    faint: '#9da79f',
    grid: '#ece4d6',
    gridStrong: '#d8cfbf',
    axis: '#c3b7a4',
    indigo: '#c15428',
    teal: '#0d7f78',
    pink: '#b3496e',
    amber: '#a8751c',
    cloud: 'rgba(179, 73, 110, 0.40)',
    tx: '#c15428',
    rx: '#b3496e',
    decision: '#0d7f78'
  };

  const MODE_COLORS = {
    BPSK: '#c15428',
    QPSK: '#0d7f78',
    '8PSK': '#b3496e'
  };
  const MODE_ORDER = ['BPSK', 'QPSK', '8PSK'];
  const BER_FLOOR = 1e-4;
  const SELECT = '#ff8a3d';
  const SELECT_DARK = '#a64f10';
  const SELECT_SOFT = 'rgba(255, 138, 61, 0.15)';
  const LIVE_SPEED = 1.1;   // 实时示波器滚动速度：符号 / 秒
  const LIVE_WINDOW = 6;    // 示波器同时展示的符号数
  // 示波器采用独立的深色仪表配色，与浅色纸面卡片形成对比。
  const SCOPE = {
    bg: '#0f2925',
    band: 'rgba(140, 210, 178, 0.055)',
    grid: 'rgba(170, 204, 190, 0.12)',
    gridStrong: 'rgba(176, 210, 196, 0.27)',
    zeroLine: 'rgba(190, 224, 208, 0.43)',
    border: 'rgba(171, 210, 194, 0.25)',
    axis: '#acc4b9',
    muted: '#78958a',
    label: '#a9c4b8',
    tx: '#ffb45e',
    txBright: '#ffd798',
    rx: '#ff7f98',
    rxBright: '#ffadbb',
    selectFill: 'rgba(255, 186, 108, 0.105)',
    selectStroke: 'rgba(255, 189, 111, 0.82)'
  };
  const hitZones = new WeakMap();

  // ------------------------------------------------------------------------
  // 基础工具
  // ------------------------------------------------------------------------
  function setup(canvas) {
    hitZones.delete(canvas);
    const rect = canvas.getBoundingClientRect();
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (w < 20 || h < 20) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const pixelW = Math.round(w * dpr);
    const pixelH = Math.round(h * dpr);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function rgba(hex, alpha) {
    const h = String(hex).replace('#', '');
    if (h.length !== 6) return hex;
    const num = parseInt(h, 16);
    return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
  }

  function clamp(value, lo, hi) {
    return Math.min(hi, Math.max(lo, value));
  }

  function readView(view) {
    const v = view || {};
    const rawProgress = Number(v.progress);
    const rawSymbol = Number(v.symbol);
    const m = v.motion;
    const motion = m && m.active
      ? {
          active: true,
          time: Number.isFinite(Number(m.time)) ? Number(m.time) : 0,
          liveSymbol: Number.isFinite(Number(m.liveSymbol)) ? Math.round(Number(m.liveSymbol)) : null
        }
      : null;
    return {
      progress: Number.isFinite(rawProgress) ? clamp(rawProgress, 0, 1) : 1,
      symbol: Number.isFinite(rawSymbol) && rawSymbol >= 1 ? Math.round(rawSymbol) : null,
      pinned: Boolean(v.pinned),
      spectrum: v.spectrum && Number.isFinite(Number(v.spectrum.index)) ? v.spectrum : null,
      ber: v.ber && Number.isFinite(Number(v.ber.snr)) ? v.ber : null,
      motion
    };
  }

  function easeOutCubic(t) {
    const x = clamp(t, 0, 1);
    return 1 - Math.pow(1 - x, 3);
  }

  function easeOutBack(t) {
    const x = clamp(t, 0, 1);
    const c = 1.70158;
    const c3 = c + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
  }

  function rr(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function fmtTick(value) {
    const rounded = Math.round(value * 100) / 100;
    return String(rounded).replace('-', '−');
  }

  function sci(value) {
    if (!isFinite(value) || value <= 0) return '0';
    const exp = Math.floor(Math.log10(value));
    const mant = value / Math.pow(10, exp);
    const fixed = mant >= 9.95 ? '1.0' : mant.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    return `${fixed}e${exp < 0 ? '−' : ''}${Math.abs(exp)}`;
  }

  function text(ctx, str, x, y, options) {
    const o = options || {};
    ctx.save();
    ctx.font = o.font || `600 10px ${FONT_SANS}`;
    ctx.fillStyle = o.color || COLORS.muted;
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = o.baseline || 'middle';
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
    ctx.fillText(str, x, y);
    ctx.restore();
  }

  function pill(ctx, str, x, y, options) {
    const o = options || {};
    const font = o.font || `700 9px ${FONT_MONO}`;
    const padX = o.padX === undefined ? 5 : o.padX;
    const padY = o.padY === undefined ? 2.5 : o.padY;
    ctx.save();
    ctx.font = font;
    const tw = ctx.measureText(str).width;
    const bw = tw + padX * 2;
    const bh = 11 + padY * 2;
    const left = o.align === 'left' ? x : o.align === 'right' ? x - bw : x - bw / 2;
    let top = o.vAlign === 'top' ? y : o.vAlign === 'bottom' ? y - bh : y - bh / 2;
    if (o.clampTo) {
      const c = o.clampTo;
      const clampedLeft = clamp(left, c.x, c.x + c.w - bw);
      const clampedTop = clamp(top, c.y, c.y + c.h - bh);
      return pill(ctx, str, clampedLeft + bw / 2, clampedTop + bh / 2, Object.assign({}, o, { clampTo: null }));
    }
    rr(ctx, left, top, bw, bh, o.radius === undefined ? 5 : o.radius);
    ctx.fillStyle = o.bg || 'rgba(255,255,255,.94)';
    ctx.fill();
    if (o.border) {
      ctx.strokeStyle = o.border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = o.color || COLORS.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(str, left + bw / 2, top + bh / 2 + 0.35);
    ctx.restore();
    return { left, top, width: bw, height: bh };
  }

  function placeholder(canvas, message) {
    const s = setup(canvas);
    if (!s) return;
    const { ctx, w, h } = s;
    const isScope = canvas.closest && canvas.closest('.chart-wave');
    rr(ctx, 0.5, 0.5, w - 1, h - 1, 14);
    ctx.strokeStyle = isScope ? SCOPE.gridStrong : COLORS.gridStrong;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    text(ctx, message || '运行仿真后显示图表', w / 2, h / 2, {
      font: `500 11.5px ${FONT_SANS}`,
      color: isScope ? SCOPE.axis : COLORS.muted,
      align: 'center'
    });
  }

  // ------------------------------------------------------------------------
  // 1) 星座图（主图，带噪声云与判决点）
  // ------------------------------------------------------------------------
  function drawConstellation(canvas, result, view) {
    const s = setup(canvas);
    if (!s) return;
    const { ctx, w, h } = s;
    if (!result || !result.constellation || !result.scheme) {
      placeholder(canvas, '等待仿真结果 · 星座图');
      return;
    }
    const data = result.constellation;
    const accent = result.scheme.accent || COLORS.indigo;
    const ideal = data.ideal || [];
    const cloud = data.cloud || [];
    const decisions = data.decisions || [];
    const V = readView(view);
    const prog = V.progress;
    const cloudP = easeOutCubic(clamp((prog - 0.14) / 0.5, 0, 1));
    const decisionP = easeOutBack(clamp((prog - 0.38) / 0.42, 0, 1));

    const padL = 32, padR = 18, padT = 10, padB = 27;
    const areaW = w - padL - padR;
    const areaH = h - padT - padB;
    const side = Math.min(areaW, areaH);
    const cx = padL + areaW / 2;
    const cy = padT + areaH / 2;
    const half = side / 2;

    // 根据噪声云的分位范围自适应量程，让高噪声场景下的点云仍然可见。
    const coords = [];
    cloud.forEach((p) => coords.push(Math.abs(p[0]), Math.abs(p[1])));
    decisions.forEach((p) => coords.push(Math.abs(p[0]), Math.abs(p[1])));
    coords.sort((a, b) => a - b);
    const p97 = coords.length ? coords[Math.min(coords.length - 1, Math.floor(coords.length * 0.97))] : 1.1;
    const range = clamp(Math.ceil(Math.max(1.55, p97 * 1.12) * 20) / 20, 1.55, 2.8);
    const scale = half / range;
    const px = (i) => cx + i * scale;
    const py = (q) => cy - q * scale;
    const unit = scale; // 单位圆半径

    // 绘图区底板
    rr(ctx, cx - half, cy - half, side, side, 13);
    ctx.fillStyle = '#fbf7ef';
    ctx.fill();
    ctx.strokeStyle = '#eef0f8';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    rr(ctx, cx - half, cy - half, side, side, 13);
    ctx.clip();

    // 网格：每 0.5 一格，整数刻度线稍深
    const step = range > 2.2 ? 1 : 0.5;
    const start = -Math.floor((range * 1.02) / step) * step;
    for (let t = start; t <= range * 1.02; t += step) {
      if (Math.abs(t) < 1e-9) continue;
      const major = Math.abs(t - Math.round(t)) < 1e-9;
      ctx.strokeStyle = major ? '#e4e8f3' : '#eff1f9';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px(t), cy - half);
      ctx.lineTo(px(t), cy + half);
      ctx.moveTo(cx - half, py(t));
      ctx.lineTo(cx + half, py(t));
      ctx.stroke();
    }

    // 坐标轴
    ctx.strokeStyle = COLORS.axis;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx - half, cy);
    ctx.lineTo(cx + half, cy);
    ctx.moveTo(cx, cy - half);
    ctx.lineTo(cx, cy + half);
    ctx.stroke();

    // 单位圆
    ctx.save();
    ctx.strokeStyle = rgba(accent, 0.24);
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.arc(cx, cy, unit, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 噪声云：圆形散点
    const cloudRadius = result.scheme.M >= 8 ? 2.25 : 2.6;
    if (cloudP > 0) {
      ctx.save();
      ctx.globalAlpha = cloudP;
      for (let i = 0; i < cloud.length; i += 1) {
        const p = cloud[i];
        const x = px(p[0]);
        const y = py(p[1]);
        if (x < cx - half - 3 || x > cx + half + 3 || y < cy - half - 3 || y > cy + half + 3) continue;
        ctx.beginPath();
        ctx.arc(x, y, cloudRadius, 0, Math.PI * 2);
        ctx.fillStyle = COLORS.cloud;
        ctx.fill();
      }
      ctx.restore();
    }

    // 判决点：青色小方块（与图例一致）
    if (decisionP > 0) {
      const size = 2.8 * decisionP;
      ctx.save();
      ctx.globalAlpha = clamp(decisionP, 0, 1);
      for (let i = 0; i < decisions.length; i += 1) {
        const p = decisions[i];
        const x = px(p[0]);
        const y = py(p[1]);
        if (x < cx - half - 4 || x > cx + half + 4 || y < cy - half - 4 || y > cy + half + 4) continue;
        rr(ctx, x - size, y - size, size * 2, size * 2, 1.6);
        ctx.fillStyle = COLORS.decision;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 理想星座点：白底 + 主题色圆环 + 柔和光晕
    ideal.forEach((p, index) => {
      const pop = easeOutBack(clamp((prog - index * 0.045) / 0.5, 0, 1));
      if (pop <= 0) return;
      const x = px(p.i);
      const y = py(p.q);
      ctx.beginPath();
      ctx.arc(x, y, 9.5 * Math.min(1.18, pop), 0, Math.PI * 2);
      ctx.fillStyle = rgba(accent, 0.12);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 4.6 * Math.min(1.18, pop), 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.2;
      ctx.stroke();
    });

    // 联动高亮：同一符号的“接收判决点”与“发送理想点”由误差向量相连。
    const liveSymbol = !V.symbol && V.motion && V.motion.liveSymbol ? V.motion.liveSymbol : null;
    const focusSymbol = V.symbol || liveSymbol;
    const activeRow = focusSymbol ? result.symbol_table && result.symbol_table[focusSymbol - 1] : null;
    const activeRx = activeRow ? decisions[activeRow.index - 1] : null;
    const activeTx = activeRow ? ideal.find((item) => item.bits === activeRow.tx_bits) : null;
    if (activeRow && activeRx) {
      const rxX = px(activeRx[0]);
      const rxY = py(activeRx[1]);
      // 当前符号自己的 8 个含噪样本也一起点亮，把星座点和接收样本对应起来。
      const cloudPerSymbol = Number(data.cloud_per_symbol) || 8;
      if (V.motion && V.motion.active) {
        const cloudStart = (activeRow.index - 1) * cloudPerSymbol;
        const cloudEnd = Math.min(cloud.length, cloudStart + cloudPerSymbol);
        ctx.save();
        ctx.fillStyle = SELECT;
        ctx.globalAlpha = 0.72;
        for (let i = cloudStart; i < cloudEnd; i += 1) {
          ctx.beginPath();
          ctx.arc(px(cloud[i][0]), py(cloud[i][1]), 3.1, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      if (activeTx) {
        const txX = px(activeTx.i);
        const txY = py(activeTx.q);
        ctx.save();
        ctx.strokeStyle = 'rgba(166, 79, 16, 0.72)';
        ctx.lineWidth = 1.35;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(txX, txY);
        ctx.lineTo(rxX, rxY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(txX, txY, 11.5, 0, Math.PI * 2);
        ctx.strokeStyle = SELECT;
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(rxX, rxY, 13.5, 0, Math.PI * 2);
      ctx.fillStyle = SELECT_SOFT;
      ctx.fill();
      ctx.strokeStyle = SELECT;
      ctx.lineWidth = 2.1;
      ctx.stroke();
      // 自动播放时用柔和的脉冲外圈跟随正在经过判决线的符号。
      if (!V.symbol && V.motion && V.motion.active) {
        const pulse = (Math.sin(V.motion.time * 3.8) + 1) / 2;
        ctx.beginPath();
        ctx.arc(rxX, rxY, 15 + pulse * 6.5, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(SELECT, 0.5 * (1 - pulse * 0.7));
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
    ctx.restore(); // 结束裁剪

    // 坐标刻度标签
    const tickFont = `500 9px ${FONT_MONO}`;
    const maxTick = Math.floor(range + 1e-6);
    for (let t = -maxTick; t <= maxTick; t += 1) {
      if (Math.abs(t) > range - 0.04) continue;
      text(ctx, fmtTick(t), px(t), cy + half + 14, {
        font: tickFont, color: COLORS.muted, align: 'center'
      });
      if (t !== 0) {
        text(ctx, fmtTick(t), cx - half - 8, py(t), {
          font: tickFont, color: COLORS.muted, align: 'right'
        });
      }
    }
    text(ctx, 'I', cx + half - 9, cy - 11, {
      font: `italic 700 10px ${FONT_MONO}`, color: COLORS.muted, align: 'right'
    });
    text(ctx, 'Q', cx - half + 8, cy - half + 13, {
      font: `italic 700 10px ${FONT_MONO}`, color: COLORS.muted, align: 'left'
    });

    // 星座点比特标签：沿径向略微向外，白底药丸避免与噪声云冲突
    ideal.forEach((p) => {
      const mag = Math.hypot(p.i, p.q) || 1;
      const dirX = p.i / mag;
      const dirY = p.q / mag;
      const labelRadius = unit + (result.scheme.M >= 8 ? 14 : 16);
      const lx = clamp(cx + dirX * labelRadius, 15, w - 15);
      const ly = clamp(cy - dirY * labelRadius, 15, h - 13);
      const labelAlpha = clamp((prog - 0.46) / 0.32, 0, 1);
      const isTx = Boolean(activeTx && p.bits === activeTx.bits);
      if (labelAlpha <= 0) return;
      ctx.save();
      ctx.globalAlpha = labelAlpha;
      pill(ctx, p.bits, lx, ly, {
        bg: isTx ? '#fff3e5' : 'rgba(255,255,255,.92)',
        border: isTx ? SELECT : rgba(accent, 0.28),
        color: isTx ? SELECT_DARK : accent,
        font: `700 9px ${FONT_MONO}`,
        padX: 3.5,
        padY: 2,
        radius: 5
      });
      ctx.restore();
    });

    if (activeRow && activeRx) {
      const rxX = px(activeRx[0]);
      const rxY = py(activeRx[1]);
      pill(ctx, `#${String(activeRow.index).padStart(2, '0')}`, rxX, rxY - 18, {
        bg: SELECT,
        border: '#ffffff',
        color: '#ffffff',
        font: `700 9px ${FONT_MONO}`,
        padX: 4.5,
        padY: 2,
        radius: 6,
        clampTo: { x: cx - half + 3, y: cy - half + 3, w: side - 6, h: side - 6 }
      });
    }

    hitZones.set(canvas, {
      type: 'constellation',
      points: decisions.map((p, index) => ({ symbol: index + 1, x: px(p[0]), y: py(p[1]) }))
    });
  }

  // ------------------------------------------------------------------------
  // 2) 时域波形（发送 / 接收通带信号）
  // ------------------------------------------------------------------------
  function drawWaveform(canvas, result, view) {
    const s = setup(canvas);
    if (!s) return;
    const { ctx, w, h } = s;
    if (!result || !result.waveform || !result.waveform.tx) {
      placeholder(canvas, '等待仿真结果 · 时域波形');
      return;
    }
    const V = readView(view);
    if (V.motion && V.motion.active && result.live_wave && result.live_wave.tx && result.live_wave.tx.length >= 2) {
      drawLiveWaveform(canvas, result, V, s);
      return;
    }
    const wave = result.waveform;
    const tx = wave.tx;
    const rx = wave.rx;
    const n = tx.length;
    if (n < 2) {
      placeholder(canvas, '样本不足，无法绘制波形');
      return;
    }
    const prog = V.progress;
    const reveal = easeOutCubic(prog);
    const visible = Math.max(1, Math.floor((n - 1) * reveal) + 1);
    const shown = Math.max(1, wave.shown_symbols || result.scheme.M);
    const pad = { l: 37, r: 12, t: 23, b: 24 };
    const plotX = pad.l;
    const plotY = pad.t;
    const plotW = w - pad.l - pad.r;
    const plotH = h - pad.t - pad.b;

    let maxAbs = 0;
    for (let i = 0; i < n; i += 1) {
      const a = Math.abs(tx[i]);
      if (a > maxAbs) maxAbs = a;
      const b = Math.abs(rx[i]);
      if (b > maxAbs) maxAbs = b;
    }
    const amp = Math.max(1.2, Math.ceil(maxAbs * 1.08 * 4) / 4);
    const midY = plotY + plotH / 2;
    const yOf = (v) => midY - (v / amp) * (plotH / 2);
    const xOf = (i) => plotX + (i / (n - 1)) * plotW;
    const band = plotW / shown;
    const activeSym = V.symbol && V.symbol <= shown ? V.symbol : null;

    // 绘图区背景
    ctx.save();
    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.clip();
    ctx.fillStyle = SCOPE.bg;
    ctx.fillRect(plotX, plotY, plotW, plotH);

    // 交替的符号周期色带
    for (let sym = 0; sym < shown; sym += 1) {
      if (sym % 2 === 0) {
        ctx.fillStyle = SCOPE.band;
        ctx.fillRect(plotX + sym * band, plotY, band, plotH);
      }
    }

    // 水平网格与 Y 轴刻度
    const yTicks = [-amp, -amp / 2, 0, amp / 2, amp];
    yTicks.forEach((t) => {
      ctx.strokeStyle = Math.abs(t) < 1e-9 ? SCOPE.zeroLine : SCOPE.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotX, yOf(t));
      ctx.lineTo(plotX + plotW, yOf(t));
      ctx.stroke();
    });

    // 符号边界虚线
    ctx.strokeStyle = SCOPE.gridStrong;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    for (let sym = 1; sym < shown; sym += 1) {
      ctx.beginPath();
      ctx.moveTo(plotX + sym * band, plotY);
      ctx.lineTo(plotX + sym * band, plotY + plotH);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 接收波形（细、偏粉）
    if (visible >= 2) {
      ctx.beginPath();
      for (let i = 0; i < visible; i += 1) {
        const x = xOf(i);
        const y = yOf(rx[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = rgba(SCOPE.rx, 0.93);
      ctx.lineWidth = 1.25;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      // 发送波形（稍粗、主题色）覆盖在上层
      ctx.beginPath();
      for (let i = 0; i < visible; i += 1) {
        const x = xOf(i);
        const y = yOf(tx[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = rgba(SCOPE.tx, 0.97);
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }

    // 联动高亮：点亮当前符号所在的时域窗口，并重描该窗口内的两条曲线。
    if (activeSym && prog >= 0.985) {
      const sps = Number(result.params.sample_rate_per_symbol) || 64;
      const left = plotX + (activeSym - 1) * band;
      const right = left + band;
      ctx.fillStyle = SCOPE.selectFill;
      ctx.fillRect(left, plotY, band, plotH);
      ctx.save();
      ctx.strokeStyle = SCOPE.selectStroke;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(left, plotY);
      ctx.lineTo(left, plotY + plotH);
      ctx.moveTo(right, plotY);
      ctx.lineTo(right, plotY + plotH);
      ctx.stroke();
      ctx.restore();

      const start = clamp((activeSym - 1) * sps, 0, n - 1);
      const end = clamp(activeSym * sps, 0, n - 1);
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = start; i <= end; i += 1) {
        if (i === start) ctx.moveTo(xOf(i), yOf(rx[i])); else ctx.lineTo(xOf(i), yOf(rx[i]));
      }
      ctx.strokeStyle = SCOPE.rxBright;
      ctx.lineWidth = 2.1;
      ctx.stroke();
      ctx.beginPath();
      for (let i = start; i <= end; i += 1) {
        if (i === start) ctx.moveTo(xOf(i), yOf(tx[i])); else ctx.lineTo(xOf(i), yOf(tx[i]));
      }
      ctx.strokeStyle = SCOPE.txBright;
      ctx.lineWidth = 2.45;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    // 绘图区边框
    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.strokeStyle = SCOPE.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    // 每个符号上方的比特标注
    const bits = (wave.symbols || []).map((item) => item.bits);
    for (let sym = 0; sym < shown; sym += 1) {
      const label = bits[sym];
      if (!label) continue;
      const centerX = plotX + (sym + 0.5) * band;
      if (activeSym === sym + 1) {
        pill(ctx, label, centerX, 11, {
          bg: '#3f3123',
          border: SCOPE.selectStroke,
          color: '#ffe4be',
          font: `700 8.5px ${FONT_MONO}`,
          padX: 4,
          padY: 1.5,
          radius: 5
        });
      } else {
        text(ctx, label, centerX, 11, {
          font: `700 8.5px ${FONT_MONO}`, color: SCOPE.label, align: 'center'
        });
      }
    }

    // Y 轴刻度标签
    yTicks.forEach((t) => {
      text(ctx, fmtTick(t), plotX - 7, yOf(t), {
        font: `500 9px ${FONT_MONO}`, color: SCOPE.axis, align: 'right'
      });
    });

    // X 轴刻度标签（符号周期）
    for (let sym = 0; sym <= shown; sym += 1) {
      text(ctx, String(sym), plotX + sym * band, plotY + plotH + 14, {
        font: `500 9px ${FONT_MONO}`, color: SCOPE.muted, align: 'center'
      });
    }

    hitZones.set(canvas, { type: 'waveform', plotX, plotY, plotW, plotH, band, shown });
  }

  // 2b) 实时示波器：以固定速度横向卷动的 6 符号窗口。
  //     数据仍是 Python 一次仿真返回的真实采样点，只是在时间轴上循环回放。
  function drawLiveWaveform(canvas, result, V, s) {
    const { ctx, w, h } = s;
    const live = result.live_wave;
    const sps = Number(live.samples_per_symbol) || 64;
    const txAll = live.tx || [];
    const rxAll = live.rx || [];
    const symbols = live.symbols || [];
    const totalSymbols = Math.min(
      16,
      symbols.length,
      Math.floor(txAll.length / sps),
      Math.floor(rxAll.length / sps)
    );
    if (totalSymbols < 1) return;
    const cycleSamples = totalSymbols * sps;
    const windowSymbols = Math.min(LIVE_WINDOW, totalSymbols);
    const windowSamples = windowSymbols * sps;
    const time = V.motion && Number.isFinite(Number(V.motion.time)) ? Number(V.motion.time) : 0;
    const scroll = ((Math.floor(time * LIVE_SPEED * sps) % cycleSamples) + cycleSamples) % cycleSamples;
    const localTx = new Float64Array(windowSamples + 1);
    const localRx = new Float64Array(windowSamples + 1);
    for (let j = 0; j <= windowSamples; j += 1) {
      const source = (scroll + j) % cycleSamples;
      localTx[j] = Number(txAll[source]);
      localRx[j] = Number(rxAll[source]);
    }

    let maxAbs = 0;
    for (let i = 0; i < cycleSamples; i += 1) {
      const a = Math.abs(Number(txAll[i]));
      const b = Math.abs(Number(rxAll[i]));
      if (a > maxAbs) maxAbs = a;
      if (b > maxAbs) maxAbs = b;
    }

    const pad = { l: 37, r: 12, t: 23, b: 24 };
    const plotX = pad.l;
    const plotY = pad.t;
    const plotW = w - pad.l - pad.r;
    const plotH = h - pad.t - pad.b;
    if (plotW < 20 || plotH < 20) return;
    const amp = Math.max(1.2, Math.ceil(maxAbs * 1.08 * 4) / 4);
    const midY = plotY + plotH / 2;
    const yOf = (value) => midY - (value / amp) * (plotH / 2);
    const samplePx = plotW / windowSamples;
    const band = plotW / windowSymbols;
    const xOf = (sample) => plotX + sample * samplePx;
    const yTicks = [-amp, -amp / 2, 0, amp / 2, amp];

    // 把当前窗口拆成带真实符号编号的片段，滚动时比特标签与高亮一起移动。
    const offset = scroll % sps;
    const firstBoundary = (sps - offset) % sps;
    const segments = [];
    if (firstBoundary > 0) {
      segments.push({ x1: 0, x2: firstBoundary, sym: Math.floor(scroll / sps) % totalSymbols });
    }
    for (let j = firstBoundary; j < windowSamples; j += sps) {
      segments.push({
        x1: j,
        x2: Math.min(j + sps, windowSamples),
        sym: Math.floor(((scroll + j) % cycleSamples) / sps)
      });
    }
    const focusSymbol = V.symbol || (V.motion && V.motion.liveSymbol ? V.motion.liveSymbol : null);
    const activeSeg = focusSymbol ? segments.find((seg) => seg.sym === focusSymbol - 1) : null;

    ctx.save();
    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.clip();
    ctx.fillStyle = SCOPE.bg;
    ctx.fillRect(plotX, plotY, plotW, plotH);

    segments.forEach((seg) => {
      if (seg.sym % 2 === 0) {
        ctx.fillStyle = SCOPE.band;
        ctx.fillRect(xOf(seg.x1), plotY, (seg.x2 - seg.x1) * samplePx, plotH);
      }
    });

    yTicks.forEach((t) => {
      ctx.strokeStyle = Math.abs(t) < 1e-9 ? SCOPE.zeroLine : SCOPE.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotX, yOf(t));
      ctx.lineTo(plotX + plotW, yOf(t));
      ctx.stroke();
    });

    ctx.strokeStyle = SCOPE.gridStrong;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    segments.forEach((seg) => {
      if (seg.x1 <= 0) return;
      const x = xOf(seg.x1);
      ctx.beginPath();
      ctx.moveTo(x, plotY);
      ctx.lineTo(x, plotY + plotH);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // 接收信号在下、发送信号在上：示波器的两条轨迹持续向左滚动。
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let j = 0; j <= windowSamples; j += 1) {
      if (j === 0) ctx.moveTo(xOf(j), yOf(localRx[j]));
      else ctx.lineTo(xOf(j), yOf(localRx[j]));
    }
    ctx.strokeStyle = rgba(SCOPE.rx, 0.93);
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.beginPath();
    for (let j = 0; j <= windowSamples; j += 1) {
      if (j === 0) ctx.moveTo(xOf(j), yOf(localTx[j]));
      else ctx.lineTo(xOf(j), yOf(localTx[j]));
    }
    ctx.strokeStyle = rgba(SCOPE.tx, 0.97);
    ctx.lineWidth = 1.7;
    ctx.stroke();

    if (activeSeg) {
      const left = xOf(activeSeg.x1);
      const right = xOf(activeSeg.x2);
      ctx.fillStyle = SCOPE.selectFill;
      ctx.fillRect(left, plotY, right - left, plotH);
      ctx.save();
      ctx.strokeStyle = SCOPE.selectStroke;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      if (activeSeg.x1 > 0) {
        ctx.moveTo(left, plotY);
        ctx.lineTo(left, plotY + plotH);
      }
      if (activeSeg.x2 < windowSamples) {
        ctx.moveTo(right, plotY);
        ctx.lineTo(right, plotY + plotH);
      }
      ctx.stroke();
      ctx.restore();

      const from = Math.max(0, Math.floor(activeSeg.x1));
      const to = Math.min(windowSamples, Math.ceil(activeSeg.x2));
      ctx.save();
      ctx.beginPath();
      for (let j = from; j <= to; j += 1) {
        if (j === from) ctx.moveTo(xOf(j), yOf(localRx[j]));
        else ctx.lineTo(xOf(j), yOf(localRx[j]));
      }
      ctx.strokeStyle = SCOPE.rxBright;
      ctx.lineWidth = 2.15;
      ctx.stroke();
      ctx.beginPath();
      for (let j = from; j <= to; j += 1) {
        if (j === from) ctx.moveTo(xOf(j), yOf(localTx[j]));
        else ctx.lineTo(xOf(j), yOf(localTx[j]));
      }
      ctx.strokeStyle = SCOPE.txBright;
      ctx.lineWidth = 2.45;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.strokeStyle = SCOPE.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    segments.forEach((seg) => {
      const symbol = symbols[seg.sym];
      const label = symbol && symbol.bits;
      if (!label) return;
      const centerX = xOf((seg.x1 + seg.x2) / 2);
      if (activeSeg && seg.sym === activeSeg.sym) {
        pill(ctx, label, centerX, 11, {
          bg: '#3f3123',
          border: SCOPE.selectStroke,
          color: '#ffe4be',
          font: `700 8.5px ${FONT_MONO}`,
          padX: 4,
          padY: 1.5,
          radius: 5
        });
      } else {
        text(ctx, label, centerX, 11, {
          font: `700 8.5px ${FONT_MONO}`, color: SCOPE.label, align: 'center'
        });
      }
    });

    yTicks.forEach((t) => {
      text(ctx, fmtTick(t), plotX - 7, yOf(t), {
        font: `500 9px ${FONT_MONO}`, color: SCOPE.axis, align: 'right'
      });
    });

    for (let sym = 0; sym <= windowSymbols; sym += 1) {
      text(ctx, String(sym), plotX + sym * band, plotY + plotH + 14, {
        font: `500 9px ${FONT_MONO}`, color: SCOPE.muted, align: 'center'
      });
    }

    hitZones.set(canvas, {
      type: 'waveform',
      plotX, plotY, plotW, plotH,
      band,
      shown: windowSymbols,
      segments: segments.map((seg) => ({
        symbol: seg.sym + 1,
        x1: xOf(seg.x1),
        x2: xOf(seg.x2)
      }))
    });
  }

  // ------------------------------------------------------------------------
  // 3) 发送信号频谱（单边归一化 dB）
  // ------------------------------------------------------------------------
  function drawSpectrum(canvas, result, view) {
    const s = setup(canvas);
    if (!s) return;
    const { ctx, w, h } = s;
    if (!result || !result.spectrum || !result.spectrum.freq || !result.spectrum.freq.length) {
      placeholder(canvas, '等待仿真结果 · 发送信号频谱');
      return;
    }
    const { freq, db } = result.spectrum;
    const carrier = result.params.carrier_ratio;
    const fMax = 16;
    const V = readView(view);
    const prog = V.progress;
    const reveal = easeOutCubic(prog);
    const pad = { l: 37, r: 12, t: 14, b: 25 };
    const plotX = pad.l;
    const plotY = pad.t;
    const plotW = w - pad.l - pad.r;
    const plotH = h - pad.t - pad.b;
    const xOf = (f) => plotX + (clamp(f, 0, fMax) / fMax) * plotW;
    const yOf = (value) => plotY + (clamp(-value, 0, 60) / 60) * plotH;

    // 背景
    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.fillStyle = '#fbf7ef';
    ctx.fill();
    ctx.save();
    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.clip();

    // 纵向网格：每 2 个单位一格
    for (let f = 0; f <= fMax; f += 2) {
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xOf(f), plotY);
      ctx.lineTo(xOf(f), plotY + plotH);
      ctx.stroke();
    }

    // 横向网格：主刻度 0/-20/-40/-60，次刻度 -10/-30/-50
    for (let dbValue = -60; dbValue <= 0; dbValue += 10) {
      const major = dbValue % 20 === 0;
      ctx.strokeStyle = major ? COLORS.gridStrong : '#f1f3fa';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotX, yOf(dbValue));
      ctx.lineTo(plotX + plotW, yOf(dbValue));
      ctx.stroke();
    }

    let peakIndex = 0;
    for (let i = 1; i < db.length; i += 1) {
      if (db[i] > db[peakIndex]) peakIndex = i;
    }
    const peakX = xOf(freq[peakIndex]);
    const peakY = yOf(db[peakIndex]);
    const carrierX = xOf(carrier);

    // 让曲线和填充面积从左向右展开，峰值点随后弹出。
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotX, plotY, plotW * reveal, plotH);
    ctx.clip();

    // 曲线下面积：渐变填充
    ctx.beginPath();
    ctx.moveTo(xOf(freq[0]), yOf(db[0]));
    for (let i = 1; i < freq.length; i += 1) {
      ctx.lineTo(xOf(freq[i]), yOf(db[i]));
    }
    ctx.lineTo(xOf(freq[freq.length - 1]), plotY + plotH);
    ctx.lineTo(xOf(freq[0]), plotY + plotH);
    ctx.closePath();
    const fillGrad = ctx.createLinearGradient(0, plotY, 0, plotY + plotH);
    fillGrad.addColorStop(0, 'rgba(193, 84, 40, 0.30)');
    fillGrad.addColorStop(0.55, 'rgba(112, 94, 232, 0.11)');
    fillGrad.addColorStop(1, 'rgba(112, 94, 232, 0.015)');
    ctx.fillStyle = fillGrad;
    ctx.fill();

    // 频谱折线
    ctx.beginPath();
    ctx.moveTo(xOf(freq[0]), yOf(db[0]));
    for (let i = 1; i < freq.length; i += 1) {
      ctx.lineTo(xOf(freq[i]), yOf(db[i]));
    }
    ctx.strokeStyle = COLORS.indigo;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // 峰值点
    const peakPop = easeOutBack(clamp((prog - 0.42) / 0.42, 0, 1));
    if (peakPop > 0) {
      ctx.beginPath();
      ctx.arc(peakX, peakY, 5.5 * Math.min(1.15, peakPop), 0, Math.PI * 2);
      ctx.fillStyle = rgba(COLORS.indigo, 0.15);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(peakX, peakY, 2.8 * Math.min(1.15, peakPop), 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = COLORS.indigo;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();

    // 载波位置虚线
    ctx.save();
    ctx.globalAlpha = clamp((prog - 0.18) / 0.32, 0, 1);
    ctx.strokeStyle = rgba('#d9962b', 0.9);
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(carrierX, plotY + 2);
    ctx.lineTo(carrierX, plotY + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    ctx.restore();

    // 绘图区边框
    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.strokeStyle = '#e5ddcf';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 载波位置标签（放在底部附近，避免遮挡谱峰）
    const carrierLabel = `fc/Rs = ${carrier}`;
    let labelX = clamp(carrierX, plotX + 40, plotX + plotW - 40);
    pill(ctx, carrierLabel, labelX, plotY + plotH - 13, {
      bg: 'rgba(255,250,240,.96)',
      border: '#efd6ae',
      color: '#a96f1a',
      font: `700 9px ${FONT_MONO}`,
      padX: 5,
      padY: 2.5,
      radius: 5
    });

    // Y 轴标签
    [-60, -40, -20, 0].forEach((value) => {
      text(ctx, String(value).replace('-', '−'), plotX - 7, yOf(value), {
        font: `500 9px ${FONT_MONO}`, color: COLORS.muted, align: 'right'
      });
    });
    text(ctx, 'dB', 5, plotY + 2, {
      font: `600 8px ${FONT_MONO}`, color: COLORS.faint
    });

    // X 轴标签：每 4 个单位标一个，减少拥挤；每 2 单位已画网格
    for (let f = 0; f <= fMax; f += 4) {
      text(ctx, String(f), xOf(f), plotY + plotH + 14, {
        font: `500 9px ${FONT_MONO}`, color: COLORS.muted, align: 'center'
      });
    }

    // 自动演示时，让一条扫描线沿频率轴来回取样：谱线不变，取样点持续移动。
    if (V.motion && V.motion.active && !V.spectrum) {
      const phase = (((V.motion.time * 0.19) % 1) + 1) % 1;
      const scanFreq = phase * fMax;
      let scanIndex = 0;
      for (let i = 1; i < freq.length; i += 1) {
        if (Math.abs(Number(freq[i]) - scanFreq) < Math.abs(Number(freq[scanIndex]) - scanFreq)) scanIndex = i;
      }
      const hx = xOf(Number(freq[scanIndex]));
      const hy = yOf(Number(db[scanIndex]));
      ctx.save();
      rr(ctx, plotX, plotY, plotW, plotH, 10);
      ctx.clip();
      ctx.fillStyle = 'rgba(13, 127, 120, 0.055)';
      ctx.fillRect(hx - 7, plotY, 14, plotH);
      ctx.strokeStyle = 'rgba(13, 127, 120, 0.58)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, plotY);
      ctx.lineTo(hx, plotY + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(hx, hy, 7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(13, 127, 120, 0.16)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(hx, hy, 3.1, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = COLORS.teal;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    // 悬停探针：竖向标尺 + 曲线上的取样点 + 频率/幅度数值。
    if (V.spectrum) {
      const index = clamp(Math.round(Number(V.spectrum.index)), 0, freq.length - 1);
      const hoverFreq = Number(freq[index]);
      const hoverDb = Number(db[index]);
      const hx = xOf(hoverFreq);
      const hy = yOf(hoverDb);
      ctx.save();
      ctx.strokeStyle = 'rgba(24, 27, 53, 0.3)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, plotY);
      ctx.lineTo(hx, plotY + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(hx, hy, 5.4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(193, 84, 40, 0.18)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(hx, hy, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = COLORS.indigo;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.restore();
      const label = `${hoverFreq.toFixed(2)} × Rs · ${hoverDb.toFixed(1).replace('-', '−')} dB`;
      const tipY = clamp(hy - 18, plotY + 18, plotY + plotH - 16);
      const tipX = clamp(hx, plotX + 66, plotX + plotW - 66);
      pill(ctx, label, tipX, tipY, {
        bg: 'rgba(24, 27, 53, 0.94)',
        border: 'rgba(24, 27, 53, 0.94)',
        color: '#ffffff',
        font: `600 9px ${FONT_MONO}`,
        padX: 6,
        padY: 3,
        radius: 6
      });
    }

    hitZones.set(canvas, { type: 'spectrum', plotX, plotY, plotW, plotH, freq, db, fMax });
  }

  // ------------------------------------------------------------------------
  // 4) BER 曲线（理论联合界 + 当前实测点）
  // ------------------------------------------------------------------------
  function drawBer(canvas, result, view) {
    const s = setup(canvas);
    if (!s) return;
    const { ctx, w, h } = s;
    if (!result || !result.ber_curves || !result.metrics) {
      placeholder(canvas, '等待仿真结果 · BER 曲线');
      return;
    }
    const curves = result.ber_curves.curves || {};
    const snrValues = result.ber_curves.snr_db || [];
    const measured = result.metrics.ber;
    const currentMode = result.params.modulation;
    const currentSnr = result.params.snr_db;
    const currentTheory = result.metrics.theory_ber;
    const snrMin = -4, snrMax = 24;
    const logTop = 0, logBottom = -4;
    const V = readView(view);
    const prog = V.progress;
    const reveal = easeOutCubic(prog);
    // 顶部留出一条专用图例带，避免曲线端点标签在坐标区底部互相挤压。
    const pad = { l: 39, r: 13, t: 30, b: 25 };
    const plotX = pad.l;
    const plotY = pad.t;
    const plotW = w - pad.l - pad.r;
    const plotH = h - pad.t - pad.b;
    const xOf = (snr) => plotX + ((clamp(snr, snrMin, snrMax) - snrMin) / (snrMax - snrMin)) * plotW;
    const yOfBer = (ber) => {
      const log = Math.log10(Math.max(ber, 1e-12));
      return plotY + ((logTop - clamp(log, logBottom - 0.25, logTop)) / (logTop - logBottom)) * plotH;
    };

    // 背景
    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.fillStyle = '#fbf7ef';
    ctx.fill();
    ctx.save();
    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.clip();

    // 水平网格与 Y 轴刻度
    for (let exp = 0; exp >= -4; exp -= 1) {
      const y = plotY + (-exp / 4) * plotH;
      ctx.strokeStyle = exp % 2 === 0 ? COLORS.gridStrong : COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotX, y);
      ctx.lineTo(plotX + plotW, y);
      ctx.stroke();
    }
    // 垂直网格
    for (let t = snrMin; t <= snrMax; t += 4) {
      const x = xOf(t);
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, plotY);
      ctx.lineTo(x, plotY + plotH);
      ctx.stroke();
    }

    // 当前 SNR 的参考竖线
    ctx.strokeStyle = rgba(COLORS.indigo, 0.2);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(xOf(currentSnr), plotY);
    ctx.lineTo(xOf(currentSnr), plotY + plotH);
    ctx.stroke();
    ctx.setLineDash([]);

    // 曲线从左向右生长，实测点在曲线接近完成时弹出。
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotX, plotY, plotW * reveal, plotH);
    ctx.clip();

    // 理论曲线：先画非当前模式（细、浅），最后画当前模式（粗、强调）
    const ordered = MODE_ORDER.filter((mode) => mode !== currentMode).concat([currentMode]);
    ordered.forEach((mode) => {
      const data = curves[mode];
      if (!data || !data.length) return;
      const color = MODE_COLORS[mode] || COLORS.indigo;
      const active = mode === currentMode;
      const points = [];
      for (let i = 0; i < snrValues.length; i += 1) {
        const ber = data[i];
        if (!(ber > 0) || ber < BER_FLOOR) break;
        points.push([xOf(snrValues[i]), yOfBer(ber), snrValues[i], ber]);
      }
      if (points.length < 2) return;

      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i += 1) {
        ctx.lineTo(points[i][0], points[i][1]);
      }
      if (active) {
        // 白色描边让主线在网格上更清晰
        ctx.strokeStyle = 'rgba(255,255,255,.9)';
        ctx.lineWidth = 5.5;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
      ctx.strokeStyle = rgba(color, active ? 1 : 0.55);
      ctx.lineWidth = active ? 2.5 : 1.45;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      // 端点强调
      const last = points[points.length - 1];
      ctx.beginPath();
      ctx.arc(last[0], last[1], active ? 3.4 : 2.3, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = rgba(color, active ? 1 : 0.65);
      ctx.lineWidth = active ? 1.8 : 1.3;
      ctx.stroke();
    });

    // 当前 SNR 处的理论值小空心圆点
    if (currentTheory >= BER_FLOOR) {
      ctx.beginPath();
      ctx.arc(xOf(currentSnr), yOfBer(currentTheory), 3.4, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = rgba(MODE_COLORS[currentMode] || COLORS.indigo, 0.95);
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // 实测点
    const mx = xOf(currentSnr);
    const hasMeasured = measured > 0;
    // BER=0（或低于 10⁻⁴ 下限）时把标记收在绘图区内，避免落在坐标轴下方。
    const my = Math.min(
      yOfBer(hasMeasured ? Math.max(measured, BER_FLOOR) : BER_FLOOR),
      plotY + plotH - 16
    );
    const measuredPop = Math.min(1.12, easeOutBack(clamp((prog - 0.58) / 0.36, 0, 1)));
    if (measuredPop > 0.01) {
      ctx.beginPath();
      ctx.arc(mx, my, 11 * measuredPop, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(179, 73, 110, .16)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(mx, my, 5.3 * measuredPop, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = '#b3496e';
      ctx.lineWidth = 2.3;
      ctx.stroke();
      if (hasMeasured) {
        ctx.beginPath();
        ctx.arc(mx, my, 2.1 * measuredPop, 0, Math.PI * 2);
        ctx.fillStyle = '#b3496e';
        ctx.fill();
      } else {
        // BER = 0：画一个空心环 + 下方小箭头
        ctx.beginPath();
        ctx.moveTo(mx, my + 7 * measuredPop);
        ctx.lineTo(mx, my + 12 * measuredPop);
        ctx.strokeStyle = '#b3496e';
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(mx - 2.6 * measuredPop, my + 12 * measuredPop);
        ctx.lineTo(mx + 2.6 * measuredPop, my + 12 * measuredPop);
        ctx.closePath();
        ctx.fillStyle = '#b3496e';
        ctx.fill();
      }
    }
    // 实测点外的呼吸光环：提示一次独立噪声采样正在持续“打点”。
    if (V.motion && V.motion.active && measuredPop > 0.01) {
      const pulse = (Math.sin(V.motion.time * 3.2) + 1) / 2;
      ctx.beginPath();
      ctx.arc(mx, my, (12 + pulse * 8) * Math.min(1, measuredPop), 0, Math.PI * 2);
      ctx.strokeStyle = rgba('#b3496e', 0.45 * (1 - pulse));
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }
    ctx.restore();
    ctx.restore();

    // 绘图区边框
    rr(ctx, plotX, plotY, plotW, plotH, 10);
    ctx.strokeStyle = '#e5ddcf';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 顶部图例带：三条理论曲线的模式色标 + 本次实测值
    const legendY = 14;
    let legendX = plotX + 2;
    MODE_ORDER.forEach((mode) => {
      const color = MODE_COLORS[mode] || COLORS.indigo;
      const active = mode === currentMode;
      ctx.save();
      ctx.strokeStyle = rgba(color, active ? 1 : 0.55);
      ctx.lineWidth = active ? 3 : 1.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(legendX, legendY);
      ctx.lineTo(legendX + 10, legendY);
      ctx.stroke();
      ctx.restore();
      const legendFont = `${active ? 700 : 600} 8.5px ${FONT_MONO}`;
      text(ctx, mode, legendX + 14, legendY + 0.3, {
        font: legendFont,
        color: active ? color : COLORS.muted
      });
      ctx.save();
      ctx.font = legendFont;
      legendX += 14 + ctx.measureText(mode).width + 9;
      ctx.restore();
    });

    const annotation = hasMeasured ? `实测 ${sci(measured)}` : '实测 0（< 10⁻⁴）';
    pill(ctx, annotation, plotX + plotW - 2, legendY, {
      bg: 'rgba(255,248,251,.97)',
      border: '#f1c5d6',
      color: '#b84a73',
      font: `600 9px ${FONT_SANS}`,
      padX: 5,
      padY: 2.5,
      radius: 5,
      align: 'right'
    });

    // Y 轴标签
    const yLabels = ['10⁰', '10⁻¹', '10⁻²', '10⁻³', '10⁻⁴'];
    for (let exp = 0; exp >= -4; exp -= 1) {
      text(ctx, yLabels[-exp], plotX - 7, plotY + (-exp / 4) * plotH, {
        font: `500 8.5px ${FONT_MONO}`, color: COLORS.muted, align: 'right'
      });
    }

    // X 轴标签
    for (let t = snrMin; t <= snrMax; t += 4) {
      text(ctx, String(t).replace('-', '−'), xOf(t), plotY + plotH + 13, {
        font: `500 9px ${FONT_MONO}`, color: COLORS.muted, align: 'center'
      });
    }

    // BER 探针：沿横轴吸附到最近的整数 dB，读出三条理论曲线的数值点。
    if (V.ber) {
      let di = Math.round(Number(V.ber.snr) - (snrValues[0] || snrMin));
      di = clamp(di, 0, Math.max(0, snrValues.length - 1));
      const hoverSnr = Number(snrValues[di]);
      if (Number.isFinite(hoverSnr)) {
        const hx = xOf(hoverSnr);
        ctx.save();
        rr(ctx, plotX, plotY, plotW, plotH, 10);
        ctx.clip();
        ctx.strokeStyle = 'rgba(24, 27, 53, 0.36)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, plotY);
        ctx.lineTo(hx, plotY + plotH);
        ctx.stroke();
        ctx.setLineDash([]);
        MODE_ORDER.forEach((mode) => {
          const data = curves[mode];
          const ber = data ? Number(data[di]) : NaN;
          if (!(ber > 0) || ber < BER_FLOOR) return;
          const color = MODE_COLORS[mode] || COLORS.indigo;
          const active = mode === currentMode;
          ctx.beginPath();
          ctx.arc(hx, yOfBer(ber), active ? 5.1 : 4.1, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = active ? 2.2 : 1.7;
          ctx.stroke();
        });
        ctx.restore();
        const label = `Es/N0 = ${hoverSnr} dB`;
        pill(ctx, label, clamp(hx, plotX + 50, plotX + plotW - 50), plotY + 17, {
          bg: 'rgba(24, 27, 53, 0.94)',
          border: 'rgba(24, 27, 53, 0.94)',
          color: '#ffffff',
          font: `600 9px ${FONT_MONO}`,
          padX: 6,
          padY: 3,
          radius: 6
        });
      }
    }

    hitZones.set(canvas, { type: 'ber', plotX, plotY, plotW, plotH, snrMin, snrMax, snrValues });
  }

  // ------------------------------------------------------------------------
  // 5) 图鉴中的静态星座（干净、无噪声）
  // ------------------------------------------------------------------------
  function drawMiniConstellation(canvas, scheme) {
    const s = setup(canvas);
    if (!s) return;
    const { ctx, w, h } = s;
    if (!scheme || !scheme.points || !scheme.points.length) {
      placeholder(canvas, '星座数据不可用');
      return;
    }
    const points = scheme.points;
    const accent = scheme.accent || COLORS.indigo;
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.295;
    const M = points.length;

    // 中心光晕
    const glow = ctx.createRadialGradient(cx, cy, R * 0.15, cx, cy, R * 1.75);
    glow.addColorStop(0, rgba(accent, 0.12));
    glow.addColorStop(0.55, rgba(accent, 0.05));
    glow.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.8, 0, Math.PI * 2);
    ctx.fill();

    // 同心圆辅助线
    ctx.strokeStyle = rgba(accent, 0.16);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(133, 138, 184, 0.11)';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.58, 0, Math.PI * 2);
    ctx.stroke();

    // 坐标轴
    ctx.strokeStyle = 'rgba(133, 138, 184, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - R * 1.24, cy);
    ctx.lineTo(cx + R * 1.24, cy);
    ctx.moveTo(cx, cy - R * 1.24);
    ctx.lineTo(cx, cy + R * 1.24);
    ctx.stroke();

    // 辐条与理想点
    points.forEach((p) => {
      const px = cx + p.i * R;
      const py = cy - p.q * R;

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(px, py);
      ctx.strokeStyle = rgba(accent, 0.22);
      ctx.lineWidth = 1;
      ctx.stroke();

      // 外圈光晕
      ctx.beginPath();
      ctx.arc(px, py, 10.5, 0, Math.PI * 2);
      ctx.fillStyle = rgba(accent, 0.13);
      ctx.fill();
      // 主点
      ctx.beginPath();
      ctx.arc(px, py, 4.8, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.3;
      ctx.stroke();
    });

    // 圆心
    ctx.beginPath();
    ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(accent, 0.25);
    ctx.lineWidth = 1;
    ctx.stroke();

    // 比特标签（沿径向向外）
    const labelOffset = R + 16;
    points.forEach((p) => {
      const lx = cx + p.i * labelOffset;
      const ly = cy - p.q * labelOffset;
      pill(ctx, p.bits, lx, ly, {
        bg: 'rgba(255,255,255,.94)',
        border: rgba(accent, 0.28),
        color: accent,
        font: `700 9.5px ${FONT_MONO}`,
        padX: 4,
        padY: 2.2,
        radius: 5
      });
    });

    // 角落标记：相位间隔
    text(ctx, `Δθ ${scheme.phase_spacing_deg}°`, 10, h - 12, {
      font: `600 8.5px ${FONT_MONO}`, color: COLORS.faint
    });
    text(ctx, `M = ${M}`, w - 10, h - 12, {
      font: `600 8.5px ${FONT_MONO}`, color: COLORS.faint, align: 'right'
    });
  }

  // 根据最近一次绘制记录的命中区域，把画布坐标翻译成对应的数值对象。
  // 坐标使用与 Canvas 逻辑尺寸相同的 CSS 像素。
  function hitTest(canvas, x, y) {
    const meta = hitZones.get(canvas);
    if (!meta) return null;
    if (meta.type === 'constellation') {
      let best = null;
      let bestDist = 15 * 15;
      meta.points.forEach((point) => {
        const dist = (point.x - x) * (point.x - x) + (point.y - y) * (point.y - y);
        if (dist <= bestDist) {
          bestDist = dist;
          best = point;
        }
      });
      return best ? { type: 'constellation', symbol: best.symbol } : null;
    }
    if (meta.type === 'waveform') {
      if (x < meta.plotX || x > meta.plotX + meta.plotW || y < meta.plotY - 12 || y > meta.plotY + meta.plotH + 4) return null;
      if (Array.isArray(meta.segments)) {
        const found = meta.segments.find((seg) => x >= seg.x1 && x <= seg.x2);
        if (found) return { type: 'waveform', symbol: found.symbol };
      }
      const symbol = clamp(Math.floor((x - meta.plotX) / meta.band) + 1, 1, meta.shown);
      return { type: 'waveform', symbol };
    }
    if (meta.type === 'spectrum') {
      if (x < meta.plotX || x > meta.plotX + meta.plotW || y < meta.plotY - 4 || y > meta.plotY + meta.plotH + 4) return null;
      const step = meta.freq[1] - meta.freq[0];
      if (!(step > 0)) return null;
      const freqValue = ((clamp(x, meta.plotX, meta.plotX + meta.plotW) - meta.plotX) / meta.plotW) * meta.fMax;
      const index = clamp(Math.round(freqValue / step), 0, meta.freq.length - 1);
      return { type: 'spectrum', index, freq: Number(meta.freq[index]), db: Number(meta.db[index]) };
    }
    if (meta.type === 'ber') {
      if (x < meta.plotX || x > meta.plotX + meta.plotW || y < meta.plotY - 4 || y > meta.plotY + meta.plotH + 4) return null;
      const raw = meta.snrMin + ((clamp(x, meta.plotX, meta.plotX + meta.plotW) - meta.plotX) / meta.plotW) * (meta.snrMax - meta.snrMin);
      const snr = clamp(Math.round(raw), Math.ceil(meta.snrMin), Math.floor(meta.snrMax));
      return { type: 'ber', snr };
    }
    return null;
  }

  window.PSKCharts = {
    drawConstellation,
    drawWaveform,
    drawSpectrum,
    drawBer,
    drawMiniConstellation,
    drawPlaceholder: placeholder,
    hitTest,
    colors: COLORS
  };
})();
