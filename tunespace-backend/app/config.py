"""Settings read from the environment or the .env file."""
import os

from dotenv import load_dotenv

load_dotenv()


def b2_settings() -> dict | None:
    """Returns the Backblaze B2 settings, or None when cloud storage is not set up."""
    s = {
        "key_id": os.getenv("B2_KEY_ID", "").strip(),
        "app_key": os.getenv("B2_APP_KEY", "").strip(),
        "bucket": os.getenv("B2_BUCKET", "").strip(),
        "endpoint": os.getenv("B2_ENDPOINT", "").strip().rstrip("/"),
    }
    return s if all(s.values()) else None


def quota_bytes() -> int:
    return int(float(os.getenv("B2_QUOTA_GB", "9")) * 1024**3)


def pw_iterations() -> int:
    return int(os.getenv("PASSWORD_ITERATIONS", "600000"))


def _flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in ("1", "true", "yes", "on")


def require_cloud() -> bool:
    """Hosted mode: a free host wipes its disk, so songs must never be kept on the server's own disk."""
    return _flag("REQUIRE_CLOUD")


def setup_code() -> str:
    """A secret the owner must type to create the very first account (protects a brand-new public server)."""
    return os.getenv("SETUP_CODE", "").strip()


def db_sync_enabled() -> bool:
    return os.getenv("DB_SYNC", "on").strip().lower() not in ("0", "off", "false", "no")
