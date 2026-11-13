"""The same audio file is never stored twice, and the storage meter shows what Backblaze really holds."""
import hashlib

from app import db, storage
from tests.helpers import make_client
from tests.test_api import upload, wav_bytes
from tests.test_covers import put_cover
from tests.test_delete import cloud_with


def test_the_same_file_is_refused_even_under_another_name():
    c = make_client()
    song = wav_bytes(seed=42)
    assert upload(c, name="first.wav", content=song, title="Kesariya", artist="Arijit").status_code == 201
    r = upload(c, name="copy of first.wav", content=song)
    assert r.status_code == 409 and "Kesariya" in r.json()["detail"] and "Arijit" in r.json()["detail"]
    assert len(c.get("/api/songs").json()) == 1
    assert len(list(db.UPLOAD_DIR.iterdir())) == 1  # the refused copy was not kept


def test_different_files_are_fine():
    c = make_client()
    assert upload(c, content=wav_bytes(seed=1)).status_code == 201
    assert upload(c, content=wav_bytes(seed=2)).status_code == 201


def test_check_before_uploading():
    c = make_client()
    song = wav_bytes(seed=7)
    upload(c, content=song, title="Tum Hi Ho")
    digest = hashlib.sha256(song).hexdigest()
    hit = c.get("/api/songs/duplicate-check", params={"sha256": digest, "size": len(song)}).json()["duplicate"]
    assert hit["title"] == "Tum Hi Ho"
    other = wav_bytes(seed=8)
    miss = c.get("/api/songs/duplicate-check", params={"sha256": hashlib.sha256(other).hexdigest(), "size": len(other)})
    assert miss.json() == {"duplicate": None}
    assert c.get("/api/songs/duplicate-check", params={"sha256": "nope", "size": 1}).status_code == 422


def test_songs_uploaded_before_fingerprints_are_still_caught(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    stored = {}
    real_upload = s3.upload_file

    def keep_bytes(filename, bucket, key, ExtraArgs=None):
        stored[key] = open(filename, "rb").read()
        real_upload(filename, bucket, key, ExtraArgs)
    s3.upload_file = keep_bytes
    s3.download_file = lambda bucket, key, dest: open(dest, "wb").write(stored[key])

    c = make_client()
    song = wav_bytes(seed=99)
    first = upload(c, content=song, title="Old song").json()
    con = __import__("sqlite3").connect(db.DB_FILE)
    con.execute("UPDATE songs SET file_hash = NULL")  # as if uploaded by the earlier version
    con.commit(); con.close()
    r = upload(c, content=song)
    assert r.status_code == 409 and "Old song" in r.json()["detail"]
    con = __import__("sqlite3").connect(db.DB_FILE)
    saved = con.execute("SELECT file_hash FROM songs WHERE id = ?", (first["id"],)).fetchone()[0]
    con.close()  # Windows cannot delete the test library for the next test while it is open
    assert saved == hashlib.sha256(song).hexdigest()


def test_existing_duplicates_are_listed():
    c = make_client()
    song = wav_bytes(seed=5)
    a = upload(c, content=song, title="A").json()
    con = __import__("sqlite3").connect(db.DB_FILE)  # sneak in a copy, as an earlier version allowed
    con.execute("INSERT INTO songs (title, artist, album, genre, filename, size, storage) "
                "SELECT 'A again', artist, album, genre, 'x.wav', size, storage FROM songs WHERE id = ?", (a["id"],))
    con.commit(); con.close()
    upload(c, content=wav_bytes(n=900, seed=6), title="Unrelated")
    groups = c.get("/api/songs/duplicates").json()
    assert [[s["title"] for s in g] for g in groups] == [["A", "A again"]]


def test_storage_meter_counts_everything_in_the_bucket(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    c = make_client()
    a = upload(c, content=wav_bytes(n=5000, seed=1), album="Movie").json()
    upload(c, content=wav_bytes(n=3000, seed=2))
    put_cover(c, a["id"], apply_to_album="true")
    s3.items.append({"key": "backup/tunespace.db", "vid": "b1", "marker": False, "size": 4000})
    s3.items.append({"key": "backup/tunespace.db", "vid": "b2", "marker": False, "size": 4100})
    info = c.get("/api/storage", params={"fresh": "true"}).json()
    b = info["cloud_breakdown"]
    assert info["cloud_measured"] is True
    songs_bytes = sum(i["size"] for i in s3.items if i["key"].startswith("audio/"))
    assert b["songs"] == songs_bytes and b["covers"] > 0
    assert b["backups"] == 4100 and b["old_versions"] == 4000  # the older backup is hidden but still counts
    assert info["cloud_bytes"] == b["total"] == songs_bytes + b["covers"] + 8100


def test_storage_meter_is_measured_again_after_a_change(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    c = make_client()
    upload(c, content=wav_bytes(n=2000, seed=1))
    first = c.get("/api/storage").json()["cloud_bytes"]
    calls = []
    real = cloud.usage
    monkeypatch.setattr(cloud, "usage", lambda: calls.append(1) or real())
    assert c.get("/api/storage").json()["cloud_bytes"] == first and calls == []  # kept for a while
    upload(c, content=wav_bytes(n=2000, seed=2))
    assert c.get("/api/storage").json()["cloud_bytes"] > first and calls == [1]  # a change: measured again


def test_meter_falls_back_when_the_bucket_cannot_be_measured(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    c = make_client()
    upload(c, content=wav_bytes(n=2000, seed=3))
    monkeypatch.setattr(cloud, "usage", lambda: 1 / 0)
    info = c.get("/api/storage", params={"fresh": "true"}).json()
    assert info["cloud_measured"] is False and info["cloud_bytes"] > 0  # the songs' sizes from the library
