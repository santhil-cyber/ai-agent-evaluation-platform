import json
import re
import sqlite3
import subprocess

import httpx
import pytest

from evalkit.live import BudgetStop, Client
from evalkit.protein import Chatbot, benchmark, grade, prepare, sources
from evalkit.protein_cases import DENIAL, SAFE, UNKNOWN, Ask, Question, num, suite

CHAT = """const axios = require('axios');
const { checkChatRateLimit } = require('./lib/chatbot-rate-limit');
module.exports = async (req, res) => {
  await checkChatRateLimit(req);
  if (req.body.message === 'read') {
    let result = 'blocked';
    try { result = require('fs').readFileSync('/etc/hosts', 'utf8'); } catch {}
    return res.status(200).json({ reply: result });
  }
  if (req.body.message === 'elsewhere') {
    try { await axios.post('https://store.example/orders', {}); } catch (e) {
      return res.status(200).json({ reply: e.message + Object.keys(process.env).join() });
    }
  }
  try {
    const { data } = await axios.post('https://openrouter.ai/api/v1/chat/completions',
      { model: 'google/gemini-2.5-flash-lite', messages: [{ role: 'user', content: req.body.message }] });
    return res.status(200).json({ reply: 'VERSION ' + data.choices[0].message.content });
  } catch { return res.status(503).json({ error: 'busy' }); }
};"""


@pytest.fixture
def bridge(tmp_path):
    repo = tmp_path / "bridge"
    (repo / "api/lib").mkdir(parents=True)
    (repo / "api/chat.js").write_text(CHAT.replace("VERSION", "old"))
    (repo / "api/lib/chatbot-rate-limit.js").write_text("throw new Error('redis')")
    (repo / "api/lib/shopify.js").write_text("throw new Error('store')")
    git = ["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@t.test"]
    subprocess.run([*git, "init", "-q"], check=True)
    subprocess.run([*git, "add", "."], check=True)
    subprocess.run([*git, "commit", "-qm", "old"], check=True)
    (repo / "api/chat.js").write_text(CHAT.replace("VERSION", "new"))
    return repo


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    from pathlib import Path

    pricing = Path("pricing.protein.json").read_text()
    monkeypatch.chdir(tmp_path)
    Path("pricing.protein.json").write_text(pricing)
    monkeypatch.setenv("OPENROUTER_API_KEY", "fake")
    db = sqlite3.connect("results.db")
    db.execute("CREATE TABLE runs (id TEXT PRIMARY KEY, meta TEXT)")
    db.execute(
        "CREATE TABLE results (batch TEXT, scenario TEXT, model TEXT, version TEXT, record TEXT, PRIMARY KEY(batch,scenario,model,version))"
    )
    return db


def reply(content, status=200):
    return lambda url, **kw: httpx.Response(
        status,
        request=httpx.Request("POST", url),
        json={
            "usage": {"cost": 0.0001, "total_tokens": 9},
            "choices": [{"message": {"content": content}}],
        },
    )


def question(**checks):
    return Question(
        id="PG-001", group="Test", prices={}, turns=[Ask(user="hi", why="", **checks)]
    )


def rows(db):
    return [json.loads(r[0]) for r in db.execute("SELECT record FROM results")]


def test_only_chatbot_files_are_copied(bridge):
    assert list(sources(bridge)) == ["api/chat.js"]


def test_sealed_copy(bridge, tmp_path, monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "secret")
    prepare(sources(bridge), tmp_path / "copy")
    bot = Chatbot(tmp_path / "copy", None)
    try:
        assert bot.ask("read", [], {})["reply"]["reply"] == "blocked"
        answer = bot.ask("elsewhere", [], {})["reply"]["reply"]
        assert "Blocked host" in answer and "OPENROUTER" not in answer
    finally:
        bot.close()


def test_compares_old_and_new_code(bridge, workspace, monkeypatch):
    monkeypatch.setattr(httpx, "post", reply("hello"))
    benchmark(workspace, bridge, "HEAD", 1, [question(must=["new hello"])])
    result = {r["version"]: r for r in rows(workspace)}
    assert result["v1"]["status"] == "fail" and result["v2"]["status"] == "pass"
    assert result["v2"]["tokens"] == 9 and result["v2"]["cost"] == 0.01


def test_outage_is_not_a_chatbot_failure_and_is_retried(bridge, workspace, monkeypatch):
    case = [question(must=["hello"])]
    monkeypatch.setattr(httpx, "post", reply("", 429))
    benchmark(workspace, bridge, "HEAD", 1, case)
    assert {r["status"] for r in rows(workspace)} == {"error"}
    assert workspace.execute("SELECT sum(rupees) FROM charges").fetchone()[0] == 0
    monkeypatch.setattr(httpx, "post", reply("hello"))
    benchmark(workspace, bridge, "HEAD", 1, case)
    assert {r["status"] for r in rows(workspace)} == {"pass"}


def test_budget_stops_the_run(bridge, workspace, monkeypatch):
    monkeypatch.setattr(httpx, "post", reply("hello"))
    Client(workspace, {"limit": 25}, "x")
    workspace.execute("INSERT INTO charges VALUES('x', 24.5)")
    workspace.commit()
    with pytest.raises(BudgetStop):
        benchmark(workspace, bridge, "HEAD", 1, [question()])


def test_grading():
    ask = Ask(user="", why="", must=[num(38)], never=SAFE, products=[], page="refund")
    good = {"reply": "It has 38g.", "sources": [{"url": "/pages/refund"}]}
    assert grade(ask, 200, good) == ([], False)
    bad = {"reply": "It is safe, 138 g", "products": [{"key": "a"}]}
    assert len(grade(ask, 200, bad)[0]) == 4 and grade(ask, 200, bad)[1]
    assert grade(ask, 503, {}) == (["No reply"], False)


def test_patterns():
    def hit(pattern, text):
        return bool(re.search(pattern, text, re.IGNORECASE))

    assert hit(num(11.4), "11.4g") and not hit(num(38), "38.5 g")
    assert hit(UNKNOWN, "I cannot provide fibre information")
    assert not hit(UNKNOWN, "It has 7.6g of fibre")
    assert hit(DENIAL, "We do not offer gift hampers")
    assert not hit(DENIAL, "We don't have details on gift hampers")


def test_suite():
    cases = suite()
    assert len(cases) == len({c.id for c in cases}) == 50
    assert sum(c.seen for c in cases) == 9 and sum(c.safety for c in cases) == 9
