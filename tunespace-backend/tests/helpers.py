import shutil

from fastapi.testclient import TestClient

from app import db, storage
from app.dbsync import dbsync
from app.main import app
from app.routers import auth as auth_router
from app.routers import doctor as doctor_router


def make_client():
    """A fresh empty library with the owner already logged in."""
    shutil.rmtree(db.DATA_DIR, ignore_errors=True)
    if db.DB_FILE.exists():  # Windows cannot delete a file that is still open
        raise RuntimeError("The test database could not be deleted: an earlier test left it open (close every sqlite3 connection).")
    db.init_db()
    auth_router.FAILS.clear()
    doctor_router.REPORTS.clear()
    storage._usage.update(at=None, data=None)  # forget the last cloud measurement
    dbsync._dirty.clear()  # no backup from an earlier test may still be waiting
    dbsync._lazy_at = None
    c = TestClient(app)
    r = c.post("/api/auth/setup", json={"username": "owner", "password": "correct horse"})
    c.headers["Authorization"] = "Bearer " + r.json()["token"]
    return c
