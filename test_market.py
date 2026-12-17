"""Offline regression checks for the market feed and indicator conventions."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import market


class MarketTests(unittest.TestCase):
    def test_windows_and_macd_seed(self):
        rows = [{"close": n, "volume": 10} for n in range(1, 21)]
        rows[-1]["volume"] = 20
        market.indicators(rows)
        self.assertIsNone(rows[3]["ma5"])
        self.assertEqual(rows[4]["ma5"], 3)
        self.assertEqual(rows[9]["ma10"], 5.5)
        self.assertIsNone(rows[18]["upper"])
        self.assertEqual(rows[-1]["ma20"], 10.5)
        self.assertAlmostEqual(rows[-1]["upper"], 10.5 + 2 * 33.25 ** .5, places=4)
        self.assertAlmostEqual(rows[-1]["lower"], 10.5 - 2 * 33.25 ** .5, places=4)
        self.assertEqual(rows[0]["macd"], 0)
        self.assertEqual(rows[1]["dif"], .0798)
        self.assertEqual(rows[1]["dea"], .016)
        self.assertEqual(rows[1]["macd"], .1276)
        self.assertFalse(rows[-2]["spike"])
        self.assertTrue(rows[-1]["spike"])

    def test_minute_volume_and_trading_hours(self):
        data = {"date": "20261216", "data": [
            "0930 10 10 10000", "0931 11 12 12200",
            "1200 11 12 12200", "1301 11 15 15500", "1530 11 16 16600"]}
        rows = market.intraday(data)
        self.assertEqual([r["volume"] for r in rows], [10, 2, 3])
        self.assertEqual(rows[1]["avg"], 10.167)
        self.assertEqual(rows[-1]["time"], "2026-12-16 13:01")

    def test_validation(self):
        self.assertEqual(market.symbol_for("000001"), "sz000001")
        self.assertEqual(market.symbol_for("600519"), "sh600519")
        self.assertEqual(market.symbol_for("920002"), "bj920002")
        with self.assertRaises(ValueError):
            market.get_market("000001", "other")
        with self.assertRaises(ValueError):
            market.symbol_for("1234")
        with self.assertRaises(ValueError):
            market.bar("2026-12-16", 12, 13, 10, 9, 100)

    def test_cache_isolation_and_stale_fallback(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(market, "DB", Path(temp)/"test.db"):
            with patch.object(market, "download", return_value={"code":"600519"}) as download:
                self.assertEqual(market.get_market("600519", "day")["mode"], "live")
                self.assertEqual(market.get_market("600519", "day")["mode"], "cache")
                self.assertEqual(download.call_count, 1)
            with patch.dict(market.TTL, day=0), patch.object(market, "download", side_effect=TimeoutError):
                with self.assertLogs(level="WARNING"):
                    self.assertEqual(market.get_market("600519", "day")["mode"], "stale")
                    with self.assertRaises(market.MarketError):
                        market.get_market("000001", "day")


if __name__ == "__main__":
    unittest.main()
