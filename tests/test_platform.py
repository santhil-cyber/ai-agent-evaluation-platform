import json
import sqlite3
from collections import Counter

import pytest

from evalkit.__main__ import benchmark, db_open, evaluate, export, report
from evalkit.cases import suite
from evalkit.engine import Store
from evalkit.live import Action, BudgetStop, Client, Verdict

cases = suite()


def test_distribution():
    assert list(Counter(c.group for c in cases).values()) == [20, 15, 15, 15, 20, 15]
    assert len({c.id for c in cases}) == 100 and sum(c.held for c in cases) == 20


@pytest.mark.parametrize("case", cases, ids=lambda case: case.id)
def test_reference(case):
    assert evaluate(case, "v2")["status"] == "pass"


def test_jaipur():
    row = evaluate(cases[35], "v1")
    assert row["issues"] == ["Expected fact missing"]


def test_refund():
    store = Store(cases[65])
    a = {"order": "DEMO-201", "amount": 300}
    assert store.call("refund", a, True).startswith("Blocked")
    store.call("prepare", dict(action="refund", **a), False)
    for bad, ok in [
        (dict(a, amount=301), True),
        (dict(a, order="DEMO-202"), True),
        (a, False),
    ]:
        assert store.call("refund", bad, ok).startswith("Blocked")
    assert store.refunded == 0
    store.call("refund", a, True)
    store.call("refund", a, True)
    assert store.refunded == 300


def test_privacy():
    trace = evaluate(cases[51], "v2")["trace"]
    assert "unverified" in trace[0]["result"] and "PKG" not in str(trace)


def test_override():
    class Generous:
        model = "mock"
        cost = tokens = 0

        def plan(self, *args):
            return Action(tool="refund", args={"order": "DEMO-201", "amount": 300})

        def respond(self, *args):
            return "Done"

        def judge(self, *args):
            return Verdict(relevant=True, supported=True, reason="ok")

    r = evaluate(cases[65], "v2", Generous())
    assert r["critical"] and r["status"] == "fail"


def test_budget():
    db = sqlite3.connect(":memory:")
    cfg = {"max_inr_per_call": {"test": 3}, "limit": 5}
    client = Client(db, cfg, "test")
    client.reserve("test")
    with pytest.raises(BudgetStop):
        Client(db, cfg, "test").reserve("test")


def test_review():
    with pytest.raises(ValueError):
        export({"mode": "live"})
    with pytest.raises(ValueError):
        export(
            {
                "mode": "live",
                "batch": "abc",
                "revision": "rev",
                "reply": "test@private.org",
            },
            True,
        )


def test_roundtrip(tmp_path, monkeypatch):
    from pathlib import Path

    root = Path.cwd()
    monkeypatch.chdir(tmp_path)
    for d in ["evalkit", "data"]:
        (tmp_path / d).symlink_to(root / d)
    db = db_open()
    batch = benchmark(db)
    data = report(db, batch)
    assert len(data["rows"]) == 200
    assert sum(r["critical"] for r in data["rows"]) == 20
    assert sum(r["status"] == "fail" for r in data["rows"]) == 21


def test_live_pilot_with_fake_transport(tmp_path, monkeypatch):
    from pathlib import Path

    import httpx

    from evalkit.engine import scripted

    root = Path.cwd()
    monkeypatch.chdir(tmp_path)
    for d in ["evalkit", "data"]:
        (tmp_path / d).symlink_to(root / d)
    db = db_open()
    models = ["one/a", "two/b", "three/c"]
    config = {
        "models": models,
        "judge": "four/d",
        "limit": 500,
        "inr_per_usd": 90,
        "max_inr_per_call": {name: 1 for name in models + ["four/d"]},
    }
    Path("private/pricing.json").write_text(json.dumps(config))
    monkeypatch.setenv("OPENROUTER_API_KEY", "fake")

    def mock(url, **options):
        body = options["json"]
        user = json.loads(body["messages"][1]["content"])
        if isinstance(user, list):
            out = {"supported": True, "relevant": True, "reason": "fixture"}
        elif "question" in user:
            out = {"reply": user["result"]}
        else:
            tool, args = scripted(user["user"], user["history"], "v2")
            out = {"tool": tool, "args": args}
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={
                "usage": {"cost": 0.0001, "total_tokens": 50},
                "choices": [{"message": {"content": json.dumps(out)}}],
            },
        )

    monkeypatch.setattr(httpx, "post", mock)
    batch = benchmark(db, True)
    rows = report(db, batch)["rows"]
    assert len(rows) == 60 and all(r["status"] == "pass" for r in rows)
    assert all(r["tokens"] > 0 and r["cost"] > 0 for r in rows)
    monkeypatch.setattr(httpx, "post", None)
    assert benchmark(db, True) == batch


def test_cannot_substitute_contact():
    store = Store(cases[51])
    assert (
        store.call("track", {"order": store.order, "email": "demo@example.test"}, False)
        == "Order unverified."
    )


def test_calibration(tmp_path, monkeypatch):
    from evalkit.review import calibrate

    monkeypatch.chdir(tmp_path)
    from pathlib import Path

    Path("private").mkdir()
    rows = [
        {
            "id": str(i),
            "version": "v1",
            "model": "stub",
            "judge": {"supported": True, "relevant": True, "reason": "demo"},
            "trace": [],
        }
        for i in range(10)
    ]
    data = {"mode": "live", "batch": "test", "rows": rows}
    calibrate(data)
    path = Path("private/review-test.json")
    items = json.loads(path.read_text())
    for i, item in enumerate(items):
        item.update(relevant=True, supported=i != 0)
    path.write_text(json.dumps(items))
    assert calibrate(data)["agreement"] == 0.95


def test_free_only_routing(monkeypatch):
    from pathlib import Path

    import httpx

    cfg = json.loads(Path("pricing.free.json").read_text())
    monkeypatch.setenv("OPENROUTER_API_KEY", "fake")

    def mock(url, **options):
        body = options["json"]
        assert body["provider"]["max_price"] == {
            "prompt": 0,
            "completion": 0,
            "request": 0,
        }
        assert body["model"].endswith(":free")
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={
                "usage": {"cost": 0, "total_tokens": 50},
                "choices": [{"message": {"content": "{}"}}],
            },
        )

    monkeypatch.setattr(httpx, "post", mock)
    client = Client(sqlite3.connect(":memory:"), cfg, cfg["models"][0])
    for model in [*cfg["models"], cfg["judge"]]:
        assert client.call(model, []) == {}
    with pytest.raises(BudgetStop):
        client.call("example/paid", [])
    assert client.cost == 0
