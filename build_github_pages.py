"""Build the zero-backend edition of PSK Lab for GitHub Pages.

The original Flask application remains the reference implementation.  This
script renders its single-page template once with Flask, rewrites asset URLs
for a repository sub-path, and writes a complete static site into ``docs/``.
The page then uses the browser-side PSK engine + fetch adapter instead of
calling a Python server.

Run from any directory:
    python psk-lab/build_github_pages.py
"""

from __future__ import annotations

import json
import re
import shutil
import sys
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
DOCS_DIR = BASE_DIR / "docs"

SOURCE_FILES = [
    ("client", "static/js/psk-engine.js", "JavaScript · 浏览器仿真内核"),
    ("bridge", "static/js/static-api.js", "JavaScript · 静态接口适配"),
    ("frontend", "static/js/app.js", "JavaScript · 交互逻辑"),
    ("charts", "static/js/charts.js", "JavaScript · 图表引擎"),
    ("hero", "static/js/hero.js", "JavaScript · 星座动画"),
    ("style", "static/css/style.css", "CSS · 界面样式"),
    ("studio", "static/css/studio.css", "CSS · 暖纸实验台主题"),
    ("html", "docs/index.html", "HTML · 静态页面"),
    ("core", "psk_core.py", "Python · 原仿真内核（对照）"),
    ("tests", "tests/test_psk_core.py", "Python · 自动化测试"),
    ("app", "app.py", "Python · 本地 Flask 入口"),
    ("requirements", "requirements.txt", "依赖清单"),
]

HTML_REPLACEMENTS = [
    ("用 Python 驱动的交互式 PSK 调制解调仿真实验台", "可在浏览器中离线运行的交互式 PSK 调制解调仿真实验台"),
    ("一套真实运行的 Python 仿真引擎", "一套真实运行的浏览器仿真引擎"),
    ("Python 仿真引擎", "浏览器仿真引擎"),
    ("NumPy 数值计算 · Flask 接口", "JavaScript 数值计算 · 纯静态运行"),
    ("查看 Python 源码", "查看项目源码"),
    ("Python 引擎在线", "本地引擎在线"),
    ("Python 引擎即时重算", "浏览器引擎即时重算"),
    ("Python 引擎正在计算…", "浏览器引擎正在计算…"),
    ("Python · NumPy · Flask · Canvas 2D", "JavaScript · Canvas 2D · GitHub Pages"),
    ("从 Flask 路由到 NumPy 数值内核，全部真实可读。", "从浏览器端数值内核到交互逻辑，全部真实可读。"),
    ("PSK Lab / Python 3.10+", "PSK Lab / JavaScript 版"),
    ('<span id="sourcePath">psk_core.py</span><span id="sourceLabel">Python · 仿真内核</span>',
     '<span id="sourcePath">static/js/psk-engine.js</span><span id="sourceLabel">JavaScript · 浏览器仿真内核</span>'),
]

APP_REPLACEMENTS = [
    (
        "由 PSK Lab 自动生成 · 仿真内核：Python + NumPy · 每次运行均使用独立 AWGN 噪声样本",
        "由 PSK Lab 自动生成 · 仿真内核：浏览器端 JavaScript · 每次运行均使用独立 AWGN 噪声样本",
    ),
    (
        "无法连接仿真服务，请确认 Flask 服务正在运行。",
        "无法连接仿真服务，请刷新页面后重试。",
    ),
    (
        "调用 Flask /api/simulate 并渲染 KPI、图表、判决表",
        "调用本地仿真接口并渲染 KPI、图表、判决表（静态版由浏览器端数值内核响应）",
    ),
]


def replace_all(html: str, replacements: list[tuple[str, str]]) -> str:
    for old, new in replacements:
        if old not in html:
            print(f"[warn] copy source not found in index.html: {old[:52]!r}")
        html = html.replace(old, new)
    return html


def build() -> None:
    sys.path.insert(0, str(BASE_DIR))
    import app as flask_app  # local import so the script can live next to app.py
    from psk_core import get_meta

    # 1. Prepare a clean docs directory.
    if DOCS_DIR.exists():
        shutil.rmtree(DOCS_DIR)
    DOCS_DIR.mkdir(parents=True, exist_ok=True)

    # 2. Render the Flask page once.  This injects the canonical Python metadata
    #    into the bootstrap JSON used by the existing UI.
    client = flask_app.app.test_client()
    response = client.get("/")
    if response.status_code != 200:
        raise RuntimeError(f"Flask test client returned {response.status_code}")
    html = response.get_data(as_text=True)
    html = html.replace('="/static/', '="static/')
    if '="/static/' in html or "'/static/" in html:
        raise RuntimeError("Found an absolute /static URL that would break on GitHub Pages sub-paths")
    html = replace_all(html, HTML_REPLACEMENTS)

    # 3. Inject the browser-side stack before the existing chart/application scripts.
    marker = '<script src="static/js/charts.js" defer></script>'
    if marker not in html:
        raise RuntimeError("Could not locate charts.js script tag in rendered HTML")
    injected = (
        '<meta name="psk-runtime" content="browser-javascript">\n'
        '  <script src="static/js/psk-static-data.js" defer></script>\n'
        '  <script src="static/js/psk-engine.js" defer></script>\n'
        '  <script src="static/js/static-api.js" defer></script>\n'
        f'  {marker}'
    )
    html = html.replace(marker, injected, 1)
    (DOCS_DIR / "index.html").write_text(html, encoding="utf-8")
    (DOCS_DIR / "404.html").write_text(html, encoding="utf-8")
    (DOCS_DIR / ".nojekyll").write_text("", encoding="utf-8")
    (DOCS_DIR / "robots.txt").write_text("User-agent: *\nAllow: /\n", encoding="utf-8")

    # 4. Copy assets and make the small text changes needed in the static app copy.
    static_source = BASE_DIR / "static"
    static_dest = DOCS_DIR / "static"
    shutil.copytree(static_source, static_dest, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    app_js_path = DOCS_DIR / "static" / "js" / "app.js"
    app_js = app_js_path.read_text(encoding="utf-8")
    for old, new in APP_REPLACEMENTS:
        if old not in app_js:
            print(f"[warn] copy source not found in app.js: {old[:52]!r}")
        app_js = app_js.replace(old, new)
    app_js_path.write_text(app_js, encoding="utf-8")

    # 5. Generate the only data file the static app needs at runtime:
    #    page metadata + source viewer whitelist/text.  No server APIs involved.
    meta = get_meta()
    files = []
    sources = {}
    for key, rel_path, label in SOURCE_FILES:
        if rel_path.startswith("docs/"):
            rel_for_viewer = rel_path[len("docs/"):]
            target = DOCS_DIR / rel_for_viewer
        else:
            rel_for_viewer = rel_path
            target = BASE_DIR / rel_path
        if not target.exists():
            raise FileNotFoundError(f"Source viewer file missing: {target}")
        files.append({"key": key, "path": rel_for_viewer, "label": label})
        sources[key] = {
            "path": rel_for_viewer,
            "label": label,
            "language": "python" if rel_path.endswith(".py") else "code",
            "code": target.read_text(encoding="utf-8"),
        }
    payload = {"meta": meta, "files": files, "sources": sources, "runtime": "github-pages-static"}
    data_js = "/* Generated by psk-lab/build_github_pages.py. Do not hand-edit. */\nwindow.PSK_STATIC_DATA = " + json.dumps(
        payload, ensure_ascii=False, separators=(",", ":")
    ) + ";\n"
    (DOCS_DIR / "static" / "js" / "psk-static-data.js").write_text(data_js, encoding="utf-8")

    # 6. Report build artefacts.
    files_written = sum(1 for p in DOCS_DIR.rglob("*") if p.is_file())
    size = sum(p.stat().st_size for p in DOCS_DIR.rglob("*") if p.is_file())
    print(f"Built GitHub Pages site: {DOCS_DIR}")
    print(f"  files: {files_written}; size: {size / 1024:.1f} KiB")
    print(f"  entry: {DOCS_DIR / 'index.html'}")
    print(f"  workbench: {DOCS_DIR / 'index.html'}#workbench")
    # Quick structural sanity checks.
    if "psk-engine.js" not in html or "static-api.js" not in html or "psk-static-data.js" not in html:
        raise RuntimeError("Static scripts were not injected into index.html")
    if "{{" in html or "{%" in html:
        raise RuntimeError("Unrendered Jinja template syntax remains in output")
    if len(meta.get("schemes", {})) != 3:
        raise RuntimeError("Unexpected metadata payload")
    print("  checks: relative assets, no Jinja syntax, three PSK schemes — OK")


if __name__ == "__main__":
    build()
