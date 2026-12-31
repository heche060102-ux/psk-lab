/* ==========================================================================
   PSK Lab · Hero 动态星座
   在 Canvas 上实时绘制旋转的 PSK 星座、带噪声抖动的样本粒子与轨道光点。
   自动响应尺寸变化、页面可见性，并尊重 prefers-reduced-motion。
   ========================================================================== */
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const FONT_MONO = '"Cascadia Code", "JetBrains Mono", Consolas, monospace';
  const FONT_SANS = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif';

  let canvas = null;
  let ctx = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;
  let initialized = false;
  let inView = true;
  let lastFrame = 0;
  let resizeObserver = null;
  let reduceMotion = false;

  const state = {
    name: 'QPSK',
    M: 4,
    k: 2,
    accent: '#c15428'
  };

  let idealPoints = [];
  let particles = [];

  const ORBIT_COLORS = ['#c15428', '#0d7f78', '#b3496e'];

  // ------------------------------------------------------------------------
  // 工具
  // ------------------------------------------------------------------------
  function rgba(hex, alpha) {
    const h = String(hex).replace('#', '');
    if (h.length !== 6) return hex;
    const num = parseInt(h, 16);
    return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
  }

  function clamp(value, lo, hi) {
    return Math.min(hi, Math.max(lo, value));
  }

  function rr(c, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + radius, y);
    c.arcTo(x + w, y, x + w, y + h, radius);
    c.arcTo(x + w, y + h, x, y + h, radius);
    c.arcTo(x, y + h, x, y, radius);
    c.arcTo(x, y, x + w, y, radius);
    c.closePath();
  }

  function pill(c, str, x, y, accent) {
    c.save();
    c.font = `700 9px ${FONT_MONO}`;
    const tw = c.measureText(str).width;
    const bw = tw + 9;
    const bh = 16;
    const left = clamp(x - bw / 2, 5, width - bw - 5);
    const top = clamp(y - bh / 2, 5, height - bh - 5);
    rr(c, left, top, bw, bh, 5.5);
    c.fillStyle = 'rgba(255,255,255,.93)';
    c.fill();
    c.strokeStyle = rgba(accent, 0.3);
    c.lineWidth = 1;
    c.stroke();
    c.fillStyle = accent;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(str, left + bw / 2, top + bh / 2 + 0.35);
    c.restore();
  }

  function seeded(n) {
    const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return v - Math.floor(v);
  }

  // ------------------------------------------------------------------------
  // 数据构建
  // ------------------------------------------------------------------------
  function rebuild() {
    idealPoints = [];
    particles = [];
    for (let m = 0; m < state.M; m += 1) {
      const angle = (TAU * m) / state.M;
      const gray = m ^ (m >> 1);
      const bits = gray.toString(2).padStart(state.k, '0');
      idealPoints.push({
        m,
        angle,
        cos: Math.cos(angle),
        sin: Math.sin(angle),
        bits
      });
      for (let j = 0; j < 8; j += 1) {
        particles.push({
          m,
          j,
          seed: seeded(m * 17 + j * 7.3 + state.M * 3.1 + 1)
        });
      }
    }
  }

  // ------------------------------------------------------------------------
  // 尺寸
  // ------------------------------------------------------------------------
  function resize() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (w < 20 || h < 20) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    width = w;
    height = h;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    draw(reduceMotion ? 0.65 : (lastFrame || performance.now() / 1000));
  }

  // ------------------------------------------------------------------------
  // 绘制
  // ------------------------------------------------------------------------
  function draw(t) {
    if (!ctx || width < 20 || height < 20) return;
    const c = ctx;
    const accent = state.accent || '#c15428';
    const cx = width / 2;
    const cy = height / 2;
    const R = Math.min(width, height) * (state.M === 2 ? 0.275 : 0.295);

    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, width, height);

    // ---------- 轨道装饰 ----------
    c.save();
    c.translate(cx, cy);

    // 主轨道
    c.beginPath();
    c.arc(0, 0, R, 0, TAU);
    c.strokeStyle = rgba(accent, 0.2);
    c.lineWidth = 1.2;
    c.stroke();

    // 内侧虚线轨道
    c.beginPath();
    c.arc(0, 0, R * 0.56, 0, TAU);
    c.strokeStyle = 'rgba(122, 126, 178, 0.16)';
    c.lineWidth = 1;
    c.setLineDash([2.5, 5]);
    c.stroke();
    c.setLineDash([]);

    // 缓慢旋转的彩色弧段
    for (let k = 0; k < 3; k += 1) {
      const start = t * 0.17 + (k * TAU) / 3;
      c.beginPath();
      c.arc(0, 0, R, start, start + 0.58);
      c.strokeStyle = rgba(ORBIT_COLORS[k], k === 0 ? 0.62 : 0.42);
      c.lineWidth = 2;
      c.lineCap = 'round';
      c.stroke();
    }

    // 扫描线（极淡的相位指针）
    const scan = -t * 0.28 + 0.45;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(Math.cos(scan) * R * 0.94, Math.sin(scan) * R * 0.94);
    c.strokeStyle = rgba(accent, 0.2);
    c.lineWidth = 1.2;
    c.stroke();

    // 内轨道上运行的三颗光点
    for (let k = 0; k < 3; k += 1) {
      const angle = t * 0.46 + (k * TAU) / 3 + 0.35;
      const r = R * 0.56;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      const color = ORBIT_COLORS[k];
      const grad = c.createRadialGradient(x, y, 0, x, y, 11);
      grad.addColorStop(0, rgba(color, 0.36));
      grad.addColorStop(1, rgba(color, 0));
      c.fillStyle = grad;
      c.beginPath();
      c.arc(x, y, 11, 0, TAU);
      c.fill();
      c.beginPath();
      c.arc(x, y, 2.6, 0, TAU);
      c.fillStyle = color;
      c.fill();
    }

    // 中心光点
    const centerGlow = c.createRadialGradient(0, 0, 0, 0, 0, 22);
    centerGlow.addColorStop(0, rgba(accent, 0.24));
    centerGlow.addColorStop(1, rgba(accent, 0));
    c.fillStyle = centerGlow;
    c.beginPath();
    c.arc(0, 0, 22, 0, TAU);
    c.fill();
    c.beginPath();
    c.arc(0, 0, 4, 0, TAU);
    c.fillStyle = '#fff';
    c.fill();
    c.strokeStyle = rgba(accent, 0.78);
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();

    // ---------- 辐条 ----------
    idealPoints.forEach((p) => {
      const x = cx + p.cos * R;
      const y = cy - p.sin * R;
      c.save();
      c.beginPath();
      c.moveTo(cx + p.cos * R * 0.18, cy - p.sin * R * 0.18);
      c.lineTo(cx + p.cos * R * 0.92, cy - p.sin * R * 0.92);
      c.strokeStyle = rgba(accent, 0.15);
      c.lineWidth = 1;
      c.setLineDash([2.5, 5]);
      c.stroke();
      c.restore();

      // 理想点位置的小十字参考
      c.strokeStyle = rgba(accent, 0.22);
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x - 9, y);
      c.lineTo(x + 9, y);
      c.moveTo(x, y - 9);
      c.lineTo(x, y + 9);
      c.stroke();
    });

    // ---------- 噪声粒子云 ----------
    particles.forEach((pt) => {
      const p = idealPoints[pt.m];
      if (!p) return;
      const px = cx + p.cos * R;
      const py = cy - p.sin * R;
      const s = pt.seed;
      const n = R * (0.045 + 0.085 * s);
      const phase = s * TAU + t * (0.36 + 0.34 * s);
      const radial = Math.cos(phase) * n + Math.sin(t * 0.9 + s * 11) * n * 0.24;
      const tangent = Math.sin(phase * 1.31 + s * 7) * n * 0.72;
      // 画布坐标系：径向 (cosθ, -sinθ)，切向 (-sinθ, -cosθ)
      const x = px + radial * p.cos - tangent * p.sin;
      const y = py - radial * p.sin - tangent * p.cos;
      const pink = pt.j === 2 || pt.j === 6;
      const radius = 1.25 + 1.75 * s;
      c.beginPath();
      c.arc(x, y, radius, 0, TAU);
      c.fillStyle = pink ? rgba('#b3496e', 0.4 + 0.18 * s) : rgba(accent, 0.26 + 0.22 * s);
      c.fill();
    });

    // ---------- 理想星座点 ----------
    idealPoints.forEach((p) => {
      const x = cx + p.cos * R;
      const y = cy - p.sin * R;

      const glow = c.createRadialGradient(x, y, 0, x, y, 21);
      glow.addColorStop(0, rgba(accent, 0.26));
      glow.addColorStop(0.55, rgba(accent, 0.1));
      glow.addColorStop(1, rgba(accent, 0));
      c.fillStyle = glow;
      c.beginPath();
      c.arc(x, y, 21, 0, TAU);
      c.fill();

      c.beginPath();
      c.arc(x, y, 10, 0, TAU);
      c.fillStyle = rgba(accent, 0.12);
      c.fill();

      c.beginPath();
      c.arc(x, y, 6.2, 0, TAU);
      c.fillStyle = '#ffffff';
      c.fill();
      c.strokeStyle = accent;
      c.lineWidth = 2.4;
      c.stroke();

      c.beginPath();
      c.arc(x, y, 1.7, 0, TAU);
      c.fillStyle = accent;
      c.fill();
    });

    // ---------- 比特标签 ----------
    idealPoints.forEach((p) => {
      let lx;
      let ly;
      if (state.M === 2) {
        // BPSK 的两个点位于水平轴上：标签放在下方，避开右侧浮动卡片
        lx = cx + p.cos * R;
        ly = cy - p.sin * R + 23;
      } else {
        const offset = R + (state.M >= 8 ? 19 : 21);
        lx = cx + p.cos * offset;
        ly = cy - p.sin * offset;
      }
      pill(c, p.bits, lx, ly, accent);
    });
  }

  // ------------------------------------------------------------------------
  // 动画循环
  // ------------------------------------------------------------------------
  function frame(now) {
    rafId = null;
    if (!inView || document.hidden) return;
    lastFrame = now / 1000;
    draw(lastFrame);
    rafId = window.requestAnimationFrame(frame);
  }

  function ensureLoop() {
    if (reduceMotion || rafId !== null || !inView || document.hidden) return;
    rafId = window.requestAnimationFrame(frame);
  }

  function stopLoop() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  // ------------------------------------------------------------------------
  // 初始化与对外接口
  // ------------------------------------------------------------------------
  function init() {
    if (initialized) return;
    canvas = document.getElementById('heroConstellation');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    if (!ctx) return;
    initialized = true;
    reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rebuild();
    resize();

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => resize());
      resizeObserver.observe(canvas);
    }
    window.addEventListener('resize', resize, { passive: true });

    if (typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          inView = entry.isIntersecting;
        });
        if (inView) {
          ensureLoop();
        } else {
          stopLoop();
        }
      }, { threshold: 0.02 });
      observer.observe(canvas);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopLoop();
      } else {
        if (reduceMotion) draw(0.65); else ensureLoop();
      }
    });

    draw(0.65);
    ensureLoop();
  }

  function setState(next) {
    if (!next) return;
    const previous = `${state.name}`;
    if (typeof next.name === 'string') state.name = next.name;
    if (typeof next.M === 'number' && next.M >= 2) state.M = next.M;
    if (typeof next.k === 'number' && next.k >= 1) state.k = next.k;
    if (typeof next.accent === 'string') state.accent = next.accent;
    if (previous !== state.name || !idealPoints.length) rebuild();
    if (!ctx) return;
    if (reduceMotion) {
      draw(0.65);
    } else {
      lastFrame = performance.now() / 1000;
      draw(lastFrame);
      ensureLoop();
    }
  }

  window.PSKHero = { init, setState };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
