import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import storage
from .db import init_db
from .dbsync import dbsync, restore_if_missing
from .auth import require_user
from .routers import auth as auth_router
from .routers import health, library, playlists, songs, stats


@asynccontextmanager
async def lifespan(app: FastAPI):
    restore_if_missing()  # new or wiped server: bring back the library from the cloud snapshot
    init_db()  # creates data/tunespace.db and data/uploads on first start
    yield
    dbsync.flush()


app = FastAPI(title="TuneSpace API", version="0.8.0", lifespan=lifespan)

# Only the TuneSpace frontend may call this API from a browser.
origins = [
    o.strip()
    for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
    if o.strip()
]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["*"], allow_headers=["*"])

@app.middleware("http")
async def safe_headers(request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    if request.url.path.startswith("/api/auth/"):
        response.headers["Cache-Control"] = "no-store"  # login answers are never kept in a cache
    return response


# These only check or hand out a login; they never change the library, so they need no backup.
NO_CHANGE = {"/api/auth/login", "/api/auth/media-token"}


def lazy_change(path: str) -> bool:
    """Small, frequent changes: a song counted as played, "recently played". Backed up within a few minutes
    (and when the server shuts down) instead of after every song."""
    return path.startswith("/api/recent/") or (path.startswith("/api/songs/") and path.endswith("/played"))


@app.middleware("http")
async def back_up_after_changes(request, call_next):
    response = await call_next(request)
    path = request.url.path
    changed = request.method in ("POST", "PUT", "PATCH", "DELETE") and path not in NO_CHANGE
    if changed and response.status_code < 400:
        if lazy_change(path):
            dbsync.mark_dirty(lazy=True)  # no files were added or removed, so the storage use is unchanged
        else:
            dbsync.mark_dirty()
            storage.usage_changed()
    return response


# Open: health check, login, and the audio stream (which checks its own media token).
for r in (health.router, auth_router.router, songs.audio_router, playlists.cover_router):
    app.include_router(r, prefix="/api")
# Everything else needs a logged-in user.
for r in (songs.router, playlists.router, library.router, stats.router):
    app.include_router(r, prefix="/api", dependencies=[Depends(require_user)])
