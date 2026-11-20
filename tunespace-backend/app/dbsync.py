"""Keeps the SQLite database safe in the cloud so your library survives a server restart.

After any change, a snapshot of the database is uploaded to B2 a couple of seconds later.
Backblaze keeps every old version of a file, so older snapshots are removed again (the newest
KEEP_BACKUPS are kept, in case one is ever damaged). Otherwise they would slowly fill the free 10 GB.
If the server starts with no database file (for example on a free host with a wiped disk),
the latest snapshot is downloaded first. Run ONE backend at a time: the newest snapshot wins.
"""
import sqlite3
import threading
import time

from . import config
from . import db as database
from . import storage

DB_KEY = "backup/tunespace.db"
DELAY = 2.0  # seconds to wait so several quick changes become one upload
RETRY = 30.0
KEEP_BACKUPS = 3      # newest database snapshots kept in the cloud
PRUNE_EVERY = 600.0   # seconds between clean-ups (listing files is a limited daily operation on the free plan)


class DbSync:
    def __init__(self):
        self._dirty = threading.Event()
        self._lock = threading.Lock()
        self._thread = None
        self._last_prune = None  # None: clean up after the first backup since the server started

    def mark_dirty(self):
        if not config.db_sync_enabled() or storage.get_cloud() is None:
            return
        self._dirty.set()
        if self._thread is None or not self._thread.is_alive():
            self._thread = threading.Thread(target=self._loop, daemon=True)
            self._thread.start()

    def _loop(self):
        while True:
            self._dirty.wait()
            time.sleep(DELAY)
            self._dirty.clear()
            if not config.db_sync_enabled():  # switched off meanwhile: do nothing
                continue
            if not self.push():
                time.sleep(RETRY)
                self._dirty.set()

    def push(self) -> bool:
        cloud = storage.get_cloud()
        if cloud is None or not database.DB_FILE.exists():
            return True  # nothing to back up
        with self._lock:
            tmp = database.DATA_DIR / "snapshot.db"
            try:
                src, dst = sqlite3.connect(database.DB_FILE), sqlite3.connect(tmp)
                src.backup(dst)  # consistent copy, safe while the app is running
                dst.close(); src.close()
                cloud.upload_file(tmp, DB_KEY)
            except Exception as e:
                print("Database backup to cloud failed, will retry:", e)
                return False
            finally:
                tmp.unlink(missing_ok=True)
            if self._last_prune is None or time.monotonic() - self._last_prune >= PRUNE_EVERY:
                self.prune()
            return True

    def prune(self) -> int:
        """Removes old database snapshots from the cloud. A failure here never counts as a failed backup."""
        cloud = storage.get_cloud()
        if cloud is None:
            return 0
        self._last_prune = time.monotonic()
        try:
            removed = cloud.prune_versions(DB_KEY, KEEP_BACKUPS)
        except Exception as e:  # never let a clean-up problem break backups
            print("Could not remove old database backups, will try again later:", e)
            return 0
        if removed:
            print(f"Removed {removed} old database backup(s) from the cloud.")
        return removed

    def flush(self):
        """Called on shutdown so the last change is not lost."""
        if self._dirty.is_set():
            self._dirty.clear()
            self.push()


dbsync = DbSync()


def restore_if_missing() -> bool:
    cloud = storage.get_cloud()
    if cloud is None or not config.db_sync_enabled() or database.DB_FILE.exists():
        return False
    database.DATA_DIR.mkdir(parents=True, exist_ok=True)
    return cloud.download_file(DB_KEY, database.DB_FILE)
