"""Install one staged release on the course server, preserving local databases."""
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from urllib.request import build_opener, ProxyHandler

ROOT = Path.home() / "course-stock"
STAGE = Path(__file__).resolve().parent
PORT = 22959
FILES = ["stock_server.py", "stock.html", "disclosures.js", "announcements.py", "market.py",
         "test_server.py", "dashboard.css", "dashboard.js", "charts.js", "echarts.min.js",
         "echarts-LICENSE.txt", "echarts-NOTICE.txt"]
client = build_opener(ProxyHandler({}))


def running_service():
    output = subprocess.check_output(["ss", "-H", "-ltnp", "sport", "=", f":{PORT}"], text=True)
    if not output.strip():
        return None
    match = re.search(r"pid=(\d+)", output)
    if not match:
        raise RuntimeError("Unable to verify listener ownership")
    pid = int(match[1])
    proc = Path("/proc") / str(pid)
    args = (proc / "cmdline").read_bytes().split(b"\0")
    if (proc / "cwd").resolve() != ROOT.resolve() or b"stock_server.py" not in args:
        raise RuntimeError("Port belongs to a different service")
    return pid


def start():
    with (ROOT / "server.log").open("ab") as log:
        return subprocess.Popen([sys.executable, "-u", "stock_server.py"], cwd=ROOT,
                                stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)


def verify(child):
    for _ in range(30):
        if child.poll() is not None:
            raise RuntimeError("New process exited")
        try:
            with client.open(f"http://127.0.0.1:{PORT}/health", timeout=2) as response:
                if json.load(response)["status"] == "ok":
                    break
        except OSError:
            time.sleep(.25)
    else:
        raise RuntimeError("Health check timed out")
    for path in ("/", "/announcements", "/disclosures.js"):
        with client.open(f"http://127.0.0.1:{PORT}{path}", timeout=3) as r:
            if r.read() != (ROOT / ("disclosures.js" if path.endswith(".js") else "stock.html")).read_bytes():
                raise RuntimeError("Missing dashboard asset: " + path)
    for period in ("day", "minute", "5m"):
        with client.open(f"http://127.0.0.1:{PORT}/api/market?code=600519&period={period}", timeout=30) as r:
            data = json.load(r)
            if not data["bars"] or "macd" not in data["bars"][-1]:
                raise RuntimeError("Incomplete market response")
            print(period, len(data["bars"]), data["mode"], flush=True)


def install():
    ROOT.mkdir(exist_ok=True)
    previous = running_service()
    backup = Path(tempfile.mkdtemp(dir=ROOT, prefix="backup-"))
    changed = []
    child = None
    stopped = False
    try:
        for name in FILES:
            src, dst = STAGE / name, ROOT / name
            if dst.exists():
                if dst.read_bytes() == src.read_bytes():
                    continue
                shutil.copy2(dst, backup / name)
            src.replace(dst)
            changed.append(name)
        if previous:
            os.kill(previous, signal.SIGTERM)
            stopped = True
            for _ in range(30):
                if running_service() is None:
                    break
                time.sleep(.2)
        child = start()
        verify(child)
    except Exception:
        if child and child.poll() is None:
            child.terminate()
            child.wait(timeout=5)
        for name in reversed(changed):
            dst = ROOT / name
            if (backup / name).exists():
                (backup / name).replace(dst)
            else:
                dst.unlink()
        if stopped and running_service() is None:
            start()
        raise
    print("Stage 3 verified on port", PORT, "PID", child.pid, flush=True)


if __name__ == "__main__":
    import fcntl
    ROOT.mkdir(exist_ok=True)
    with (ROOT / ".deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        install()
