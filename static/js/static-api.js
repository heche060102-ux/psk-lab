/* PSK Lab · GitHub Pages 静态运行适配层
 * ---------------------------------------------------------------
 * 静态站点没有 Flask 后端。本文件在 app.js 启动前接管 window.fetch，
 * 把原有的 /api/health、/api/meta、/api/simulate、/api/source 请求
 * 直接交给浏览器端数值内核处理，从而复用原来的全部界面与交互代码。
 *
 * 构建脚本会生成 window.PSK_STATIC_DATA（元数据、源码白名单与源码文本）。
 * 本文件不依赖后端，也不发送任何网络请求。
 */
(function () {
  'use strict';

  const data = window.PSK_STATIC_DATA;
  const engine = window.PSKStaticEngine;
  if (!data || !engine) {
    console.error('PSK Lab 静态数据或浏览器端仿真内核未加载。');
    return;
  }

  const nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

  function jsonResponse(payload, status) {
    return new Response(JSON.stringify(payload), {
      status: status || 200,
      headers: JSON_HEADERS
    });
  }

  function apiError(message, status) {
    return jsonResponse({ error: message }, status || 400);
  }

  function sourceList() {
    return { files: data.files.map(({ key, path, label }) => ({ key, path, label })) };
  }

  function sourcePayload(key) {
    const item = data.sources && data.sources[key];
    if (!item) return null;
    return {
      key,
      path: item.path,
      label: item.label,
      language: item.language,
      code: item.code
    };
  }

  async function handleApi(url, init) {
    const method = String((init && init.method) || 'GET').toUpperCase();
    const path = url.pathname;

    if (path.endsWith('/api/health')) {
      if (method !== 'GET') return apiError('请求方法不被允许。', 405);
      return jsonResponse({
        status: 'ok',
        service: 'psk-lab',
        engine: 'browser-javascript',
        mode: 'static',
        version: '1.0.0'
      });
    }

    if (path.endsWith('/api/meta')) {
      if (method !== 'GET') return apiError('请求方法不被允许。', 405);
      return jsonResponse(data.meta);
    }

    if (path.endsWith('/api/simulate')) {
      if (method !== 'POST') return apiError('请求方法不被允许。', 405);
      let payload;
      try {
        payload = JSON.parse(String((init && init.body) || ''));
      } catch (error) {
        return apiError('请求体必须是 JSON 对象。', 400);
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return apiError('请求体必须是 JSON 对象。', 400);
      }
      try {
        return jsonResponse(engine.simulatePsk(payload));
      } catch (error) {
        if (error instanceof Error) return apiError(error.message, 400);
        return apiError('仿真引擎内部错误，请稍后重试。', 500);
      }
    }

    if (path.endsWith('/api/source')) {
      if (method !== 'GET') return apiError('请求方法不被允许。', 405);
      const key = url.searchParams.get('file');
      if (!key) return jsonResponse(sourceList());
      const payload = sourcePayload(key);
      if (!payload) return apiError('未找到该源码文件。', 404);
      return jsonResponse(payload);
    }

    return apiError('接口不存在。', 404);
  }

  function install() {
    const wrappedFetch = function (input, init) {
      let url;
      try {
        url = new URL(typeof input === 'string' ? input : String(input && input.url ? input.url : input), window.location.href);
      } catch (error) {
        url = null;
      }
      if (url && /^\/api\/[A-Za-z0-9_-]+$/.test(url.pathname)) return handleApi(url, init);
      if (nativeFetch) return nativeFetch(input, init);
      return Promise.reject(new TypeError('当前环境不支持网络请求。'));
    };
    window.fetch = wrappedFetch;
    window.PSKStaticApi = {
      mode: 'github-pages-static',
      engine: 'browser-javascript',
      sourceKeys: Object.keys(data.sources || {})
    };
  }

  install();
})();
