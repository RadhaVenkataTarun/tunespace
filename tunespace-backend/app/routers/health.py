import os

from fastapi import APIRouter

router = APIRouter(tags=["health"])


@router.get("/health")
def health():
    """The frontend calls this to check the server is awake (free hosts sleep when idle)."""
    return {"status": "ok"}


@router.get("/version")
def version():
    """Which git commit this server runs (Render sets RENDER_GIT_COMMIT). TuneSpace Doctor uses it to know when a
    deploy is live. Empty on your own PC."""
    return {"commit": os.getenv("RENDER_GIT_COMMIT", "")}
