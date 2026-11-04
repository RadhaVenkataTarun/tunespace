from fastapi.testclient import TestClient

from app.main import app
from app.routers import auth as auth_router
from tests.helpers import make_client
from tests.test_api import upload


def anon():
    return TestClient(app)


def test_setup_once_and_status():
    c = make_client()
    assert anon().get("/api/auth/status").json()["setup_needed"] is False
    r = anon().post("/api/auth/setup", json={"username": "someone", "password": "another password"})
    assert r.status_code == 403


def test_first_run_setup_and_weak_password():
    import shutil
    from app import db
    shutil.rmtree(db.DATA_DIR, ignore_errors=True); db.init_db()
    c = anon()
    assert c.get("/api/auth/status").json()["setup_needed"] is True
    assert c.post("/api/auth/setup", json={"username": "owner", "password": "short"}).status_code == 422
    r = c.post("/api/auth/setup", json={"username": "owner", "password": "long enough password"})
    assert r.status_code == 201 and {"token", "media_token", "username"} <= set(r.json())


def test_api_needs_login():
    make_client()
    c = anon()
    for path in ("/api/songs", "/api/playlists", "/api/favourites", "/api/recent", "/api/storage"):
        assert c.get(path).status_code == 401
    assert c.get("/api/health").status_code == 200
    bad = anon(); bad.headers["Authorization"] = "Bearer not.a.token"
    assert bad.get("/api/songs").status_code == 401


def test_login_and_wrong_password():
    make_client()
    assert anon().post("/api/auth/login", json={"username": "owner", "password": "wrong password"}).status_code == 401
    r = anon().post("/api/auth/login", json={"username": "OWNER", "password": "correct horse"})
    assert r.status_code == 200
    me = anon(); me.headers["Authorization"] = "Bearer " + r.json()["token"]
    assert me.get("/api/auth/me").json() == {"username": "owner"}


def test_login_throttle():
    make_client()
    for _ in range(auth_router.MAX_FAILS):
        assert anon().post("/api/auth/login", json={"username": "owner", "password": "wrong password"}).status_code == 401
    assert anon().post("/api/auth/login", json={"username": "owner", "password": "correct horse"}).status_code == 429


def test_audio_needs_media_token():
    c = make_client()
    s = upload(c).json()
    media = c.post("/api/auth/media-token").json()["media_token"]
    access = c.headers["Authorization"][7:]
    a = anon()
    assert a.get(s["audio_url"]).status_code == 401
    assert a.get(s["audio_url"], params={"mt": media}).status_code == 200
    assert a.get(s["audio_url"], params={"mt": access}).status_code == 401  # access token is not a media token
    assert a.get(s["audio_url"], params={"mt": media + "x"}).status_code == 401
    assert a.get("/api/songs", params={"mt": media}).status_code == 401  # media token only plays audio


def test_change_password_logs_out_old_tokens():
    c = make_client()
    assert c.post("/api/auth/password", json={"current_password": "nope nope", "new_password": "a brand new password"}).status_code == 400
    r = c.post("/api/auth/password", json={"current_password": "correct horse", "new_password": "a brand new password"})
    assert r.status_code == 200
    assert c.get("/api/songs").status_code == 401  # old token no longer valid
    new = anon(); new.headers["Authorization"] = "Bearer " + r.json()["token"]
    assert new.get("/api/songs").status_code == 200
