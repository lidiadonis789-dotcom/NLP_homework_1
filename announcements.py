"""Fetch, normalize and persist listed-company disclosures from CNINFO."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sqlite3
from threading import Lock
import time
import unicodedata
from urllib.parse import urlencode
from urllib.request import Request, urlopen

SOURCE = "巨潮资讯网"
ENDPOINT = "https://www.cninfo.com.cn/new/hisAnnouncement/query"
DB = Path(__file__).with_name("announcements.sqlite3")
CHINA = timezone(timedelta(hours=8))
FETCH_LOCK = Lock()
RULES = (
    ("定期报告", r"(?:年度|半年度|季度)报告"),
    ("分红与回购", r"分红|权益分派|利润分配|回购"),
    ("股东与股权", r"减持|增持|质押|股权|限售"),
    ("公司治理", r"董事会|股东会|股东大会|监事会|聘任"),
    ("经营与业绩", r"业绩|经营|合同|投资|生产"),
)


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_data(self, text):
        self.parts.append(text)


def clean(value):
    parser = PlainText()
    parser.feed(value or "")
    parser.close()
    normalized = unicodedata.normalize("NFKC", "".join(parser.parts))
    return " ".join("".join(ch for ch in normalized if unicodedata.category(ch) != "Cf").split())


@lru_cache(maxsize=1)
def stock_codes():
    with urlopen("https://www.cninfo.com.cn/new/data/szse_stock.json", timeout=12) as response:
        securities = json.load(response)["stockList"]
    return {row["code"]: row["orgId"] for row in securities if row["category"] == "A股"}


def fetch(query):
    fields = dict(pageNum=1, pageSize=20, column="szse", tabName="fulltext")
    if re.fullmatch(r"[0-9]{6}", query):
        org = stock_codes().get(query)
        if org is None:
            return []
        fields["stock"] = f"{query},{org}"
    else:
        fields["searchkey"] = query
    params = urlencode(fields)
    request = Request(ENDPOINT, data=params.encode(), headers={
        "User-Agent": "Mozilla/5.0", "Referer": "https://www.cninfo.com.cn/",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "Accept": "application/json",
    })
    with urlopen(request, timeout=12) as response:
        payload = json.load(response)
    if not isinstance(payload, dict) or "announcements" not in payload:
        raise ValueError("公告响应缺少数据字段")
    rows = payload["announcements"]
    if rows is None and payload.get("totalAnnouncement") == 0:
        return []
    if not isinstance(rows, list):
        raise ValueError("公告数据格式异常")
    return rows


def process(raw, query):
    results, seen_ids, seen_keys = [], set(), set()
    duplicates = filtered = 0
    for index, row in enumerate(raw):
        code = clean(row.get("secCode"))
        title = clean(row.get("announcementTitle"))
        doc_id = str(row.get("announcementId") or "")
        link = row.get("adjunctUrl") or ""
        timestamp = row.get("announcementTime")
        if (not re.fullmatch(r"(?:[036489][0-9]{5})", code)
                or (query.isascii() and query.isdigit() and code != query)
                or not title or not doc_id or not isinstance(timestamp, (int, float))
                or not re.fullmatch(r"finalpage/\d{4}-\d\d-\d\d/[A-Za-z0-9_.-]+\.pdf", link, re.I)):
            filtered += 1
            continue
        date = datetime.fromtimestamp(timestamp / 1000, CHINA).date().isoformat()
        key = (code, date, title)
        if doc_id in seen_ids or key in seen_keys:
            duplicates += 1
            continue
        seen_ids.add(doc_id)
        seen_keys.add(key)
        category = next((name for name, rule in RULES if re.search(rule, title)), "其他公告")
        results.append(dict(id=doc_id, code=code, company=clean(row.get("secName")),
                            title=title, published=date, category=category, source=SOURCE,
                            url="https://static.cninfo.com.cn/" + link, raw_index=index,
                            excerpt=clean(row.get("announcementContent"))))
    results.sort(key=lambda item: item["published"], reverse=True)
    return results, duplicates, filtered


def search(query):
    # Serialize cache misses so simultaneous requests do not duplicate upstream work.
    with FETCH_LOCK, closing(sqlite3.connect(DB)) as connection, connection:
        connection.execute("""CREATE TABLE IF NOT EXISTS searches (
            query TEXT PRIMARY KEY, fetched_at REAL NOT NULL, raw_json TEXT NOT NULL,
            clean_json TEXT NOT NULL, duplicates INTEGER NOT NULL, filtered INTEGER NOT NULL)""")
        cached = connection.execute(
            "SELECT fetched_at, raw_json, clean_json, duplicates, filtered FROM searches WHERE query=?",
            (query,),
        ).fetchone()
        mode = "cache"
        if cached is None or time.time() - cached[0] >= 300:
            try:
                raw = fetch(query)
                docs, duplicates, filtered = process(raw, query)
            except (OSError, ValueError, TypeError, AttributeError, KeyError):
                if cached is None:
                    raise LookupError("巨潮资讯暂时无法访问，请稍后重试") from None
                mode = "stale"
            else:
                cached = (time.time(), json.dumps(raw, ensure_ascii=False),
                          json.dumps(docs, ensure_ascii=False), duplicates, filtered)
                connection.execute("INSERT OR REPLACE INTO searches VALUES (?, ?, ?, ?, ?, ?)",
                                   (query, *cached))
                mode = "live"
        fetched, raw, docs, duplicates, filtered = cached
        return dict(query=query, source=SOURCE, mode=mode, raw=json.loads(raw), items=json.loads(docs),
                    fetched_at=datetime.fromtimestamp(fetched, CHINA).isoformat(timespec="seconds"),
                    duplicates=duplicates, filtered=filtered)
