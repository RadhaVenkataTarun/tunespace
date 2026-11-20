import os
import tempfile

# Tests use a throwaway data folder and never touch your real library or your Backblaze bucket.
os.environ["TUNESPACE_DATA_DIR"] = tempfile.mkdtemp(prefix="tunespace-test-")
os.environ["SECRET_KEY"] = "test-secret-key"
os.environ["PASSWORD_ITERATIONS"] = "1000"  # fast hashing for tests only
for key in ("B2_KEY_ID", "B2_APP_KEY", "B2_BUCKET", "B2_ENDPOINT", "REQUIRE_CLOUD", "SETUP_CODE", "DB_SYNC"):
    os.environ[key] = ""
# Automatic background backups are off in tests: a backup started 2 s after a change in one test could otherwise land
# in the next test's fake cloud. Tests about backups call them directly or switch them on themselves.
os.environ["DB_SYNC"] = "off"
