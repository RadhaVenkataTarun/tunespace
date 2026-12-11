import shutil

import pytest
from fastapi.testclient import TestClient

from app.main import app
from tests.helpers import make_client
from app import db


@pytest.fixture()
def c():
    return make_client()


def add(c, **kw):
    return c.post("/api/songs", json={"title": "Song", **kw}).json()


def test_health(c):
    assert c.get("/api/health").json() == {"status": "ok"}


def test_song_crud_and_search(c):
    a = add(c, title="Midnight Drive", artist="Neon Harbor", genre="Synthwave")
    add(c, title="Porch Light", artist="Lila Rowe", genre="Indie")
    assert a["id"] == 1 and a["album"] == "Unknown album"
    assert len(c.get("/api/songs").json()) == 2
    assert [s["title"] for s in c.get("/api/songs", params={"q": "neon"}).json()] == ["Midnight Drive"]
    assert [s["title"] for s in c.get("/api/songs", params={"genre": "indie"}).json()] == ["Porch Light"]
    assert c.patch("/api/songs/1", json={"album": "After Hours"}).json()["album"] == "After Hours"
    assert c.delete("/api/songs/1").status_code == 204
    assert c.get("/api/songs/1").status_code == 404


def test_validation(c):
    assert c.post("/api/songs", json={"title": ""}).status_code == 422
    assert c.post("/api/songs", json={"title": "x", "duration": -5}).status_code == 422


def test_playlists(c):
    add(c); add(c, title="Two")
    pid = c.post("/api/playlists", json={"name": "Focus"}).json()["id"]
    c.put(f"/api/playlists/{pid}/songs/1"); c.put(f"/api/playlists/{pid}/songs/1"); c.put(f"/api/playlists/{pid}/songs/2")
    assert c.get(f"/api/playlists/{pid}").json()["song_ids"] == [1, 2]
    assert c.put(f"/api/playlists/{pid}/songs/99").status_code == 404
    assert c.patch(f"/api/playlists/{pid}", json={"name": "Deep Focus"}).json()["name"] == "Deep Focus"
    assert c.delete(f"/api/playlists/{pid}/songs/1").json()["song_ids"] == [2]
    assert c.delete(f"/api/playlists/{pid}").status_code == 204
    assert c.get(f"/api/playlists/{pid}").status_code == 404


def test_favourites_recent_and_cascade(c):
    add(c); add(c, title="Two")
    c.put("/api/favourites/1"); c.put("/api/favourites/2")
    c.post("/api/recent/1"); c.post("/api/recent/2"); c.post("/api/recent/1")
    assert [s["id"] for s in c.get("/api/recent").json()] == [1, 2]
    pid = c.post("/api/playlists", json={"name": "P"}).json()["id"]
    c.put(f"/api/playlists/{pid}/songs/1")
    c.delete("/api/songs/1")
    assert [s["id"] for s in c.get("/api/favourites").json()] == [2]
    assert [s["id"] for s in c.get("/api/recent").json()] == [2]
    assert c.get(f"/api/playlists/{pid}").json()["song_ids"] == []
    assert c.put("/api/favourites/99").status_code == 404


def wav_bytes(n=800, seed=0):
    import struct
    data = seed.to_bytes(4, "little") + b"\x00\x00" * (n - 2)  # a different seed gives a different file
    return b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 16000, 2, 16) + b"data" + struct.pack("<I", len(data)) + data


_seeds = __import__("itertools").count(1)


def upload(c, name="Hey - Song.wav", content=None, **form):
    """Uploads a file. Without content, every call sends a different file (the same file twice is refused)."""
    content = content if content is not None else wav_bytes(seed=next(_seeds))
    form.setdefault("allow_similar", "true")  # most tests upload several test songs with the same name on purpose
    return c.post("/api/songs/upload", files={"file": (name, content, "audio/wav")}, data=form)


def test_upload_stream_delete(c):
    r = upload(c, content=wav_bytes(), title="Song", artist="Hey", duration="12")
    assert r.status_code == 201
    s = r.json()
    assert s["audio_url"] == f"/api/songs/{s['id']}/audio" and s["duration"] == 12
    audio = c.get(s["audio_url"])
    assert audio.status_code == 200 and audio.content == wav_bytes()
    assert c.get("/api/storage").json()["songs"] == 1
    assert len(list(db.UPLOAD_DIR.iterdir())) == 1
    assert c.delete(f"/api/songs/{s['id']}").status_code == 204
    assert list(db.UPLOAD_DIR.iterdir()) == []
    assert c.get(s["audio_url"]).status_code == 404


def test_upload_rejects_bad_files(c):
    assert upload(c, "virus.exe").status_code == 415
    assert upload(c, "fake.mp3", content=b"just some text, not audio").status_code == 415
    assert list(db.UPLOAD_DIR.iterdir()) == []


def test_upload_size_limit(c, monkeypatch):
    from app.routers import songs
    monkeypatch.setattr(songs, "MAX_BYTES", 500)
    assert upload(c).status_code == 413
    assert list(db.UPLOAD_DIR.iterdir()) == []


def test_version_shows_the_running_commit(c, monkeypatch):
    assert c.get("/api/version").json() == {"commit": ""}
    monkeypatch.setenv("RENDER_GIT_COMMIT", "abc123")
    assert c.get("/api/version").json() == {"commit": "abc123"}
