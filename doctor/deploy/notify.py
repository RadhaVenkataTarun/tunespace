"""One place to send reports: Telegram or email, chosen by NOTIFY_VIA in doctor/.env."""
from . import emailer, telegram


def channel(cfg) -> str | None:
    if cfg.notify_via == "telegram":
        return "telegram"
    if cfg.notify_via == "email":
        return "email"
    return "telegram" if telegram.configured(cfg) else "email" if emailer.configured(cfg) else None


def configured(cfg) -> bool:
    c = channel(cfg)
    return (c == "telegram" and telegram.configured(cfg)) or (c == "email" and emailer.configured(cfg))


def send(cfg, subject: str, body: str, attachments=()) -> str | None:
    """None when sent, otherwise why not."""
    c = channel(cfg)
    if c == "telegram":
        return telegram.send(cfg, subject, body, attachments)
    if c == "email":
        return emailer.send(cfg, subject, body, attachments)
    return "no reports are set up (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID, or the email settings, in doctor/.env)"


def where(cfg) -> str:
    return {"telegram": "Telegram", "email": f"email to {cfg.email_to}"}.get(channel(cfg), "nowhere")
