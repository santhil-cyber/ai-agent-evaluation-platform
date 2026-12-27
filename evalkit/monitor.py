"""Private live view of Protein GPT. Serves the dashboard on this computer only.

Reads anonymous daily totals with a read-only Redis token. Nothing is written to
disk or published, and the token never reaches the browser.
"""

import datetime
import functools
import json
import os
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx

IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
PREFIX = "pp-storefront-v1:"
KEYS = ("KV_REST_API_URL", "KV_REST_API_READ_ONLY_TOKEN")
FIELDS = [
    "messages",
    "ms",
    "ai",
    "rules",
    "ai_failed",
    "errors",
    "slow",
    "limited",
    "unanswered",
    "not_helpful",
    "allergy",
    "recommended",
    "cost_micros",
    "track_found",
    "track_missing",
    "track_errors",
]


def settings(path):
    """Take the two read-only values from the environment or one env file."""
    found = {k: os.environ[k] for k in KEYS if os.environ.get(k)}
    path = Path(path)
    if path.is_file():
        for line in path.read_text().splitlines():
            name, _, value = line.partition("=")
            if name.strip() in KEYS:
                found.setdefault(name.strip(), value.strip().strip("\"'"))
    if len(found) != len(KEYS):
        raise ValueError(f"Set {' and '.join(KEYS)}")
    return found


def pairs(value):
    if isinstance(value, dict):
        return value
    value = value or []
    return dict(zip(value[::2], value[1::2], strict=True))


def snapshot(config, now=None, days=30):
    now = now or datetime.datetime.now(IST)
    dates = [
        (now - datetime.timedelta(days=n)).date().isoformat()
        for n in reversed(range(days))
    ]
    commands = [["HGETALL", f"{PREFIX}chat-stats:{d}"] for d in dates]
    commands += [
        ["GET", f"{PREFIX}chat-spend:{dates[-1][:7]}"],
        ["LRANGE", f"{PREFIX}chat-questions", "0", "19"],
    ]
    response = httpx.post(
        config["KV_REST_API_URL"].rstrip("/") + "/pipeline",
        headers={"Authorization": "Bearer " + config["KV_REST_API_READ_ONLY_TOKEN"]},
        json=commands,
        timeout=10,
    )
    response.raise_for_status()
    results = response.json()
    if any("error" in r for r in results):
        raise ValueError("Redis refused a read")
    results = [r["result"] for r in results]
    rows = []
    for day, raw in zip(dates, results, strict=False):
        counts = pairs(raw)
        rows.append({"day": day, **{f: int(counts.get(f, 0)) for f in FIELDS}})
    return {
        "updated": now.isoformat(),
        "days": rows,
        "spentUsd": round(int(results[-2] or 0) / 1e6, 4),
        "questions": [json.loads(q) for q in results[-1] or []],
    }


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, load, **kwargs):
        self.load = load
        super().__init__(*args, **kwargs)

    def do_GET(self):
        # Refuse other host names, so a website cannot read this through DNS tricks.
        host = self.headers.get("Host", "").rsplit(":", 1)[0]
        if host not in ("127.0.0.1", "localhost"):
            return self.send_error(403)
        if self.path.split("?")[0] != "/live.json":
            return super().do_GET()
        try:
            status, body = 200, self.load()
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            # Only the error type, because messages can include the database address.
            status, body = 502, {"error": type(exc).__name__}
        raw = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *args):
        pass


def cached(load, seconds=15):
    lock = threading.Lock()
    saved = [0.0, None]

    def get():
        with lock:
            if saved[1] is None or time.monotonic() - saved[0] > seconds:
                saved[:] = [time.monotonic(), load()]
            return saved[1]

    return get


def server(config, folder, port=4238):
    handler = functools.partial(
        Handler, directory=str(folder), load=cached(lambda: snapshot(config))
    )
    return ThreadingHTTPServer(("127.0.0.1", port), handler)


def serve(env_file):
    folder = Path("dashboard/out")
    if not (folder / "index.html").is_file():
        raise ValueError("Build the dashboard first: cd dashboard && npm run build")
    live = server(settings(env_file), folder)
    print(f"Private live view: http://127.0.0.1:{live.server_port}/#live", flush=True)
    try:
        live.serve_forever()
    except KeyboardInterrupt:
        pass
