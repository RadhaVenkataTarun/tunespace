"""Reports through a Telegram bot (the Bot API over HTTPS; no extra library needed).

A message holds at most 4096 characters, so the summary goes as a message and the full report as a file.
The bot token is a password: it stays in doctor/.env and is removed from every error message.
"""
from pathlib import Path

import httpx

API = "https://api.telegram.org/bot{token}/{method}"
MAX_TEXT = 4000


def configured(cfg) -> bool:
    return bool(cfg.telegram_token and cfg.telegram_chat_id)


def _call(cfg, method: str, http=None, **kw) -> dict:
    client = http or httpx.Client(timeout=30)
    try:
        r = client.post(API.format(token=cfg.telegram_token, method=method), **kw)
        data = r.json()
    finally:
        if http is None:
            client.close()
    if not data.get("ok"):
        raise RuntimeError(data.get("description") or f"HTTP {r.status_code}")
    return data


def _hide(text: str, cfg) -> str:
    return text.replace(cfg.telegram_token, "[bot token]") if cfg.telegram_token else text


def send(cfg, subject: str, body: str, attachments=(), http=None) -> str | None:
    """None when sent, otherwise why not (a Telegram problem never stops the Doctor)."""
    if not configured(cfg):
        return "Telegram is not set up (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in doctor/.env)"
    text = f"🩺 TuneSpace Doctor: {subject}\n\n{body}"
    if len(text) > MAX_TEXT:
        text = text[:MAX_TEXT] + "\n… (full report attached)"
    try:
        _call(cfg, "sendMessage", http, json={"chat_id": cfg.telegram_chat_id, "text": text, "disable_web_page_preview": True})
        for p in attachments:
            p = Path(p)
            if p.is_file():
                _call(cfg, "sendDocument", http, data={"chat_id": cfg.telegram_chat_id},
                      files={"document": (p.name, p.read_bytes(), "text/markdown")})
        return None
    except Exception as e:
        return _hide(f"the Telegram message could not be sent ({type(e).__name__}: {e})", cfg)


def find_chat_ids(cfg, http=None) -> list[tuple[str, str]]:
    """(chat id, name) of everyone who has written to the bot recently."""
    data = _call(cfg, "getUpdates", http)
    seen = {}
    for u in data.get("result", []):
        chat = (u.get("message") or u.get("channel_post") or {}).get("chat") or {}
        if "id" in chat:
            seen[str(chat["id"])] = chat.get("first_name") or chat.get("title") or chat.get("username") or "?"
    return list(seen.items())
