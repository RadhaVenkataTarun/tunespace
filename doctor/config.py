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


def settings() -> Settings:
    return Settings(
        api=os.getenv("TUNESPACE_API", "http://localhost:8000").strip().rstrip("/"),
        app=os.getenv("TUNESPACE_APP", "").strip().rstrip("/"),
        username=os.getenv("TUNESPACE_USERNAME", "").strip(),
        password=os.getenv("TUNESPACE_PASSWORD", ""),
        every_minutes=float(os.getenv("CHECK_EVERY_MINUTES", "10")),
        slow_ms=int(os.getenv("SLOW_MS", "3000")),
        data_dir=Path(os.getenv("DOCTOR_DATA_DIR", DOCTOR_DIR / "data")),
    )
