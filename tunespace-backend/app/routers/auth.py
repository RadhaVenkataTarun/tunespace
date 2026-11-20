import hmac
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .. import config
from ..auth import ACCESS_TTL, MEDIA_TTL, hash_password, make_token, require_user, verify_password
from ..db import get_db

router = APIRouter(prefix="/auth", tags=["login"])

FAILS: dict[str, list[float]] = {}  # failed logins per address+username (and per username, under "*|name")
MAX_FAILS, WINDOW = 5, 300           # one address: 5 wrong tries, then wait 5 minutes
MAX_ALL, WINDOW_ALL = 50, 3600       # all addresses together: 50 wrong tries in an hour, then that name waits
PAUSE_ALL = 900                      # ...15 minutes (stops password guessing from many machines)


def client_ip(request: Request) -> str:
    """The visitor's real address. On Render every request passes through Render's proxy, which ADDS the address
    it saw to X-Forwarded-For; the last entry is therefore the real one (earlier entries could be made up by the
    visitor). Without the header (on your own computer) it is the direct connection."""
    fwd = request.headers.get("x-forwarded-for", "")
    last = fwd.split(",")[-1].strip() if fwd else ""
    return last or (request.client.host if request.client else "?")


def _recent(key: str, window: float, now: float) -> list[float]:
    times = [t for t in FAILS.get(key, []) if now - t < window]
    if times:
        FAILS[key] = times
    else:
        FAILS.pop(key, None)
    return times


def _tidy(now: float) -> None:
    """Forgets failed attempts that no longer matter, so this list never keeps growing."""
    for key in list(FAILS):
        _recent(key, WINDOW_ALL if key.startswith("*|") else WINDOW, now)


class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=40)
    password: str = Field(min_length=8, max_length=128)


class SetupBody(Credentials):
    setup_code: str = Field(default="", max_length=200)


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


def tokens(user) -> dict:
    return {
        "username": user["username"],
        "token": make_token(user, "access", ACCESS_TTL),
        "media_token": make_token(user, "media", MEDIA_TTL),
    }


@router.get("/status")
def status(db=Depends(get_db)):
    """The app asks this first: show the first-time setup or the login screen."""
    return {
        "setup_needed": db.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0,
        "setup_code_required": bool(config.setup_code()) or config.require_cloud(),
    }


@router.post("/setup", status_code=201)
def setup(body: SetupBody, request: Request, db=Depends(get_db)):
    """Creates the one owner account. Works only while no account exists, and needs the SETUP_CODE if one is set."""
    if db.execute("SELECT COUNT(*) FROM users").fetchone()[0] > 0:
        raise HTTPException(403, "An owner account already exists. Log in instead.")
    code = config.setup_code()
    if config.require_cloud() and not code:
        raise HTTPException(403, "This server needs a SETUP_CODE setting before the first account can be created.")
    if code:
        key = f"setup|{client_ip(request)}"
        now = time.time()
        recent = [t for t in FAILS.get(key, []) if now - t < WINDOW]
        FAILS[key] = recent
        if len(recent) >= MAX_FAILS:
            raise HTTPException(429, "Too many wrong codes. Wait 5 minutes and try again.")
        if not hmac.compare_digest(body.setup_code.encode(), code.encode()):
            FAILS[key].append(now)
            raise HTTPException(403, "Wrong setup code.")
    cur = db.execute(
        "INSERT INTO users (username, password_hash) VALUES (?, ?)",
        (body.username.strip(), hash_password(body.password)),
    )
    return tokens(db.execute("SELECT id, username, password_hash FROM users WHERE id = ?", (cur.lastrowid,)).fetchone())


@router.post("/login")
def login(body: Credentials, request: Request, db=Depends(get_db)):
    name = body.username.strip().lower()
    key, everyone = f"{client_ip(request)}|{name}", f"*|{name}"
    now = time.time()
    _tidy(now)
    if len(_recent(key, WINDOW, now)) >= MAX_FAILS:
        raise HTTPException(429, "Too many failed attempts. Wait 5 minutes and try again.")
    all_fails = _recent(everyone, WINDOW_ALL, now)
    if len(all_fails) >= MAX_ALL and now - all_fails[-1] < PAUSE_ALL:
        raise HTTPException(429, "Too many failed attempts for this account. Wait 15 minutes and try again.")
    user = db.execute("SELECT id, username, password_hash FROM users WHERE username = ?", (body.username.strip(),)).fetchone()
    if user is None or not verify_password(body.password, user["password_hash"]):
        FAILS.setdefault(key, []).append(now)
        FAILS.setdefault(everyone, []).append(now)
        raise HTTPException(401, "Wrong username or password.")
    FAILS.pop(key, None)
    return tokens(user)


@router.get("/me")
def me(user=Depends(require_user)):
    return {"username": user["username"]}


@router.post("/media-token")
def media_token(user=Depends(require_user)):
    return {"media_token": make_token(user, "media", MEDIA_TTL)}


@router.post("/password")
def change_password(body: PasswordChange, user=Depends(require_user), db=Depends(get_db)):
    if not verify_password(body.current_password, user["password_hash"]):
        raise HTTPException(400, "Current password is wrong.")
    db.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(body.new_password), user["id"]))
    return tokens(db.execute("SELECT id, username, password_hash FROM users WHERE id = ?", (user["id"],)).fetchone())
