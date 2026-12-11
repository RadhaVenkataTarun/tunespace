"""TuneSpace Doctor, phase 1: the health checker and issue grouping."""
import shutil
import sqlite3

import httpx
import pytest
from fastapi.testclient import TestClient

from app import db
from app.main import app
from app.routers import auth as auth_router
from app.routers import songs as songs_router
from doctor.config import Settings
from doctor.health import checks as checks_module
from doctor.health.runner import run_once
from doctor.store import Store

USER, PASSWORD = "owner", "correct horse"


def cfg(tmp_path, api="http://testserver", app_url=""):
    return Settings(api=api, app=app_url, username=USER, password=PASSWORD, every_minutes=10, slow_ms=3000, data_dir=tmp_path)


@pytest.fixture
def server():
    """A fresh TuneSpace server (in memory) with an owner account and one song stored on 'this computer'."""
    shutil.rmtree(db.DATA_DIR, ignore_errors=True)
    db.init_db()
    auth_router.FAILS.clear()
    client = TestClient(app)
    client.post("/api/auth/setup", json={"username": USER, "password": PASSWORD})
    (db.UPLOAD_DIR / "song.mp3").write_bytes(b"ID3" + b"\0" * 2000)
    con = sqlite3.connect(db.DB_FILE)
    con.execute("INSERT INTO songs (title, artist, album, genre, filename, size, storage) VALUES ('Naatu Naatu', 'Rahul', 'RRR', 'Folk', 'song.mp3', 2003, 'local')")
    con.commit(); con.close()
    return client


def by_name(results):
    return {r.name: r for r in results}


def library_snapshot():
    con = sqlite3.connect(db.DB_FILE)
    try:
        return [con.execute(f"SELECT * FROM {t} ORDER BY 1").fetchall() for t in ("songs", "playlists", "favourites", "recent", "plays", "users")]
    finally:
        con.close()


def test_every_check_passes_on_a_healthy_server_and_nothing_changes(server, tmp_path):
    before = library_snapshot()
    results = by_name(run_once(cfg(tmp_path), http=server, quiet=True))
    for name in ("server_alive", "login", "library", "search", "stream", "playlists", "favourites", "storage"):
        assert results[name].ok and not results[name].problem and not results[name].skipped, (name, results[name].message)
    assert results["stream"].status == 206  # only the first 2 bytes were asked for
    assert results["frontend"].skipped  # no app address in these settings
    assert library_snapshot() == before  # the checks only read
    store = Store(tmp_path / "doctor.db")
    assert store.issues() == [] and len(store.last_run()) == 9
    store.close()


def test_a_broken_route_becomes_one_critical_issue_and_closes_when_fixed(server, tmp_path, monkeypatch):
    monkeypatch.setattr(songs_router, "get_row_or_404", lambda *a: 1 / 0)  # streaming is broken
    for _ in range(3):
        assert not by_name(run_once(cfg(tmp_path), http=server, quiet=True))["stream"].ok
    store = Store(tmp_path / "doctor.db")
    [issue] = store.issues()
    assert issue["check_name"] == "stream" and issue["severity"] == "critical" and issue["count"] == 3
    assert issue["title"] == "Health check failed: a song starts playing" and "500" in issue["last_message"]
    monkeypatch.undo()  # the bug is fixed
    run_once(cfg(tmp_path), http=server, store=store, quiet=True)
    assert store.issues() == [] and store.issues("resolved")[0]["id"] == issue["id"]
    store.close()
    # ...and the server itself recorded the crash, with where it happened
    token = server.post("/api/auth/login", json={"username": USER, "password": PASSWORD}).json()["token"]
    [crash] = server.get("/api/doctor/issues?status=all", headers={"Authorization": f"Bearer {token}"}).json()
    assert crash["severity"] == "critical" and "ZeroDivisionError" in crash["title"]


def test_wrong_password_is_one_critical_issue_and_the_rest_waits(server, tmp_path):
    c = cfg(tmp_path)
    c = Settings(**{**c.__dict__, "password": "wrong password"})
    results = by_name(run_once(c, http=server, quiet=True))
    assert results["login"].problem == "status" and results["login"].severity == "critical"
    assert "refused" in results["login"].message
    assert results["library"].skipped and results["stream"].skipped


def fake_server(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_server_down_is_one_issue_not_nine(tmp_path):
    def handler(request):
        if request.url.host == "app.example":
            return httpx.Response(200, text='<div id="root"></div>')
        raise httpx.ConnectError("connection refused")
    results = by_name(run_once(cfg(tmp_path, api="http://api.example", app_url="http://app.example"), http=fake_server(handler), quiet=True))
    assert results["server_alive"].problem == "down" and results["server_alive"].severity == "critical"
    assert all(results[n].skipped for n in ("login", "library", "stream", "search"))
    assert results["frontend"].ok  # the app page is hosted separately and still checked
    store = Store(tmp_path / "doctor.db")
    assert [i["check_name"] for i in store.issues()] == ["server_alive"]
    store.close()


def test_slow_answers_and_a_nearly_full_bucket_are_warnings(tmp_path, monkeypatch):
    songs = [{"id": 1, "title": "Naatu", "audio_url": "/api/songs/1/audio"}]
    def handler(request):
        p = request.url.path
        if p == "/api/health":
            return httpx.Response(200, json={"status": "ok"})
        if p == "/api/auth/login":
            return httpx.Response(200, json={"token": "t"})
        if p == "/api/songs":
            return httpx.Response(200, json=songs)
        if p == "/api/songs/1/audio":
            return httpx.Response(307, headers={"location": "https://f004.backblazeb2.com/file/b/audio/x.mp3?sig=1"})
        if request.url.host == "f004.backblazeb2.com":
            return httpx.Response(206, content=b"ID")
        if p == "/api/storage":
            return httpx.Response(200, json={"cloud_enabled": True, "cloud_bytes": int(8.5 * 1024**3), "cloud_quota_bytes": 9 * 1024**3})
        return httpx.Response(200, json=[])
    real = checks_module._timed
    def slow_search(ctx, method, url, **kw):
        r, ms = real(ctx, method, url, **kw)
        return r, (4000 if kw.get("params", {}).get("q") else ms)
    monkeypatch.setattr(checks_module, "_timed", slow_search)
    results = by_name(run_once(cfg(tmp_path, api="http://api.example"), http=fake_server(handler), quiet=True))
    assert results["stream"].ok and results["stream"].status == 206  # followed the link into Backblaze
    assert results["search"].ok and results["search"].problem == "slow" and results["search"].severity == "low"
    assert results["storage"].ok and results["storage"].problem == "nearly_full" and "94%" in results["storage"].message
    store = Store(tmp_path / "doctor.db")
    assert sorted((i["check_name"], i["severity"]) for i in store.issues()) == [("search", "low"), ("storage", "high")]
    store.close()


def test_a_song_missing_from_backblaze_is_found(tmp_path):
    def handler(request):
        p = request.url.path
        if p == "/api/health":
            return httpx.Response(200, json={"status": "ok"})
        if p == "/api/auth/login":
            return httpx.Response(200, json={"token": "t"})
        if p == "/api/songs":
            return httpx.Response(200, json=[{"id": 1, "title": "Naatu", "audio_url": "/api/songs/1/audio"}])
        if p == "/api/songs/1/audio":
            return httpx.Response(307, headers={"location": "https://f004.backblazeb2.com/x"})
        if request.url.host == "f004.backblazeb2.com":
            return httpx.Response(404)
        if p == "/api/storage":
            return httpx.Response(200, json={})
        return httpx.Response(200, json=[])
    stream = by_name(run_once(cfg(tmp_path, api="http://api.example"), http=fake_server(handler), quiet=True))["stream"]
    assert not stream.ok and "Backblaze answered 404" in stream.message and stream.severity == "critical"
