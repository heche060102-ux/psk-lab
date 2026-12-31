/* ==========================================================================
   PSK Lab · 前端交互
   - 参数校验与实时质量提示
   - 调用 Flask /api/simulate 并渲染 KPI、图表、判决表
   - 图鉴、实验记录抽屉、源码模态框、实验报告导出
   ========================================================================== */
(function () {
  'use strict';

  // 在样式生效前标记 JS 可用，配合 CSS 的 reveal 入场动画。
  // 若脚本加载失败，.reveal 不会被隐藏，页面内容仍可阅读。
  document.documentElement.classList.add('js');

  // ------------------------------------------------------------------------
  // 启动配置
  // ------------------------------------------------------------------------
  const bootstrapEl = document.getElementById('bootstrap');
  let meta = null;
  try {
    meta = bootstrapEl ? JSON.parse(bootstrapEl.textContent) : null;
  } catch (error) {
    console.error('无法解析启动配置：', error);
  }
  if (!meta || !meta.schemes || !meta.defaults || !meta.limits) {
    const fallbackToast = document.getElementById('toast');
    if (fallbackToast) {
      fallbackToast.textContent = '页面配置加载失败，请刷新后重试。';
      fallbackToast.classList.add('is-error', 'is-visible');
    }
    return;
  }

  const schemes = meta.schemes;
  const defaults = meta.defaults;
  const limits = meta.limits;
  const schemeOrder = ['BPSK', 'QPSK', '8PSK'];

  // ------------------------------------------------------------------------
  // 常量
  // ------------------------------------------------------------------------
  const HISTORY_KEY = 'psk-lab:history:v1';
  const MAX_HISTORY = 12;
  const MAX_BITS = Number(limits.max_bits) || 96;
  const NAV_LABELS = {
    overview: '总览',
    workbench: '仿真实验台',
    constellation: '星座图鉴',
    theory: '原理课堂'
  };
  const BADGES = { BPSK: '最稳健', QPSK: '最均衡', '8PSK': '最高谱效' };
  const PRESETS = {
    clear: { modulation: 'QPSK', snr: 14, carrier: 4 },
    edge: { modulation: '8PSK', snr: 6, carrier: 4 },
    deep: { modulation: 'BPSK', snr: 0, carrier: 2 }
  };
  const QUALITY = {
    poor: {
      label: '噪声主导',
      hero: '噪声主导',
      hint: '噪声很强：星座点大幅扩散，样本频繁越过判决边界，误码将明显增加。'
    },
    fair: {
      label: '临界可用',
      hero: '临界可用',
      hint: '噪声偏高：一些样本落到相邻判决区域，误码开始出现。'
    },
    good: {
      label: '良好',
      hero: '噪声适中',
      hint: '噪声适中：星座点开始扩散，但判决边界仍然清晰。'
    },
    excellent: {
      label: '优秀',
      hero: '清晰稳定',
      hint: '信号清晰：样本紧密聚集在理想点附近，几乎不会误判。'
    }
  };
  const QUALITY_THRESHOLDS = {
    BPSK: [0, 6, 12],
    QPSK: [2, 8, 14],
    '8PSK': [6, 12, 18]
  };
  const SUPERSCRIPTS = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };
  const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  const REPORT_CSS = [
    '*{box-sizing:border-box}',
    'body{margin:0;background:#f4f5fb;color:#1f2a27;font-family:"Microsoft YaHei","PingFang SC",Arial,sans-serif;line-height:1.65;font-size:14px}',
    '.page{max-width:1000px;margin:0 auto;padding:44px 32px 64px}',
    '.eyebrow{font:700 11px Consolas,monospace;letter-spacing:.16em;color:#c15428}',
    '.head h1{margin:8px 0 6px;font-size:32px;line-height:1.25;letter-spacing:-.03em}',
    '.head p{margin:0;color:#666b87;font-size:12.5px}',
    '.meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}',
    '.meta span{padding:4px 10px;border-radius:999px;background:#f9e8dd;color:#c15428;font:600 11px Consolas,monospace}',
    '.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:22px 0}',
    '.kpi{padding:16px;border:1px solid #e5dfd2;border-radius:16px;background:#fff}',
    '.kpi small{display:block;color:#747893;font-size:10.5px}',
    '.kpi strong{display:block;margin-top:4px;font:700 23px Consolas,monospace;color:#1f2a27}',
    '.kpi span{display:block;margin-top:2px;color:#747893;font-size:10px}',
    '.section{margin-top:24px;padding:20px;border:1px solid #e5dfd2;border-radius:18px;background:#fff}',
    '.section h2{margin:0 0 12px;font-size:17px}',
    '.params{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 28px;margin:0}',
    '.params div{display:flex;justify-content:space-between;gap:16px;padding:7px 0;border-bottom:1px solid #eff0f7}',
    '.params dt{color:#747893}.params dd{margin:0;font:600 12px Consolas,monospace;text-align:right;overflow-wrap:anywhere}',
    '.charts{display:grid;grid-template-columns:1fr 1fr;gap:14px}',
    '.chart{padding:12px;border:1px solid #eee4d6;border-radius:14px;background:#fbfbff}',
    '.chart h3{margin:0 0 7px;font-size:12.5px}',
    '.chart img{display:block;width:100%;height:auto;border-radius:8px;background:#fff}',
    '.chart p{margin:7px 0 0;color:#747893;font-size:10.5px}',
    '.table-wrap{overflow-x:auto}',
    'table{width:100%;border-collapse:collapse;font-size:11.5px}',
    'th,td{padding:7px 8px;border-bottom:1px solid #eee6d8;text-align:left;white-space:nowrap}',
    'th{color:#747893;font-size:10px;font-weight:600}',
    'tr.row-error{background:#fdf0ea}',
    'td.ok{color:#0b8f83;font-weight:700}td.bad{color:#d64560;font-weight:700}td.mono{font-family:Consolas,monospace}',
    '.note{margin:14px 0 0;color:#666b87;font-size:11.5px}',
    '.foot{margin-top:24px;color:#8a8da4;font-size:10.5px;text-align:center}',
    '@media(max-width:760px){.page{padding:24px 14px 40px}.kpis{grid-template-columns:1fr 1fr}.charts{grid-template-columns:1fr}.params{grid-template-columns:1fr}}',
    '@media print{body{background:#fff}.page{padding:0}.section,.kpi{break-inside:avoid}}'
  ].join('\n');

  // ------------------------------------------------------------------------
  // DOM
  // ------------------------------------------------------------------------
  const byId = (id) => document.getElementById(id);
  const dom = {
    sidebar: byId('sidebar'),
    mobileMenu: byId('mobileMenu'),
    crumbCurrent: byId('crumbCurrent'),
    sidebarBackdrop: byId('sidebarBackdrop'),
    metaEbN0: byId('metaEbN0'),
    modSelector: byId('modSelector'),
    schemeSummary: byId('schemeSummary'),
    randomBits: byId('randomBits'),
    bitsInput: byId('bitsInput'),
    bitCount: byId('bitCount'),
    bitsError: byId('bitsError'),
    snrRange: byId('snrRange'),
    snrValue: byId('snrValue'),
    qualityLabel: byId('qualityLabel'),
    qualityFill: byId('qualityFill'),
    qualityHint: byId('qualityHint'),
    carrierRange: byId('carrierRange'),
    carrierValue: byId('carrierValue'),
    carrierHint: byId('carrierHint'),
    runSim: byId('runSim'),
    runLabel: byId('runLabel'),
    liveBadge: byId('liveBadge'),
    liveBadgeText: byId('liveBadgeText'),
    togglePlayback: byId('togglePlayback'),
    playbackLabel: byId('playbackLabel'),
    resetSim: byId('resetSim'),
    results: byId('results'),
    resultsLoading: byId('resultsLoading'),
    resultsInner: byId('resultsInner'),
    chainStatus: byId('chainStatus'),
    signalChain: byId('signalChain'),
    kpiBer: byId('kpiBer'),
    kpiBerNote: byId('kpiBerNote'),
    kpiSer: byId('kpiSer'),
    kpiSerNote: byId('kpiSerNote'),
    kpiTheory: byId('kpiTheory'),
    kpiTheoryNote: byId('kpiTheoryNote'),
    kpiErrors: byId('kpiErrors'),
    kpiErrorsNote: byId('kpiErrorsNote'),
    constellationCanvas: byId('constellationCanvas'),
    constellationFoot: byId('constellationFoot'),
    waveformCanvas: byId('waveformCanvas'),
    waveformFoot: byId('waveformFoot'),
    scopeCard: byId('chart-wave'),
    scopeReadout: byId('scopeReadout'),
    scopeReadoutText: byId('scopeReadoutText'),
    spectrumCanvas: byId('spectrumCanvas'),
    spectrumFoot: byId('spectrumFoot'),
    berCanvas: byId('berCanvas'),
    tableNote: byId('tableNote'),
    symbolTableBody: byId('symbolTableBody'),
    bitsOut: byId('bitsOut'),
    copyBits: byId('copyBits'),
    galleryGrid: byId('galleryGrid'),
    openHistory: byId('openHistory'),
    historyCount: byId('historyCount'),
    sideHistory: byId('sideHistory'),
    sideHistoryCount: byId('sideHistoryCount'),
    exportReport: byId('exportReport'),
    openSourceTop: byId('openSourceTop'),
    openSourceSide: byId('openSourceSide'),
    toast: byId('toast'),
    simStatus: byId('simStatus'),
    historyDrawer: byId('historyDrawer'),
    closeHistory: byId('closeHistory'),
    drawerBackdrop: byId('drawerBackdrop'),
    historyList: byId('historyList'),
    clearHistory: byId('clearHistory'),
    sourceModal: byId('sourceModal'),
    sourceTitle: byId('sourceTitle'),
    closeSource: byId('closeSource'),
    sourceTabs: byId('sourceTabs'),
    sourcePath: byId('sourcePath'),
    sourceLabel: byId('sourceLabel'),
    sourceCode: byId('sourceCode'),
    copySource: byId('copySource'),
    heroQuality: byId('heroQuality'),
    probePanel: byId('probePanel'),
    probeContent: byId('probeContent'),
    probeClear: byId('probeClear')
  };
  dom.modOptions = Array.prototype.slice.call(document.querySelectorAll('.mod-option'));
  dom.presetButtons = Array.prototype.slice.call(document.querySelectorAll('[data-preset]'));
  dom.chainSteps = Array.prototype.slice.call(document.querySelectorAll('#signalChain .chain-step'));
  dom.qualityBox = dom.qualityLabel ? dom.qualityLabel.closest('.quality-box') : null;
  dom.heroMode = document.querySelector('.float-chip.chip-top b');
  dom.heroRate = document.querySelector('.float-chip.chip-mid b');
  dom.sourceModalPanel = dom.sourceModal ? dom.sourceModal.querySelector('.source-modal') : null;
  dom.reveals = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
  dom.kpiCards = Array.prototype.slice.call(document.querySelectorAll('.kpi-card[data-chart-target]'));
  dom.resultPanels = ['chart-constellation', 'chart-wave', 'chart-spectrum', 'chart-ber', 'symbolTableCard']
    .map((id) => byId(id))
    .filter(Boolean);

  // ------------------------------------------------------------------------
  // 状态
  // ------------------------------------------------------------------------
  const state = {
    mode: schemes[defaults.modulation] ? defaults.modulation : schemeOrder[0],
    snr: Number(defaults.snr_db),
    carrier: Number(defaults.carrier_ratio),
    lastResult: null,
    busy: false,
    requestSeq: 0,
    history: readHistory(),
    sidebarOpen: false,
    drawerOpen: false,
    modalOpen: false,
    drawerReturnFocus: null,
    modalReturnFocus: null,
    sourceFiles: [],
    sourceListLoaded: false,
    sourceKey: null,
    sourceCache: Object.create(null),
    sourceRequestSeq: 0,
    toastTimer: null,
    chainTimer: null,
    redrawTimer: null,
    chartFrame: null,
    chartProgress: 1,
    motionTime: 0,
    playing: false,
    lastChartTick: null,
    lastFullDraw: 0,
    autoRunTimer: null,
    autoQueued: false,
    motionStarted: false,
    probeFrame: null,
    pinnedProbe: null,
    transientProbe: null,
    queuedProbe: null,
    linkFlashTimer: null
  };

  // ------------------------------------------------------------------------
  // 通用工具
  // ------------------------------------------------------------------------
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
  }

  function clamp(value, lo, hi) {
    return Math.min(hi, Math.max(lo, value));
  }

  function formatBer(value) {
    const v = Number(value);
    if (!Number.isFinite(v) || v < 0) return '—';
    if (v === 0) return '0';
    if (v >= 0.01) {
      return v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    }
    const parts = v.toExponential(2).split('e');
    const exponent = String(parseInt(parts[1], 10));
    const superscriptExponent = exponent.replace('-', '⁻').replace(/\d/g, (digit) => SUPERSCRIPTS[digit]);
    return `${parts[0]}×10${superscriptExponent}`;
  }

  function formatPercent(value) {
    const v = Number(value);
    if (!Number.isFinite(v)) return '—';
    if (v === 0) return '0%';
    const pct = v * 100;
    if (pct < 0.01) return '<0.01%';
    return `${pct.toFixed(2)}%`;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatRecordTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatFileStamp(date) {
    return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}`;
  }

  function friendlyError(error) {
    if (error instanceof TypeError) return '无法连接仿真服务，请确认 Flask 服务正在运行。';
    if (error && typeof error.message === 'string' && error.message) {
      return error.message.length > 180 ? `${error.message.slice(0, 180)}…` : error.message;
    }
    return '请求失败，请稍后重试。';
  }

  async function fetchJson(url, options) {
    const response = await fetch(url, options || {});
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    if (!response.ok) {
      const message = data && (data.error || data.message);
      throw new Error(message || `请求失败（HTTP ${response.status}）`);
    }
    if (data === null) throw new Error('服务返回了无法解析的数据。');
    return data;
  }

  function showToast(message, type) {
    if (!dom.toast) return;
    window.clearTimeout(state.toastTimer);
    dom.toast.textContent = String(message || '');
    dom.toast.classList.remove('is-error', 'is-success', 'is-visible');
    if (type === 'is-error' || type === 'is-success') dom.toast.classList.add(type);
    // 重新触发过渡
    void dom.toast.offsetWidth;
    dom.toast.classList.add('is-visible');
    state.toastTimer = window.setTimeout(() => {
      dom.toast.classList.remove('is-visible');
    }, 3000);
  }

  function fallbackCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.left = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (error) {
      ok = false;
    }
    area.remove();
    return ok;
  }

  async function copyText(text, successMessage) {
    if (text === undefined || text === null || text === '') {
      showToast('没有可复制的内容。', 'is-error');
      return false;
    }
    const value = String(text);
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch (error) {
      ok = false;
    }
    if (!ok) ok = fallbackCopy(value);
    if (ok) showToast(successMessage || '已复制到剪贴板。', 'is-success');
    else showToast('复制失败，请手动选择文本复制。', 'is-error');
    return ok;
  }

  function downloadFile(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // ------------------------------------------------------------------------
  // 本地历史记录存取
  // ------------------------------------------------------------------------
  function isHistoryRecord(record) {
    return Boolean(
      record &&
      typeof record === 'object' &&
      schemes[record.modulation] &&
      typeof record.bits === 'string' &&
      /^[01]{1,96}$/.test(record.bits)
    );
  }

  function readHistory() {
    try {
      const raw = window.localStorage.getItem(HISTORY_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(isHistoryRecord).slice(0, MAX_HISTORY);
    } catch (error) {
      return [];
    }
  }

  function persistHistory() {
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
      return true;
    } catch (error) {
      return false;
    }
  }

  function makeId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
    } catch (error) {
      // 忽略，使用时间戳回退
    }
    return `h-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  // ------------------------------------------------------------------------
  // 参数 UI 同步
  // ------------------------------------------------------------------------
  function updateRangeFill(range) {
    const min = parseFloat(range.min);
    const max = parseFloat(range.max);
    const value = parseFloat(range.value);
    const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    range.style.setProperty('--pct', `${clamp(pct, 0, 100).toFixed(2)}%`);
  }

  function clearBitsError() {
    dom.bitsError.hidden = true;
    dom.bitsError.textContent = '';
    dom.bitsInput.classList.remove('is-invalid');
    dom.bitsInput.removeAttribute('aria-invalid');
  }

  function updateBitsUI(showErrors) {
    const raw = dom.bitsInput.value;
    const clean = raw.replace(/\s+/g, '');
    dom.bitCount.textContent = `${clean.length} bits`;

    let error = '';
    if (!clean) error = '请输入至少 1 个比特。';
    else if (/[^01]/.test(clean)) error = '比特流只能包含 0 和 1，请移除其他字符。';
    else if (clean.length > MAX_BITS) error = `比特流最长为 ${MAX_BITS} 位，当前为 ${clean.length} 位。`;

    if (error) {
      if (showErrors) {
        dom.bitsError.textContent = error;
        dom.bitsError.hidden = false;
        dom.bitsInput.classList.add('is-invalid');
        dom.bitsInput.setAttribute('aria-invalid', 'true');
      }
      return { ok: false, clean, error };
    }
    clearBitsError();
    return { ok: true, bits: clean, error: '' };
  }

  function updateMetaEbN0() {
    const scheme = schemes[state.mode] || schemes.QPSK;
    const snr = Number.isFinite(state.snr) ? state.snr : Number(defaults.snr_db);
    const ebn0 = snr - 10 * Math.log10(scheme.bits_per_symbol);
    dom.metaEbN0.innerHTML = `Es/N<sub>0</sub> ${snr.toFixed(1)} dB → Eb/N<sub>0</sub> ${ebn0.toFixed(2)} dB`;
  }

  function updateQuality() {
    const thresholds = QUALITY_THRESHOLDS[state.mode] || QUALITY_THRESHOLDS.QPSK;
    let level = 'poor';
    if (state.snr >= thresholds[2]) level = 'excellent';
    else if (state.snr >= thresholds[1]) level = 'good';
    else if (state.snr >= thresholds[0]) level = 'fair';
    const info = QUALITY[level];

    if (dom.qualityBox) dom.qualityBox.dataset.level = level;
    dom.qualityLabel.textContent = info.label;
    dom.qualityHint.textContent = info.hint;
    dom.heroQuality.textContent = info.hero;

    const min = Number(limits.snr_min_db);
    const max = Number(limits.snr_max_db);
    const pct = max > min ? ((state.snr - min) / (max - min)) * 100 : 0;
    dom.qualityFill.style.width = `${clamp(pct, 4, 100).toFixed(1)}%`;
    dom.snrRange.setAttribute('aria-valuetext', `${state.snr.toFixed(1)} dB，信号质量：${info.label}`);
  }

  function syncControlsUI() {
    state.snr = parseFloat(dom.snrRange.value);
    state.carrier = parseInt(dom.carrierRange.value, 10);
    dom.snrValue.textContent = `${state.snr.toFixed(1)} dB`;
    dom.carrierValue.textContent = `${state.carrier} ×`;
    updateRangeFill(dom.snrRange);
    updateRangeFill(dom.carrierRange);
    updateBitsUI(true);
    updateQuality();
    updateMetaEbN0();
  }

  function selectModulation(mode) {
    const next = schemes[mode];
    if (!next) return;
    state.mode = next.name;

    dom.modOptions.forEach((btn) => {
      const active = btn.dataset.modulation === state.mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });

    dom.schemeSummary.textContent = `${next.full_name}：每个符号携带 ${next.bits_per_symbol} bit，${next.tagline}。`;
    if (dom.heroMode) dom.heroMode.textContent = next.name;
    if (dom.heroRate) dom.heroRate.textContent = `${next.bits_per_symbol} bit / 符号`;

    if (window.PSKHero && typeof window.PSKHero.setState === 'function') {
      try {
        window.PSKHero.setState({ name: next.name, M: next.M, k: next.bits_per_symbol, accent: next.accent });
      } catch (error) {
        console.error('更新动态星座失败：', error);
      }
    }

    updateMetaEbN0();
    updateQuality();
  }

  function applyControls(modulation, snr, carrier, bits) {
    if (schemes[modulation]) selectModulation(modulation);

    const snrNumber = Number(snr);
    if (Number.isFinite(snrNumber)) {
      const snapped = Math.round(snrNumber / 0.5) * 0.5;
      dom.snrRange.value = String(clamp(snapped, Number(limits.snr_min_db), Number(limits.snr_max_db)));
    }
    const carrierNumber = Number(carrier);
    if (Number.isFinite(carrierNumber)) {
      dom.carrierRange.value = String(clamp(Math.round(carrierNumber), Number(limits.carrier_min), Number(limits.carrier_max)));
    }
    if (typeof bits === 'string') dom.bitsInput.value = bits;
    syncControlsUI();
  }

  function generateRandomBits(length) {
    const count = length || 24;
    const bytes = new Uint8Array(count);
    let values;
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
      values = bytes;
    } else {
      values = Array.from({ length: count }, () => Math.floor(Math.random() * 256));
    }
    let out = '';
    for (let i = 0; i < count; i += 1) out += (values[i] & 1).toString();
    return out;
  }

  function setFormBusy(busy) {
    // 实时模式不再锁住控件：请求期间仍可继续拖动滑块或改比特，
    // 最新的一组参数会在当前请求返回后立即接着仿真。
    if (dom.runSim) dom.runSim.classList.toggle('is-loading', busy);
    if (dom.results) dom.results.dataset.updating = busy ? 'true' : 'false';
  }

  function readFormPayload() {
    const bitsResult = updateBitsUI(true);
    if (!bitsResult.ok) return null;

    const snr = clamp(parseFloat(dom.snrRange.value), Number(limits.snr_min_db), Number(limits.snr_max_db));
    const carrier = clamp(Math.round(parseFloat(dom.carrierRange.value)), Number(limits.carrier_min), Number(limits.carrier_max));
    if (!Number.isFinite(snr) || !Number.isFinite(carrier)) return null;
    if (!schemes[state.mode]) return null;

    return {
      modulation: state.mode,
      bits: bitsResult.bits,
      snr_db: snr,
      carrier_ratio: carrier
    };
  }

  // ------------------------------------------------------------------------
  // 渲染图鉴
  // ------------------------------------------------------------------------
  function drawGalleryCharts() {
    if (!window.PSKCharts || typeof window.PSKCharts.drawMiniConstellation !== 'function') return;
    schemeOrder.forEach((name) => {
      const scheme = schemes[name];
      const canvas = document.getElementById(`galleryCanvas-${name}`);
      if (!scheme || !canvas) return;
      try {
        window.PSKCharts.drawMiniConstellation(canvas, scheme);
      } catch (error) {
        console.error(`绘制 ${name} 图鉴星座失败：`, error);
      }
    });
  }

  function renderGallery() {
    if (!dom.galleryGrid) return;
    const html = schemeOrder.map((name) => {
      const s = schemes[name];
      if (!s) return '';
      const stats = [
        ['每符号比特', `${s.bits_per_symbol}<span> bit</span>`],
        ['谱效率', `${s.spectral_efficiency}<span> bit/s/Hz</span>`],
        ['最小距离', `${Number(s.min_distance).toFixed(3)}`],
        ['相位间隔', `${s.phase_spacing_deg}<span>°</span>`]
      ].map(([label, value]) => `<div><small>${escapeHtml(label)}</small><strong>${escapeHtml(value).replace('&lt;span&gt;', '<span>').replace('&lt;/span&gt;', '</span>')}</strong></div>`).join('');
      // 上面的值由本地静态元数据构造，仅 <span> 需要保留；其余仍经过转义。
      const tags = (s.use_cases || []).map((tag) => `<span>${escapeHtml(tag)}</span>`).join('');
      return `
        <article class="gallery-card" style="--accent:${escapeHtml(s.accent)};--accent-soft:${escapeHtml(s.accent_soft)}">
          <div class="gallery-top">
            <div class="gallery-title">
              <span class="gallery-chip">M = ${escapeHtml(s.M)}</span>
              <h3>${escapeHtml(s.name)}</h3>
              <p>${escapeHtml(s.full_name)}</p>
            </div>
            <span class="gallery-badge">${escapeHtml(BADGES[name] || '')}</span>
          </div>
          <div class="gallery-canvas-wrap">
            <canvas id="galleryCanvas-${escapeHtml(s.name)}" role="img" aria-label="${escapeHtml(s.name)} 星座图：${escapeHtml(s.phase_spacing_deg)}° 相位间隔"></canvas>
          </div>
          <div class="gallery-stats">${stats}</div>
          <p class="gallery-desc">${escapeHtml(s.summary)}</p>
          <div class="gallery-tags">${tags}</div>
          <button class="gallery-try" type="button" data-try="${escapeHtml(s.name)}">
            在实验台中使用 ${escapeHtml(s.name)}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
          </button>
        </article>`;
    }).join('');
    dom.galleryGrid.innerHTML = html;
    window.requestAnimationFrame(drawGalleryCharts);
  }

  // ------------------------------------------------------------------------
  // 仿真结果渲染
  // ------------------------------------------------------------------------
  const BER_SERIES_COLORS = { BPSK: '#c15428', QPSK: '#0d7f78', '8PSK': '#b3496e' };
  const PROBE_SOURCES = {
    constellation: '星座图',
    waveform: '时域波形',
    table: '判决表',
    spectrum: '发送信号频谱',
    ber: '误比特率曲线'
  };

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // ---- 实时示波器：入场展开后，图表会一直循环流动 -------------------------
  // LIVE_SPEED / LIVE_WINDOW 与 charts.js 的常量保持一致。
  const LIVE_SPEED = 1.1;
  const LIVE_WINDOW = 6;

  function stopChartLoop() {
    if (state.chartFrame !== null) {
      window.cancelAnimationFrame(state.chartFrame);
      state.chartFrame = null;
    }
    state.lastChartTick = null;
  }

  function updateMotionUI(speedOnly) {
    const running = Boolean(state.playing && state.lastResult);
    if (dom.liveBadge) {
      dom.liveBadge.dataset.state = running ? (state.chartProgress < 1 ? 'starting' : 'live') : (state.lastResult ? 'paused' : 'idle');
    }
    if (dom.liveBadgeText) {
      if (running) dom.liveBadgeText.textContent = state.chartProgress < 1 ? '启动中' : '运行中';
      else if (prefersReducedMotion() && !state.motionStarted) dom.liveBadgeText.textContent = '静态模式';
      else if (state.lastResult) dom.liveBadgeText.textContent = '已暂停';
      else dom.liveBadgeText.textContent = '已暂停';
    }
    if (speedOnly) return;
    if (dom.togglePlayback) {
      dom.togglePlayback.setAttribute('aria-pressed', state.playing ? 'true' : 'false');
      dom.togglePlayback.classList.toggle('is-playing', state.playing);
      dom.togglePlayback.setAttribute('aria-label', state.playing ? '暂停实时演示' : '继续实时演示');
    }
    if (dom.playbackLabel) dom.playbackLabel.textContent = state.playing ? '暂停' : '继续';
    if (dom.results) {
      dom.results.dataset.chartMotion = running ? (state.chartProgress < 1 ? 'running' : 'live') : (state.lastResult ? 'paused' : 'done');
    }
    const scopePaused = !running && Boolean(state.lastResult);
    if (dom.scopeCard) dom.scopeCard.classList.toggle('is-paused', scopePaused);
    if (dom.scopeReadout) dom.scopeReadout.classList.toggle('is-paused', scopePaused);
    if (dom.scopeReadoutText && state.lastResult) {
      const scopeResult = state.lastResult;
      const scopeParams = scopeResult.params;
      dom.scopeReadoutText.textContent = `${scopeResult.scheme.name} · Es/N₀ ${Number(scopeParams.snr_db).toFixed(1)} dB · fc/Rs ${scopeParams.carrier_ratio} × · ${scopeResult.counts.symbols} 符号`;
    }
  }

  function finishChartAnimation() {
    state.chartProgress = 1;
    updateMotionUI();
    if (state.playing && state.lastResult) ensureChartLoop();
  }

  function activeProbe() {
    return state.transientProbe || state.pinnedProbe;
  }

  function liveSymbolAt(result, time) {
    const live = result && result.live_wave;
    if (!live || !Array.isArray(live.tx) || !Array.isArray(live.symbols)) return null;
    const sps = Number(live.samples_per_symbol) || Number(result.params.sample_rate_per_symbol) || 64;
    const total = Math.min(16, live.symbols.length, Math.floor(live.tx.length / sps));
    if (total < 1 || sps < 1) return null;
    const windowSymbols = Math.min(LIVE_WINDOW, total);
    const cycleSamples = total * sps;
    const scroll = ((Math.floor(time * LIVE_SPEED * sps) % cycleSamples) + cycleSamples) % cycleSamples;
    // 取窗口中心所在的符号，作为当前正在发光的活动符号。
    return Math.floor(((scroll + Math.floor((windowSymbols * sps) / 2)) % cycleSamples) / sps) + 1;
  }

  function currentChartView() {
    const probe = activeProbe();
    const symbol = probe && probe.type === 'symbol' ? probe.symbol : null;
    const live = state.lastResult && state.lastResult.live_wave;
    const motionActive = Boolean(live && state.chartProgress >= 1 && typeof state.motionTime === 'number');
    return {
      progress: state.chartProgress,
      symbol,
      pinned: Boolean(symbol && sameProbe(probe, state.pinnedProbe)),
      spectrum: probe && probe.type === 'spectrum' ? { index: probe.index } : null,
      ber: probe && probe.type === 'ber' ? { snr: probe.snr } : null,
      motion: motionActive ? {
        active: true,
        time: state.motionTime,
        liveSymbol: liveSymbolAt(state.lastResult, state.motionTime)
      } : null
    };
  }

  function cleanChartView() {
    return { progress: 1, symbol: null, pinned: false, spectrum: null, ber: null, motion: null };
  }

  function drawLiveCharts(result) {
    if (!result || !window.PSKCharts) return;
    const view = currentChartView();
    const live = result.live_wave;
    try {
      if (dom.waveformCanvas && live && live.tx && live.tx.length >= 2) {
        window.PSKCharts.drawWaveform(dom.waveformCanvas, result, view);
      }
      // 频谱扫描与 BER 实测点呼吸是轻量的局部动效，按 60fps 更新；
      // 星座图/波形在整帧和局部帧之间交替，保证滚动和读图连贯。
      if (dom.spectrumCanvas) window.PSKCharts.drawSpectrum(dom.spectrumCanvas, result, view);
      if (dom.berCanvas) window.PSKCharts.drawBer(dom.berCanvas, result, view);
    } catch (error) {
      console.error('实时图表重绘失败：', error);
    }
  }

  function tickChartLoop(now) {
    state.chartFrame = null;
    const result = state.lastResult;
    if (!result || !state.playing || !window.PSKCharts) return;
    if (state.lastChartTick === null) state.lastChartTick = now;
    const elapsed = clamp((now - state.lastChartTick) / 1000, 0, 0.08);
    state.lastChartTick = now;

    const wasExpanding = state.chartProgress < 1;
    if (wasExpanding) {
      state.chartProgress = Math.min(1, state.chartProgress + elapsed / 1.35);
      state.motionTime = 0;
    }
    if (state.chartProgress >= 1) state.motionTime += elapsed;

    const fullFrame = state.chartProgress < 1 || !state.lastFullDraw || (now - state.lastFullDraw) >= 90;
    if (fullFrame) {
      drawResultCharts(result);
      state.lastFullDraw = now;
    } else {
      drawLiveCharts(result);
    }
    if (wasExpanding && state.chartProgress >= 1) updateMotionUI();
    if (state.playing) state.chartFrame = window.requestAnimationFrame(tickChartLoop);
  }

  function ensureChartLoop() {
    if (state.chartFrame !== null || !state.lastResult || !state.playing || !window.PSKCharts) return;
    if (typeof window.requestAnimationFrame !== 'function') return;
    state.lastChartTick = null;
    state.chartFrame = window.requestAnimationFrame(tickChartLoop);
  }

  function startChartAnimation(result) {
    stopChartLoop();
    if (!window.PSKCharts) return;
    state.motionTime = 0;
    state.lastFullDraw = 0;
    state.lastChartTick = null;
    state.chartProgress = state.playing ? 0 : 1;
    drawResultCharts(result);
    updateMotionUI();
    if (state.playing) ensureChartLoop();
  }

  function setPlaying(next) {
    const want = Boolean(next);
    if (want === state.playing) {
      updateMotionUI();
      return;
    }
    state.playing = want;
    if (want) {
      state.motionStarted = true;
      ensureChartLoop();
    } else {
      stopChartLoop();
    }
    updateMotionUI();
    if (state.lastResult && window.PSKCharts) drawResultCharts(state.lastResult);
  }

  function togglePlayback() {
    if (!state.lastResult) {
      state.playing = true;
      state.motionStarted = true;
      updateMotionUI();
      scheduleLiveRun(0);
      return;
    }
    setPlaying(!state.playing);
  }

  function resetSimulation() {
    window.clearTimeout(state.autoRunTimer);
    state.autoRunTimer = null;
    applyControls(defaults.modulation, defaults.snr_db, defaults.carrier_ratio, defaults.bits);
    state.motionStarted = true;
    state.playing = true;
    stopChartLoop();
    state.motionTime = 0;
    updateMotionUI();
    scheduleLiveRun(0);
    showToast('已恢复默认参数，并开始实时演示。', 'is-success');
  }

  function paintResultCharts(result) {
    if (!result) return;
    drawResultCharts(result, currentChartView());
  }

  // ---- 联动探针：悬停读数值、点击固定读数 --------------------------------
  function sameProbe(a, b) {
    if (!a || !b) return a === b;
    if (a.type !== b.type) return false;
    if (a.type === 'symbol') return a.symbol === b.symbol;
    if (a.type === 'spectrum') return a.index === b.index;
    return a.snr === b.snr;
  }

  function normalizeProbe(probe) {
    if (!probe || typeof probe !== 'object') return null;
    if (probe.type === 'symbol') {
      const symbol = Number(probe.symbol);
      if (!Number.isInteger(symbol) || symbol < 1) return null;
      return { type: 'symbol', symbol, source: probe.source || 'constellation' };
    }
    if (probe.type === 'spectrum') {
      const index = Number(probe.index);
      const freq = Number(probe.freq);
      const db = Number(probe.db);
      if (![index, freq, db].every(Number.isFinite)) return null;
      return { type: 'spectrum', index, freq, db, source: probe.source || 'spectrum' };
    }
    if (probe.type === 'ber') {
      const snr = Number(probe.snr);
      if (!Number.isFinite(snr)) return null;
      return { type: 'ber', snr, source: probe.source || 'ber' };
    }
    return null;
  }

  function cancelQueuedProbe() {
    if (state.probeFrame !== null) {
      window.cancelAnimationFrame(state.probeFrame);
      state.probeFrame = null;
    }
    state.queuedProbe = null;
  }

  function queueTransientProbe(probe) {
    if (!state.lastResult) return;
    if (state.busy && probe) return;
    state.queuedProbe = probe || null;
    if (state.probeFrame !== null) return;
    state.probeFrame = window.requestAnimationFrame(() => {
      state.probeFrame = null;
      const queued = state.queuedProbe;
      state.queuedProbe = null;
      commitTransientProbe(queued);
    });
  }

  function commitTransientProbe(probe) {
    const next = normalizeProbe(probe);
    if (sameProbe(state.transientProbe, next)) return;
    finishChartAnimation();
    state.transientProbe = next;
    syncProbeUI();
    paintResultCharts(state.lastResult);
  }

  function togglePin(probe) {
    if (!state.lastResult) return;
    const next = normalizeProbe(probe);
    if (!next) return;
    finishChartAnimation();
    state.pinnedProbe = sameProbe(state.pinnedProbe, next) ? null : next;
    syncProbeUI();
    paintResultCharts(state.lastResult);
  }

  function clearPinnedProbe(clearTransient) {
    state.pinnedProbe = null;
    if (clearTransient) {
      cancelQueuedProbe();
      state.transientProbe = null;
    }
    finishChartAnimation();
    syncProbeUI();
    paintResultCharts(state.lastResult);
  }

  function probeOrigin(probe) {
    const where = PROBE_SOURCES[probe.source] || '关联图表';
    return sameProbe(probe, state.pinnedProbe) ? `已固定 · ${where}` : `悬停 · ${where}`;
  }

  function peakSpectrumIndex(spectrum) {
    let peakIndex = 0;
    for (let i = 1; i < spectrum.db.length; i += 1) {
      if (Number(spectrum.db[i]) > Number(spectrum.db[peakIndex])) peakIndex = i;
    }
    return peakIndex;
  }

  function probeIdleMarkup() {
    if (!state.lastResult) {
      return '<p class="probe-idle">图表会持续自行演示；悬停或点击星座点、波形、频谱、BER 曲线或判决表的任意一行，图形与数值会同步高亮。</p>';
    }
    const result = state.lastResult;
    const spectrum = result.spectrum;
    const peakIndex = peakSpectrumIndex(spectrum);
    const metrics = result.metrics;
    const snr = Number(result.params.snr_db);
    return `<p class="probe-idle">实时图表持续自行演示；悬停任意图表或判决行读取对应数值并高亮图形，点击可固定读数。</p>
      <div class="probe-default-chips">
        <span class="probe-chip">实测 BER <b>${escapeHtml(formatBer(metrics.ber))}</b></span>
        <span class="probe-chip">工作点 <b>Es/N₀ ${snr.toFixed(1)} dB</b></span>
        <span class="probe-chip">谱峰 <b>${Number(spectrum.freq[peakIndex]).toFixed(2)} × Rs</b></span>
        <span class="probe-chip">符号 <b>${escapeHtml(result.counts.symbols)} 个</b></span>
      </div>`;
  }

  function symbolProbeMarkup(probe, result) {
    const row = result.symbol_table.find((item) => Number(item.index) === probe.symbol);
    if (!row) return probeIdleMarkup();
    const bad = Number(row.error) > 0;
    const ideal = Number(row.ideal_phase_deg);
    const rx = Number(row.rx_phase_deg);
    const delta = Math.round((((rx - ideal + 540) % 360) - 180) * 10) / 10;
    const deltaText = `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${Math.abs(delta).toFixed(1)}°`;
    const shown = Number(result.waveform.shown_symbols) || 0;
    const samples = result.params.sample_rate_per_symbol;
    return `<div class="probe-detail">
      <div class="probe-heading">
        <span class="probe-symbol">符号 #${pad2(row.index)}</span>
        <span class="probe-pill ${bad ? 'bad' : ''}">${bad ? '判决误码' : '判决正确'}</span>
        <span class="probe-origin">${escapeHtml(probeOrigin(probe))}</span>
      </div>
      <div class="probe-values">
        <div class="probe-value"><span>发送比特 / 理想相位</span><strong>${escapeHtml(row.tx_bits)}<em>→</em>${ideal.toFixed(1)}°</strong></div>
        <div class="probe-value is-rx${bad ? ' is-bad' : ''}"><span>接收比特 / 接收相位</span><strong>${escapeHtml(row.rx_bits)}<em>→</em>${rx.toFixed(1)}°</strong></div>
        <div class="probe-value"><span>相位偏移 Δφ</span><strong>${deltaText}</strong></div>
        <div class="probe-value"><span>时域波形窗口</span><strong>${row.index <= shown ? `${samples} 个采样点` : `仅显示前 ${shown} 个符号`}</strong></div>
      </div>
    </div>`;
  }

  function spectrumProbeMarkup(probe, result) {
    const spectrum = result.spectrum;
    const peakIndex = peakSpectrumIndex(spectrum);
    const peakFreq = Number(spectrum.freq[peakIndex]);
    const carrier = Number(result.params.carrier_ratio);
    const offset = Number(probe.freq) - carrier;
    const offsetText = `${offset > 0 ? '+' : offset < 0 ? '−' : ''}${Math.abs(offset).toFixed(2)} × Rs`;
    const isPeak = probe.index === peakIndex;
    return `<div class="probe-detail">
      <div class="probe-heading">
        <span class="probe-symbol">频谱探针</span>
        <span class="probe-pill ${isPeak ? 'neutral' : ''}">${isPeak ? '谱峰所在频点' : 'Hann 窗单边谱'}</span>
        <span class="probe-origin">${escapeHtml(probeOrigin(probe))}</span>
      </div>
      <div class="probe-values">
        <div class="probe-value"><span>归一化频率 f / Rs</span><strong>${Number(probe.freq).toFixed(3)}</strong></div>
        <div class="probe-value"><span>相对载波偏移</span><strong>${offsetText}</strong></div>
        <div class="probe-value"><span>归一化幅度</span><strong>${Number(probe.db).toFixed(2)} dB</strong></div>
        <div class="probe-value"><span>频谱峰值位置</span><strong>${peakFreq.toFixed(3)} × Rs</strong></div>
      </div>
    </div>`;
  }

  function berProbeMarkup(probe, result) {
    const curves = result.ber_curves || {};
    const snrValues = Array.isArray(curves.snr_db) ? curves.snr_db : [];
    const index = snrValues.indexOf(probe.snr);
    if (index < 0) return probeIdleMarkup();
    const values = schemeOrder.map((name) => {
      const series = curves.curves && Array.isArray(curves.curves[name]) ? curves.curves[name] : [];
      const active = name === result.params.modulation;
      const color = BER_SERIES_COLORS[name] || '#c15428';
      return `<div class="probe-value probe-series" style="--series:${color}">
        <span><i class="series-dot"></i>${escapeHtml(name)} 理论 BER${active ? ' · 当前' : ''}</span>
        <strong>${escapeHtml(formatBer(series[index]))}</strong>
      </div>`;
    }).join('');
    return `<div class="probe-detail">
      <div class="probe-heading">
        <span class="probe-symbol">Es/N₀ ${Number(probe.snr).toFixed(1)} dB</span>
        <span class="probe-pill neutral">理论联合界</span>
        <span class="probe-origin">${escapeHtml(probeOrigin(probe))}</span>
      </div>
      <div class="probe-values is-three">${values}</div>
    </div>`;
  }

  function renderProbePanel(probe) {
    if (!dom.probeContent) return;
    if (!probe || !state.lastResult) {
      dom.probeContent.innerHTML = probeIdleMarkup();
      return;
    }
    let markup = '';
    if (probe.type === 'symbol') markup = symbolProbeMarkup(probe, state.lastResult);
    else if (probe.type === 'spectrum') markup = spectrumProbeMarkup(probe, state.lastResult);
    else if (probe.type === 'ber') markup = berProbeMarkup(probe, state.lastResult);
    dom.probeContent.innerHTML = markup || probeIdleMarkup();
  }

  function syncProbeUI() {
    const probe = activeProbe();
    const symbol = probe && probe.type === 'symbol' ? probe.symbol : null;
    const transientSymbol = (
      state.transientProbe && state.transientProbe.type === 'symbol'
        ? state.transientProbe.symbol
        : null
    );
    const probing = {
      'chart-constellation': Boolean(symbol),
      'chart-wave': Boolean(symbol),
      'symbolTableCard': Boolean(symbol),
      'chart-spectrum': Boolean(probe && probe.type === 'spectrum'),
      'chart-ber': Boolean(probe && probe.type === 'ber')
    };
    dom.resultPanels.forEach((el) => {
      el.classList.toggle('is-probing', Boolean(probing[el.id]));
    });
    if (dom.symbolTableBody) {
      Array.prototype.forEach.call(dom.symbolTableBody.querySelectorAll('tr[data-symbol]'), (row) => {
        const rowIndex = Number(row.dataset.symbol);
        // is-active 只代表正在悬停/聚焦；固定下来的行由 is-pinned 持续标记。
        row.classList.toggle('is-active', rowIndex === transientSymbol);
        row.classList.toggle('is-pinned', Boolean(
          state.pinnedProbe &&
          state.pinnedProbe.type === 'symbol' &&
          state.pinnedProbe.symbol === rowIndex
        ));
      });
    }
    if (dom.probePanel) dom.probePanel.classList.toggle('is-active', Boolean(probe));
    if (dom.probeClear) dom.probeClear.hidden = !state.pinnedProbe;
    renderProbePanel(probe);
  }

  function renderSymbolTable(data) {
    const rows = Array.isArray(data.symbol_table) ? data.symbol_table : [];
    if (!rows.length) {
      dom.symbolTableBody.innerHTML = '<tr class="table-empty"><td colspan="6">没有可展示的符号判决记录。</td></tr>';
      return;
    }
    dom.symbolTableBody.innerHTML = rows.map((row, position) => {
      const bad = Number(row.error) > 0;
      const status = bad ? '误码' : '正确';
      const phaseIdeal = Number(row.ideal_phase_deg).toFixed(1);
      const phaseRx = Number(row.rx_phase_deg).toFixed(1);
      const rowClass = bad ? 'row-error symbol-row' : 'symbol-row';
      return `<tr class="${rowClass}" data-symbol="${escapeHtml(row.index)}" tabindex="0" style="--row-i:${position}">
        <td class="cell-index">${escapeHtml(row.index)}</td>
        <td class="cell-bits">${escapeHtml(row.tx_bits)}</td>
        <td class="cell-bits is-rx">${escapeHtml(row.rx_bits)}</td>
        <td class="cell-phase">${escapeHtml(phaseIdeal)}°</td>
        <td class="cell-phase">${escapeHtml(phaseRx)}°</td>
        <td><span class="status-badge ${bad ? 'bad' : 'ok'}"><i class="status-dot ${bad ? 'bad' : 'ok'}"></i>${status}</span></td>
      </tr>`;
    }).join('');
  }

  function drawResultCharts(result, view) {
    if (!window.PSKCharts) return;
    const chartView = view || currentChartView();
    const jobs = [
      ['星座图', dom.constellationCanvas, window.PSKCharts.drawConstellation],
      ['时域波形', dom.waveformCanvas, window.PSKCharts.drawWaveform],
      ['频谱', dom.spectrumCanvas, window.PSKCharts.drawSpectrum],
      ['BER 曲线', dom.berCanvas, window.PSKCharts.drawBer]
    ];
    jobs.forEach(([name, canvas, draw]) => {
      if (!canvas || typeof draw !== 'function') return;
      try {
        draw(canvas, result, chartView);
      } catch (error) {
        console.error(`图表「${name}」绘制失败：`, error);
      }
    });
  }

  function applyResult(data) {
    state.lastResult = data;
    cancelQueuedProbe();
    stopChartLoop();
    state.transientProbe = null;
    state.pinnedProbe = null;
    state.chartProgress = 0;
    const m = data.metrics;
    const p = data.params;
    const c = data.counts;
    const snr = Number(p.snr_db);

    dom.kpiBer.textContent = formatBer(m.ber);
    dom.kpiBerNote.textContent = `误比特 ${c.bit_errors} / ${c.bits_total} bit`;
    dom.kpiSer.textContent = formatPercent(m.ser);
    dom.kpiSerNote.textContent = `误符号 ${c.symbol_errors} / ${c.symbols} 个`;
    dom.kpiTheory.textContent = formatBer(m.theory_ber);
    dom.kpiTheoryNote.textContent = `Es/N₀ ${snr.toFixed(1)} dB 处的联合界`;
    dom.kpiErrors.textContent = `${c.bit_errors} / ${c.bits_total}`;
    dom.kpiErrorsNote.textContent = c.padding > 0
      ? `误符号 ${c.symbol_errors} · 末尾补 ${c.padding} bit`
      : `误符号 ${c.symbol_errors} · 共 ${c.symbols} 个符号`;

    dom.chainStatus.textContent = `${data.scheme.name} · ${c.symbols} 个符号 · ${c.bit_errors === 0 ? '样本内无差错' : `${c.bit_errors} 个误比特`}`;

    dom.metaEbN0.innerHTML = `Es/N<sub>0</sub> ${snr.toFixed(1)} dB → Eb/N<sub>0</sub> ${Number(m.ebn0_db).toFixed(2)} dB`;

    dom.constellationFoot.textContent = `理想点位于单位圆上，Es = 1；绘制 ${data.constellation.cloud_count} 个接收样本，复噪声每维 σ = ${data.constellation.noise_sigma}。`;
    const liveCount = data.live_wave && Array.isArray(data.live_wave.symbols)
      ? Math.min(16, data.live_wave.symbols.length)
      : data.waveform.shown_symbols;
    dom.waveformFoot.textContent = `实时示波器：${Math.min(LIVE_WINDOW, liveCount)} 个符号窗口在前 ${liveCount} 个符号中循环流动 · 每符号 ${p.sample_rate_per_symbol} 个采样点。`;
    if (dom.scopeReadoutText) {
      dom.scopeReadoutText.textContent = `${data.scheme.name} · Es/N₀ ${snr.toFixed(1)} dB · fc/Rs ${p.carrier_ratio} × · ${c.symbols} 符号`;
    }
    dom.spectrumFoot.textContent = `发送信号加 Hann 窗后的单边幅度谱，归一化到峰值 0 dB · 载波比 ${p.carrier_ratio} 周期/符号。`;
    dom.tableNote.textContent = `展示前 ${data.symbol_table.length} 个符号的发送比特、接收比特与相位${c.padding > 0 ? `（原比特末尾已补 ${c.padding} 个 0）` : ''}。`;

    dom.kpiCards.forEach((card) => card.classList.remove('is-updated'));
    renderSymbolTable(data);
    dom.bitsOut.textContent = data.bits_out;
    dom.copyBits.disabled = false;

    syncProbeUI();
    startChartAnimation(data);

    // 重新触发 KPI 数字的弹入动画
    void dom.resultsInner.offsetWidth;
    dom.kpiCards.forEach((card, index) => {
      card.style.setProperty('--i', String(index));
      card.classList.add('is-updated');
    });

    // 重播信号链路上的脉冲动画
    window.clearTimeout(state.chainTimer);
    dom.chainSteps.forEach((step, index) => {
      step.classList.remove('is-pulse');
      step.style.setProperty('--i', String(index));
    });
    void dom.signalChain.offsetWidth;
    dom.chainSteps.forEach((step) => step.classList.add('is-pulse'));
    state.chainTimer = window.setTimeout(() => {
      dom.chainSteps.forEach((step) => step.classList.remove('is-pulse'));
    }, 3000);
  }

  function scheduleLiveRun(delay) {
    window.clearTimeout(state.autoRunTimer);
    state.autoRunTimer = window.setTimeout(() => {
      state.autoRunTimer = null;
      runSimulation({ auto: true, silent: true });
    }, Math.max(0, Number(delay) || 0));
  }

  async function runSimulation(options) {
    const opts = options || {};
    const auto = Boolean(opts.auto);
    const silent = auto || Boolean(opts.silent);
    if (state.busy) {
      // 自动更新或键盘回车来了也不丢弃：当前请求结束会马上运行最新参数。
      state.autoQueued = true;
      return;
    }
    const payload = readFormPayload();
    if (!payload) {
      if (!auto) {
        showToast('请先修正比特流输入，再运行仿真。', 'is-error');
        dom.bitsInput.focus();
      }
      return;
    }

    state.busy = true;
    state.autoQueued = false;
    const seq = ++state.requestSeq;
    const hadResult = Boolean(state.lastResult);
    setFormBusy(true);
    dom.runSim.disabled = true;
    dom.runSim.classList.add('is-loading');
    dom.runLabel.textContent = '正在计算…';
    dom.results.setAttribute('aria-busy', 'true');
    const blocking = !auto || !hadResult;
    dom.results.classList.toggle('is-initial', blocking);
    if (blocking) dom.resultsLoading.hidden = false;
    dom.simStatus.textContent = auto
      ? `正在随参数更新：${payload.modulation}，Es/N₀ ${payload.snr_db.toFixed(1)} dB。`
      : `正在运行 ${payload.modulation} 调制解调仿真。`;

    try {
      const data = await fetchJson('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (seq !== state.requestSeq) return;
      if (!data || typeof data !== 'object' || !data.metrics || !data.params || !data.scheme || !data.counts) {
        throw new Error('服务返回的数据格式不完整。');
      }

      applyResult(data);
      if (!auto) addHistory(data);
      if (!silent) showToast(`${data.scheme.name} 已重新采样 · 实测 BER ${formatBer(data.metrics.ber)}`, 'is-success');
      dom.simStatus.textContent = `${auto ? '已随参数更新' : '仿真完成'}：${data.scheme.name}，共 ${data.counts.symbols} 个符号，误比特 ${data.counts.bit_errors} 个。`;
    } catch (error) {
      console.error('仿真请求失败：', error);
      const message = friendlyError(error);
      if (!auto || !state.lastResult) {
        showToast(message, 'is-error');
        dom.simStatus.textContent = `仿真失败：${message}`;
        if (!state.lastResult) dom.chainStatus.textContent = '运行失败 · 请稍后重试';
      } else {
        dom.simStatus.textContent = `参数更新失败，仍显示上一次结果：${message}`;
      }
    } finally {
      if (seq === state.requestSeq) {
        state.busy = false;
        setFormBusy(false);
        dom.runSim.disabled = false;
        dom.runSim.classList.remove('is-loading');
        dom.runLabel.textContent = '重新采样';
        dom.results.setAttribute('aria-busy', 'false');
        dom.results.classList.remove('is-initial');
        dom.resultsLoading.hidden = true;
        const queued = state.autoQueued;
        state.autoQueued = false;
        if (queued) scheduleLiveRun(0);
      }
    }
  }

  // ------------------------------------------------------------------------
  // 实验记录
  // ------------------------------------------------------------------------
  function addHistory(result) {
    const record = {
      id: makeId(),
      timestamp: new Date().toISOString(),
      modulation: result.params.modulation,
      bits: result.params.bits,
      snr: Number(result.params.snr_db),
      carrier: Number(result.params.carrier_ratio),
      ber: Number(result.metrics.ber),
      ser: Number(result.metrics.ser),
      theory: Number(result.metrics.theory_ber),
      bitErrors: Number(result.counts.bit_errors),
      totalBits: Number(result.counts.bits_total),
      symbols: Number(result.counts.symbols)
    };
    state.history.unshift(record);
    state.history = state.history.slice(0, MAX_HISTORY);
    if (!persistHistory()) {
      showToast('浏览器禁用了本地存储，本次记录仅在当前页面保留。', 'is-error');
    }
    renderHistory();
  }

  function renderHistory() {
    const count = state.history.length;
    dom.historyCount.textContent = String(count);
    dom.sideHistoryCount.textContent = String(count);
    dom.clearHistory.disabled = count === 0;

    if (!count) {
      dom.historyList.innerHTML = `
        <div class="drawer-empty">
          <div class="drawer-empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 12a8.5 8.5 0 1 1 2.6 6.1"/><path d="M3.5 19v-5.5H9"/><path d="M12 7.5V12l3 2"/></svg>
          </div>
          <strong>还没有实验记录</strong>
          <span>在实验台运行一次仿真后，结果会保存在当前浏览器中，最多保留最近 12 条。</span>
        </div>`;
      return;
    }

    dom.historyList.innerHTML = state.history.map((record, index) => {
      const ber = Number(record.ber);
      const ser = Number(record.ser);
      const snr = Number(record.snr);
      const carrier = Number(record.carrier);
      const bitErrors = Number(record.bitErrors);
      const totalBits = Number(record.totalBits);
      const symbols = Number(record.symbols);
      const errorClass = ber > 0 ? ' is-bad' : '';
      return `
        <article class="history-item">
          <div class="history-top">
            <span class="history-mode">${escapeHtml(record.modulation)}</span>
            <span class="history-time">${escapeHtml(formatRecordTime(record.timestamp))}</span>
          </div>
          <div class="history-bits">${escapeHtml(record.bits)}</div>
          <div class="history-stats">
            <span>BER <b class="${ber > 0 ? 'is-bad' : ''}">${escapeHtml(formatBer(ber))}</b></span>
            <span>SER <b class="${ser > 0 ? 'is-bad' : ''}">${escapeHtml(formatPercent(ser))}</b></span>
            <span>Es/N₀ <b>${Number.isFinite(snr) ? snr.toFixed(1) : '—'} dB</b></span>
            <span>载波比 <b>${Number.isFinite(carrier) ? carrier : '—'}×</b></span>
          </div>
          <div class="history-foot">
            <small>${Number.isFinite(bitErrors) ? bitErrors : '—'} / ${Number.isFinite(totalBits) ? totalBits : '—'} bit 错误 · ${Number.isFinite(symbols) ? symbols : '—'} 个符号</small>
            <button class="history-load" type="button" data-index="${index}">载入并运行
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
            </button>
          </div>
        </article>`;
    }).join('');
  }

  // ------------------------------------------------------------------------
  // 遮罩层通用：滚动锁、焦点循环、侧边栏
  // ------------------------------------------------------------------------
  function syncScrollLock() {
    document.body.classList.toggle('no-scroll', state.sidebarOpen || state.drawerOpen || state.modalOpen);
  }

  function getFocusable(root) {
    if (!root) return [];
    const selector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.prototype.slice.call(root.querySelectorAll(selector)).filter((el) => {
      if (el.hasAttribute('hidden')) return false;
      if (el.getAttribute('aria-hidden') === 'true') return false;
      return el.getClientRects().length > 0;
    });
  }

  function closeSidebar(restoreFocus) {
    if (!state.sidebarOpen) return;
    state.sidebarOpen = false;
    dom.sidebar.classList.remove('is-open');
    dom.sidebarBackdrop.hidden = true;
    dom.mobileMenu.setAttribute('aria-expanded', 'false');
    dom.mobileMenu.setAttribute('aria-label', '打开导航');
    syncScrollLock();
    if (restoreFocus !== false) {
      try {
        dom.mobileMenu.focus({ preventScroll: true });
      } catch (error) {
        dom.mobileMenu.focus();
      }
    }
  }

  function openSidebar() {
    if (state.sidebarOpen) return;
    state.sidebarOpen = true;
    dom.sidebar.classList.add('is-open');
    dom.sidebarBackdrop.hidden = false;
    dom.mobileMenu.setAttribute('aria-expanded', 'true');
    dom.mobileMenu.setAttribute('aria-label', '关闭导航');
    syncScrollLock();
    const first = dom.sidebar.querySelector('a[href], button');
    if (first) {
      try {
        first.focus({ preventScroll: true });
      } catch (error) {
        first.focus();
      }
    }
  }

  function openHistoryDrawer(trigger) {
    if (state.drawerOpen) return;
    let returnTarget = trigger || document.activeElement;
    if (trigger && trigger.closest && trigger.closest('#sidebar') && state.sidebarOpen) returnTarget = dom.mobileMenu;
    if (state.sidebarOpen) closeSidebar(false);
    state.drawerReturnFocus = returnTarget;
    state.drawerOpen = true;
    renderHistory();
    dom.historyDrawer.classList.add('is-open');
    dom.historyDrawer.setAttribute('aria-hidden', 'false');
    dom.drawerBackdrop.hidden = false;
    syncScrollLock();
    window.requestAnimationFrame(() => {
      try {
        dom.closeHistory.focus({ preventScroll: true });
      } catch (error) {
        dom.closeHistory.focus();
      }
    });
  }

  function closeHistoryDrawer(restoreFocus) {
    if (!state.drawerOpen) return;
    state.drawerOpen = false;
    dom.historyDrawer.classList.remove('is-open');
    dom.historyDrawer.setAttribute('aria-hidden', 'true');
    dom.drawerBackdrop.hidden = true;
    syncScrollLock();
    const target = state.drawerReturnFocus;
    state.drawerReturnFocus = null;
    if (restoreFocus !== false && target && target.isConnected) {
      try {
        target.focus({ preventScroll: true });
      } catch (error) {
        target.focus();
      }
    }
  }

  // ------------------------------------------------------------------------
  // 源码模态框
  // ------------------------------------------------------------------------
  function renderSourceTabs() {
    dom.sourceTabs.innerHTML = state.sourceFiles.map((file) => {
      const active = file.key === state.sourceKey;
      return `<button class="source-tab${active ? ' is-active' : ''}" type="button" data-key="${escapeHtml(file.key)}" aria-pressed="${active ? 'true' : 'false'}">
        <span>${escapeHtml(file.label)}</span>
        <small>${escapeHtml(file.path)}</small>
      </button>`;
    }).join('');
  }

  function renderSource(data) {
    dom.sourceCode.textContent = data.code;
    dom.sourcePath.textContent = data.path;
    dom.sourceLabel.textContent = data.label;
  }

  async function requestSource(key) {
    const file = state.sourceFiles.find((item) => item.key === key);
    if (!file) return;
    const seq = ++state.sourceRequestSeq;
    state.sourceKey = key;
    renderSourceTabs();

    const cached = state.sourceCache[key];
    if (cached) {
      renderSource(cached);
      return;
    }

    dom.sourcePath.textContent = file.path;
    dom.sourceLabel.textContent = file.label;
    dom.sourceCode.textContent = '正在读取源码…';

    try {
      const data = await fetchJson(`/api/source?file=${encodeURIComponent(key)}`, { headers: { 'Accept': 'application/json' } });
      state.sourceCache[key] = data;
      if (seq === state.sourceRequestSeq) renderSource(data);
    } catch (error) {
      if (seq === state.sourceRequestSeq) {
        dom.sourceCode.textContent = `读取失败：${friendlyError(error)}`;
        showToast(friendlyError(error), 'is-error');
      }
    }
  }

  async function loadSourceList() {
    if (state.sourceListLoaded) {
      if (!state.sourceFiles.length) return;
      const key = state.sourceKey && state.sourceFiles.some((file) => file.key === state.sourceKey)
        ? state.sourceKey
        : state.sourceFiles[0].key;
      requestSource(key);
      return;
    }

    state.sourceListLoaded = true;
    dom.sourceCode.textContent = '正在读取源码列表…';
    try {
      const data = await fetchJson('/api/source', { headers: { 'Accept': 'application/json' } });
      const files = Array.isArray(data.files) ? data.files : [];
      state.sourceFiles = files;
      if (!files.length) {
        dom.sourceCode.textContent = '暂无可查看的源码文件。';
        return;
      }
      const firstKey = state.sourceKey && files.some((file) => file.key === state.sourceKey)
        ? state.sourceKey
        : files[0].key;
      renderSourceTabs();
      requestSource(firstKey);
    } catch (error) {
      state.sourceListLoaded = false;
      dom.sourceCode.textContent = `无法读取源码列表：${friendlyError(error)}`;
      showToast(friendlyError(error), 'is-error');
    }
  }

  function openSourceModal(trigger) {
    if (!dom.sourceModal || !dom.sourceModal.hidden) return;
    let returnTarget = trigger || document.activeElement;
    if (trigger && trigger.closest && trigger.closest('#sidebar') && state.sidebarOpen) returnTarget = dom.mobileMenu;
    if (state.sidebarOpen) closeSidebar(false);
    state.modalReturnFocus = returnTarget;
    state.modalOpen = true;
    dom.sourceModal.hidden = false;
    syncScrollLock();
    window.requestAnimationFrame(() => {
      if (dom.sourceModalPanel) {
        try {
          dom.sourceModalPanel.focus({ preventScroll: true });
        } catch (error) {
          dom.sourceModalPanel.focus();
        }
      }
    });
    loadSourceList();
  }

  function closeSourceModal() {
    if (!dom.sourceModal || dom.sourceModal.hidden) return;
    dom.sourceModal.hidden = true;
    state.modalOpen = false;
    syncScrollLock();
    const target = state.modalReturnFocus;
    state.modalReturnFocus = null;
    if (target && target.isConnected) {
      try {
        target.focus({ preventScroll: true });
      } catch (error) {
        target.focus();
      }
    }
  }

  // ------------------------------------------------------------------------
  // 导出 HTML 实验报告
  // ------------------------------------------------------------------------
  function snapshotCanvas(canvas) {
    try {
      if (canvas && canvas.width > 0 && canvas.height > 0) return canvas.toDataURL('image/png');
    } catch (error) {
      // 忽略并回退为文字提示
    }
    return '';
  }

  function buildReportHtml(result) {
    const scheme = result.scheme;
    const params = result.params;
    const counts = result.counts;
    const metrics = result.metrics;
    const snr = Number(params.snr_db);
    const ber = Number(metrics.ber);
    const theory = Number(metrics.theory_ber);

    const paramRows = [
      ['调制方式', `${scheme.name} · ${scheme.full_name}`],
      ['输入比特流', params.bits],
      ['判决输出比特流', result.bits_out],
      ['末尾补零', `${counts.padding} bit（总比特 ${counts.bits_total}）`],
      ['符号数', `${counts.symbols} 个`],
      ['每符号比特数', `${scheme.bits_per_symbol} bit`],
      ['Es/N₀', `${snr.toFixed(1)} dB`],
      ['Eb/N₀', `${Number(metrics.ebn0_db).toFixed(2)} dB`],
      ['载波频率比', `${params.carrier_ratio} 周期 / 符号`],
      ['每符号采样点', `${params.sample_rate_per_symbol}`],
      ['复噪声标准差', `${metrics.noise_sigma}（每实维）`],
      ['随机种子', `${params.seed}`]
    ].map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');

    const charts = [
      ['接收星座图', dom.constellationCanvas, '理想星座点、接收样本云与逐符号判决结果。'],
      ['时域波形', dom.waveformCanvas, '发送与接收通带信号的前若干符号，背景按符号周期分段。'],
      ['发送信号频谱', dom.spectrumCanvas, 'Hann 窗单边幅度谱，归一化到峰值 0 dB。'],
      ['BER 理论曲线与工作点', dom.berCanvas, '三条理论曲线及本次仿真实测点。']
    ];
    const chartsHtml = charts.map(([title, canvas, caption]) => {
      const src = snapshotCanvas(canvas);
      return `<figure class="chart"><h3>${escapeHtml(title)}</h3>${src ? `<img src="${src}" alt="${escapeHtml(title)}">` : '<p>图表暂不可用</p>'}<p>${escapeHtml(caption)}</p></figure>`;
    }).join('');

    const symbolRows = (result.symbol_table || []).map((row) => {
      const bad = Number(row.error) > 0;
      return `<tr${bad ? ' class="row-error"' : ''}>
        <td class="mono">${escapeHtml(row.index)}</td>
        <td class="mono">${escapeHtml(row.tx_bits)}</td>
        <td class="mono">${escapeHtml(row.rx_bits)}</td>
        <td class="mono">${escapeHtml(Number(row.ideal_phase_deg).toFixed(1))}°</td>
        <td class="mono">${escapeHtml(Number(row.rx_phase_deg).toFixed(1))}°</td>
        <td class="${bad ? 'bad' : 'ok'}">${bad ? '误码' : '正确'}</td>
      </tr>`;
    }).join('');

    const outcome = counts.bit_errors === 0
      ? `本次在 Es/N₀ = ${snr.toFixed(1)} dB 的工作点下共传输 ${counts.bits_total} 个比特，当前样本范围内未观察到错误比特。`
      : `本次在 Es/N₀ = ${snr.toFixed(1)} dB 的工作点下共传输 ${counts.bits_total} 个比特，观察到 ${counts.bit_errors} 个错误比特（实测 BER = ${formatBer(ber)}）。`;
    const conclusion = `${outcome} 接收端采用理想同步的相干解调与最小欧氏距离判决，本次工作点对应的理论联合界 BER ≈ ${formatBer(theory)}。短比特流下单次仿真具有明显随机性，建议重复运行或增加比特长度以观察统计规律。`;

    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(scheme.name)} 调制解调仿真报告 · PSK Lab</title>
<style>${REPORT_CSS}</style>
</head>
<body>
<main class="page">
  <header class="head">
    <span class="eyebrow">PSK LAB / SIMULATION REPORT</span>
    <h1>${escapeHtml(scheme.name)} 调制解调仿真报告</h1>
    <p>${escapeHtml(scheme.full_name)} · ${escapeHtml(scheme.tagline)} · 生成时间 ${escapeHtml(new Date().toLocaleString('zh-CN', { hour12: false }))}</p>
    <div class="meta"><span>M = ${escapeHtml(scheme.M)}</span><span>η = ${escapeHtml(metrics.spectral_efficiency)} bit/s/Hz</span><span>Es/N₀ = ${escapeHtml(snr.toFixed(1))} dB</span><span>AWGN · 相干解调</span></div>
  </header>
  <section class="kpis" aria-label="关键指标">
    <div class="kpi"><small>实测误比特率 BER</small><strong>${escapeHtml(formatBer(ber))}</strong><span>误比特 ${escapeHtml(counts.bit_errors)} / ${escapeHtml(counts.bits_total)} bit</span></div>
    <div class="kpi"><small>实测误符号率 SER</small><strong>${escapeHtml(formatPercent(metrics.ser))}</strong><span>误符号 ${escapeHtml(counts.symbol_errors)} / ${escapeHtml(counts.symbols)} 个</span></div>
    <div class="kpi"><small>理论 BER 联合界</small><strong>${escapeHtml(formatBer(theory))}</strong><span>Es/N₀ ${escapeHtml(snr.toFixed(1))} dB 处的成对错误概率界</span></div>
    <div class="kpi"><small>误比特 / 总比特</small><strong>${escapeHtml(counts.bit_errors)} / ${escapeHtml(counts.bits_total)}</strong><span>末尾补零 ${escapeHtml(counts.padding)} bit</span></div>
  </section>
  <section class="section">
    <h2>01 · 仿真参数与判决结果</h2>
    <dl class="params">${paramRows}</dl>
    <p class="note">${escapeHtml(conclusion)}</p>
  </section>
  <section class="section">
    <h2>02 · 仿真图表</h2>
    <div class="charts">${chartsHtml}</div>
  </section>
  <section class="section">
    <h2>03 · 逐符号判决记录（前 ${escapeHtml(result.symbol_table.length)} 个符号）</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>#</th><th>发送比特</th><th>接收比特</th><th>发送相位</th><th>接收相位</th><th>判决</th></tr></thead>
        <tbody>${symbolRows || '<tr><td colspan="6">无记录</td></tr>'}</tbody>
      </table>
    </div>
  </section>
  <p class="foot">由 PSK Lab 自动生成 · 仿真内核：Python + NumPy · 每次运行均使用独立 AWGN 噪声样本</p>
</main>
</body>
</html>`;
  }

  function exportReport() {
    const result = state.lastResult;
    if (!result) {
      showToast('请先运行一次仿真，再导出实验报告。', 'is-error');
      return;
    }
    try {
      // 报告使用预算好的最终帧，不带联动探针的高亮；导出后恢复用户当前视图。
      finishChartAnimation();
      let html = '';
      drawResultCharts(result, cleanChartView());
      try {
        html = buildReportHtml(result);
      } finally {
        drawResultCharts(result);
      }
      const filename = `PSK-Lab-${result.params.modulation}-实验报告-${formatFileStamp(new Date())}.html`;
      downloadFile(filename, html, 'text/html;charset=utf-8');
      showToast('实验报告已导出为 HTML 文件。', 'is-success');
    } catch (error) {
      console.error('导出报告失败：', error);
      showToast('报告导出失败，请稍后重试。', 'is-error');
    }
  }

  // ------------------------------------------------------------------------
  // 初始化：控件与事件
  // ------------------------------------------------------------------------
  function initControls() {
    // 默认启动实时演示；系统开启“减少动态效果”时先停在静态画面，等待用户主动播放。
    state.playing = !prefersReducedMotion();
    state.motionStarted = false;
    // 初始表单值来自后端注入的默认配置
    const defaultSnr = Math.round(Number(defaults.snr_db) / 0.5) * 0.5;
    dom.snrRange.value = String(clamp(defaultSnr, Number(limits.snr_min_db), Number(limits.snr_max_db)));
    dom.carrierRange.value = String(clamp(Math.round(Number(defaults.carrier_ratio)), Number(limits.carrier_min), Number(limits.carrier_max)));
    dom.bitsInput.value = typeof defaults.bits === 'string' ? defaults.bits : '';
    if (!schemes[state.mode]) state.mode = schemeOrder[0];

    // 调制方式选择（鼠标 + 方向键）
    dom.modSelector.addEventListener('click', (event) => {
      const button = event.target.closest('.mod-option');
      if (!button) return;
      if (button.dataset.modulation === state.mode) {
        updateMotionUI();
        return;
      }
      selectModulation(button.dataset.modulation);
      scheduleLiveRun(70);
    });
    dom.modSelector.addEventListener('keydown', (event) => {
      const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      const current = dom.modOptions.indexOf(document.activeElement);
      if (current < 0) return;
      event.preventDefault();
      let next = current;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % dom.modOptions.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + dom.modOptions.length) % dom.modOptions.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = dom.modOptions.length - 1;
      selectModulation(dom.modOptions[next].dataset.modulation);
      dom.modOptions[next].focus();
      scheduleLiveRun(70);
    });

    // 比特输入
    dom.bitsInput.addEventListener('input', () => {
      const result = updateBitsUI(true);
      if (result.ok) scheduleLiveRun(360);
      else {
        window.clearTimeout(state.autoRunTimer);
        state.autoRunTimer = null;
      }
    });
    dom.bitsInput.addEventListener('blur', () => {
      const result = updateBitsUI(true);
      if (result.ok && dom.bitsInput.value !== result.bits) {
        dom.bitsInput.value = result.bits;
        dom.bitCount.textContent = `${result.bits.length} bits`;
      }
    });
    dom.bitsInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        window.clearTimeout(state.autoRunTimer);
        state.autoRunTimer = null;
        runSimulation({ silent: false });
      }
    });
    dom.randomBits.addEventListener('click', () => {
      dom.bitsInput.value = generateRandomBits(24);
      updateBitsUI(true);
      scheduleLiveRun(0);
    });

    // 信噪比
    dom.snrRange.addEventListener('input', () => {
      state.snr = parseFloat(dom.snrRange.value);
      dom.snrValue.textContent = `${state.snr.toFixed(1)} dB`;
      updateRangeFill(dom.snrRange);
      updateQuality();
      updateMetaEbN0();
      scheduleLiveRun(140);
    });

    // 载波频率比
    dom.carrierRange.addEventListener('input', () => {
      state.carrier = parseInt(dom.carrierRange.value, 10);
      dom.carrierValue.textContent = `${state.carrier} ×`;
      updateRangeFill(dom.carrierRange);
      scheduleLiveRun(140);
    });

    // 预设
    dom.presetButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const preset = PRESETS[button.dataset.preset];
        if (!preset) return;
        applyControls(preset.modulation, preset.snr, preset.carrier, null);
        scheduleLiveRun(0);
      });
    });

    dom.runSim.addEventListener('click', () => {
      window.clearTimeout(state.autoRunTimer);
      state.autoRunTimer = null;
      runSimulation({ silent: false });
    });
    if (dom.togglePlayback) dom.togglePlayback.addEventListener('click', togglePlayback);
    if (dom.resetSim) dom.resetSim.addEventListener('click', resetSimulation);

    // 复制判决输出
    dom.copyBits.addEventListener('click', () => {
      if (!state.lastResult) return;
      copyText(state.lastResult.bits_out, '判决输出比特流已复制。');
    });

    dom.openHistory.addEventListener('click', (event) => openHistoryDrawer(event.currentTarget));
    dom.sideHistory.addEventListener('click', (event) => openHistoryDrawer(event.currentTarget));
    dom.exportReport.addEventListener('click', exportReport);

    // 初始化控件显示
    syncControlsUI();
    selectModulation(state.mode);
    updateMotionUI();

    document.addEventListener('visibilitychange', () => {
      state.lastChartTick = null;
      if (!document.hidden && state.playing) ensureChartLoop();
    });

    // 运行前的图表占位
    if (window.PSKCharts) {
      try {
        window.PSKCharts.drawConstellation(dom.constellationCanvas, null);
        window.PSKCharts.drawWaveform(dom.waveformCanvas, null);
        window.PSKCharts.drawSpectrum(dom.spectrumCanvas, null);
        window.PSKCharts.drawBer(dom.berCanvas, null);
      } catch (error) {
        console.error('绘制图表占位失败：', error);
      }
    }
  }

  function initHistoryUI() {
    dom.closeHistory.addEventListener('click', () => closeHistoryDrawer());
    dom.drawerBackdrop.addEventListener('click', () => closeHistoryDrawer());
    dom.clearHistory.addEventListener('click', () => {
      if (!state.history.length) return;
      let confirmed = true;
      try {
        confirmed = window.confirm('确定清空当前浏览器中保存的全部实验记录吗？');
      } catch (error) {
        confirmed = true;
      }
      if (!confirmed) return;
      state.history = [];
      persistHistory();
      renderHistory();
      showToast('实验记录已清空。');
    });
    dom.historyList.addEventListener('click', (event) => {
      const button = event.target.closest('.history-load');
      if (!button) return;
      const index = Number(button.dataset.index);
      const record = state.history[index];
      if (!record) return;
      closeHistoryDrawer();
      applyControls(record.modulation, record.snr, record.carrier, record.bits);
      scheduleLiveRun(0);
      showToast('已载入历史参数，图表会随新的采样实时更新。', 'is-success');
    });
    renderHistory();
  }

  function initSources() {
    if (!dom.sourceModal) return;
    dom.openSourceSide.addEventListener('click', (event) => openSourceModal(event.currentTarget));
    if (dom.openSourceTop) dom.openSourceTop.addEventListener('click', (event) => openSourceModal(event.currentTarget));
    dom.closeSource.addEventListener('click', closeSourceModal);
    dom.sourceModal.addEventListener('click', (event) => {
      if (event.target === dom.sourceModal) closeSourceModal();
    });
    dom.sourceTabs.addEventListener('click', (event) => {
      const button = event.target.closest('.source-tab');
      if (!button) return;
      requestSource(button.dataset.key);
    });
    dom.copySource.addEventListener('click', () => {
      const cached = state.sourceKey ? state.sourceCache[state.sourceKey] : null;
      if (!cached || typeof cached.code !== 'string') {
        showToast('源码尚未加载完成，请稍候再试。', 'is-error');
        return;
      }
      copyText(cached.code, '源码已复制到剪贴板。');
    });
  }

  function initSidebar() {
    dom.mobileMenu.addEventListener('click', () => {
      if (state.sidebarOpen) closeSidebar();
      else openSidebar();
    });
    dom.sidebarBackdrop.addEventListener('click', () => closeSidebar());

    const sectionLinks = Array.prototype.slice.call(document.querySelectorAll('[data-section-link]'));
    sectionLinks.forEach((link) => {
      link.addEventListener('click', () => {
        const id = link.dataset.sectionLink;
        if (id && NAV_LABELS[id]) setActiveSection(id);
        if (state.sidebarOpen) closeSidebar(false);
      });
    });

    if (window.matchMedia) {
      const desktop = window.matchMedia('(min-width: 1141px)');
      const onChange = (event) => {
        if (event.matches && state.sidebarOpen) closeSidebar(false);
      };
      if (typeof desktop.addEventListener === 'function') desktop.addEventListener('change', onChange);
      else if (typeof desktop.addListener === 'function') desktop.addListener(onChange);
    }
  }

  function initGlobalKeyboard() {
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (!dom.sourceModal.hidden) {
          event.preventDefault();
          closeSourceModal();
        } else if (state.drawerOpen) {
          event.preventDefault();
          closeHistoryDrawer();
        } else if (state.sidebarOpen) {
          event.preventDefault();
          closeSidebar();
        } else if (state.pinnedProbe) {
          event.preventDefault();
          clearPinnedProbe(true);
        }
        return;
      }
      if (event.key !== 'Tab') return;

      let root = null;
      if (!dom.sourceModal.hidden) root = dom.sourceModalPanel;
      else if (state.drawerOpen) root = dom.historyDrawer;
      else if (state.sidebarOpen) root = dom.sidebar;
      if (!root) return;

      const focusable = getFocusable(root);
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!root.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    });
  }

  // ------------------------------------------------------------------------
  // 入场动画与导航高亮
  // ------------------------------------------------------------------------
  function initReveals() {
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!('IntersectionObserver' in window) || reduced) {
      dom.reveals.forEach((el) => el.classList.add('is-visible'));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.06, rootMargin: '0px 0px -5% 0px' });
    dom.reveals.forEach((el) => observer.observe(el));
  }

  function setActiveSection(id) {
    if (!NAV_LABELS[id]) return;
    const links = document.querySelectorAll('[data-section-link]');
    links.forEach((link) => {
      const active = link.dataset.sectionLink === id;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    if (dom.crumbCurrent) dom.crumbCurrent.textContent = NAV_LABELS[id];
    state.activeSection = id;
  }

  function initNavObserver() {
    const sections = Array.prototype.slice.call(document.querySelectorAll('[data-section]'));
    if (!sections.length) return;
    if (!('IntersectionObserver' in window)) {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      const hits = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (hits.length) setActiveSection(hits[0].target.dataset.section);
    }, { rootMargin: '-20% 0px -67% 0px', threshold: 0 });
    sections.forEach((section) => observer.observe(section));
  }

  function initResizeHandling() {
    window.addEventListener('resize', () => {
      window.clearTimeout(state.redrawTimer);
      state.redrawTimer = window.setTimeout(() => {
        drawGalleryCharts();
        if (state.lastResult) drawResultCharts(state.lastResult);
      }, 160);
    }, { passive: true });
  }

  function initGalleryEvents() {
    dom.galleryGrid.addEventListener('click', (event) => {
      const button = event.target.closest('[data-try]');
      if (!button) return;
      const mode = button.dataset.try;
      if (!schemes[mode]) return;
      selectModulation(mode);
      state.playing = true;
      state.motionStarted = true;
      updateMotionUI();
      const target = document.getElementById('workbench');
      if (target) {
        const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      }
      scheduleLiveRun(0);
    });
  }

  function probeFromHit(hit) {
    if (!hit || typeof hit !== 'object') return null;
    if (hit.type === 'constellation' || hit.type === 'waveform') {
      return { type: 'symbol', symbol: hit.symbol, source: hit.type };
    }
    if (hit.type === 'spectrum') {
      return { type: 'spectrum', index: hit.index, freq: hit.freq, db: hit.db, source: 'spectrum' };
    }
    if (hit.type === 'ber') return { type: 'ber', snr: hit.snr, source: 'ber' };
    return null;
  }

  function hitOnCanvas(canvas, event) {
    if (!window.PSKCharts || typeof window.PSKCharts.hitTest !== 'function') return null;
    const rect = canvas.getBoundingClientRect();
    return window.PSKCharts.hitTest(canvas, event.clientX - rect.left, event.clientY - rect.top);
  }

  function setSnrFromBer(snr) {
    const value = clamp(Number(snr), Number(limits.snr_min_db), Number(limits.snr_max_db));
    if (!Number.isFinite(value)) return;
    dom.snrRange.value = String(value);
    syncControlsUI();
    scheduleLiveRun(80);
    showToast(`已把信噪比设为 ${value.toFixed(1)} dB，曲线会实时更新。`);
  }

  function initProbeInteractions() {
    if (dom.probeClear) {
      dom.probeClear.addEventListener('click', () => {
        clearPinnedProbe(true);
        showToast('已取消图表读数的固定。');
      });
    }

    [dom.constellationCanvas, dom.waveformCanvas, dom.spectrumCanvas, dom.berCanvas].forEach((canvas) => {
      if (!canvas) return;
      canvas.addEventListener('pointermove', (event) => {
        if (!state.lastResult || state.busy) return;
        const hit = hitOnCanvas(canvas, event);
        if (!hit) {
          canvas.style.cursor = '';
          queueTransientProbe(null);
          return;
        }
        canvas.style.cursor = 'pointer';
        queueTransientProbe(probeFromHit(hit));
      });
      canvas.addEventListener('pointerleave', () => {
        canvas.style.cursor = '';
        queueTransientProbe(null);
      });
      canvas.addEventListener('click', (event) => {
        if (!state.lastResult || state.busy) return;
        finishChartAnimation();
        const hit = hitOnCanvas(canvas, event);
        if (!hit) {
          if (state.pinnedProbe) clearPinnedProbe(false);
          return;
        }
        const probe = probeFromHit(hit);
        if (!probe) return;
        if (hit.type === 'ber') setSnrFromBer(hit.snr);
        togglePin(probe);
      });
    });

    if (dom.symbolTableBody) {
      const rowFromEvent = (event) => (
        event.target && typeof event.target.closest === 'function'
          ? event.target.closest('tr[data-symbol]')
          : null
      );
      const rowProbe = (row) => ({ type: 'symbol', symbol: Number(row.dataset.symbol), source: 'table' });

      dom.symbolTableBody.addEventListener('pointerover', (event) => {
        if (!state.lastResult || state.busy) return;
        const row = rowFromEvent(event);
        if (row) queueTransientProbe(rowProbe(row));
      });
      dom.symbolTableBody.addEventListener('pointerout', (event) => {
        const row = rowFromEvent(event);
        if (!row) return;
        if (event.relatedTarget && row.contains(event.relatedTarget)) return;
        queueTransientProbe(null);
      });
      dom.symbolTableBody.addEventListener('click', (event) => {
        if (!state.lastResult || state.busy) return;
        const row = rowFromEvent(event);
        if (!row) return;
        finishChartAnimation();
        togglePin(rowProbe(row));
      });
      dom.symbolTableBody.addEventListener('focusin', (event) => {
        if (!state.lastResult || state.busy) return;
        const row = rowFromEvent(event);
        if (row) queueTransientProbe(rowProbe(row));
      });
      dom.symbolTableBody.addEventListener('focusout', (event) => {
        const row = rowFromEvent(event);
        if (!row) return;
        if (event.relatedTarget && row.contains(event.relatedTarget)) return;
        queueTransientProbe(null);
      });
      dom.symbolTableBody.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const row = rowFromEvent(event);
        if (!row || event.target !== row) return;
        event.preventDefault();
        finishChartAnimation();
        togglePin(rowProbe(row));
      });
    }
  }

  function refreshLinkedKpiTargets() {
    const activeTargets = new Set(
      dom.kpiCards
        .filter((card) => card.classList.contains('is-linking'))
        .map((card) => card.dataset.chartTarget)
    );
    dom.resultPanels.forEach((panel) => panel.classList.toggle('is-linked', activeTargets.has(panel.id)));
  }

  function initKpiLinks() {
    dom.kpiCards.forEach((card) => {
      const on = () => {
        card.classList.add('is-linking');
        refreshLinkedKpiTargets();
      };
      const off = () => {
        card.classList.remove('is-linking');
        refreshLinkedKpiTargets();
      };
      const locate = () => {
        const target = byId(card.dataset.chartTarget);
        if (!target) return;
        dom.resultPanels.forEach((panel) => panel.classList.remove('is-link-flash'));
        target.classList.add('is-link-flash');
        window.clearTimeout(state.linkFlashTimer);
        state.linkFlashTimer = window.setTimeout(() => {
          target.classList.remove('is-link-flash');
        }, 1600);
        target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
      };

      card.addEventListener('pointerenter', on);
      card.addEventListener('pointerleave', off);
      card.addEventListener('focus', on);
      card.addEventListener('blur', off);
      card.addEventListener('click', locate);
      card.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        locate();
      });
    });
  }

  // ------------------------------------------------------------------------
  // 启动
  // ------------------------------------------------------------------------
  function init() {
    initControls();
    initGalleryEvents();
    renderGallery();
    initHistoryUI();
    initSources();
    initSidebar();
    initProbeInteractions();
    initKpiLinks();
    initGlobalKeyboard();
    initReveals();
    initNavObserver();
    initResizeHandling();
    setActiveSection('overview');
    updateMotionUI();
    runSimulation({ auto: true, silent: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
