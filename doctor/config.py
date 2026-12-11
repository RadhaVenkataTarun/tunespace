"""Settings for TuneSpace Doctor, read from doctor/.env (or the environment)."""
import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

DOCTOR_DIR = Path(__file__).resolve().parent
# Tests set DOCTOR_NO_DOTENV, so they never use your real keys, password, bot or email (see tests/conftest.py).
if not os.getenv("DOCTOR_NO_DOTENV"):
    load_dotenv(DOCTOR_DIR / ".env")


@dataclass(frozen=True)
class Settings:
    api: str
    app: str
    username: str
    password: str
    every_minutes: float
    slow_ms: int
    data_dir: Path
    # Phase 2: the diagnosis agent
    llm_provider: str = "gemini"
    llm_model: str = ""
    llm_api_key: str = ""
    repo_dir: Path = DOCTOR_DIR.parent
    db_path: Path = DOCTOR_DIR.parent / "tunespace-backend" / "data" / "tunespace.db"
    max_steps: int = 25
    llm_rpm: float = 0  # requests per minute the model may get (0 = no limit)
    llm_context: int = 32768  # Ollama only: how much text the model can see at once (tokens)
    # Phase 4: deploy, watch, roll back, report
    git_remote: str = "origin"
    git_branch: str = "main"           # the branch Render deploys
    deploy_wait_minutes: float = 20    # how long Render may take to build and start a new version
    monitor_minutes: float = 10        # watching time after a deploy
    monitor_every_seconds: float = 60
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    email_to: str = ""
    notify_via: str = "auto"           # telegram | email | auto (Telegram if set up, else email)
    telegram_token: str = ""
    telegram_chat_id: str = ""
    auto_heal: bool = False            # `watch`: fix and deploy new crashes by itself
    heal_per_day: int = 3


DEFAULT_MODELS = {"gemini": "gemini-3.5-flash", "groq": "openai/gpt-oss-120b", "ollama": "qwen3:8b", "openai": "gpt-5-mini"}
DEFAULT_RPM = {"gemini": 5, "groq": 25, "openai": 0, "ollama": 0}  # free-plan speeds (change with LLM_RPM)
KEY_NAMES = {"gemini": "GEMINI_API_KEY", "groq": "GROQ_API_KEY", "openai": "OPENAI_API_KEY", "ollama": ""}


def settings() -> Settings:
    provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
    return Settings(
        api=os.getenv("TUNESPACE_API", "http://localhost:8000").strip().rstrip("/"),
        app=os.getenv("TUNESPACE_APP", "").strip().rstrip("/"),
        username=os.getenv("TUNESPACE_USERNAME", "").strip(),
        password=os.getenv("TUNESPACE_PASSWORD", ""),
        every_minutes=float(os.getenv("CHECK_EVERY_MINUTES", "").strip() or 10),
        slow_ms=int(os.getenv("SLOW_MS", "").strip() or 3000),
        data_dir=Path(os.getenv("DOCTOR_DATA_DIR", "").strip() or DOCTOR_DIR / "data"),
        llm_provider=provider,
        llm_model=os.getenv("LLM_MODEL", "").strip() or DEFAULT_MODELS.get(provider, ""),
        llm_api_key=os.getenv(KEY_NAMES.get(provider, ""), "").strip() if KEY_NAMES.get(provider) else "",
        repo_dir=Path(os.getenv("TUNESPACE_REPO", "").strip() or DOCTOR_DIR.parent),
        db_path=Path(os.getenv("TUNESPACE_DB", "").strip() or DOCTOR_DIR.parent / "tunespace-backend" / "data" / "tunespace.db"),
        max_steps=int(os.getenv("DOCTOR_MAX_STEPS", "").strip() or 25),
        llm_rpm=float(os.getenv("LLM_RPM", "").strip() or DEFAULT_RPM.get(provider, 0)),
        llm_context=int(os.getenv("LLM_CONTEXT", "").strip() or 32768),
        git_remote=os.getenv("GIT_REMOTE", "").strip() or "origin",
        git_branch=os.getenv("GIT_BRANCH", "").strip() or "main",
        deploy_wait_minutes=float(os.getenv("DEPLOY_WAIT_MINUTES", "").strip() or 20),
        monitor_minutes=float(os.getenv("MONITOR_MINUTES", "").strip() or 10),
        monitor_every_seconds=float(os.getenv("MONITOR_EVERY_SECONDS", "").strip() or 60),
        smtp_host=os.getenv("SMTP_HOST", "").strip(),
        smtp_port=int(os.getenv("SMTP_PORT", "").strip() or 587),
        smtp_user=os.getenv("SMTP_USER", "").strip(),
        smtp_password=os.getenv("SMTP_PASSWORD", "").strip(),
        email_to=os.getenv("EMAIL_TO", "").strip() or os.getenv("SMTP_USER", "").strip(),
        notify_via=os.getenv("NOTIFY_VIA", "").strip().lower() or "auto",
        telegram_token=os.getenv("TELEGRAM_BOT_TOKEN", "").strip(),
        telegram_chat_id=os.getenv("TELEGRAM_CHAT_ID", "").strip(),
        auto_heal=os.getenv("AUTO_HEAL", "").strip().lower() in ("1", "true", "yes", "on"),
        heal_per_day=int(os.getenv("HEAL_PER_DAY", "").strip() or 3),
    )
