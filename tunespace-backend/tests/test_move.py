from fastapi.testclient import TestClient

from app import config, db, storage
from app.main import app
from tests.helpers import make_client
from tests.test_api import upload
from tests.test_covers import put_cover
from tests.test_delete import FakeS3, cloud_with


def local_only(monkeypatch):
    monkeypatch.setattr(storage, "get_cloud", lambda: None)


def test_move_local_songs_and_pictures_to_cloud(monkeypatch):
    local_only(monkeypatch)
    c = make_client()
    a = upload(c, name="a.wav", album="Movie").json()
    upload(c, name="b.wav", album="Movie")
    put_cover(c, a["id"], apply_to_album="true")
    assert c.get("/api/storage").json()["local_songs"] == 2
    s3, _ = cloud_with(monkeypatch)
    r = c.post("/api/storage/move-to-cloud")
    assert r.status_code == 200 and r.json() == {"moved": 2, "skipped_full": 0, "failed": []}
    assert {s["storage"] for s in c.get("/api/songs").json()} == {"b2"}
    assert list(db.UPLOAD_DIR.iterdir()) == [] and list(db.COVER_DIR.iterdir()) == []
    assert sorted(k.split("/")[0] for k in s3.keys()) == ["audio", "audio", "covers"]
    info = c.get("/api/storage").json()
    assert info["local_songs"] == 0 and info["cloud_bytes"] > 0
    song = c.get("/api/songs").json()[0]
    assert c.get(song["audio_url"], follow_redirects=False).status_code == 307
    assert c.post("/api/storage/move-to-cloud").json()["moved"] == 0  # running it again changes nothing


def test_move_respects_the_quota(monkeypatch):
    local_only(monkeypatch)
    c = make_client()
    upload(c)
    s3, _ = cloud_with(monkeypatch)
    monkeypatch.setattr(config, "quota_bytes", lambda: 100)
    r = c.post("/api/storage/move-to-cloud").json()
    assert r["moved"] == 0 and r["skipped_full"] == 1
    assert c.get("/api/songs").json()[0]["storage"] == "local" and len(list(db.UPLOAD_DIR.iterdir())) == 1 and s3.items == []


def test_failed_move_keeps_the_local_song_and_reports_why(monkeypatch):
    local_only(monkeypatch)
    c = make_client()
    song = upload(c).json()

    class Down(FakeS3):
        def upload_file(self, *a, **k):
            raise RuntimeError("network down")

    monkeypatch.setattr(storage, "get_cloud", lambda: storage.Cloud(Down(), "bucket"))
    r = c.post("/api/storage/move-to-cloud").json()
    assert r["moved"] == 0 and len(r["failed"]) == 1 and "network down" in r["failed"][0]["error"]
    assert c.get("/api/songs").json()[0]["storage"] == "local"
    assert len(list(db.UPLOAD_DIR.iterdir())) == 1
    assert c.get(song["audio_url"]).status_code == 200  # still plays


def test_move_without_cloud_settings(monkeypatch):
    local_only(monkeypatch)
    c = make_client()
    assert c.post("/api/storage/move-to-cloud").status_code == 503
    assert TestClient(app).post("/api/storage/move-to-cloud").status_code == 401  # needs login
