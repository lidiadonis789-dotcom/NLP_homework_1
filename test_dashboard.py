"""Offline checks for the shared HTTP entry point and disclosure data contract."""
import json
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import build_opener, ProxyHandler

import announcements
from install_release import FILES
from stock_server import ASSETS, StockHandler, ThreadingHTTPServer


class DashboardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), StockHandler)
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.client = build_opener(ProxyHandler({}))

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def get(self, path):
        with self.client.open(f"http://127.0.0.1:{self.server.server_port}{path}", timeout=5) as response:
            return response.read().decode("utf-8")

    def test_dashboard_and_disclosures_share_one_entry(self):
        html = self.get("/")
        self.assertEqual(html, self.get("/announcements?q=600519"))
        for element in ("marketView", "disclosureView", "search"):
            self.assertEqual(html.count(f'id="{element}"'), 1)
        for path, (filename, _) in ASSETS.items():
            self.assertIn(filename, FILES)
            if filename.endswith((".css", ".js")):
                self.assertIn(f'"{path}"', html)
                self.assertTrue(self.get(path))

    def test_announcement_linkage_and_cache(self):
        first = dict(secCode="600519", secName="贵州茅台", announcementId="1001",
                     announcementTitle="<em>年度报告</em>　摘要", announcementTime=1704153600000,
                     adjunctUrl="finalpage/2024-01-02/1001.PDF")
        recent = dict(first, announcementId="1002", announcementTitle="回购方案",
                      announcementTime=1704240000000, adjunctUrl="finalpage/2024-01-03/1002.PDF")
        rows = [first, dict(first, announcementId="1003"), dict(first, secCode="000001"), recent]
        with tempfile.TemporaryDirectory() as folder, \
                patch.object(announcements, "DB", Path(folder) / "test.sqlite3"), \
                patch.object(announcements, "fetch", return_value=rows) as fetch:
            path = "/api/announcements?q=600519"
            data = json.loads(self.get(path))
            self.assertEqual((data["duplicates"], data["filtered"]), (1, 1))
            self.assertEqual([item["title"] for item in data["items"]], ["回购方案", "年度报告 摘要"])
            self.assertEqual(data["items"][0]["category"], "分红与回购")
            for item in data["items"]:
                self.assertEqual(data["raw"][item["raw_index"]]["announcementId"], item["id"])
            self.assertEqual(json.loads(self.get(path))["mode"], "cache")
            fetch.assert_called_once_with("600519")

    def test_reject_partial_codes(self):
        with self.assertRaises(HTTPError) as error:
            self.get("/api/announcements?q=123")
        self.assertEqual(error.exception.code, 400)
        error.exception.close()


if __name__ == "__main__":
    unittest.main()
