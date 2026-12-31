"""Flask 接口测试：使用 Flask 测试客户端，不需要启动端口。"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import SOURCE_FILES, app


class ApiTests(unittest.TestCase):
    def setUp(self) -> None:
        app.config.update(TESTING=True)
        self.client = app.test_client()

    def test_index_page(self) -> None:
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn("PSK Lab", html)
        self.assertIn('id="bootstrap"', html)
        self.assertIn("调制解调仿真实验台", html)
        self.assertIn("app.js", html)
        self.assertIn("text/html", response.content_type)

        spa = self.client.get("/some/unknown/client/path")
        self.assertEqual(spa.status_code, 200)
        self.assertIn('id="bootstrap"', spa.get_data(as_text=True))

    def test_health(self) -> None:
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["engine"], "python-numpy")
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")

    def test_meta(self) -> None:
        data = self.client.get("/api/meta").get_json()
        self.assertEqual(set(data["schemes"]), {"BPSK", "QPSK", "8PSK"})
        self.assertEqual(len(data["ber_curves"]["snr_db"]), 29)
        self.assertEqual(data["defaults"]["modulation"], "QPSK")
        self.assertIn("full_name", data["schemes"]["QPSK"])
        self.assertEqual(data["schemes"]["QPSK"]["bits_per_symbol"], 2)
        self.assertEqual(len(data["schemes"]["8PSK"]["points"]), 8)

    def test_simulate_success(self) -> None:
        payload = {"modulation": "8PSK", "bits": "101101001011011010010111", "snr_db": 12.5, "carrier_ratio": 5}
        response = self.client.post("/api/simulate", json=payload)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content_type.split(";")[0], "application/json")
        data = response.get_json()
        self.assertEqual(data["scheme"]["name"], "8PSK")
        self.assertEqual(data["params"]["bits"], payload["bits"])
        self.assertEqual(data["params"]["snr_db"], 12.5)
        self.assertEqual(data["params"]["carrier_ratio"], 5)
        self.assertEqual(len(data["constellation"]["ideal"]), 8)
        self.assertIn("ber_curves", data)
        self.assertIsInstance(data["params"]["seed"], int)
        self.assertEqual(data["metrics"]["ber"], data["counts"]["bit_errors"] / data["counts"]["bits_total"])

    def test_simulate_seed_reproducible(self) -> None:
        payload = {"modulation": "QPSK", "bits": "1011010010110110", "snr_db": 3, "carrier_ratio": 4, "seed": 2026}
        a = self.client.post("/api/simulate", json=payload).get_json()
        b = self.client.post("/api/simulate", json=payload).get_json()
        self.assertEqual(a, b)
        self.assertEqual(a["params"]["seed"], 2026)

    def test_simulate_uses_defaults_for_missing_fields(self) -> None:
        response = self.client.post("/api/simulate", json={})
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertEqual(data["scheme"]["name"], "QPSK")
        self.assertEqual(data["params"]["bits"], "101101001011011010010111")

    def test_simulate_validation_errors(self) -> None:
        cases = [
            {"modulation": "16QAM"},
            {"bits": ""},
            {"bits": "102"},
            {"bits": "1" * 97},
            {"snr_db": -10},
            {"snr_db": 25},
            {"snr_db": "abc"},
            {"carrier_ratio": 9},
            {"carrier_ratio": 4.5},
            {"seed": -1},
        ]
        for patch in cases:
            payload = {"modulation": "QPSK", "bits": "1010", "snr_db": 10, "carrier_ratio": 4}
            payload.update(patch)
            with self.subTest(patch=patch):
                response = self.client.post("/api/simulate", json=payload)
                self.assertEqual(response.status_code, 400)
                data = response.get_json()
                self.assertIn("error", data)
                self.assertIsInstance(data["error"], str)
                self.assertGreater(len(data["error"]), 2)

    def test_simulate_rejects_non_object_or_malformed_json(self) -> None:
        for body in ("[]", '"hello"', "null", "123", "{not json"):
            with self.subTest(body=body):
                response = self.client.post("/api/simulate", data=body, content_type="application/json")
                self.assertEqual(response.status_code, 400)
                self.assertIn("error", response.get_json())

    def test_method_not_allowed(self) -> None:
        response = self.client.get("/api/simulate")
        self.assertEqual(response.status_code, 405)
        self.assertEqual(response.get_json()["error"], "请求方法不被允许。")

    def test_unknown_api_route_is_json(self) -> None:
        response = self.client.get("/api/not-a-real-route")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.get_json()["error"], "接口不存在。")

    def test_source_list_and_all_files_readable(self) -> None:
        data = self.client.get("/api/source").get_json()
        self.assertEqual({item["key"] for item in data["files"]}, set(SOURCE_FILES))
        for item in data["files"]:
            with self.subTest(key=item["key"]):
                response = self.client.get("/api/source", query_string={"file": item["key"]})
                self.assertEqual(response.status_code, 200)
                body = response.get_json()
                self.assertEqual(body["key"], item["key"])
                self.assertEqual(body["path"], item["path"])
                self.assertIn(body["label"], item["label"])
                self.assertGreater(len(body["code"]), 20)
                self.assertIn("key", body)

    def test_source_whitelist_blocks_unknown_and_traversal(self) -> None:
        for key in ("../app.py", "..\\app.py", "/etc/passwd", "secrets", "not-exist"):
            response = self.client.get("/api/source", query_string={"file": key})
            self.assertEqual(response.status_code, 404)
            self.assertEqual(response.get_json()["error"], "未找到该源码文件。")


if __name__ == "__main__":
    unittest.main()
