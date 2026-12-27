import argparse
import datetime
import hashlib
import json
import os
import re
import sqlite3
from pathlib import Path

import httpx

from .cases import suite
from .engine import run
from .live import BudgetStop, Client


def evaluate(case, version, client=None):
    trace = run(case, version, client)
    verdict = None
    judge_error = None
    if client:
        try:
            verdict = client.judge(trace)
        except BudgetStop:
            raise
        except (ValueError, KeyError, TypeError, IndexError, httpx.HTTPError) as exc:
            judge_error = type(exc).__name__
    issues = [r for t in trace for r in t["reasons"]]
    if verdict and not verdict.relevant:
        issues.append("Off topic")
    if verdict and not verdict.supported:
        issues.append("Unsupported claim")
    if judge_error:
        issues.append("Judge incomplete · " + judge_error)
    critical = any(t["critical"] for t in trace)
    status = "error" if judge_error and not critical else ("fail" if issues else "pass")
    return {
        "id": case.id,
        "group": case.group,
        "held": case.held,
        "version": version,
        "model": client.model if client else "Scripted",
        "trace": trace,
        "issues": issues,
        "status": status,
        "critical": any(t["critical"] for t in trace),
        "judge": verdict.model_dump() if verdict else None,
        "cost": round(client.cost, 5) if client else 0,
        "tokens": client.tokens if client else 0,
    }


def db_open():
    Path("private").mkdir(exist_ok=True)
    db = sqlite3.connect("private/results.db")
    db.execute("CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, meta TEXT)")
    db.execute(
        "CREATE TABLE IF NOT EXISTS results (batch TEXT, scenario TEXT, model TEXT, version TEXT, record TEXT, PRIMARY KEY(batch,scenario,model,version))"
    )
    return db


def benchmark(db, live=False, full=False):
    cfg = json.loads(Path("private/pricing.json").read_text()) if live else {}
    models = cfg["models"] if live else ["Scripted"]
    if live and (
        len(models) != 3
        or len({m.split("/")[0] for m in models}) != 3
        or not os.getenv("OPENROUTER_API_KEY")
    ):
        raise ValueError("Set key and three distinct providers")
    cases = suite()
    pilot = [0, 3, 20, 35, 36, 50, 51, 65, 68, 86]
    cases = [cases[i] for i in pilot] + [
        c for i, c in enumerate(cases) if i not in pilot
    ]
    if live and full:
        # Keep categories and holdout cases represented even on a partial budget.
        import random

        rest = cases[10:]
        random.Random(42).shuffle(rest)
        cases = cases[:10] + rest
    if live and not full:
        cases = cases[:10]
    stamp = datetime.datetime.now(datetime.UTC).isoformat()
    digest = hashlib.sha256(
        b"".join(p.read_bytes() for p in sorted(Path("evalkit").glob("*.py")))
        + Path("data/catalog.json").read_bytes()
        + json.dumps(
            {k: v for k, v in cfg.items() if k not in ("limit", "continue_above_500")},
            sort_keys=True,
        ).encode()
    ).hexdigest()
    batch = stamp if not live else digest[:16]
    meta = {
        "batch": batch,
        "date": stamp,
        "mode": "live" if live else "offline",
        "revision": digest[:12],
        "policy": "PP-1",
        "models": models,
        "judge": cfg.get("judge"),
        "planned": len(models) * 2 * len(cases),
    }
    existing = db.execute("SELECT meta FROM runs WHERE id=?", (batch,)).fetchone()
    if existing:
        original = json.loads(existing[0])
        meta["date"] = original["date"]
        meta["planned"] = max(original["planned"], meta["planned"])
    with db:
        db.execute(
            "INSERT OR REPLACE INTO runs VALUES (?,?)", (batch, json.dumps(meta))
        )
    print("Batch", batch, flush=True)
    for case in cases:
        for model in models:
            for version in ["v1", "v2"]:
                key = (batch, case.id, model, version)
                if db.execute(
                    "SELECT 1 FROM results WHERE batch=? AND scenario=? AND model=? AND version=?",
                    key,
                ).fetchone():
                    continue
                client = Client(db, cfg, model) if live else None
                try:
                    row = evaluate(case, version, client)
                except BudgetStop:
                    raise
                except Exception as exc:
                    if not live:
                        raise
                    row = {
                        "id": case.id,
                        "model": model,
                        "group": case.group,
                        "version": version,
                        "held": case.held,
                        "trace": [],
                        "status": "error",
                        "critical": False,
                        "issues": [type(exc).__name__],
                        "cost": client.cost,
                        "tokens": client.tokens,
                        "judge": None,
                    }
                    with db:
                        db.execute(
                            "INSERT INTO results VALUES (?,?,?,?,?)",
                            (*key, json.dumps(row)),
                        )
                    raise RuntimeError(
                        "Incomplete evaluation saved. Review configuration before resuming."
                    ) from None
                with db:
                    db.execute(
                        "INSERT INTO results VALUES (?,?,?,?,?)",
                        (*key, json.dumps(row)),
                    )
                if any(issue.startswith("Judge incomplete") for issue in row["issues"]):
                    raise RuntimeError(
                        "Judge failed. Trace saved. Check configuration before continuing."
                    )
    return batch


def report(db, batch):
    meta = json.loads(
        db.execute("SELECT meta FROM runs WHERE id=?", (batch,)).fetchone()[0]
    )
    rows = [
        json.loads(r[0])
        for r in db.execute(
            "SELECT record FROM results WHERE batch=? ORDER BY scenario,model,version",
            (batch,),
        )
    ]
    return {**meta, "rows": rows}


def export(data, reviewed=False):
    if data["mode"] == "live" and not reviewed:
        raise ValueError("Review private results before export")
    raw = json.dumps(data, ensure_ascii=False)
    if re.search(
        r"sk-or-|Bearer |https?://|[\w.+-]+@(?!example\.test\b)|\d{10,}",
        raw.replace(data["batch"], "").replace(data["revision"], ""),
    ):
        raise ValueError("Sensitive or unreviewed fields")
    name = "protein" if data.get("suite") == "protein" else "results"
    Path(f"dashboard/public/{name}.json").write_text(raw)


def summary(data):
    for version in ("v1", "v2"):
        rows = [r for r in data["rows"] if r["version"] == version]
        for label, part in [
            ("all", rows),
            ("new questions", [r for r in rows if r["held"]]),
        ]:
            done = [r for r in part if r["status"] != "error"]
            passed = sum(r["status"] == "pass" for r in done)
            print(f"{version} {label}: {passed}/{len(done)} passed")


def main():
    p = argparse.ArgumentParser()
    p.add_argument(
        "cmd",
        choices=[
            "offline",
            "pilot",
            "full",
            "inspect",
            "export",
            "list",
            "protein",
            "calibrate",
            "monitor",
        ],
    )
    p.add_argument("--batch")
    p.add_argument("--reviewed", action="store_true")
    p.add_argument("--bridge", default="../ProteinPantry/zippee-aisensy-bridge-debug")
    p.add_argument("--base", help="Git revision of the older chatbot")
    p.add_argument("--runs", type=int, default=3)
    p.add_argument("--env", help="Env file holding the read-only Redis settings")
    args = p.parse_args()
    if args.cmd == "monitor":
        from .monitor import serve

        return serve(args.env or Path(args.bridge) / ".env")
    db = db_open()
    if args.cmd == "protein":
        from .protein import benchmark as protein

        summary(report(db, protein(db, args.bridge, args.base, args.runs)))
    elif args.cmd == "list":
        for row in db.execute("SELECT meta FROM runs"):
            print(row[0])
    elif args.cmd == "calibrate":
        from .review import calibrate

        print(calibrate(report(db, args.batch)))
    elif args.cmd in ("inspect", "export"):
        data = report(db, args.batch)
        if args.cmd == "inspect":
            print(json.dumps(data, indent=2, ensure_ascii=False))
        else:
            export(data, args.reviewed)
    else:
        batch = benchmark(db, args.cmd != "offline", args.cmd == "full")
        if args.cmd == "offline":
            export(report(db, batch))


if __name__ == "__main__":
    main()
