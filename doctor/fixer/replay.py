"""Replays the request that crashed, on the code in the fix's worktree, against a COPY of your library.

Only for server crashes of GET requests (reading). A request that would change something (POST, PUT, PATCH,
DELETE) is never replayed: the reproduction test covers those. The copy is deleted afterwards, and Backblaze is
switched off, so a replay can never touch your real library or song files.
"""
import json
import shutil
import sqlite3
import subprocess
import tempfile
from pathlib import Path

SCRIPT = r'''
import json, sqlite3, sys
from fastapi.testclient import TestClient
from app import auth, db
from app.main import app
db.init_db()  # only adds missing tables to the COPY (CREATE TABLE IF NOT EXISTS)
con = sqlite3.connect(db.DB_FILE); con.row_factory = sqlite3.Row
user = con.execute("SELECT id, username, password_hash FROM users ORDER BY id LIMIT 1").fetchone()
con.close()
c = TestClient(app)
if user is None:
    token = c.post("/api/auth/setup", json={"username": "replay", "password": "replay password"}).json()["token"]
else:
    token = auth.make_token(user, "access", 600)  # a short login for the copy; your password is never needed
req = json.loads(sys.argv[1])
r = c.request("GET", req["path"], params=req["params"], headers={"Authorization": "Bearer " + token}, follow_redirects=False)
print("REPLAY " + json.dumps({"status": r.status_code, "body": r.text[:300]}))
'''


def replayable(issue: dict) -> dict | None:
    """The request to replay, or None when this issue cannot be replayed."""
    if issue.get("source") != "server":
        return None
    for ev in issue.get("events", []):
        if ev.get("method") == "GET" and ev.get("status") == 500 and ev.get("path"):
            query = (ev.get("detail") or {}).get("query") or {}
            return {"path": ev["path"], "params": {k: v for k, v in query.items() if v != "[hidden]"}}
    return None


def replay(ws, request: dict, db_path: Path | None) -> dict:
    """Runs the request on the worktree's backend. Returns {"status", "body"} or {"error"}."""
    tmp = Path(tempfile.mkdtemp(prefix="doctor-replay-"))
    try:
        if db_path and Path(db_path).is_file():  # a copy of your library, made the safe way
            src = sqlite3.connect(f"file:{Path(db_path).as_posix()}?mode=ro", uri=True)
            dst = sqlite3.connect(tmp / "tunespace.db")
            try:
                src.backup(dst)
            finally:
                dst.close(); src.close()
            used = "a copy of your library"
        else:
            used = "an empty library (no library file on this computer)"
        r = subprocess.run([ws.backend_python(), "-c", SCRIPT, json.dumps(request)], cwd=ws.root / "tunespace-backend",
                           env=ws.test_env(str(tmp)), capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
        line = next((l for l in r.stdout.splitlines() if l.startswith("REPLAY ")), None)
        if line is None:
            return {"error": (r.stderr or r.stdout)[-1500:], "library": used}
        return {**json.loads(line[7:]), "library": used}
    except subprocess.TimeoutExpired:
        return {"error": "the replay did not finish within 2 minutes"}
    except OSError as e:
        return {"error": f"the replay could not start ({e})"}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
