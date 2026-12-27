import datetime
import json
import threading

import httpx
import pytest

from evalkit.monitor import IST, KEYS, cached, server, settings, snapshot

CONFIG = {"KV_REST_API_URL": "https://redis.test", "KV_REST_API_READ_ONLY_TOKEN": "ro"}
NOW = datetime.datetime(2026, 12, 27, 1, tzinfo=IST)


def test_only_read_only_settings_are_taken(tmp_path, monkeypatch):
    for key in KEYS:
        monkeypatch.delenv(key, raising=False)
    env = tmp_path / ".env"
    env.write_text(
        'KV_REST_API_URL="https://a"\nKV_REST_API_TOKEN=write\nKV_REST_API_READ_ONLY_TOKEN=ro\n'
    )
    assert settings(env) == {
        "KV_REST_API_URL": "https://a",
        "KV_REST_API_READ_ONLY_TOKEN": "ro",
    }
    with pytest.raises(ValueError):
        settings(tmp_path / "missing")


def test_snapshot_only_reads(monkeypatch):
    def post(url, headers, json, timeout):
        assert {c[0] for c in json} == {"HGETALL", "GET", "LRANGE"}
        assert json[1][1].endswith("chat-stats:2026-12-27")
        out = [{"result": []}, {"result": ["messages", "4", "ai", "3"]}]
        out += [{"result": "250000"}, {"result": ['{"question":"q"}']}]
        return httpx.Response(200, json=out, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", post)
    data = snapshot(CONFIG, NOW, 2)
    assert [d["messages"] for d in data["days"]] == [0, 4]
    assert data["spentUsd"] == 0.25 and data["questions"][0]["question"] == "q"


def test_server_is_local_and_hides_errors(tmp_path, monkeypatch):
    def fail(*args, **kwargs):
        raise httpx.ConnectError("https://secret-host")

    monkeypatch.setattr(httpx, "post", fail)
    (tmp_path / "index.html").write_text("home")
    live = server(CONFIG, tmp_path, 0)
    threading.Thread(target=live.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{live.server_port}"
    try:
        assert live.server_address[0] == "127.0.0.1"
        assert httpx.get(url).text == "home"
        answer = httpx.get(url + "/live.json")
        assert answer.status_code == 502 and json.loads(answer.text) == {
            "error": "ConnectError"
        }
        assert httpx.get(url, headers={"Host": "evil.example"}).status_code == 403
    finally:
        live.shutdown()
        live.server_close()


def test_cache():
    calls = []
    get = cached(lambda: calls.append(1) or "x")
    assert get() == get() == "x" and len(calls) == 1
