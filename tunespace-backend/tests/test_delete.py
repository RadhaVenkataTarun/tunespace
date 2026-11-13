import itertools
import sqlite3
from datetime import datetime, timedelta, timezone

import pytest

from app import cleanup_cloud, db, storage
from tests.helpers import make_client
from tests.test_api import upload
from tests.test_covers import PNG, put_cover


class FakeS3:
    """Behaves like a Backblaze bucket: it keeps every version, and a plain delete only adds a hide marker."""

    def __init__(self, page=2, fail_delete=False, ignore_delete=False):
        self.items, self.page, self.fail_delete, self.ignore_delete = [], page, fail_delete, ignore_delete
        self.ids = itertools.count(1)

    def upload_file(self, filename, bucket, key, ExtraArgs=None):
        import os
        size = os.path.getsize(filename) if os.path.exists(str(filename)) else 1
        self.items.append({"key": key, "vid": f"v{next(self.ids)}", "marker": False, "size": size})

    def delete_object(self, Bucket, Key, VersionId=None):
        if self.fail_delete:
            raise RuntimeError("AccessDenied: key may not delete files")
        if self.ignore_delete:
            return
        if VersionId is None:
            self.items.append({"key": Key, "vid": f"m{next(self.ids)}", "marker": True})  # only hides the file
        else:
            self.items = [i for i in self.items if not (i["key"] == Key and i["vid"] == VersionId)]

    def list_object_versions(self, Bucket, Prefix="", KeyMarker=None, VersionIdMarker=None):
        # Like Backblaze: per name, newest first, with upload time and an "is the current one" flag.
        order = {i["vid"]: n for n, i in enumerate(self.items)}
        rows = sorted((i for i in self.items if i["key"].startswith(Prefix)), key=lambda i: (i["key"], -order[i["vid"]]))
        newest = {}
        for i in self.items:
            newest[i["key"]] = i["vid"]
        start = int(KeyMarker) if KeyMarker else 0
        chunk = rows[start:start + self.page]
        more = start + self.page < len(rows)
        t0 = datetime(2026, 1, 1, tzinfo=timezone.utc)

        def row(i):
            return {"Key": i["key"], "VersionId": i["vid"], "IsLatest": newest[i["key"]] == i["vid"],
                    "LastModified": t0 + timedelta(seconds=order[i["vid"]]), "Size": i.get("size", 0)}
        out = {
            "Versions": [row(i) for i in chunk if not i["marker"]],
            "DeleteMarkers": [row(i) for i in chunk if i["marker"]],
            "IsTruncated": more,
        }
        if more:
            out.update(NextKeyMarker=str(start + self.page), NextVersionIdMarker="x")
        return out

    def keys(self):
        return sorted({i["key"] for i in self.items})

    def generate_presigned_url(self, op, Params, ExpiresIn):
        return f"https://fake-b2.example/{Params['Key']}"


def cloud_with(monkeypatch, **kw):
    s3 = FakeS3(**kw)
    cloud = storage.Cloud(s3, "bucket")
    monkeypatch.setattr(storage, "get_cloud", lambda: cloud)
    return s3, cloud


def test_cloud_delete_removes_every_version_and_only_that_file(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    for _ in range(3):
        s3.upload_file("x", "bucket", "audio/song.mp3")  # three versions of the same name
    s3.delete_object("bucket", "audio/song.mp3")  # a plain delete: adds a hide marker, data stays
    s3.upload_file("x", "bucket", "audio/song.mp3x")  # similar names must survive
    s3.upload_file("x", "bucket", "audio/other.mp3")
    s3.upload_file("x", "bucket", "backup/tunespace.db")
    assert cloud.delete("audio/song.mp3") == 4  # 3 versions + 1 hide marker, across several pages
    assert s3.keys() == ["audio/other.mp3", "audio/song.mp3x", "backup/tunespace.db"]
    assert cloud.delete("audio/song.mp3") == 0  # already gone is fine


def test_cloud_delete_reports_a_file_that_stays(monkeypatch):
    s3, cloud = cloud_with(monkeypatch, ignore_delete=True)
    s3.upload_file("x", "bucket", "audio/stuck.mp3")
    with pytest.raises(storage.DeleteError, match="still in the Backblaze bucket"):
        cloud.delete("audio/stuck.mp3")


def test_deleting_a_song_removes_cloud_file_record_and_nothing_else(monkeypatch):
    s3, _ = cloud_with(monkeypatch)
    c = make_client()
    a = upload(c, name="a.wav", title="A").json()
    b = upload(c, name="b.wav", title="B").json()
    keys = s3.keys()
    assert len(keys) == 2
    assert c.delete(f"/api/songs/{a['id']}").status_code == 204
    assert [s["title"] for s in c.get("/api/songs").json()] == ["B"]
    con = sqlite3.connect(db.DB_FILE)
    kept = con.execute("SELECT filename FROM songs WHERE id = ?", (b["id"],)).fetchone()[0]
    con.close()
    assert s3.keys() == [f"audio/{kept}"]  # only song B's file is left
    assert c.get(f"/api/songs/{a['id']}").status_code == 404


def test_hide_markers_and_old_versions_are_cleaned_up_too(monkeypatch):
    s3, _ = cloud_with(monkeypatch)
    c = make_client()
    song = upload(c).json()
    key = s3.keys()[0]
    s3.upload_file("x", "bucket", key)  # an extra old version of the same file
    s3.delete_object("bucket", key)  # plus a hide marker
    assert c.delete(f"/api/songs/{song['id']}").status_code == 204
    assert s3.items == []


def test_cloud_failure_is_reported_and_the_song_is_kept(monkeypatch):
    s3, _ = cloud_with(monkeypatch)
    c = make_client()
    song = upload(c).json()
    s3.fail_delete = True
    r = c.delete(f"/api/songs/{song['id']}")
    assert r.status_code == 502 and "Backblaze" in r.json()["detail"] and "not removed" in r.json()["detail"]
    assert len(c.get("/api/songs").json()) == 1  # record kept, so it can be retried
    assert c.get(song["audio_url"], follow_redirects=False).status_code == 307  # still playable
    s3.fail_delete = False
    assert c.delete(f"/api/songs/{song['id']}").status_code == 204  # retry works
    assert s3.items == [] and c.get("/api/songs").json() == []


def test_force_delete_removes_the_record_even_if_the_cloud_fails(monkeypatch):
    s3, _ = cloud_with(monkeypatch, fail_delete=False)
    c = make_client()
    song = upload(c).json()
    s3.fail_delete = True
    assert c.delete(f"/api/songs/{song['id']}", params={"force": "true"}).status_code == 204
    assert c.get("/api/songs").json() == [] and len(s3.keys()) == 1  # file stays, but the user chose this


def test_cloud_song_without_cloud_settings_reports_an_error(monkeypatch):
    cloud_with(monkeypatch)
    c = make_client()
    song = upload(c).json()
    monkeypatch.setattr(storage, "get_cloud", lambda: None)
    r = c.delete(f"/api/songs/{song['id']}")
    assert r.status_code == 502 and "not set up" in r.json()["detail"]
    assert len(c.get("/api/songs").json()) == 1


def test_picture_is_deleted_with_its_last_song_only(monkeypatch):
    s3, _ = cloud_with(monkeypatch)
    c = make_client()
    a = upload(c, name="a.wav", album="Movie").json()
    b = upload(c, name="b.wav", album="Movie").json()
    put_cover(c, a["id"], apply_to_album="true")
    assert sum(k.startswith("covers/") for k in s3.keys()) == 1
    c.delete(f"/api/songs/{a['id']}")
    assert sum(k.startswith("covers/") for k in s3.keys()) == 1  # still used by song b
    c.delete(f"/api/songs/{b['id']}")
    assert s3.items == []


def test_local_song_delete_still_works(monkeypatch):
    monkeypatch.setattr(storage, "get_cloud", lambda: None)
    c = make_client()
    song = upload(c).json()
    assert len(list(db.UPLOAD_DIR.iterdir())) == 1
    assert c.delete(f"/api/songs/{song['id']}").status_code == 204
    assert list(db.UPLOAD_DIR.iterdir()) == [] and c.get("/api/songs").json() == []


def test_cleanup_finds_only_unused_files_in_audio_and_covers(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    for key in ("audio/used.mp3", "audio/old-deleted.mp3", "covers/old.png", "covers/used.png", "backup/tunespace.db"):
        s3.upload_file("x", "bucket", key)
    s3.delete_object("bucket", "audio/old-deleted.mp3")  # hidden but still stored
    used = {"audio/used.mp3", "covers/used.png"}
    assert cleanup_cloud.find_orphans(cloud, used) == ["audio/old-deleted.mp3", "covers/old.png"]
