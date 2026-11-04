import shutil

from fastapi.testclient import TestClient

from app import db
from app.main import app
from app.routers import auth as auth_router


def make_client():
    """A fresh empty library with the owner already logged in."""
    shutil.rmtree(db.DATA_DIR, ignore_errors=True)
    db.init_db()
    auth_router.FAILS.clear()
    c = TestClient(app)
    r = c.post("/api/auth/setup", json={"username": "owner", "password": "correct horse"})
    c.headers["Authorization"] = "Bearer " + r.json()["token"]
    return c
