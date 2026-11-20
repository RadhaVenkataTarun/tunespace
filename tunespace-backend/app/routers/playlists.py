from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile

from .. import covers, storage
from ..auth import require_media
from ..db import get_db
from ..schemas import Playlist, PlaylistDetail, PlaylistIn, PlaylistOrder
from .songs import COLS, get_row_or_404, to_song

router = APIRouter(prefix="/playlists", tags=["playlists"])
cover_router = APIRouter(prefix="/playlists", tags=["playlists"])  # pictures open with a media token, like song pictures


def build(db, playlist_id: int) -> dict:
    p = db.execute("SELECT id, name, cover FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
    if p is None:
        raise HTTPException(status_code=404, detail="Playlist not found")
    ids = [r[0] for r in db.execute("SELECT song_id FROM playlist_songs WHERE playlist_id = ? ORDER BY position", (playlist_id,))]
    cover = f"/api/playlists/{p['id']}/cover?v={p['cover']}" if p["cover"] else None
    return {"id": p["id"], "name": p["name"], "song_ids": ids, "cover_url": cover}


@router.get("", response_model=list[Playlist])
def list_playlists(db=Depends(get_db)):
    return [build(db, r[0]) for r in db.execute("SELECT id FROM playlists ORDER BY id").fetchall()]


@router.post("", response_model=Playlist, status_code=201)
def create_playlist(body: PlaylistIn, db=Depends(get_db)):
    cur = db.execute("INSERT INTO playlists (name) VALUES (?)", (body.name,))
    return build(db, cur.lastrowid)


@router.get("/{playlist_id}", response_model=PlaylistDetail)
def read_playlist(playlist_id: int, db=Depends(get_db)):
    p = build(db, playlist_id)
    rows = db.execute(
        f"SELECT {COLS} FROM songs JOIN playlist_songs ps ON ps.song_id = songs.id "
        "WHERE ps.playlist_id = ? ORDER BY ps.position",
        (playlist_id,),
    )
    return {**p, "songs": [to_song(r) for r in rows]}


@router.patch("/{playlist_id}", response_model=Playlist)
def rename_playlist(playlist_id: int, body: PlaylistIn, db=Depends(get_db)):
    build(db, playlist_id)
    db.execute("UPDATE playlists SET name = ? WHERE id = ?", (body.name, playlist_id))
    return build(db, playlist_id)


@router.delete("/{playlist_id}", status_code=204)
def delete_playlist(playlist_id: int, db=Depends(get_db)):
    build(db, playlist_id)
    old = db.execute("SELECT cover, cover_storage FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
    db.execute("DELETE FROM playlists WHERE id = ?", (playlist_id,))
    covers.release_cover(db, old["cover"], old["cover_storage"])
    return Response(status_code=204)


@router.put("/{playlist_id}/cover", response_model=Playlist)
def set_playlist_cover(playlist_id: int, file: UploadFile = File(...), db=Depends(get_db)):
    """Your own picture for a playlist."""
    build(db, playlist_id)
    data = file.file.read(covers.MAX_COVER + 1)
    if len(data) > covers.MAX_COVER:
        raise HTTPException(413, f"Picture is larger than {covers.MAX_COVER // (1024 * 1024)} MB.")
    try:
        saved = covers.save_cover(data)
    except storage.StoreError as e:
        raise HTTPException(502, str(e))
    if saved is None:
        raise HTTPException(415, "Use a JPG, PNG or WebP picture.")
    old = db.execute("SELECT cover, cover_storage FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
    db.execute("UPDATE playlists SET cover = ?, cover_storage = ? WHERE id = ?", (*saved, playlist_id))
    if old["cover"] and old["cover"] != saved[0]:
        covers.release_cover(db, old["cover"], old["cover_storage"])
    return build(db, playlist_id)


@router.delete("/{playlist_id}/cover", response_model=Playlist)
def remove_playlist_cover(playlist_id: int, db=Depends(get_db)):
    """Back to the automatic picture made from the playlist's songs."""
    build(db, playlist_id)
    old = db.execute("SELECT cover, cover_storage FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
    db.execute("UPDATE playlists SET cover = NULL, cover_storage = 'local' WHERE id = ?", (playlist_id,))
    covers.release_cover(db, old["cover"], old["cover_storage"])
    return build(db, playlist_id)


@cover_router.get("/{playlist_id}/cover", dependencies=[Depends(require_media)])
def get_playlist_cover(playlist_id: int, db=Depends(get_db)):
    """The playlist's own picture. Like song pictures, it opens with a media token in the link."""
    p = db.execute("SELECT cover, cover_storage FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
    if p is None or not p["cover"]:
        raise HTTPException(404, "This playlist has no picture of its own")
    return covers.serve(p["cover"], p["cover_storage"])


@router.put("/{playlist_id}/songs/{song_id}", response_model=Playlist)
def add_song(playlist_id: int, song_id: int, db=Depends(get_db)):
    build(db, playlist_id)
    get_row_or_404(db, song_id)
    db.execute(
        "INSERT OR IGNORE INTO playlist_songs (playlist_id, song_id, position) "
        "VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM playlist_songs WHERE playlist_id = ?))",
        (playlist_id, song_id, playlist_id),
    )
    return build(db, playlist_id)


@router.put("/{playlist_id}/order", response_model=Playlist)
def reorder(playlist_id: int, body: PlaylistOrder, db=Depends(get_db)):
    """Saves a new order. The list must contain exactly the playlist's songs, each once."""
    current = build(db, playlist_id)["song_ids"]
    if sorted(body.song_ids) != sorted(current) or len(set(body.song_ids)) != len(body.song_ids):
        raise HTTPException(409, "The playlist changed meanwhile (a song was added or removed). Reload and try again.")
    db.executemany(
        "UPDATE playlist_songs SET position = ? WHERE playlist_id = ? AND song_id = ?",
        [(n, playlist_id, sid) for n, sid in enumerate(body.song_ids, start=1)],
    )
    return build(db, playlist_id)


@router.delete("/{playlist_id}/songs/{song_id}", response_model=Playlist)
def remove_song(playlist_id: int, song_id: int, db=Depends(get_db)):
    build(db, playlist_id)
    db.execute("DELETE FROM playlist_songs WHERE playlist_id = ? AND song_id = ?", (playlist_id, song_id))
    return build(db, playlist_id)
