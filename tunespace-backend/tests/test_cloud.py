import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config, db, storage
from app.dbsync import DB_KEY, dbsync, restore_if_missing
from app.main import app
from tests.helpers import make_client
from tests.test_api import upload


class FakeCloud:
    """Stands in for Backblaze so tests never touch the internet."""

    def __init__(self):
        self.objects = {}

    def upload_file(self, path, key, content_type=None):
        self.objects[key] = Path(path).read_bytes()

    def delete(self, key):
        self.objects.pop(key, None)

    def prune_versions(self, key, keep):
        return 0  # this fake keeps only one copy of each file

    def presign_get(self, key, seconds=3600):
        return f"https://fake-b2.example/{key}?sig=1"

    def download_file(self, key, dest):
        if key not in self.objects:
            return False
        Path(dest).write_bytes(self.objects[key])
        return True


@pytest.fixture()
def cloud(monkeypatch):
    fake = FakeCloud()
    monkeypatch.setattr(storage, "get_cloud", lambda: fake)
    return fake


def test_upload_goes_to_cloud_and_streams_by_redirect(cloud):
    c = make_client()
    s = upload(c, title="Song").json()
    assert s["storage"] == "b2"
    assert list(db.UPLOAD_DIR.iterdir()) == []  # no local copy kept
    assert len(cloud.objects) == 1
    r = c.get(s["audio_url"], follow_redirects=False)
    assert r.status_code == 307 and r.headers["location"].startswith("https://fake-b2.example/audio/")
    info = c.get("/api/storage").json()
    assert info["cloud_enabled"] and info["cloud_bytes"] > 0 and info["local_bytes"] == 0
    assert c.delete(f"/api/songs/{s['id']}").status_code == 204
    assert cloud.objects == {}


def test_full_quota_falls_back_to_local(cloud, monkeypatch):
    monkeypatch.setattr(config, "quota_bytes", lambda: 100)
    c = make_client()
    s = upload(c).json()
    assert s["storage"] == "local" and cloud.objects == {}
    assert c.get(s["audio_url"]).status_code == 200


def test_database_snapshot_and_restore(cloud, monkeypatch):
    monkeypatch.setenv("DB_SYNC", "on")  # this test is about backups
    c = make_client()
    c.post("/api/songs", json={"title": "Kept in the cloud"})
    assert dbsync.push() is True and DB_KEY in cloud.objects
    db.DB_FILE.unlink()  # simulate a free host wiping its disk
    assert restore_if_missing() is True
    db.init_db()
    assert [s["title"] for s in c.get("/api/songs").json()] == ["Kept in the cloud"]
