"""Favourites, recently played and storage usage."""
import json
import mimetypes
import sqlite3
import time
from datetime import date
from urllib.parse import urlparse

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from fastapi.responses import FileResponse

from .. import config
from .. import db as database
from .. import storage
from ..db import get_db
from ..schemas import Song
from .songs import get_row_or_404, to_song

router = APIRouter(tags=["favourites, recent and storage"])
MAX_RECENT = 50
SONG_COLS = "songs.id, title, artist, album, genre, duration, filename, storage, cover, cover_storage, play_count"


@router.get("/favourites", response_model=list[Song])
def list_favourites(db=Depends(get_db)):
    rows = db.execute(f"SELECT {SONG_COLS} FROM songs JOIN favourites f ON f.song_id = songs.id ORDER BY f.added_at")
    return [to_song(r) for r in rows]


@router.put("/favourites/{song_id}", status_code=204)
def add_favourite(song_id: int, db=Depends(get_db)):
    get_row_or_404(db, song_id)
    db.execute("INSERT OR IGNORE INTO favourites (song_id, added_at) VALUES (?, ?)", (song_id, time.time()))
    return Response(status_code=204)


@router.delete("/favourites/{song_id}", status_code=204)
def remove_favourite(song_id: int, db=Depends(get_db)):
    db.execute("DELETE FROM favourites WHERE song_id = ?", (song_id,))
    return Response(status_code=204)


@router.get("/recent", response_model=list[Song])
def list_recent(db=Depends(get_db)):
    rows = db.execute(f"SELECT {SONG_COLS} FROM songs JOIN recent r ON r.song_id = songs.id ORDER BY r.played_at DESC")
    return [to_song(r) for r in rows]


@router.post("/recent/{song_id}", status_code=204)
def mark_played(song_id: int, db=Depends(get_db)):
    """Call when a song starts playing. Newest first, no duplicates, capped at 50."""
    get_row_or_404(db, song_id)
    db.execute("INSERT OR REPLACE INTO recent (song_id, played_at) VALUES (?, ?)", (song_id, time.time()))
    db.execute(
        "DELETE FROM recent WHERE song_id NOT IN (SELECT song_id FROM recent ORDER BY played_at DESC LIMIT ?)",
        (MAX_RECENT,),
    )
    return Response(status_code=204)


def cloud_host() -> str | None:
    """The web address songs stream from. The app connects to it early so the first song starts sooner."""
    cloud = storage.get_cloud()
    if cloud is None:
        return None
    try:
        return urlparse(cloud.presign_get("audio/ping", 60)).netloc or None
    except Exception:
        return None


@router.get("/storage")
def storage_usage(fresh: bool = False, db=Depends(get_db)):
    r = db.execute(
        "SELECT COUNT(*) AS n,"
        " COALESCE(SUM(CASE WHEN storage = 'b2' THEN size END), 0) AS cloud,"
        " COALESCE(SUM(CASE WHEN storage = 'local' THEN size END), 0) AS local,"
        " SUM(CASE WHEN storage = 'local' THEN 1 ELSE 0 END) AS local_n"
        " FROM songs WHERE filename IS NOT NULL"
    ).fetchone()
    real = storage.cloud_usage(force=fresh)  # what Backblaze really holds; None if it cannot be measured
    return {
        "songs": r["n"],
        "cloud_enabled": storage.get_cloud() is not None,
        "cloud_host": cloud_host(),
        "cloud_bytes": real["total"] if real else r["cloud"],
        "cloud_measured": real is not None,
        "cloud_breakdown": real,
        "cloud_quota_bytes": config.quota_bytes(),
        "local_bytes": r["local"],
        "local_songs": r["local_n"] or 0,
    }


@router.post("/storage/move-to-cloud")
def move_to_cloud(db=Depends(get_db)):
    """Uploads songs and pictures that are only on this computer to Backblaze, then removes the local copies.

    Each file is checked in the bucket before its local copy is deleted, and a failure on one file never stops the rest.
    """
    cloud = storage.get_cloud()
    if cloud is None:
        raise HTTPException(503, "Cloud storage is not set up on this server. Check the B2 lines in the .env file.")
    used = db.execute("SELECT COALESCE(SUM(size), 0) FROM songs WHERE storage = 'b2'").fetchone()[0]
    used = max(used, storage.last_usage_total())
    moved, skipped_full, failed = 0, 0, []

    def put(path, key):
        cloud.delete(key)  # clears leftovers of an interrupted earlier run, so no extra version is kept
        cloud.upload_file(path, key, mimetypes.guess_type(path.name)[0])
        if not any(v["key"] == key and not v["marker"] for v in cloud.list_versions(key)):
            raise storage.DeleteError("the upload could not be verified in the bucket")

    for s in db.execute("SELECT id, title, filename, size FROM songs WHERE storage = 'local' AND filename IS NOT NULL").fetchall():
        path = database.UPLOAD_DIR / s["filename"]
        if not path.is_file():
            failed.append({"title": s["title"], "error": "the file is missing on this computer"})
            continue
        if used + s["size"] > config.quota_bytes():
            skipped_full += 1
            continue
        try:
            put(path, f"audio/{s['filename']}")
        except Exception as e:
            failed.append({"title": s["title"], "error": storage.describe(e)})
            continue
        db.execute("UPDATE songs SET storage = 'b2' WHERE id = ?", (s["id"],))
        db.commit()  # keep the database true to the bucket even if a later file fails
        path.unlink(missing_ok=True)
        used += s["size"]
        moved += 1

    for r in db.execute("SELECT DISTINCT cover FROM songs WHERE cover_storage = 'local' AND cover IS NOT NULL").fetchall():
        path = database.COVER_DIR / r["cover"]
        if not path.is_file():
            continue
        try:
            put(path, f"covers/{r['cover']}")
        except Exception as e:
            failed.append({"title": f"picture {r['cover']}", "error": storage.describe(e)})
            continue
        db.execute("UPDATE songs SET cover_storage = 'b2' WHERE cover = ?", (r["cover"],))
        db.commit()
        path.unlink(missing_ok=True)

    return {"moved": moved, "skipped_full": skipped_full, "failed": failed}


@router.get("/backup")
def backup(background: BackgroundTasks, format: str = "db", db=Depends(get_db)):
    """Your library as a file to keep.
    format=db: the complete database (everything: songs, playlists, favourites, history), restorable as is.
    format=json: an easy-to-read list of your songs, playlists and favourites."""
    stamp = date.today().isoformat()
    if format == "json":
        songs = [dict(r) for r in db.execute(
            "SELECT id, title, artist, album, genre, duration, play_count AS plays, storage FROM songs ORDER BY id")]
        titles = {s["id"]: f"{s['title']} - {s['artist']}" for s in songs}
        playlists = [
            {"name": p["name"], "songs": [titles.get(r[0], f"song {r[0]}") for r in db.execute(
                "SELECT song_id FROM playlist_songs WHERE playlist_id = ? ORDER BY position", (p["id"],))]}
            for p in db.execute("SELECT id, name FROM playlists ORDER BY id")
        ]
        favourites = [titles.get(r[0], f"song {r[0]}") for r in db.execute("SELECT song_id FROM favourites ORDER BY added_at")]
        body = json.dumps({"made": stamp, "songs": songs, "playlists": playlists, "favourites": favourites}, ensure_ascii=False, indent=2)
        return Response(body, media_type="application/json",
                        headers={"Content-Disposition": f'attachment; filename="tunespace-library-{stamp}.json"'})
    if format != "db":
        raise HTTPException(422, "format must be db or json.")
    tmp = database.DATA_DIR / f"download-{time.time_ns()}.db"
    src, dst = sqlite3.connect(database.DB_FILE), sqlite3.connect(tmp)
    try:
        src.backup(dst)  # a consistent copy, safe while the app is in use
    finally:
        src.close(); dst.close()
    background.add_task(tmp.unlink, missing_ok=True)  # removed once sent
    return FileResponse(tmp, media_type="application/octet-stream", filename=f"tunespace-backup-{stamp}.db")
