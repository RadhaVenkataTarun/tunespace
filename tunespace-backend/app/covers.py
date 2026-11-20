"""Song pictures (movie poster / album art) and reading the tags inside audio files."""
import hashlib

from . import config
from . import db as database
from . import storage

MAX_COVER = 3 * 1024 * 1024  # 3 MB
TYPES = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}


def sniff(data: bytes) -> str | None:
    """Checks the first bytes so only real JPG, PNG or WebP pictures are accepted."""
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return None


def save_cover(data: bytes) -> tuple[str, str] | None:
    """Stores a picture (cloud if set up, else this computer). Returns (file name, storage) or None if invalid.
    The name is a hash of the picture, so songs from one album share a single file."""
    ext = sniff(data)
    if not ext or len(data) > MAX_COVER:
        return None
    name = hashlib.sha256(data).hexdigest()[:32] + ext
    path = database.COVER_DIR / name
    cloud = storage.get_cloud()
    if cloud:
        try:
            path.write_bytes(data)
            cloud.upload_file(path, f"covers/{name}", TYPES[ext])
            path.unlink(missing_ok=True)
            return name, "b2"
        except Exception as e:
            if config.require_cloud():
                path.unlink(missing_ok=True)
                raise storage.StoreError("The picture could not be saved to cloud storage. Try again in a moment.") from e
            print("Cloud upload of picture failed, keeping it local:", e)
    elif config.require_cloud():
        raise storage.StoreError("Cloud storage is not set up on this server, and it does not keep pictures on its own disk.")
    path.write_bytes(data)
    return name, "local"


def release_cover(db, name: str | None, where: str):
    """Deletes a picture file once no song and no playlist uses it any more."""
    if not name or db.execute(
        "SELECT (SELECT COUNT(*) FROM songs WHERE cover = ?) + (SELECT COUNT(*) FROM playlists WHERE cover = ?)", (name, name)
    ).fetchone()[0]:
        return
    try:
        storage.delete_stored(where, f"covers/{name}", database.COVER_DIR / name)
    except storage.DeleteError as e:
        print("Could not delete a picture file:", e)


def serve(name: str, where: str):
    """The response that shows a stored picture: a short-lived cloud link, or the file on this computer."""
    from fastapi import HTTPException
    from fastapi.responses import FileResponse, RedirectResponse
    headers = {"Cache-Control": "private, max-age=86400"}
    if where == "b2":
        cloud = storage.get_cloud()
        if cloud is None:
            raise HTTPException(503, "Cloud storage is not set up on this server.")
        return RedirectResponse(cloud.presign_get(f"covers/{name}"), status_code=307, headers=headers)
    path = database.COVER_DIR / name
    if not path.is_file():
        raise HTTPException(404, "Picture file not found")
    return FileResponse(path, media_type=TYPES.get(path.suffix, "application/octet-stream"), headers=headers)


def _picture(f):
    if f is None:
        return None
    pics = getattr(f, "pictures", None)  # FLAC
    if pics:
        return pics[0].data
    tags = getattr(f, "tags", None)
    if tags is None:
        return None
    if hasattr(tags, "getall"):  # MP3 (ID3)
        apic = tags.getall("APIC")
        if apic:
            return apic[0].data
    try:  # M4A
        covr = tags.get("covr")
        if covr:
            return bytes(covr[0])
    except Exception:
        pass
    return None


def read_tags(path) -> dict:
    """Title, artist, album, genre, duration and embedded picture from the file. Never raises."""
    out: dict = {}
    try:
        import mutagen

        easy = mutagen.File(str(path), easy=True)
        if easy is not None:
            def first(key):
                try:
                    v = easy.tags.get(key)
                    return str(v[0]).strip() if v else ""
                except Exception:
                    return ""

            out.update(title=first("title"), artist=first("artist"), album=first("album"), genre=first("genre"))
            length = getattr(easy.info, "length", 0)
            if length:
                out["duration"] = int(length)
        out["picture"] = _picture(mutagen.File(str(path)))
    except Exception:
        pass
    return out
