import shutil

from fastapi.testclient import TestClient

from app import config, db, storage
from app.dbsync import DB_KEY, dbsync, restore_if_missing
from app.main import app
from app.routers import auth as auth_router
from tests.helpers import make_client
from tests.test_api import upload
from tests.test_cloud import FakeCloud
from tests.test_covers import PNG, put_cover
from tests.test_delete import FakeS3, cloud_with


def hosted(monkeypatch):
    monkeypatch.setattr(config, "require_cloud", lambda: True)


def test_hosted_server_never_keeps_songs_on_its_own_disk(monkeypatch):
    c = make_client()
    hosted(monkeypatch)
    monkeypatch.setattr(storage, "get_cloud", lambda: None)
    r = upload(c)
    assert r.status_code == 507 and "not saved" in r.json()["detail"]
    assert list(db.UPLOAD_DIR.iterdir()) == [] and c.get("/api/songs").json() == []


def test_hosted_upload_refused_when_the_cloud_is_down_or_full(monkeypatch):
    c = make_client()
    hosted(monkeypatch)

    class Down(FakeS3):
        def upload_file(self, *a, **k):
            raise RuntimeError("network down")

    monkeypatch.setattr(storage, "get_cloud", lambda: storage.Cloud(Down(), "bucket"))
    assert upload(c).status_code == 507
    cloud_with(monkeypatch)
    monkeypatch.setattr(config, "quota_bytes", lambda: 100)
    assert upload(c).status_code == 507
    assert list(db.UPLOAD_DIR.iterdir()) == [] and c.get("/api/songs").json() == []


def test_hosted_upload_works_when_the_cloud_is_fine(monkeypatch):
    c = make_client()
    hosted(monkeypatch)
    s3, _ = cloud_with(monkeypatch)
    song = upload(c).json()
    assert song["storage"] == "b2" and len(s3.keys()) == 1 and list(db.UPLOAD_DIR.iterdir()) == []


def test_hosted_picture_without_cloud_is_refused(monkeypatch):
    c = make_client()
    song = upload(c).json()
    hosted(monkeypatch)
    monkeypatch.setattr(storage, "get_cloud", lambda: None)
    assert put_cover(c, song["id"], data=PNG).status_code == 502
    assert list(db.COVER_DIR.iterdir()) == []


def fresh_server():
    shutil.rmtree(db.DATA_DIR, ignore_errors=True)
    db.init_db()
    auth_router.FAILS.clear()
    return TestClient(app)


def body(code=None):
    b = {"username": "owner", "password": "a long password"}
    if code is not None:
        b["setup_code"] = code
    return b


def test_first_account_needs_the_setup_code(monkeypatch):
    monkeypatch.setattr(config, "setup_code", lambda: "open-sesame")
    c = fresh_server()
    assert c.get("/api/auth/status").json() == {"setup_needed": True, "setup_code_required": True}
    assert c.post("/api/auth/setup", json=body()).status_code == 403
    assert c.post("/api/auth/setup", json=body("wrong")).status_code == 403
    assert c.post("/api/auth/setup", json=body("open-sesame")).status_code == 201
    assert c.post("/api/auth/setup", json=body("open-sesame")).status_code == 403  # only one owner


def test_setup_code_guessing_is_slowed_down(monkeypatch):
    monkeypatch.setattr(config, "setup_code", lambda: "open-sesame")
    c = fresh_server()
    for _ in range(auth_router.MAX_FAILS):
        assert c.post("/api/auth/setup", json=body("nope")).status_code == 403
    assert c.post("/api/auth/setup", json=body("open-sesame")).status_code == 429


def test_hosted_server_without_a_setup_code_refuses_to_create_an_account(monkeypatch):
    hosted(monkeypatch)
    c = fresh_server()
    r = c.post("/api/auth/setup", json=body())
    assert r.status_code == 403 and "SETUP_CODE" in r.json()["detail"]


def test_database_sync_can_be_switched_off(monkeypatch):
    c = make_client()
    fake = FakeCloud()
    monkeypatch.setattr(storage, "get_cloud", lambda: fake)
    monkeypatch.setenv("DB_SYNC", "off")
    dbsync._dirty.clear()  # earlier tests may have left the "needs backup" flag set
    dbsync.mark_dirty()
    assert not dbsync._dirty.is_set()
    dbsync.push()
    fake.objects[DB_KEY] = db.DB_FILE.read_bytes()
    db.DB_FILE.unlink()
    assert restore_if_missing() is False  # off means off: nothing is restored either
    monkeypatch.setenv("DB_SYNC", "on")
    assert restore_if_missing() is True


def test_safe_headers():
    c = make_client()
    assert c.get("/api/health").headers["x-content-type-options"] == "nosniff"
    assert c.get("/api/auth/status").headers["cache-control"] == "no-store"
