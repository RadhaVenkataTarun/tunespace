"""Before every deploy: a full copy of the LIVE library, downloaded through the app's own backup route
(GET /api/backup?format=db, a consistent SQLite copy), checked, and kept in doctor/data/backups/.
No backup, no deploy.

Also counts what matters (songs, playlists, favourites, cloud storage), so "no data lost" can be checked after
the deploy instead of just hoped for. Song files themselves live in Backblaze, which a deploy never touches.
"""
import sqlite3
import time
from pathlib import Path

TABLES = ("songs", "playlists", "playlist_songs", "favourites", "users", "plays")
KEEP = 20  # newest backups kept


class BackupError(Exception):
    pass


def download_backup(api, folder: Path, label: str) -> dict:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"tunespace-{time.strftime('%Y%m%d-%H%M%S')}-{label}.db"
    try:
        data = api.download("/api/backup", format="db")
    except Exception as e:
        raise BackupError(f"could not download the library backup ({type(e).__name__}: {e})")
    if not data.startswith(b"SQLite format 3\x00"):
        raise BackupError("the downloaded backup is not a database file")
    path.write_bytes(data)
    con = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    try:
        ok = con.execute("PRAGMA integrity_check").fetchone()[0]
        counts = {t: con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in TABLES}
    except sqlite3.Error as e:
        raise BackupError(f"the backup could not be read ({e})")
    finally:
        con.close()
    if ok != "ok":
        raise BackupError(f"the backup failed its integrity check ({ok})")
    for old in sorted(folder.glob("tunespace-*.db"))[:-KEEP]:  # only the Doctor's own backup files
        old.unlink(missing_ok=True)
    return {"path": str(path), "bytes": len(data), "counts": counts}


def live_counts(api) -> dict:
    """What the running app holds right now."""
    storage = api.get("/api/storage")
    return {
        "songs": len(api.get("/api/songs")),
        "playlists": len(api.get("/api/playlists")),
        "favourites": len(api.get("/api/favourites")),
        "cloud_bytes": storage.get("cloud_bytes") or 0,
    }


def lost(before: dict, after: dict) -> list[str]:
    """Anything that went DOWN (a sign of lost data)."""
    return [f"{k}: {before[k]} before, {after.get(k)} after" for k in before if after.get(k, 0) < before[k]]
