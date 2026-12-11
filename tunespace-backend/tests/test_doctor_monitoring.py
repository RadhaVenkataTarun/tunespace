"""TuneSpace Doctor, phase 1: crashes and app errors are recorded, grouped into issues, and never touch your library."""
import sqlite3
from contextlib import closing

from fastapi.testclient import TestClient

from app import db, monitoring
from app.main import app
from app.routers import songs as songs_router
from tests.helpers import make_client

ORIGIN = "http://localhost:5173"


def boom(*a, **k):
    raise ZeroDivisionError("division by zero")


def issues(c, status="open"):
    return c.get(f"/api/doctor/issues?status={status}").json()


def test_a_crash_gives_a_clean_500_and_becomes_one_issue(monkeypatch):
    c = make_client()
    c.post("/api/songs", json={"title": "Naatu Naatu"})
    monkeypatch.setattr(songs_router, "to_song", boom)
    for _ in range(3):
        r = c.get("/api/songs", headers={"Origin": ORIGIN})
        assert r.status_code == 500
        assert r.json()["detail"].startswith("Something went wrong")
        assert r.headers["access-control-allow-origin"] == ORIGIN  # the app can read the error (no "CORS error")
    monkeypatch.undo()
    [issue] = issues(c)
    assert issue["count"] == 3 and issue["source"] == "server" and issue["severity"] == "high"
    assert issue["route"] == "/api/songs"
    assert "ZeroDivisionError" in issue["title"] and "app/routers/songs.py" in issue["title"]
    detail = c.get(f"/api/doctor/issues/{issue['id']}").json()
    assert len(detail["events"]) == 3
    ev = detail["events"][0]
    assert ev["method"] == "GET" and ev["status"] == 500
    assert "Traceback" in ev["detail"]["traceback"] and ev["detail"]["function"] == "list_songs"


def test_streaming_crash_is_critical_and_secrets_are_never_stored(monkeypatch):
    c = make_client()
    song = c.post("/api/songs", json={"title": "x"}).json()["id"]
    monkeypatch.setattr(songs_router, "get_row_or_404", boom)
    r = c.get(f"/api/songs/{song}/audio?mt=TOPSECRETMEDIATOKEN&try=2")
    assert r.status_code == 500
    monkeypatch.undo()
    [issue] = issues(c)
    assert issue["severity"] == "critical" and issue["route"] == "/api/songs/{song_id}/audio"
    ev = c.get(f"/api/doctor/issues/{issue['id']}").json()["events"][0]
    assert ev["detail"]["query"] == {"mt": "[hidden]", "try": "2"}
    assert ev["detail"]["path_params"] == {"song_id": str(song)}
    with closing(sqlite3.connect(db.DB_FILE)) as con:  # closed again at once (Windows cannot delete an open file)
        raw = con.execute("SELECT group_concat(detail) || group_concat(path) FROM doctor_events").fetchone()[0]
    assert "TOPSECRETMEDIATOKEN" not in raw
    assert monitoring.redact({"password": "a", "setup_code": "b", "Authorization": "c", "q": "song"}) == \
        {"password": "[hidden]", "setup_code": "[hidden]", "Authorization": "[hidden]", "q": "song"}


def test_a_deliberate_5xx_answer_is_recorded_too():
    c = make_client()
    con = sqlite3.connect(db.DB_FILE)
    con.execute("INSERT INTO songs (title, artist, album, genre, filename, storage) VALUES ('a', 'b', 'c', 'd', 'f.mp3', 'b2')")
    con.commit(); con.close()
    r = c.delete("/api/songs/1")  # no cloud storage set up here: Backblaze file cannot be deleted -> 502
    assert r.status_code == 502
    [issue] = issues(c)
    assert issue["title"] == "HTTP 502 from DELETE /api/songs/{song_id}" and issue["severity"] == "high"
    assert c.get("/api/songs").json()[0]["title"] == "a"  # and the song is still there


def test_app_errors_are_grouped_and_need_no_login():
    c = make_client()
    anon = TestClient(app)
    for n in (12, 13):  # the same problem with a different song id is one issue
        r = anon.post("/api/client-errors", json={
            "kind": "error", "message": f"Cannot read properties of undefined (reading 'title') song {n}",
            "stack": f"TypeError: x\n    at NowPlaying (https://tunespace.onrender.com/assets/index-B4BYvdVr.js:1:{n}00)",
            "url": "https://tunespace.onrender.com/album/5?x=1", "version": "2026-12-11"})
        assert r.status_code == 204
    anon.post("/api/client-errors", json={"kind": "crash", "message": "Screen broke", "component_stack": "at Home"})
    found = issues(c)
    assert [(i["severity"], i["count"]) for i in found] == [("high", 1), ("low", 2)]  # worst first
    assert found[1]["route"] == "/album/5" and found[1]["source"] == "client"


def test_app_error_reports_are_limited_per_device():
    c = make_client()
    anon = TestClient(app)
    for k in range(25):
        assert anon.post("/api/client-errors", json={"kind": "error", "message": f"flood {chr(97 + k)}"}).status_code == 204
    assert sum(i["count"] for i in issues(c)) == 20  # 20 per 10 minutes; the rest are dropped quietly
    assert anon.post("/api/client-errors", json={"kind": "nonsense", "message": "x"}).status_code == 422


def test_issue_list_needs_login_and_status_can_change(monkeypatch):
    c = make_client()
    assert TestClient(app).get("/api/doctor/issues").status_code == 401
    monkeypatch.setattr(songs_router, "to_song", boom)
    c.post("/api/songs", json={"title": "x"})
    monkeypatch.undo()
    [issue] = issues(c)
    assert c.patch(f"/api/doctor/issues/{issue['id']}", json={"status": "resolved"}).json()["status"] == "resolved"
    assert issues(c) == []
    monkeypatch.setattr(songs_router, "to_song", boom)
    c.post("/api/songs", json={"title": "y"})  # it happens again: open again
    monkeypatch.undo()
    [again] = issues(c)
    assert again["id"] == issue["id"] and again["count"] == 2
    c.patch(f"/api/doctor/issues/{issue['id']}", json={"status": "ignored"})
    monkeypatch.setattr(songs_router, "to_song", boom)
    c.post("/api/songs", json={"title": "z"})
    monkeypatch.undo()
    assert issues(c) == [] and issues(c, "ignored")[0]["count"] == 3  # ignored stays ignored
    assert c.patch("/api/doctor/issues/999", json={"status": "open"}).status_code == 404


def test_recording_never_touches_the_library_and_never_breaks_a_request(monkeypatch):
    c = make_client()
    c.post("/api/songs", json={"title": "keep me"})
    c.post("/api/playlists", json={"name": "keep me too"})
    before = c.get("/api/songs").json(), c.get("/api/playlists").json()
    monkeypatch.setattr(songs_router, "to_song", boom)
    c.get("/api/songs")
    monkeypatch.setattr(monitoring.database, "DB_FILE", db.DATA_DIR)  # the log cannot be written at all...
    assert c.get("/api/songs").status_code == 500  # ...the user still gets the clean answer
    monkeypatch.undo()
    assert (c.get("/api/songs").json(), c.get("/api/playlists").json()) == before


def test_recorded_problems_are_backed_up_lazily(monkeypatch):
    from app import dbsync as dbsync_module
    c = make_client()
    calls = []
    monkeypatch.setattr(dbsync_module.dbsync, "mark_dirty", lambda lazy=False: calls.append("lazy" if lazy else "now"))
    TestClient(app).post("/api/client-errors", json={"kind": "error", "message": "x"})
    assert calls and set(calls) == {"lazy"}
