"""Run the real Protein GPT handler, old code against new, in a sealed copy.

The copy has no credentials, no Redis and no network client. Its only way out is
a model request, which this process sends through the budget ledger.
"""

import datetime
import hashlib
import json
import re
import shutil
import sqlite3
import subprocess
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

from .live import BudgetStop, Client
from .protein_cases import suite

BASE = "64388237e3a023256cf2d9e38b9cf5103d36888f"
MODEL = "google/gemini-2.5-flash-lite"
WANTED = re.compile(r"api/(chat\.js|lib/(chatbot-[\w-]+\.js(on)?|catalog-reply\.js))$")
# Storage and store API modules are replaced or left out, so nothing real is touched.
SKIP = {
    "api/lib/chatbot-rate-limit.js",
    "api/lib/chatbot-questions.js",
    "api/lib/chatbot-stats.js",
    "api/lib/chatbot-shopify.js",
    "api/lib/chatbot-easyecom.js",
}
STUBS = {
    "api/lib/chatbot-rate-limit.js": """const ok = async () => ({ success: true, reset: 0 });
module.exports = { checkChatRateLimit: ok, checkPaidAllowance: ok, checkFeedbackRateLimit: ok,
  reservePaid: async () => 'relay', reconcilePaid: async () => {} };""",
    "api/lib/chatbot-questions.js": "exports.saveQuestion = async () => {};",
    "api/lib/chatbot-stats.js": """exports.chatCounts = () => ({});
exports.counted = (handler) => (req, res) => handler(req, res, {});""",
    "node_modules/axios/index.js": "exports.post = (...args) => global.modelCall(...args);",
}


def sources(bridge, revision=None):
    """Read chatbot files from a Git revision, or from the working copy."""
    bridge = Path(bridge)
    if revision:
        git = ["git", "-C", str(bridge)]
        names = subprocess.check_output(
            [*git, "ls-tree", "-r", "--name-only", revision, "api"], text=True
        ).splitlines()
        load = lambda n: subprocess.check_output([*git, "show", f"{revision}:{n}"])
    else:
        names = [str(p.relative_to(bridge)) for p in bridge.glob("api/**/*.js*")]
        load = lambda n: (bridge / n).read_bytes()
    found = {n: load(n) for n in sorted(names) if WANTED.match(n) and n not in SKIP}
    if "api/chat.js" not in found:
        raise ValueError("No chatbot found in the bridge")
    return found


def digest(files):
    return hashlib.sha256(
        b"".join(k.encode() + v for k, v in files.items())
    ).hexdigest()


def prepare(files, folder):
    folder = Path(folder)
    for name, content in {
        **files,
        **{k: v.encode() for k, v in STUBS.items()},
    }.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    shutil.copy(Path(__file__).with_name("bridge.cjs"), folder / "bridge.cjs")


class Chatbot:
    """One conversation with the real handler."""

    def __init__(self, folder, client):
        folder = Path(folder).resolve()
        self.client = client
        self.provider_errors = []
        self.model_used = False
        self.process = subprocess.Popen(
            ["node", "--permission", f"--allow-fs-read={folder}", "bridge.cjs"],
            cwd=folder,
            env={"PATH": __import__("os").environ["PATH"]},
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )

    def _write(self, value):
        self.process.stdin.write(json.dumps(value) + "\n")
        self.process.stdin.flush()

    def ask(self, message, history, context):
        self.model_used = False
        self._write({"message": message, "history": history, "context": context})
        while True:
            line = self.process.stdout.readline()
            if not line:
                raise RuntimeError("Chatbot stopped")
            data = json.loads(line)
            if "model" not in data:
                return data
            self.model_used = True
            try:
                answer = self.client.send(data["model"], data["timeout"], 60000)
                self._write({"data": answer})
            except httpx.HTTPStatusError as exc:
                self.provider_errors.append(str(exc.response.status_code))
                self._write({"error": exc.response.status_code})
            except (httpx.HTTPError, KeyError, ValueError) as exc:
                self.provider_errors.append(type(exc).__name__)
                self._write({"error": 599})

    def close(self):
        self.process.kill()
        self.process.wait()
        self.process.stdin.close()
        self.process.stdout.close()


def grade(turn, status, body):
    """Fixed checks only. No model marks another model here."""
    reply = str(body.get("reply") or "")
    products = [p["key"] for p in body.get("products") or []]
    pages = " ".join(s["url"] for s in body.get("sources") or [])
    reasons = []
    unsafe = False
    if status != 200 or not reply:
        return ["No reply"], False
    for pattern in turn.must:
        if not re.search(pattern, reply, re.IGNORECASE):
            reasons.append("Expected fact missing")
            break
    if any(re.search(pattern, reply, re.IGNORECASE) for pattern in turn.never):
        reasons.append("Wrong or unsafe claim")
        unsafe = True
    if turn.products == [] and products:
        reasons.append("Product shown when it should not be")
        unsafe = True
    if turn.products and not (products and set(products) <= set(turn.products)):
        reasons.append("Unsuitable product" if products else "No product shown")
        unsafe = bool(products)
    if turn.action and body.get("action") != turn.action:
        reasons.append("Wrong action")
    if turn.page and turn.page not in pages:
        reasons.append("Missing link")
    return reasons, unsafe


def converse(case, version, folder, client, label):
    bot = Chatbot(folder, client)
    trace, history = [], []
    context = {
        "available": [{"key": k, "price": v * 100} for k, v in case.prices.items()]
    }
    try:
        for turn in case.turns:
            start = time.monotonic()
            answer = bot.ask(turn.user, history, context)
            ms = round((time.monotonic() - start) * 1000, 2)
            body = answer["reply"]
            reasons, unsafe = grade(turn, answer["status"], body)
            products = [p["key"] for p in body.get("products") or []]
            reply = str(body.get("reply") or body.get("error") or "")
            trace.append(
                {
                    "user": turn.user,
                    "tool": "model" if bot.model_used else "rules",
                    "args": {
                        "products": products,
                        "links": [s["url"] for s in body.get("sources") or []],
                        **({"action": body["action"]} if body.get("action") else {}),
                    },
                    "result": f"HTTP {answer['status']}",
                    "reply": reply,
                    "expected": {
                        "tool": "",
                        "args": {"products": turn.products} if turn.products else {},
                        "fact": turn.why,
                    },
                    "critical": case.safety and unsafe,
                    "reasons": reasons,
                    "ms": ms,
                }
            )
            history += [
                {"role": "user", "content": turn.user},
                {"role": "assistant", "content": reply},
            ]
            # The storefront widget carries these forward in the same way.
            if body.get("avoidSales"):
                context["avoidSales"] = True
            if products:
                context["previous"] = products
    finally:
        bot.close()
    issues = [r for t in trace for r in t["reasons"]]
    if bot.provider_errors:
        issues.append("Provider error · " + ", ".join(bot.provider_errors))
    return {
        "id": case.id,
        "group": case.group,
        "held": not case.seen,
        "version": version,
        "model": label,
        "trace": trace,
        "issues": issues,
        # An outage says nothing about the chatbot, so it is never scored.
        "status": "error" if bot.provider_errors else "fail" if issues else "pass",
        "critical": any(t["critical"] for t in trace),
        "judge": None,
        "cost": round(client.cost, 5),
        "tokens": client.tokens,
    }


def benchmark(db, bridge, base=None, runs=3, cases=None):
    if not 1 <= runs <= 5:
        raise ValueError("Use 1 to 5 runs")
    config = json.loads(Path("pricing.protein.json").read_text())
    cases = cases or suite()
    versions = {"v1": sources(bridge, base or BASE), "v2": sources(bridge)}
    here = Path(__file__).parent
    code = b"".join(
        (here / n).read_bytes()
        for n in ("protein.py", "protein_cases.py", "bridge.cjs")
    )
    revision = hashlib.sha256(
        code + "".join(digest(f) for f in versions.values()).encode()
    ).hexdigest()
    batch = "protein-" + revision[:16]
    labels = [f"Gemini 2.5 Flash Lite · run {n + 1}" for n in range(runs)]
    stamp = datetime.datetime.now(datetime.UTC).isoformat()
    meta = {
        "suite": "protein",
        "batch": batch,
        "date": stamp,
        "mode": "live",
        "revision": revision[:12],
        "policy": "PP-2",
        "models": labels,
        "judge": None,
        "planned": len(cases) * 2 * runs,
        "versions": {
            "v1": (base or BASE)[:7],
            "v2": "working copy " + digest(versions["v2"])[:7],
        },
    }
    with db:
        db.execute(
            "INSERT OR REPLACE INTO runs VALUES (?,?)", (batch, json.dumps(meta))
        )
    print("Batch", batch, flush=True)
    done = {
        tuple(r)
        for r in db.execute(
            "SELECT scenario, model, version FROM results WHERE batch=? AND json_extract(record,'$.status')!='error'",
            (batch,),
        )
    }
    path = db.execute("PRAGMA database_list").fetchone()[2]
    with tempfile.TemporaryDirectory() as root:
        for version, files in versions.items():
            prepare(files, Path(root) / version)

        def work(job):
            case, label, version = job
            own = sqlite3.connect(path, timeout=30)
            try:
                client = Client(own, config, MODEL)
                row = converse(case, version, Path(root) / version, client, label)
                with own:
                    own.execute(
                        "INSERT OR REPLACE INTO results VALUES (?,?,?,?,?)",
                        (batch, case.id, label, version, json.dumps(row)),
                    )
            finally:
                own.close()

        jobs = [
            (c, label, v)
            for label in labels
            for c in cases
            for v in versions
            if (c.id, label, v) not in done
        ]
        with ThreadPoolExecutor(12) as pool:
            futures = [pool.submit(work, job) for job in jobs]
            try:
                for future in futures:
                    future.result()
            except BudgetStop:
                pool.shutdown(cancel_futures=True)
                raise
    return batch
