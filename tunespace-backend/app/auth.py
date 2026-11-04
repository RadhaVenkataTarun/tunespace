"""Password hashing and signed login tokens, using only Python's standard library."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from functools import lru_cache

from fastapi import Depends, Header, HTTPException

from . import config
from . import db as database
from .db import get_db

ACCESS_TTL = 14 * 24 * 3600  # login stays valid for 14 days
MEDIA_TTL = 24 * 3600        # token used in the audio link; only works for playing songs


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def hash_password(password: str) -> str:
    iterations = config.pw_iterations()
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return f"pbkdf2_sha256${iterations}${_b64(salt)}${_b64(dk)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, iterations, salt, dk = stored.split("$")
        calc = hashlib.pbkdf2_hmac("sha256", password.encode(), _unb64(salt), int(iterations))
        return hmac.compare_digest(calc, _unb64(dk))
    except Exception:
        return False


@lru_cache
def secret_key() -> bytes:
    """SECRET_KEY from .env; otherwise a random key saved in data/secret.key (fine on your own PC)."""
    env = os.getenv("SECRET_KEY", "").strip()
    if env:
        return env.encode()
    path = database.DATA_DIR / "secret.key"
    if not path.exists():
        database.DATA_DIR.mkdir(parents=True, exist_ok=True)
        path.write_text(secrets.token_hex(32))
    return path.read_text().strip().encode()


def _sign(body: str) -> str:
    return _b64(hmac.new(secret_key(), body.encode(), hashlib.sha256).digest())


def _fingerprint(password_hash: str) -> str:
    return hashlib.sha256(password_hash.encode()).hexdigest()[:12]


def make_token(user, typ: str, ttl: int) -> str:
    # The password fingerprint means changing the password logs out every old token.
    payload = {"sub": user["id"], "pw": _fingerprint(user["password_hash"]), "typ": typ, "exp": int(time.time()) + ttl}
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    return f"{body}.{_sign(body)}"


def read_token(token: str, typ: str) -> dict | None:
    try:
        body, sig = token.split(".")
        if not hmac.compare_digest(sig, _sign(body)):
            return None
        payload = json.loads(_unb64(body))
        if payload["typ"] != typ or payload["exp"] < time.time():
            return None
        return payload
    except Exception:
        return None


def _user_for(token: str, typ: str, db):
    payload = read_token(token, typ)
    row = db.execute("SELECT id, username, password_hash FROM users WHERE id = ?", (payload["sub"],)).fetchone() if payload else None
    if row is None or _fingerprint(row["password_hash"]) != payload["pw"]:
        raise HTTPException(401, "Please log in.", headers={"WWW-Authenticate": "Bearer"})
    return row


def _bearer(authorization: str | None) -> str:
    return authorization[7:] if authorization and authorization.startswith("Bearer ") else ""


def require_user(authorization: str | None = Header(default=None), db=Depends(get_db)):
    return _user_for(_bearer(authorization), "access", db)


def require_media(authorization: str | None = Header(default=None), mt: str = "", db=Depends(get_db)):
    """The audio element cannot send headers, so it passes a media token in the link instead."""
    if _bearer(authorization):
        return _user_for(_bearer(authorization), "access", db)
    return _user_for(mt, "media", db)
