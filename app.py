"""PSK Lab —— 基于 Python + Flask 的 PSK 调制解调仿真实验台。

启动：
    python app.py                 # http://127.0.0.1:8000
    python app.py --port 8080     # 自定义端口
"""

from __future__ import annotations

import argparse
from pathlib import Path

from flask import Flask, jsonify, render_template, request

from psk_core import (
    DEFAULT_BITS,
    DEFAULT_CARRIER,
    DEFAULT_MODULATION,
    DEFAULT_SNR_DB,
    get_meta,
    simulate_psk,
)

BASE_DIR = Path(__file__).resolve().parent

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 32 * 1024  # 请求体上限，防止滥用
app.json.ensure_ascii = False
app.json.sort_keys = False

# 允许在网页「查看源码」中展示的项目文件（白名单）
SOURCE_FILES: dict[str, tuple[str, str]] = {
    "core": ("psk_core.py", "Python · 仿真内核"),
    "app": ("app.py", "Python · Flask 接口"),
    "tests": ("tests/test_psk_core.py", "Python · 自动化测试"),
    "charts": ("static/js/charts.js", "JavaScript · 图表引擎"),
    "hero": ("static/js/hero.js", "JavaScript · 星座动画"),
    "frontend": ("static/js/app.js", "JavaScript · 交互逻辑"),
    "style": ("static/css/style.css", "CSS · 界面样式"),
    "studio": ("static/css/studio.css", "CSS · 暖纸实验台主题"),
    "html": ("templates/index.html", "HTML · 页面结构"),
    "requirements": ("requirements.txt", "依赖清单"),
}


@app.after_request
def add_safe_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/")
def index():
    """返回单页工作台；所有图表与仿真结果都在浏览器中动态渲染。"""
    return render_template("index.html", meta=get_meta())


@app.get("/api/health")
def api_health():
    return jsonify(
        {
            "status": "ok",
            "service": "psk-lab",
            "engine": "python-numpy",
            "version": "1.0.0",
        }
    )


@app.get("/api/meta")
def api_meta():
    """星座图鉴、默认参数和理论 BER 曲线。"""
    return jsonify(get_meta())


@app.post("/api/simulate")
def api_simulate():
    """运行一次 PSK 调制解调仿真，返回图表所需数据。

    请求 JSON 字段：modulation、bits、snr_db、carrier_ratio、seed(可选)。
    参数不合法时返回 400 与中文可读的 error 字段。
    """
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "请求体必须是 JSON 对象。"}), 400
    try:
        result = simulate_psk(
            modulation=payload.get("modulation", DEFAULT_MODULATION),
            bits=payload.get("bits", DEFAULT_BITS),
            snr_db=payload.get("snr_db", DEFAULT_SNR_DB),
            carrier_ratio=payload.get("carrier_ratio", DEFAULT_CARRIER),
            seed=payload.get("seed"),
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception:  # 不向客户端泄漏堆栈；日志中保留细节
        app.logger.exception("PSK simulation failed")
        return jsonify({"error": "仿真引擎内部错误，请稍后重试。"}), 500
    return jsonify(result)


@app.get("/api/source")
def api_source():
    """查看源码：无参数时返回文件目录，带 ?file=<key> 时返回对应内容。"""
    key = request.args.get("file")
    if not key:
        return jsonify(
            {
                "files": [
                    {"key": k, "path": path, "label": label}
                    for k, (path, label) in SOURCE_FILES.items()
                ]
            }
        )
    if key not in SOURCE_FILES:
        return jsonify({"error": "未找到该源码文件。"}), 404
    path_str, label = SOURCE_FILES[key]
    target = (BASE_DIR / path_str).resolve()
    try:
        target.relative_to(BASE_DIR)
        code = target.read_text(encoding="utf-8")
    except (ValueError, OSError):
        return jsonify({"error": "源码文件暂时不可读取。"}), 404
    return jsonify(
        {"key": key, "path": path_str, "label": label, "language": "python" if path_str.endswith(".py") else "code", "code": code}
    )


@app.errorhandler(404)
def not_found(_error):
    if request.path.startswith("/api/"):
        return jsonify({"error": "接口不存在。"}), 404
    # 单页应用：未知前端路径也回到首页
    return render_template("index.html", meta=get_meta()), 200


@app.errorhandler(405)
def method_not_allowed(_error):
    if request.path.startswith("/api/"):
        return jsonify({"error": "请求方法不被允许。"}), 405
    return "Method Not Allowed", 405


@app.errorhandler(413)
def too_large(_error):
    return jsonify({"error": "请求体过大。"}), 413


@app.errorhandler(500)
def server_error(_error):
    if request.path.startswith("/api/"):
        return jsonify({"error": "服务器内部错误。"}), 500
    return "Internal Server Error", 500


def main() -> None:
    parser = argparse.ArgumentParser(description="PSK Lab —— PSK 调制解调仿真实验台")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址（默认 127.0.0.1）")
    parser.add_argument("--port", type=int, default=8000, help="监听端口（默认 8000）")
    parser.add_argument("--debug", action="store_true", help="开启调试模式")
    args = parser.parse_args()
    print(f"\n  PSK Lab 已启动 → http://{args.host}:{args.port}\n")
    app.run(host=args.host, port=args.port, debug=args.debug, use_reloader=args.debug)


if __name__ == "__main__":
    main()
