"""Course stock service. Start with python stock_server.py."""
from pathlib import Path
import re
from announcements import search
from market import get_market, MarketError
from urllib.parse import parse_qs, urlsplit
from test_server import HOST, TestHandler, ThreadingHTTPServer

PORT = 22959
ASSETS = {
    "/": ("stock.html", "text/html"),
    "/index.html": ("stock.html", "text/html"),
    "/dashboard.css": ("dashboard.css", "text/css"),
    "/dashboard.js": ("dashboard.js", "application/javascript"),
    "/charts.js": ("charts.js", "application/javascript"),
    "/echarts.min.js": ("echarts.min.js", "application/javascript"),
    "/announcements": ("stock.html", "text/html"),
    "/disclosures.js": ("disclosures.js", "application/javascript"),
}

QUOTES = {"600519": ("贵州茅台", 1510., 1500.), "000001": ("平安银行", 11.8, 12.),
          "300750": ("宁德时代", 250., 250.)}


class StockHandler(TestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        if url.path in ASSETS:
            filename, mime = ASSETS[url.path]
            body = Path(__file__).with_name(filename).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mime + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(body)
        elif url.path == "/api/market":
            args = parse_qs(url.query)
            try:
                payload = get_market(args.get("code", [""])[0], args.get("period", ["day"])[0])
            except ValueError as error:
                self._send_json(400, {"error": str(error)})
            except MarketError as error:
                self._send_json(502, {"error": str(error)})
            else:
                self._send_json(200, payload)
        elif url.path == "/api/announcements":
            query = parse_qs(url.query).get("q", [""])[0].strip()
            if not query or len(query) > 60 or (query.isdigit() and not re.fullmatch("[0-9]{6}", query)):
                self._send_json(400, {"error": "请输入六位股票代码或 1–60 字的关键词"})
                return
            try:
                payload = search(query)
            except LookupError as error:
                self._send_json(502, {"error": str(error)})
            else:
                self._send_json(200, payload)
        elif url.path == "/api/quote":
            code = parse_qs(url.query).get("code", [""])[0]
            if not re.fullmatch("[0-9]{6}", code):
                self._send_json(400, {"error": "请输入六位股票代码"})
            elif code not in QUOTES:
                self._send_json(404, {"error": "模拟样本中没有此代码"})
            else:
                name, price, previous = QUOTES[code]
                self._send_json(200, dict(code=code, name=name, price=price,
                                          previous=previous, source="模拟行情"))
        else:
            super().do_GET()


if __name__ == "__main__":
    with ThreadingHTTPServer((HOST, PORT), StockHandler) as server:
        print(f"Stock server listening on {HOST}:{PORT}", flush=True)
        server.serve_forever()
