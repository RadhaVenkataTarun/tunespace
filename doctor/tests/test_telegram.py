"""Reports through Telegram (a fake Telegram server; nothing is really sent)."""
import dataclasses
import json

import httpx

from doctor.config import settings
from doctor.deploy import notify, telegram

TOKEN = "123456:SECRET-BOT-TOKEN"


def cfg(**kw):
    return dataclasses.replace(settings(), notify_via="telegram", telegram_token=TOKEN, telegram_chat_id="987654",
                               smtp_host="", **kw)


def fake_telegram(answers=None):
    sent = []
    def handler(request):
        method = request.url.path.rsplit("/", 1)[-1]
        assert request.url.path.startswith(f"/bot{TOKEN}/")
        body = json.loads(request.content) if request.headers.get("content-type", "").startswith("application/json") else request.content
        sent.append((method, body))
        return httpx.Response(200, json=(answers or {}).get(method, {"ok": True, "result": {}}))
    return httpx.Client(transport=httpx.MockTransport(handler)), sent


def test_a_report_is_a_message_plus_the_full_report_as_a_file(tmp_path):
    report = tmp_path / "DEPLOY-S1.md"
    report.write_text("# Deploy report\n" + "x" * 9000, encoding="utf-8")
    http, sent = fake_telegram()
    assert telegram.send(cfg(), "Fixed and deployed: S1", "Result: deployed\n" + "y" * 5000, [report], http=http) is None
    (m1, msg), (m2, doc) = sent
    assert m1 == "sendMessage" and msg["chat_id"] == "987654"
    assert msg["text"].startswith("🩺 TuneSpace Doctor: Fixed and deployed: S1") and len(msg["text"]) < 4096
    assert msg["text"].endswith("(full report attached)")
    assert m2 == "sendDocument" and b'filename="DEPLOY-S1.md"' in doc and b"# Deploy report" in doc


def test_a_failure_is_explained_without_the_token():
    http, _ = fake_telegram({"sendMessage": {"ok": False, "description": f"Unauthorized for bot{TOKEN}"}})
    problem = telegram.send(cfg(), "x", "y", http=http)
    assert "could not be sent" in problem and TOKEN not in problem and "[bot token]" in problem


def test_finding_your_chat_id():
    http, _ = fake_telegram({"getUpdates": {"ok": True, "result": [
        {"message": {"chat": {"id": 987654, "first_name": "Tarun"}, "text": "hi"}},
        {"message": {"chat": {"id": 987654, "first_name": "Tarun"}, "text": "/start"}}]}})
    assert telegram.find_chat_ids(cfg(), http=http) == [("987654", "Tarun")]


def test_reports_go_where_notify_via_says():
    assert notify.channel(cfg()) == "telegram" and notify.where(cfg()) == "Telegram"
    both = cfg(smtp_user="me@example.com", smtp_password="p", email_to="me@example.com")
    assert notify.channel(dataclasses.replace(both, smtp_host="smtp.gmail.com", notify_via="auto")) == "telegram"
    assert notify.channel(dataclasses.replace(both, smtp_host="smtp.gmail.com", notify_via="email")) == "email"
    none = dataclasses.replace(cfg(), notify_via="auto", telegram_token="")
    assert notify.channel(none) is None and "no reports are set up" in notify.send(none, "x", "y")
    assert "not set up" in notify.send(dataclasses.replace(cfg(), telegram_chat_id=""), "x", "y")


def test_tests_never_read_your_real_settings():
    import os
    from doctor.config import settings
    s = settings()
    assert os.environ.get("DOCTOR_NO_DOTENV") == "1"
    assert s.telegram_token == "" and s.llm_api_key == "" and s.password == "" and s.smtp_password == ""
