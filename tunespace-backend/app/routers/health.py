from fastapi import APIRouter

router = APIRouter(tags=["health"])


@router.get("/health")
def health():
    """The frontend calls this to check the server is awake (free hosts sleep when idle)."""
    return {"status": "ok"}
