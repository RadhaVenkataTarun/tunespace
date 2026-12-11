"""Settings for TuneSpace Doctor, read from doctor/.env (or the environment)."""
import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

DOCTOR_DIR = Path(__file__).resolve().parent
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
    )
