import base64

from fastapi.testclient import TestClient

from app import covers, db
from app.main import app
from tests.helpers import make_client
from tests.test_api import upload

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")


def put_cover(c, song_id, data=PNG, **form):
    return c.put(f"/api/songs/{song_id}/cover", files={"file": ("c.png", data, "image/png")}, data=form)


def test_set_view_remove_cover():
    c = make_client()
    s = upload(c).json()
    assert s["cover_url"] is None
    r = put_cover(c, s["id"])
    assert r.status_code == 200 and r.json()["cover_url"]
    media = c.post("/api/auth/media-token").json()["media_token"]
    path = r.json()["cover_url"].split("?")[0]
    img = TestClient(app).get(path, params={"mt": media})
    assert img.status_code == 200 and img.content == PNG
    assert TestClient(app).get(path).status_code == 401  # needs a token
    assert len(list(db.COVER_DIR.iterdir())) == 1
    assert c.delete(f"/api/songs/{s['id']}/cover").json()["cover_url"] is None
    assert list(db.COVER_DIR.iterdir()) == []


def test_one_picture_for_the_whole_album_and_shared_file():
    c = make_client()
    a = upload(c, name="a.wav", album="Movie").json()
    b = upload(c, name="b.wav", album="Movie").json()
    other = upload(c, name="c.wav", album="Other").json()
    put_cover(c, a["id"], apply_to_album="true")
    urls = {s["id"]: s["cover_url"] for s in c.get("/api/songs").json()}
    assert urls[other["id"]] is None
    # each URL contains the song's own id, so compare only the picture file name after "v="
    assert urls[a["id"]] and urls[a["id"]].split("v=")[1] == urls[b["id"]].split("v=")[1]
    assert len(list(db.COVER_DIR.iterdir())) == 1
    c.delete(f"/api/songs/{a['id']}")
    assert len(list(db.COVER_DIR.iterdir())) == 1  # still used by the other song
    c.delete(f"/api/songs/{b['id']}")
    assert list(db.COVER_DIR.iterdir()) == []


def test_bad_pictures_rejected(monkeypatch):
    c = make_client()
    s = upload(c).json()
    assert put_cover(c, s["id"], data=b"not a picture at all").status_code == 415
    monkeypatch.setattr(covers, "MAX_COVER", 10)
    assert put_cover(c, s["id"]).status_code == 413
    assert list(db.COVER_DIR.iterdir()) == []


def test_tags_inside_the_file_are_used(monkeypatch):
    monkeypatch.setattr(covers, "read_tags", lambda p: {"title": "Tag Title", "artist": "Tag Artist", "album": "Movie", "picture": PNG, "duration": 99})
    c = make_client()
    s = upload(c, name="junk-file.wav", title="filename title").json()
    assert (s["title"], s["artist"], s["album"], s["duration"]) == ("Tag Title", "Tag Artist", "Movie", 99)
    assert s["cover_url"]


def test_read_tags_never_crashes(tmp_path):
    f = tmp_path / "x.mp3"
    f.write_bytes(b"this is not audio")
    assert covers.read_tags(f).get("picture") is None
