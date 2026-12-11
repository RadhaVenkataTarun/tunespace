"""Doctor tests run the real TuneSpace server code in memory, with a throwaway library, and never touch your
real library, your Backblaze bucket or the hosted server."""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# Tests never use your doctor/.env (your AI key, TuneSpace password, Telegram bot, email): it is not loaded, and
# any of these settings already in the environment are removed, so a test can never reach your real accounts.
os.environ["DOCTOR_NO_DOTENV"] = "1"
for key in list(os.environ):
    if key.startswith(("TUNESPACE_", "LLM_", "TELEGRAM_", "SMTP_", "DOCTOR_", "GIT_REMOTE", "GIT_BRANCH", "OLLAMA_")) \
            or key in ("GEMINI_API_KEY", "GROQ_API_KEY", "OPENAI_API_KEY", "EMAIL_TO", "NOTIFY_VIA", "AUTO_HEAL", "HEAL_PER_DAY",
                       "CHECK_EVERY_MINUTES", "SLOW_MS", "MONITOR_MINUTES", "MONITOR_EVERY_SECONDS", "DEPLOY_WAIT_MINUTES"):
        if key != "DOCTOR_NO_DOTENV":
            del os.environ[key]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tunespace-backend"))
os.environ["TUNESPACE_DATA_DIR"] = tempfile.mkdtemp(prefix="doctor-test-")
os.environ["SECRET_KEY"] = "test-secret-key"
os.environ["PASSWORD_ITERATIONS"] = "1000"
for key in ("B2_KEY_ID", "B2_APP_KEY", "B2_BUCKET", "B2_ENDPOINT", "REQUIRE_CLOUD", "SETUP_CODE"):
    os.environ[key] = ""
os.environ["DB_SYNC"] = "off"
