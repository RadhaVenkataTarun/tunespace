"""Old database snapshots must not pile up in Backblaze (it keeps every version of a file)."""
from app import storage
from app.dbsync import DB_KEY, KEEP_BACKUPS, DbSync
from tests.helpers import make_client
from tests.test_delete import cloud_with


def versions(s3, key):
    return [i["vid"] for i in s3.items if i["key"] == key and not i["marker"]]


def test_prune_keeps_only_the_newest_versions_of_that_file(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    for _ in range(7):
        s3.upload_file("x", "bucket", DB_KEY)
    s3.upload_file("x", "bucket", "backup/tunespace.db.old")  # a similar name must survive
    s3.upload_file("x", "bucket", "audio/song.mp3")
    newest = versions(s3, DB_KEY)[-3:]
    assert cloud.prune_versions(DB_KEY, keep=3) == 4  # works across several listing pages
    assert versions(s3, DB_KEY) == newest
    assert s3.keys() == ["audio/song.mp3", DB_KEY, "backup/tunespace.db.old"]
    assert cloud.prune_versions(DB_KEY, keep=3) == 0  # nothing more to do


def test_prune_never_removes_the_current_version(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    for _ in range(3):
        s3.upload_file("x", "bucket", DB_KEY)
    current = versions(s3, DB_KEY)[-1]
    assert cloud.prune_versions(DB_KEY, keep=0) == 2  # asking for 0 still keeps one
    assert versions(s3, DB_KEY) == [current]


def test_prune_also_removes_hide_markers(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    s3.upload_file("x", "bucket", DB_KEY)
    s3.delete_object("bucket", DB_KEY)  # a hide marker
    s3.upload_file("x", "bucket", DB_KEY)
    assert cloud.prune_versions(DB_KEY, keep=3) == 1
    assert all(not i["marker"] for i in s3.items) and len(versions(s3, DB_KEY)) == 2


def test_backups_stay_at_a_fixed_number(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    sync = DbSync()
    make_client()
    for _ in range(10):
        sync._last_prune = None  # pretend the clean-up is due every time
        assert sync.push() is True
    assert len(versions(s3, DB_KEY)) == KEEP_BACKUPS


def test_clean_up_runs_at_most_every_ten_minutes(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    sync = DbSync()
    make_client()
    for _ in range(6):
        assert sync.push() is True
    # first backup cleaned up straight away; the next five wait for the next clean-up
    assert len(versions(s3, DB_KEY)) == 6


def test_a_failed_clean_up_does_not_fail_the_backup(monkeypatch):
    s3, cloud = cloud_with(monkeypatch, fail_delete=True)
    sync = DbSync()
    make_client()
    for _ in range(5):
        sync._last_prune = None
        assert sync.push() is True  # the snapshot itself was saved
    assert len(versions(s3, DB_KEY)) == 5


def test_an_unexpected_clean_up_error_does_not_fail_the_backup(monkeypatch):
    s3, cloud = cloud_with(monkeypatch)
    monkeypatch.setattr(cloud, "prune_versions", lambda key, keep: 1 / 0)
    make_client()
    assert DbSync().push() is True


def test_a_backup_waiting_when_backups_are_switched_off_does_nothing(monkeypatch):
    # (slow computers: a backup scheduled by one test must not land in the next test's cloud)
    import time
    from app import dbsync as dbsync_module
    s3, cloud = cloud_with(monkeypatch)
    make_client()
    monkeypatch.setattr(dbsync_module, "DELAY", 0.2)
    monkeypatch.setenv("DB_SYNC", "on")
    sync = DbSync()
    sync.mark_dirty()
    monkeypatch.setenv("DB_SYNC", "off")  # switched off before the delay is over
    time.sleep(0.5)
    assert versions(s3, DB_KEY) == []


def test_plays_are_backed_up_later_together_and_on_shutdown(monkeypatch):
    import time
    from app import dbsync as dbsync_module
    s3, cloud = cloud_with(monkeypatch)
    make_client()
    monkeypatch.setattr(dbsync_module, "DELAY", 0.05)
    monkeypatch.setattr(dbsync_module, "LAZY_DELAY", 0.6)
    monkeypatch.setenv("DB_SYNC", "on")
    sync = DbSync()
    sync.mark_dirty(lazy=True)
    sync.mark_dirty(lazy=True)  # several plays: still one backup
    time.sleep(0.3)
    assert versions(s3, DB_KEY) == []  # not after every song
    time.sleep(0.7)
    assert len(versions(s3, DB_KEY)) == 1 and not sync.pending()  # but within the lazy delay
    sync.mark_dirty(lazy=True)
    sync.mark_dirty()  # a real change comes along: both go up together, straight away
    time.sleep(0.3)
    assert len(versions(s3, DB_KEY)) == 2 and not sync.pending()
    monkeypatch.setenv("DB_SYNC", "off")  # stop the loop, then check the shutdown backup on its own
    time.sleep(0.1)
    monkeypatch.setenv("DB_SYNC", "on")
    quiet = DbSync()
    quiet._lazy_at = time.monotonic()  # a play that is not in the cloud yet when the server goes to sleep
    quiet.flush()
    assert len(versions(s3, DB_KEY)) == 3 and not quiet.pending()
