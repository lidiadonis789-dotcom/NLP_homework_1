"""Unadjusted A-share bars, intraday trades and server-side technical indicators."""
from contextlib import closing
from datetime import datetime
from http.client import HTTPException
import json
import logging
import math
from pathlib import Path
import re
import sqlite3
import ssl
from statistics import pstdev
from threading import Lock
import time
from urllib.request import Request, urlopen

from announcements import CHINA

DB = Path(__file__).with_name("market.sqlite3")
TTL = {"day": 120, "minute": 30, "5m": 60}
LOCKS = [Lock() for _ in range(32)]
TLS = ssl.create_default_context()


class MarketError(Exception):
    """No usable market response or cached data."""


def symbol_for(code):
    if not re.fullmatch(r"(?:60[0135]|68[89]|00[0123]|30[01]|920)[0-9]{3}", code):
        raise ValueError("请输入沪深北 A 股六位代码，例如 600519、000001 或 920002")
    return {"6": "sh", "9": "bj"}.get(code[0], "sz") + code


def request_json(url):
    request = Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
    with urlopen(request, timeout=9, context=TLS) as response:
        return json.load(response)


def number(value):
    x = float(value)
    if not math.isfinite(x) or x < 0:
        raise ValueError("invalid price or volume")
    return x


def bar(label, opening, close, high, low, volume):
    opening, close, high, low, volume = map(number, (opening, close, high, low, volume))
    if not 0 < low <= min(opening, close) <= max(opening, close) <= high:
        raise ValueError("inconsistent OHLC")
    return dict(time=label, open=opening, close=close, high=high, low=low, volume=volume)


def intraday(data):
    date = datetime.strptime(data["date"], "%Y%m%d").date().isoformat()
    result = []
    previous = 0
    for point in data["data"]:
        clock, price, total, amount = point.split()[:4]
        # Exclude after-hours fixed price trades. Volume is cumulative in lots.
        if not ("0930" <= clock <= "1130" or "1300" <= clock <= "1500"):
            continue
        moment = datetime.strptime(clock, "%H%M").strftime("%H:%M")
        total = number(total)
        if total < previous or not number(price):
            raise ValueError("invalid intraday tick")
        result.append(dict(time=date + " " + moment, close=number(price),
                           volume=total - previous,
                           avg=round(number(amount) / (100 * total), 3) if total else None))
        previous = total
    return result


def indicators(bars):
    """Calculate over the entire available history, before viewport slicing."""
    closes = []
    fast = slow = bars[0]["close"]
    signal = 0
    for i, row in enumerate(bars):
        price = row["close"]
        closes.append(price)
        for n in (5, 10, 20):
            row[f"ma{n}"] = round(sum(closes[-n:]) / n, 4) if i >= n - 1 else None
        row["upper"] = row["lower"] = None
        if i >= 19:
            mid = sum(closes[-20:]) / 20
            spread = 2 * pstdev(closes[-20:])
            row.update(upper=round(mid + spread, 4), lower=round(mid - spread, 4))
        fast += 2 / 13 * (price - fast)
        slow += 2 / 27 * (price - slow)
        diff = fast - slow
        signal += 2 / 10 * (diff - signal)
        row.update(dif=round(diff, 4), dea=round(signal, 4),
                   macd=round(2 * (diff - signal), 4))
        base = sum(b["volume"] for b in bars[i-5:i]) / 5 if i >= 5 else 0
        row["spike"] = bool(base and row["volume"] >= 2 * base)


def download(code, period, name=None):
    symbol = symbol_for(code)
    if period == "5m":
        url = ("https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData"
               f"?symbol={symbol}&scale=5&ma=no&datalen=480")
        data = request_json(url)
        if not isinstance(data, list) or not data:
            raise MarketError("该证券暂无五分钟行情")
        rows = [bar(datetime.strptime(r["day"], "%Y-%m-%d %H:%M:%S").strftime("%Y-%m-%d %H:%M"),
                    r["open"], r["close"], r["high"], r["low"], number(r["volume"]) / 100)
                for r in data]
        source = "新浪财经"
        previous = rows[-2]["close"] if len(rows) > 1 else None
    else:
        if period == "day":
            url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={symbol},day,,,420,"
        else:
            url = f"https://ifzq.gtimg.cn/appstock/app/minute/query?code={symbol}"
        payload = request_json(url)
        data = payload["data"].get(symbol)
        if not data:
            raise MarketError("未找到该证券的行情，请核对股票代码")
        quote = data["qt"][symbol]
        if quote[2] != code:
            raise ValueError("symbol mismatch")
        source, name = "腾讯证券", quote[1]
        if period == "minute":
            rows = intraday(data["data"])
        else:
            rows = [bar(datetime.strptime(r[0], "%Y-%m-%d").date().isoformat(), *r[1:6])
                    for r in data["day"]]
        previous = number(quote[4]) or None
        if period == "day" and len(rows) > 1 and quote[30][:8] != rows[-1]["time"].replace("-", ""):
            previous = rows[-2]["close"]
    if not rows or any(a["time"] >= b["time"] for a, b in zip(rows, rows[1:])):
        raise MarketError("行情序列为空或时间顺序异常")
    indicators(rows)
    return dict(code=code, name=name, period=period, source=source, previous=previous,
                exchange=symbol[:2].upper(), bars=rows,
                fetched_at=datetime.now(CHINA).isoformat(timespec="seconds"))


def get_market(code, period):
    symbol_for(code)
    if period not in TTL:
        raise ValueError("不支持的行情周期")
    # A five-minute response may need the daily name. Never acquire two locks.
    name = get_market(code, "day")["name"] if period == "5m" else None
    with LOCKS[hash((code, period)) % len(LOCKS)], closing(sqlite3.connect(DB, timeout=8)) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS market (
            code TEXT, period TEXT, fetched REAL, payload TEXT,
            PRIMARY KEY(code, period))""")
        cached = db.execute("SELECT fetched,payload FROM market WHERE code=? AND period=?",
                            (code, period)).fetchone()
        if cached and time.time() - cached[0] < TTL[period]:
            return dict(json.loads(cached[1]), mode="cache")
        try:
            result = download(code, period, name)
        except (HTTPException, OSError, LookupError, ValueError, TypeError, AttributeError, MarketError) as exc:
            logging.warning("Market %s %s: %s", code, period, exc)
            if cached:
                return dict(json.loads(cached[1]), mode="stale")
            if isinstance(exc, MarketError):
                raise
            raise MarketError("行情源暂时无法返回数据，请稍后重试") from exc
        with db:
            db.execute("INSERT OR REPLACE INTO market VALUES (?,?,?,?)",
                       (code, period, time.time(), json.dumps(result, ensure_ascii=False, allow_nan=False)))
        return dict(result, mode="live")
