"""Doctor tests run the real TuneSpace server code in memory, with a throwaway library, and never touch your
real library, your Backblaze bucket or the hosted server."""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tunespace-backend"))
os.environ["TUNESPACE_DATA_DIR"] = tempfile.mkdtemp(prefix="doctor-test-")
os.environ["SECRET_KEY"] = "test-secret-key"
os.environ["PASSWORD_ITERATIONS"] = "1000"
for key in ("B2_KEY_ID", "B2_APP_KEY", "B2_BUCKET", "B2_ENDPOINT", "REQUIRE_CLOUD", "SETUP_CODE"):
    os.environ[key] = ""
os.environ["DB_SYNC"] = "off"
