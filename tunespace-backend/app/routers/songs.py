import hashlib
import mimetypes
import sqlite3
import time
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse, RedirectResponse
from starlette.concurrency import run_in_threadpool

from .. import config, covers, storage
from .. import lyrics as lyrics_mod
from ..names import clean, cleaned_fields, comparable_title, split_artists
from pydantic import BaseModel, Field
from .. import db as database
from ..auth import require_media
from ..db import get_db
from ..schemas import Song, SongIn, SongPatch

router = APIRouter(prefix="/songs", tags=["songs"])
audio_router = APIRouter(prefix="/songs", tags=["songs"])  # protected by a media token so <audio> can play it

ALLOWED_EXT = {".mp3", ".wav", ".flac", ".m4a", ".ogg", ".opus", ".aac"}
MAX_BYTES = 100 * 1024 * 1024  # 100 MB per file
COLS = "id, title, artist, album, genre, duration, filename, storage, cover, cover_storage, play_count"


def looks_like_audio(head: bytes) -> bool:
    """Checks the first bytes of the file, so a renamed .exe or .txt is rejected."""
    return (
        head[:3] == b"ID3"
        or (len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0)  # MP3 / AAC frame
        or (head[:4] == b"RIFF" and head[8:12] == b"WAVE")
        or head[:4] in (b"fLaC", b"OggS")
        or head[4:8] == b"ftyp"  # M4A
    )


def to_song(row: sqlite3.Row) -> dict:
    d = dict(row)
    filename = d.pop("filename")
    cover = d.pop("cover", None)
    d.pop("cover_storage", None)
    d["plays"] = d.pop("play_count", 0) or 0
    d["audio_url"] = f"/api/songs/{d['id']}/audio" if filename else None
    d["cover_url"] = f"/api/songs/{d['id']}/cover?v={cover}" if cover else None
    return d


def get_row_or_404(db: sqlite3.Connection, song_id: int) -> sqlite3.Row:
    row = db.execute(f"SELECT {COLS} FROM songs WHERE id = ?", (song_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Song not found")
    return row


@router.get("", response_model=list[Song])
def list_songs(q: str = "", genre: str = "", album: str = "", artist: str = "", db=Depends(get_db)):
    """List songs. Optional filters: q (searches title, artist, album), genre, album, artist."""
    sql, args = f"SELECT {COLS} FROM songs WHERE 1=1", []
    if q:
        sql += " AND (title || ' ' || artist || ' ' || album) LIKE ?"
        args.append(f"%{q}%")
    for col, val in (("genre", genre), ("album", album), ("artist", artist)):
        if val:
            sql += f" AND {col} = ? COLLATE NOCASE"
            args.append(val)
    return [to_song(r) for r in db.execute(sql + " ORDER BY id", args)]


# ---------- Duplicates: the same audio file is never stored twice ----------

def sha256_of(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def hash_stored(row) -> str | None:
    """Fingerprint of a song uploaded before fingerprints existed (downloads it once if it is in the cloud)."""
    try:
        if row["storage"] == "b2":
            cloud = storage.get_cloud()
            if cloud is None:
                return None
            tmp = database.DATA_DIR / f"check-{uuid4().hex}"
            try:
                return sha256_of(tmp) if cloud.download_file(f"audio/{row['filename']}", tmp) else None
            finally:
                tmp.unlink(missing_ok=True)
        path = database.UPLOAD_DIR / row["filename"]
        return sha256_of(path) if path.exists() else None
    except Exception as e:
        print("Could not check an older song for duplicates:", e)
        return None


def find_duplicate(db, digest: str, size: int):
    """The song that already has exactly this audio file, or None.

    Songs uploaded before fingerprints were stored are only checked when their size matches to the byte
    (almost always a real duplicate); their fingerprint is then saved so this happens once per song.
    """
    row = db.execute("SELECT id, title, artist FROM songs WHERE file_hash = ?", (digest,)).fetchone()
    if row:
        return row
    older = db.execute(
        "SELECT id, title, artist, filename, storage FROM songs WHERE file_hash IS NULL AND filename IS NOT NULL AND size = ?",
        (size,),
    ).fetchall()
    for cand in older:
        h = hash_stored(cand)
        if h:
            db.execute("UPDATE songs SET file_hash = ? WHERE id = ?", (h, cand["id"]))
            db.commit()  # keep it even if this upload is then refused, so the file is never downloaded again
            if h == digest:
                return cand
    return None


def duplicate_message(row) -> str:
    return f"Already in your library as “{row['title']}” by {row['artist']}"


@router.post("/clean-names")
def clean_names(apply: bool = False, db=Depends(get_db)):
    """Download-site names in your songs' details. With apply=true they are removed; otherwise only listed."""
    changes = []
    for r in db.execute("SELECT id, title, artist, album, genre FROM songs ORDER BY id").fetchall():
        new = cleaned_fields(dict(r))
        if new:
            changes.append({"id": r["id"], "title": r["title"], "changes": {k: {"from": r[k], "to": v} for k, v in new.items()}})
            if apply:
                sets = ", ".join(f"{k} = ?" for k in new)  # keys come from a fixed list in names.py
                db.execute(f"UPDATE songs SET {sets} WHERE id = ?", (*new.values(), r["id"]))
    return {"applied": apply, "songs": len(changes), "changes": changes}


class LyricsIn(BaseModel):
    text: str = Field(default="", max_length=50_000)  # plain lines, or synced lines like "[01:23.45] words"


@router.get("/{song_id}/lyrics")
def get_lyrics(song_id: int, refresh: bool = False, db=Depends(get_db)):
    """The song's lyrics: remembered, or looked up on LRCLIB the first time. source: lrclib, you, none or error."""
    return lyrics_mod.for_song(db, dict(get_row_or_404(db, song_id)), refresh=refresh)


@router.put("/{song_id}/lyrics")
def put_lyrics(song_id: int, body: LyricsIn, db=Depends(get_db)):
    """Your own lyrics for a song (plain, or with [mm:ss] times to follow along). Empty text removes them."""
    get_row_or_404(db, song_id)
    if not body.text.strip():
        db.execute("DELETE FROM lyrics WHERE song_id = ?", (song_id,))
        return {"synced": None, "plain": None, "source": "none"}
    return lyrics_mod.save_own(db, song_id, body.text)


@router.post("/{song_id}/played")
def count_play(song_id: int, db=Depends(get_db)):
    """The app calls this once you have listened to a song for 30 seconds (or half of a short song)."""
    get_row_or_404(db, song_id)
    db.execute("UPDATE songs SET play_count = play_count + 1 WHERE id = ?", (song_id,))
    db.execute("INSERT INTO plays (song_id, played_at) VALUES (?, ?)", (song_id, time.time()))  # for stats
    return {"plays": db.execute("SELECT play_count FROM songs WHERE id = ?", (song_id,)).fetchone()[0]}


@router.get("/duplicate-check")
def duplicate_check(sha256: str, size: int, db=Depends(get_db)):
    """Lets the app skip uploading a file that is already in the library."""
    digest = sha256.strip().lower()
    if len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
        raise HTTPException(422, "sha256 must be 64 hexadecimal characters.")
    row = find_duplicate(db, digest, size)
    return {"duplicate": {"id": row["id"], "title": row["title"], "artist": row["artist"], "message": duplicate_message(row)} if row else None}


@router.get("/duplicates")
def list_duplicates(db=Depends(get_db)):
    """Groups of songs already in the library that are the same file (same fingerprint, or same size to the byte)."""
    rows = db.execute(
        "SELECT id, title, artist, album, size, file_hash FROM songs WHERE filename IS NOT NULL AND size > 0 ORDER BY id"
    ).fetchall()
    by_hash, unhashed = {}, {}
    for r in rows:
        if r["file_hash"]:
            by_hash.setdefault(r["file_hash"], []).append(r)
        else:
            unhashed.setdefault(r["size"], []).append(r)
    groups = list(by_hash.values())
    for size, members in unhashed.items():
        # an older song (no fingerprint yet) joins the one fingerprinted song of exactly the same size, if there is one
        same = [g for g in by_hash.values() if g[0]["size"] == size]
        if len(same) == 1:
            same[0].extend(members)
        else:
            groups.append(members)
    return [[{"id": m["id"], "title": m["title"], "artist": m["artist"], "album": m["album"]} for m in g]
            for g in groups if len(g) > 1]


@router.post("", response_model=Song, status_code=201)
def create_song(body: SongIn, db=Depends(get_db)):
    """Register song details only (no audio file)."""
    cur = db.execute(
        "INSERT INTO songs (title, artist, album, genre, duration) VALUES (?, ?, ?, ?, ?)",
        (body.title, body.artist, body.album, body.genre, body.duration),
    )
    return to_song(get_row_or_404(db, cur.lastrowid))


# ---------- "Same song, different file" ----------
# A new upload whose title, singer and length match a song you already have is held here (not stored yet) while
# the app asks you; "Upload anyway" finishes it without sending the file again. Held files expire after 15 minutes.
PENDING: dict[str, dict] = {}
PENDING_TTL = 15 * 60


def _drop_old_pending(now: float | None = None) -> None:
    now = now or time.time()
    for token, p in list(PENDING.items()):
        if now - p["at"] > PENDING_TTL:
            p["dest"].unlink(missing_ok=True)
            PENDING.pop(token, None)


def find_similar(db, meta: dict):
    """A song in the library that is probably the same recording as `meta`, or None.
    Same title (ignoring site names, brackets and punctuation; one may extend the other), and a shared singer or
    the same album (or no singer known), and a length within 5 seconds when both lengths are known."""
    title = comparable_title(meta["title"])
    if len(title) < 2:
        return None
    unknown = {"unknown artist", ""}
    singers = {a.lower() for a in split_artists(meta["artist"])} - unknown
    album = (meta["album"] or "").strip().lower()
    for r in db.execute("SELECT id, title, artist, album, duration FROM songs").fetchall():
        other = comparable_title(r["title"])
        if not (other == title or other.startswith(title + " ") or title.startswith(other + " ")) or len(other) < 2:
            continue
        theirs = {a.lower() for a in split_artists(r["artist"])} - unknown
        same_album = album and album not in ("unknown album",) and album == (r["album"] or "").strip().lower()
        if singers and theirs and not (singers & theirs) and not same_album:
            continue
        if meta["duration"] and r["duration"] and abs(meta["duration"] - r["duration"]) > 5:
            continue
        return r
    return None


async def finish_upload(db, dest, stored: str, size: int, digest: str, tags: dict, meta: dict):
    """Stores an accepted upload: its picture, the file (cloud first) and the song in the library."""
    cover = None
    if tags.get("picture"):
        try:
            cover = await run_in_threadpool(covers.save_cover, tags["picture"])
        except storage.StoreError as e:
            print("The song's picture was skipped:", e)

    # Cloud first (if set up and under the free quota); otherwise keep the file on this computer.
    where = "local"
    cloud = storage.get_cloud()
    if cloud:
        used = db.execute("SELECT COALESCE(SUM(size), 0) FROM songs WHERE storage = 'b2'").fetchone()[0]
        used = max(used, storage.last_usage_total())  # the real bucket size once measured (pictures, backups...)
        if used + size <= config.quota_bytes():
            try:
                await run_in_threadpool(cloud.upload_file, dest, f"audio/{stored}", mimetypes.guess_type(stored)[0])
                dest.unlink(missing_ok=True)
                where = "b2"
            except Exception as e:
                print("Cloud upload failed, keeping the local copy:", e)

    if where == "local" and config.require_cloud():
        dest.unlink(missing_ok=True)  # a hosted server's disk is wiped on restart, so never keep a song there
        raise HTTPException(507, "Cloud storage is full or unreachable, so the song was not saved. Free some space or try again later.")

    cur = db.execute(
        "INSERT INTO songs (title, artist, album, genre, duration, filename, size, storage, cover, cover_storage, file_hash)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (meta["title"], meta["artist"], meta["album"], meta["genre"], meta["duration"], stored, size, where,
         cover[0] if cover else None, cover[1] if cover else "local", digest),
    )
    return to_song(get_row_or_404(db, cur.lastrowid))


@router.post("/upload/confirm/{token}", response_model=Song, status_code=201)
async def confirm_upload(token: str, db=Depends(get_db)):
    """"Upload anyway" for a song that looked like one already in the library."""
    _drop_old_pending()
    p = PENDING.pop(token, None)
    if p is None:
        raise HTTPException(410, "This upload waited too long. Add the song again.")
    return await finish_upload(db, p["dest"], p["stored"], p["size"], p["digest"], p["tags"], p["meta"])


@router.delete("/upload/{token}", status_code=204)
def discard_upload(token: str):
    """"Skip" for a song that looked like one already in the library."""
    p = PENDING.pop(token, None)
    if p:
        p["dest"].unlink(missing_ok=True)
    return Response(status_code=204)


@router.post("/upload", response_model=Song, status_code=201)
async def upload_song(
    file: UploadFile = File(...),
    title: str = Form(""),
    artist: str = Form(""),
    album: str = Form(""),
    genre: str = Form(""),
    duration: int = Form(0),
    allow_similar: bool = Form(False),
    db=Depends(get_db),
):
    """Upload one audio file. Checks the extension, the file contents and the size."""
    original = file.filename or ""
    ext = Path(original).suffix.lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(415, f"File type {ext or '(none)'} is not allowed. Use: {', '.join(sorted(ALLOWED_EXT))}")
    head = await file.read(16)
    if not looks_like_audio(head):
        raise HTTPException(415, "This file does not look like real audio.")

    stored = f"{uuid4().hex}{ext}"
    dest = database.UPLOAD_DIR / stored
    size = len(head)
    fingerprint = hashlib.sha256(head)
    try:
        with open(dest, "wb") as out:
            out.write(head)
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_BYTES:
                    raise HTTPException(413, f"File is larger than {MAX_BYTES // (1024 * 1024)} MB.")
                fingerprint.update(chunk)
                out.write(chunk)
    except Exception:
        dest.unlink(missing_ok=True)  # never keep a half-uploaded file
        raise

    digest = fingerprint.hexdigest()
    dup = await run_in_threadpool(find_duplicate, db, digest, size)
    if dup:
        dest.unlink(missing_ok=True)
        raise HTTPException(409, duplicate_message(dup))

    # Read the tags inside the file: title, artist, album and the embedded movie / album picture.
    tags = await run_in_threadpool(covers.read_tags, dest)
    meta = {  # details from the file, without download-site names (see names.py)
        "title": clean(tags.get("title") or title.strip() or Path(original).stem, "title")[:200],
        "artist": clean(tags.get("artist") or artist.strip() or "Unknown artist", "artist")[:200],
        "album": clean(tags.get("album") or album.strip() or "Unknown album", "album")[:200],
        "genre": clean(tags.get("genre") or genre.strip() or "Unknown", "genre")[:100],
        "duration": max(0, min(duration or tags.get("duration", 0), 86400)),
    }
    if not allow_similar:
        match = find_similar(db, meta)
        if match:
            _drop_old_pending()
            token = uuid4().hex
            PENDING[token] = {"dest": dest, "stored": stored, "size": size, "digest": digest, "tags": tags, "meta": meta, "at": time.time()}
            raise HTTPException(409, {
                "code": "similar", "token": token,
                "message": f"“{meta['title']}” looks like “{match['title']}” by {match['artist']}, already in your library.",
                "new": {k: meta[k] for k in ("title", "artist", "album", "duration")},
                "match": {"id": match["id"], "title": match["title"], "artist": match["artist"], "album": match["album"], "duration": match["duration"]},
            })
    return await finish_upload(db, dest, stored, size, digest, tags, meta)


@router.get("/{song_id}", response_model=Song)
def read_song(song_id: int, db=Depends(get_db)):
    return to_song(get_row_or_404(db, song_id))


@audio_router.get("/{song_id}/audio", dependencies=[Depends(require_media)])
def stream_audio(song_id: int, db=Depends(get_db)):
    """Streams the audio. Supports seeking (HTTP Range). Needs a login token (Authorization header or ?mt= media token)."""
    row = get_row_or_404(db, song_id)
    if row["filename"] and row["storage"] == "b2":
        cloud = storage.get_cloud()
        if cloud is None:
            raise HTTPException(503, "Cloud storage is not set up on this server.")
        # The browser streams straight from Backblaze using a link that expires in one hour.
        return RedirectResponse(cloud.presign_get(f"audio/{row['filename']}"), status_code=307)
    path = database.UPLOAD_DIR / (row["filename"] or "")
    if not row["filename"] or not path.is_file():
        raise HTTPException(404, "Audio file not found")
    media_type = mimetypes.guess_type(path.name)[0] or "audio/ogg"
    return FileResponse(path, media_type=media_type)


@router.patch("/{song_id}", response_model=Song)
def update_song(song_id: int, body: SongPatch, db=Depends(get_db)):
    get_row_or_404(db, song_id)
    changes = body.model_dump(exclude_none=True)
    if changes:
        sets = ", ".join(f"{k} = ?" for k in changes)
        db.execute(f"UPDATE songs SET {sets} WHERE id = ?", (*changes.values(), song_id))
    return to_song(get_row_or_404(db, song_id))


@router.delete("/{song_id}", status_code=204)
def delete_song(song_id: int, force: bool = False, db=Depends(get_db)):
    """Deletes the song's files for good, then its database record.

    The files go first: if Backblaze refuses, the song stays in TuneSpace and an error explains why, so nothing is
    silently left behind. With ?force=true the record is removed even if the files could not be deleted.
    """
    row = get_row_or_404(db, song_id)
    try:
        if row["cover"]:  # the picture goes only if no other song of the album uses it
            shared = db.execute("SELECT COUNT(*) FROM songs WHERE cover = ? AND id != ?", (row["cover"], song_id)).fetchone()[0]
            if not shared:
                storage.delete_stored(row["cover_storage"], f"covers/{row['cover']}", database.COVER_DIR / row["cover"])
        if row["filename"]:
            storage.delete_stored(row["storage"], f"audio/{row['filename']}", database.UPLOAD_DIR / row["filename"])
    except storage.DeleteError as e:
        if not force:
            raise HTTPException(502, f"{e} The song was not removed from TuneSpace, so you can try again.")
        print("Forced delete: the song entry is removed but a file may remain:", e)
    db.execute("DELETE FROM songs WHERE id = ?", (song_id,))  # cascades to playlists, favourites, recent
    return Response(status_code=204)


@audio_router.get("/{song_id}/cover", dependencies=[Depends(require_media)])
def get_cover(song_id: int, db=Depends(get_db)):
    """The song's picture. Like the audio, it is opened with a media token in the link."""
    row = get_row_or_404(db, song_id)
    if not row["cover"]:
        raise HTTPException(404, "This song has no picture")
    headers = {"Cache-Control": "private, max-age=86400"}
    if row["cover_storage"] == "b2":
        cloud = storage.get_cloud()
        if cloud is None:
            raise HTTPException(503, "Cloud storage is not set up on this server.")
        return RedirectResponse(cloud.presign_get(f"covers/{row['cover']}"), status_code=307, headers=headers)
    path = database.COVER_DIR / row["cover"]
    if not path.is_file():
        raise HTTPException(404, "Picture file not found")
    return FileResponse(path, media_type=covers.TYPES.get(path.suffix, "application/octet-stream"), headers=headers)


@router.put("/{song_id}/cover", response_model=Song)
def set_cover(song_id: int, file: UploadFile = File(...), apply_to_album: bool = Form(False), db=Depends(get_db)):
    """Set the picture for a song, or for every song of the same album (movie)."""
    row = get_row_or_404(db, song_id)
    data = file.file.read(covers.MAX_COVER + 1)
    if len(data) > covers.MAX_COVER:
        raise HTTPException(413, f"Picture is larger than {covers.MAX_COVER // (1024 * 1024)} MB.")
    try:
        saved = covers.save_cover(data)
    except storage.StoreError as e:
        raise HTTPException(502, str(e))
    if saved is None:
        raise HTTPException(415, "Use a JPG, PNG or WebP picture.")
    name, where = saved
    if apply_to_album and row["album"] and row["album"] != "Unknown album":
        ids = [r["id"] for r in db.execute("SELECT id FROM songs WHERE album = ? COLLATE NOCASE", (row["album"],))]
    else:
        ids = [song_id]
    marks = ",".join("?" * len(ids))
    olds = {(r["cover"], r["cover_storage"]) for r in db.execute(f"SELECT cover, cover_storage FROM songs WHERE id IN ({marks})", ids) if r["cover"]}
    db.execute(f"UPDATE songs SET cover = ?, cover_storage = ? WHERE id IN ({marks})", (name, where, *ids))
    for old, old_where in olds:
        if old != name:
            covers.release_cover(db, old, old_where)
    return to_song(get_row_or_404(db, song_id))


@router.delete("/{song_id}/cover", response_model=Song)
def remove_cover(song_id: int, db=Depends(get_db)):
    row = get_row_or_404(db, song_id)
    db.execute("UPDATE songs SET cover = NULL, cover_storage = 'local' WHERE id = ?", (song_id,))
    covers.release_cover(db, row["cover"], row["cover_storage"])
    return to_song(get_row_or_404(db, song_id))
