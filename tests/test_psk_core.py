"""PSK Lab 仿真内核的自动化测试（标准库 unittest，无需额外依赖）。"""

from __future__ import annotations

import json
import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import psk_core
from psk_core import (
    CARRIER_MAX,
    CARRIER_MIN,
    SCHEMES,
    SAMPLE_RATE_PER_SYMBOL,
    SNR_MAX_DB,
    SNR_MIN_DB,
    get_meta,
    get_theory_curves,
    gray_decode,
    gray_encode,
    simulate_psk,
    theoretical_ber_union_bound,
)


class ConstellationTests(unittest.TestCase):
    def test_gray_code_roundtrip(self) -> None:
        for M in (2, 4, 8, 16):
            labels = [gray_encode(m) for m in range(M)]
            self.assertEqual(len(set(labels)), M)
            for m in range(M):
                self.assertEqual(gray_decode(gray_encode(m)), m)

    def test_three_schemes_and_constellation_energy(self) -> None:
        self.assertEqual(set(SCHEMES), {"BPSK", "QPSK", "8PSK"})
        for name, M, k in (("BPSK", 2, 1), ("QPSK", 4, 2), ("8PSK", 8, 3)):
            scheme = SCHEMES[name]
            self.assertEqual(scheme["M"], M)
            self.assertEqual(scheme["bits_per_symbol"], k)
            self.assertEqual(len(scheme["points"]), M)
            self.assertEqual(scheme["phase_spacing_deg"], 360.0 / M)
            self.assertAlmostEqual(scheme["min_distance"], 2 * math.sin(math.pi / M), places=3)
            self.assertAlmostEqual(scheme["spectral_efficiency"], k / 2.0)
            self.assertEqual(len({point["bits"] for point in scheme["points"]}), M)
            for point in scheme["points"]:
                energy = point["i"] ** 2 + point["q"] ** 2
                self.assertAlmostEqual(energy, 1.0, places=5)
                self.assertEqual(len(point["bits"]), k)

    def test_gray_adjacent_points_differ_by_one_bit(self) -> None:
        for name in ("QPSK", "8PSK"):
            points = SCHEMES[name]["points"]
            for i in range(len(points)):
                a = points[i]["bits"]
                b = points[(i + 1) % len(points)]["bits"]
                self.assertEqual(sum(x != y for x, y in zip(a, b)), 1, (name, a, b))


class TheoryTests(unittest.TestCase):
    def test_bpsk_bound_is_exact(self) -> None:
        for snr_db in (-4.0, 0.0, 5.0, 12.0):
            expected = 0.5 * math.erfc(math.sqrt(10 ** (snr_db / 10.0)))
            self.assertAlmostEqual(theoretical_ber_union_bound(2, snr_db), expected, places=12)

    def test_bounds_are_probabilities(self) -> None:
        for M in (2, 4, 8):
            for snr_db in (-4.0, 0.0, 6.0, 12.0, 24.0):
                value = theoretical_ber_union_bound(M, snr_db)
                self.assertGreaterEqual(value, 0.0)
                self.assertLessEqual(value, 0.5)

    def test_curve_metadata(self) -> None:
        curves = get_theory_curves()
        self.assertEqual(curves["snr_db"][0], SNR_MIN_DB)
        self.assertEqual(curves["snr_db"][-1], SNR_MAX_DB)
        self.assertEqual(len(curves["snr_db"]), 29)
        for name in SCHEMES:
            values = curves["curves"][name]
            self.assertEqual(len(values), len(curves["snr_db"]))
            for a, b in zip(values, values[1:]):
                self.assertGreaterEqual(a, b)
        # 在相同高信噪比下，8PSK 的联合界高于 QPSK，QPSK 高于 BPSK。
        high = len(curves["snr_db"]) - 1
        self.assertGreater(curves["curves"]["8PSK"][high], curves["curves"]["QPSK"][high])
        self.assertGreater(curves["curves"]["QPSK"][high], curves["curves"]["BPSK"][high])

    def test_meta_structure(self) -> None:
        meta = get_meta()
        self.assertIn("ber_curves", meta)
        self.assertEqual(meta["defaults"]["modulation"], "QPSK")
        self.assertEqual(meta["limits"]["samples_per_symbol"], SAMPLE_RATE_PER_SYMBOL)
        self.assertGreater(meta["limits"]["max_bits"], 0)


class SimulationTests(unittest.TestCase):
    def test_high_snr_roundtrip_all_modulations(self) -> None:
        cases = {
            "BPSK": "1011010010110110",
            "QPSK": "101101001011011010010111",
            "8PSK": "101101001011011010010111",
        }
        for name, bits in cases.items():
            for seed in (0, 7):
                result = simulate_psk(name, bits, 24, 4, seed)
                self.assertEqual(result["counts"]["bit_errors"], 0, (name, seed))
                self.assertEqual(result["counts"]["symbol_errors"], 0, (name, seed))
                self.assertTrue(result["bits_out"].startswith(bits), (name, seed))
                self.assertEqual(result["metrics"]["ber"], 0.0)
                self.assertEqual(result["metrics"]["ser"], 0.0)

    def test_padding_for_8psk(self) -> None:
        result = simulate_psk("8PSK", "10", 24, 4, seed=3)
        self.assertEqual(result["params"]["bits"], "10")
        self.assertEqual(result["params"]["padded_bits"], "100")
        self.assertEqual(result["counts"]["padding"], 1)
        self.assertEqual(result["counts"]["input_bits"], 2)
        self.assertEqual(result["counts"]["bits_total"], 3)
        self.assertEqual(result["counts"]["symbols"], 1)
        self.assertEqual(len(result["bits_out"]), 3)
        self.assertEqual(result["bits_out"][0], "1")
        self.assertEqual(len(result["symbol_table"]), 1)
        self.assertEqual(result["symbol_table"][0]["tx_bits"], "100")

    def test_single_bit_every_modulation(self) -> None:
        for name in SCHEMES:
            result = simulate_psk(name, "1", 24, 2, seed=11)
            self.assertEqual(result["counts"]["symbols"], 1)
            self.assertEqual(len(result["waveform"]["t"]), SAMPLE_RATE_PER_SYMBOL)
            self.assertEqual(len(result["bits_out"]), SCHEMES[name]["bits_per_symbol"])

    def test_noise_degrades_8psk(self) -> None:
        bits = "110100111000101101010011" * 4
        low = simulate_psk("8PSK", bits, -4, 4, seed=123)
        high = simulate_psk("8PSK", bits, 24, 4, seed=123)
        self.assertGreater(low["counts"]["bit_errors"], high["counts"]["bit_errors"])
        self.assertEqual(high["counts"]["bit_errors"], 0)
        self.assertGreater(low["metrics"]["theory_ber"], 0)
        self.assertLessEqual(low["metrics"]["theory_ber"], 0.5)

    def test_seed_reproducibility_and_optional_seed(self) -> None:
        a = simulate_psk("QPSK", "1011010010110110", 4, 4, seed=42)
        b = simulate_psk("QPSK", "1011010010110110", 4, 4, seed=42)
        self.assertEqual(a, b)
        self.assertEqual(a["params"]["seed"], 42)
        next_run = simulate_psk("QPSK", "1011010010110110", 4, 4, seed=43)
        self.assertNotEqual(a["constellation"]["cloud"], next_run["constellation"]["cloud"])
        random_seed = simulate_psk("BPSK", "1011001", 12, 4)
        self.assertIsInstance(random_seed["params"]["seed"], int)
        self.assertGreaterEqual(random_seed["params"]["seed"], 0)
        self.assertLess(random_seed["params"]["seed"], 2 ** 32)

    def test_metrics_and_payload_consistency(self) -> None:
        bits = "101101001011011010010111001011001110"
        for name in SCHEMES:
            result = simulate_psk(name, bits, 5, 4, seed=9)
            counts = result["counts"]
            metrics = result["metrics"]
            scheme = SCHEMES[name]
            k = scheme["bits_per_symbol"]
            self.assertEqual(counts["bits_total"], len(result["params"]["padded_bits"]))
            self.assertEqual(counts["bits_total"], len(result["bits_out"]))
            self.assertEqual(counts["symbols"] * k, counts["bits_total"])
            self.assertEqual(counts["padding"], (-len(bits)) % k)
            self.assertAlmostEqual(metrics["ber"], counts["bit_errors"] / counts["bits_total"])
            self.assertAlmostEqual(metrics["ser"], counts["symbol_errors"] / counts["symbols"])
            self.assertAlmostEqual(metrics["ebn0_db"], 5 - 10 * math.log10(k))
            self.assertEqual(metrics["spectral_efficiency"], k / 2.0)
            self.assertEqual(metrics["theory_ber"], theoretical_ber_union_bound(scheme["M"], 5))
            self.assertAlmostEqual(metrics["noise_sigma"], math.sqrt(0.5 / 10 ** (5 / 10)), places=4)

            # 图表数据结构
            constellation = result["constellation"]
            self.assertEqual(len(constellation["ideal"]), scheme["M"])
            self.assertEqual(len(constellation["decisions"]), counts["symbols"])
            self.assertEqual(len(constellation["cloud"]), constellation["cloud_count"])
            self.assertGreater(constellation["cloud_count"], 0)
            self.assertEqual(constellation["cloud_per_symbol"], 8)
            self.assertEqual(
                constellation["cloud_count"],
                counts["symbols"] * constellation["cloud_per_symbol"],
            )
            self.assertEqual(len(constellation["cloud"][0]), 2)

            waveform = result["waveform"]
            shown = min(counts["symbols"], 8)
            self.assertEqual(waveform["shown_symbols"], shown)
            self.assertEqual(waveform["total_symbols"], counts["symbols"])
            self.assertEqual(len(waveform["symbols"]), shown)
            self.assertEqual(len(waveform["t"]), shown * SAMPLE_RATE_PER_SYMBOL)
            self.assertEqual(len(waveform["tx"]), len(waveform["t"]))
            self.assertEqual(len(waveform["rx"]), len(waveform["t"]))
            self.assertEqual(waveform["symbols"][0]["bits"], result["params"]["padded_bits"][:k])

            # 连续示波器使用完整波形；原静态 waveform 仍只保留前 8 个符号。
            live = result["live_wave"]
            total_samples = counts["symbols"] * SAMPLE_RATE_PER_SYMBOL
            self.assertEqual(live["samples_per_symbol"], SAMPLE_RATE_PER_SYMBOL)
            self.assertEqual(len(live["tx"]), total_samples)
            self.assertEqual(len(live["rx"]), total_samples)
            self.assertEqual(len(live["symbols"]), counts["symbols"])
            self.assertEqual(live["symbols"][0]["index"], 1)
            self.assertEqual(live["symbols"][0]["bits"], result["params"]["padded_bits"][:k])
            self.assertEqual(live["symbols"][-1]["index"], counts["symbols"])
            self.assertEqual(live["tx"][: len(waveform["tx"])], waveform["tx"])
            self.assertEqual(live["rx"][: len(waveform["rx"])], waveform["rx"])

            spectrum = result["spectrum"]
            self.assertEqual(len(spectrum["freq"]), len(spectrum["db"]))
            self.assertGreater(len(spectrum["freq"]), 0)
            self.assertLessEqual(max(spectrum["freq"]), 16.0 + 1e-6)
            self.assertAlmostEqual(max(spectrum["db"]), 0.0, places=2)
            self.assertGreaterEqual(min(spectrum["db"]), -60.0)

            table = result["symbol_table"]
            self.assertEqual(len(table), min(counts["symbols"], 16))
            self.assertEqual(table[0]["index"], 1)
            self.assertEqual(table[0]["tx_bits"], result["params"]["padded_bits"][:k])
            self.assertEqual(table[0]["rx_bits"], result["bits_out"][:k])
            self.assertEqual(sum(row["error"] for row in table), min(counts["bit_errors"], sum(len(row["tx_bits"]) for row in table)))

            # 必须是严格合法的 JSON（无 NaN/Infinity，便于浏览器解析）
            text = json.dumps(result, ensure_ascii=False, allow_nan=False)
            self.assertEqual(json.loads(text)["params"]["modulation"], name)

    def test_table_is_limited_for_long_inputs(self) -> None:
        bits = "1011010010110110" * 6  # 96 bit
        result = simulate_psk("QPSK", bits, 10, 4, seed=2)
        self.assertEqual(len(result["params"]["bits"]), 96)
        self.assertEqual(result["counts"]["symbols"], 48)
        self.assertEqual(len(result["symbol_table"]), 16)
        self.assertEqual(result["waveform"]["shown_symbols"], 8)
        self.assertEqual(result["waveform"]["total_symbols"], 48)

    def test_carrier_ratios_all_demodulate(self) -> None:
        bits = "101101001011011010010111"
        for carrier in range(CARRIER_MIN, CARRIER_MAX + 1):
            result = simulate_psk("QPSK", bits, 24, carrier, seed=5)
            self.assertEqual(result["counts"]["bit_errors"], 0, carrier)
            self.assertEqual(result["params"]["carrier_ratio"], carrier)
            self.assertEqual(len(result["waveform"]["t"]), min(12, 8) * SAMPLE_RATE_PER_SYMBOL)

    def test_snr_extremes_are_supported(self) -> None:
        low = simulate_psk("BPSK", "1011010010110110", SNR_MIN_DB, 4, seed=1)
        high = simulate_psk("BPSK", "1011010010110110", SNR_MAX_DB, 4, seed=1)
        self.assertEqual(low["metrics"]["snr_db"], SNR_MIN_DB)
        self.assertEqual(high["metrics"]["snr_db"], SNR_MAX_DB)
        self.assertGreaterEqual(low["metrics"]["ber"], 0.0)
        self.assertLessEqual(low["metrics"]["ber"], 1.0)

    def test_noise_normalisation_matches_receiver_theory(self) -> None:
        """相关解调后的复噪声应满足每实维度方差 N0/2 = 1/(2·Es/N0)。"""
        bits = "101101001011011010010111001011001110" * 2  # 72 bit
        for name, M, k in (("BPSK", 2, 1), ("QPSK", 4, 2), ("8PSK", 8, 3)):
            power_sum = 0.0
            sample_count = 0
            for seed in range(12):
                result = simulate_psk(name, bits, 0, 4, seed=seed)
                padded = result["params"]["padded_bits"]
                decisions = result["constellation"]["decisions"]
                for i, pair in enumerate(decisions):
                    label = int(padded[i * k : (i + 1) * k], 2)
                    phase = 2.0 * math.pi * gray_decode(label) / M
                    # 复噪声能量 |n|^2 的期望为 N0（每实维度 N0/2）。
                    noise = complex(*pair) - complex(math.cos(phase), math.sin(phase))
                    power_sum += noise.real ** 2 + noise.imag ** 2
                    sample_count += 1
            measured_n0 = power_sum / sample_count
            self.assertAlmostEqual(measured_n0, 1.0, delta=0.16, msg=name)
            self.assertAlmostEqual(
                result["metrics"]["passband_noise_sigma"],
                math.sqrt(SAMPLE_RATE_PER_SYMBOL / 4.0),
                places=4,
            )

    def test_bits_with_whitespace_are_accepted(self) -> None:
        result = simulate_psk("BPSK", " 1011 0010 \n", 24, 4, seed=1)
        self.assertEqual(result["params"]["bits"], "10110010")
        self.assertEqual(result["counts"]["bit_errors"], 0)


class ValidationTests(unittest.TestCase):
    def test_invalid_modulation(self) -> None:
        with self.assertRaises(ValueError):
            simulate_psk("16QAM", "1010", 10, 4, seed=1)

    def test_invalid_bits(self) -> None:
        for bits in ("", "   ", "10201", "10x1", "1" * 97, None, 101):
            with self.subTest(bits=bits):
                with self.assertRaises(ValueError):
                    simulate_psk("QPSK", bits, 10, 4, seed=1)  # type: ignore[arg-type]

    def test_invalid_snr(self) -> None:
        for snr in (SNR_MIN_DB - 0.1, SNR_MAX_DB + 0.1, float("nan"), float("inf"), "abc", None):
            with self.subTest(snr=snr):
                with self.assertRaises(ValueError):
                    simulate_psk("QPSK", "1010", snr, 4, seed=1)  # type: ignore[arg-type]

    def test_invalid_carrier(self) -> None:
        for carrier in (CARRIER_MIN - 1, CARRIER_MAX + 1, 4.5, "abc", None, float("inf")):
            with self.subTest(carrier=carrier):
                with self.assertRaises(ValueError):
                    simulate_psk("QPSK", "1010", 10, carrier, seed=1)  # type: ignore[arg-type]

    def test_invalid_seed(self) -> None:
        for seed in (-1, 2 ** 32, "abc", 1.5):
            with self.subTest(seed=seed):
                with self.assertRaises(ValueError):
                    simulate_psk("QPSK", "1010", 10, 4, seed=seed)  # type: ignore[arg-type]

    def test_integer_valued_floats_are_accepted(self) -> None:
        result = simulate_psk("QPSK", "1010", 10.0, 4.0, seed=1.0)
        self.assertEqual(result["params"]["carrier_ratio"], 4)
        self.assertEqual(result["params"]["snr_db"], 10.0)


if __name__ == "__main__":
    unittest.main()
