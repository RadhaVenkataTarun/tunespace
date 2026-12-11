"""Email reports over SMTP (Gmail: smtp.gmail.com, port 587, an App password). Never contains passwords or keys:
only what happened, the change and the proof."""
import smtplib
from email.message import EmailMessage
from pathlib import Path


def configured(cfg) -> bool:
    return bool(cfg.smtp_host and cfg.smtp_user and cfg.smtp_password and cfg.email_to)


def send(cfg, subject: str, body: str, attachments: list[Path] = ()) -> str | None:
    """Sends the email. Returns None when sent, otherwise why not (an email problem never stops the Doctor)."""
    if not configured(cfg):
        return "email is not set up (SMTP_HOST, SMTP_USER, SMTP_PASSWORD in doctor/.env)"
    msg = EmailMessage()
    msg["Subject"] = f"[TuneSpace Doctor] {subject}"
    msg["From"] = cfg.smtp_user
    msg["To"] = cfg.email_to
    msg.set_content(body)
    for p in attachments:
        p = Path(p)
        if p.is_file():
            msg.add_attachment(p.read_bytes(), maintype="text", subtype="markdown", filename=p.name)
    try:
        with smtplib.SMTP(cfg.smtp_host, cfg.smtp_port, timeout=30) as s:
            s.starttls()
            s.login(cfg.smtp_user, cfg.smtp_password)
            s.send_message(msg)
        return None
    except (smtplib.SMTPException, OSError) as e:
        return f"the email could not be sent ({type(e).__name__}: {e})"
