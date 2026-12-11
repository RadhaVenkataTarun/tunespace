"""TuneSpace Doctor, part 1: notices problems and groups them into issues.

Every problem is an "event". Events that are the same problem (same kind of error at the same place) share a
signature and belong to one "issue", so a crash that happens 500 times is one issue with a count of 500.

Safety: this file only ever ADDS rows to its own two tables (doctor_issues, doctor_events). It never reads or
changes songs, playlists or users, and recording a problem can never break the request that had the problem.
"""
import hashlib
import json
import re
import sqlite3
import time
import traceback
from pathlib import Path

from . import db as database

APP_DIR = Path(__file__).resolve().parent
MAX_EVENTS = 5000        # newest events kept in total (older ones are trimmed)
EVENTS_PER_ISSUE = 50    # newest events kept per issue; the issue's count keeps the full total
MAX_ISSUES = 500         # a flood of new, different client errors stops here (server errors are always kept)
MAX_TEXT = 4000

# Never stored: passwords, login tokens, the media token in song links (?mt=), setup codes, keys.
SECRET = re.compile(r"pass|token|secret|key|code|auth|^mt$|cookie|session", re.I)


def redact(params: dict) -> dict:
    return {k: ("[hidden]" if SECRET.search(str(k)) else str(v)[:200]) for k, v in (params or {}).items()}


def _short(text, limit: int = MAX_TEXT) -> str:
    text = "" if text is None else str(text)
    return text if len(text) <= limit else text[:limit] + "…"


def _signature(*parts) -> str:
    return hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()[:16]


# ---------- Severity ----------
# critical: you cannot play music or log in.  high: a main page or action fails.  medium / low: smaller things.
CRITICAL_ROUTES = ("/api/songs/{song_id}/audio", "/api/auth/")
HIGH_ROUTES = ("/api/songs", "/api/playlists", "/api/favourites", "/api/recent", "/api/songs/upload")


def server_severity(route: str | None, status: int) -> str:
    r = route or ""
    if any(r.startswith(c) for c in CRITICAL_ROUTES):
        return "critical"
    if status >= 500 and any(r.startswith(h) for h in HIGH_ROUTES):
        return "high"
    return "high" if status == 500 else "medium"  # a crash anywhere is high; a deliberate 5xx answer is medium


def client_severity(kind: str) -> str:
    return "high" if kind == "crash" else "low"  # crash = a whole screen broke (error boundary)


# ---------- Signatures ----------

def _app_frame(exc: BaseException):
    """The deepest place inside TuneSpace's own code where the error happened (file relative to app/, line)."""
    found = None
    for fr in traceback.extract_tb(exc.__traceback__):
        try:
            rel = Path(fr.filename).resolve().relative_to(APP_DIR)
        except (ValueError, OSError):
            continue
        found = (f"app/{rel.as_posix()}", fr.lineno, fr.name)
    return found


_NOISE = [
    (re.compile(r"https?://\S+"), "<url>"),
    (re.compile(r"-[A-Za-z0-9_]{8}\.js"), ".js"),       # build hash in file names (changes every build)
    (re.compile(r"\b[0-9a-f]{16,}\b", re.I), "<id>"),   # long ids and fingerprints
    (re.compile(r"\d+"), "<n>"),                        # numbers (song ids, line:column)
]


def normalise_message(message: str) -> str:
    """The message without the parts that change every time, so repeats of one problem group together."""
    m = (message or "").strip()[:300]
    for pattern, repl in _NOISE:
        m = pattern.sub(repl, m)
    return m


# ---------- Storing ----------

def _connect():
    con = sqlite3.connect(database.DB_FILE, timeout=5)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


def record_event(*, source: str, signature: str, severity: str, title: str, route: str | None,
                 message: str, method: str | None = None, path: str | None = None, status: int | None = None,
                 detail: dict | None = None) -> int | None:
    """Adds one event to its issue (creating the issue the first time). Returns the issue id, or None when the
    event was not kept (too many issues already, or the database could not be written). Never raises."""
    now = time.time()
    try:
        con = _connect()
        try:
            row = con.execute("SELECT id, status FROM doctor_issues WHERE signature = ?", (signature,)).fetchone()
            if row is None:
                if source == "client" and con.execute("SELECT COUNT(*) FROM doctor_issues").fetchone()[0] >= MAX_ISSUES:
                    return None
                issue_id = con.execute(
                    "INSERT INTO doctor_issues (signature, source, severity, title, route, count, first_seen, last_seen)"
                    " VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
                    (signature, source, severity, _short(title, 300), route, now, now),
                ).lastrowid
            else:
                issue_id = row["id"]
                # A problem that comes back after it was marked resolved is open again. "Ignored" stays ignored.
                con.execute(
                    "UPDATE doctor_issues SET count = count + 1, last_seen = ?,"
                    " status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END WHERE id = ?",
                    (now, issue_id),
                )
            ev = con.execute(
                "INSERT INTO doctor_events (issue_id, at, method, path, status, message, detail) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (issue_id, now, method, _short(path, 500), status, _short(message, 1000),
                 _short(json.dumps(detail or {}, default=str), 20000)),
            ).lastrowid
            _trim(con, issue_id, ev)
            con.commit()
        finally:
            con.close()
    except Exception as e:  # recording a problem must never cause another one
        print("TuneSpace Doctor could not record a problem:", e)
        return None
    _backup_later()
    return issue_id


def _trim(con, issue_id: int, newest_event_id: int) -> None:
    con.execute(
        "DELETE FROM doctor_events WHERE issue_id = ? AND id NOT IN"
        " (SELECT id FROM doctor_events WHERE issue_id = ? ORDER BY id DESC LIMIT ?)",
        (issue_id, issue_id, EVENTS_PER_ISSUE),
    )
    if newest_event_id % 100 == 0:  # now and then, keep the whole log small
        con.execute("DELETE FROM doctor_events WHERE id <= ?", (newest_event_id - MAX_EVENTS,))


def _backup_later() -> None:
    """Problems are saved to the cloud with the next lazy backup (like plays), not straight away."""
    try:
        from .dbsync import dbsync
        dbsync.mark_dirty(lazy=True)
    except Exception:
        pass


# ---------- The three kinds of problem ----------

def route_of(request) -> str | None:
    """The route pattern, for example /api/songs/{song_id}/audio (the same for every song): the real path with
    each path parameter put back as its name. None when no route matched (an unknown address)."""
    if request.scope.get("route") is None:
        return None
    by_value = {str(v): k for k, v in (request.scope.get("path_params") or {}).items()}
    return "/".join("{%s}" % by_value[part] if part in by_value else part for part in request.url.path.split("/"))


def _request_detail(request) -> dict:
    return {
        "query": redact(dict(request.query_params)),
        "path_params": redact(request.scope.get("path_params") or {}),
    }


def record_server_crash(request, exc: BaseException, ms: float) -> int | None:
    """An unhandled error (a bug): the user got a 500 answer."""
    route = route_of(request) or request.url.path
    frame = _app_frame(exc)
    where = f"{frame[0]}:{frame[1]}" if frame else "outside app code"
    kind = type(exc).__name__
    return record_event(
        source="server",
        signature=_signature("server", kind, frame[0] if frame else "", frame[2] if frame else "", route),
        severity=server_severity(route, 500),
        title=f"{kind} in {request.method} {route} ({where})",
        route=route, method=request.method, path=request.url.path, status=500,
        message=f"{kind}: {_short(exc, 1000)}",
        detail={**_request_detail(request), "where": where, "function": frame[2] if frame else None,
                "ms": round(ms), "traceback": _short("".join(traceback.format_exception(exc)), 15000)},
    )


def record_server_5xx(request, status: int, ms: float) -> int | None:
    """A 5xx answer the code gave on purpose (for example 502: Backblaze refused, 507: cloud storage full)."""
    route = route_of(request) or request.url.path
    return record_event(
        source="server",
        signature=_signature("server-status", status, request.method, route),
        severity=server_severity(route, status),
        title=f"HTTP {status} from {request.method} {route}",
        route=route, method=request.method, path=request.url.path, status=status,
        message=f"The server answered {status}",
        detail={**_request_detail(request), "ms": round(ms)},
    )


def record_client_error(report, user_agent: str) -> int | None:
    """An error in the app itself (browser), sent by the error reporter in the frontend."""
    first_line = next((ln.strip() for ln in (report.stack or "").splitlines() if " at " in ln or "@" in ln), "")
    page = (report.url or "").split("?")[0]
    page_path = re.sub(r"^https?://[^/]+", "", page) or "/"
    msg = normalise_message(report.message)
    return record_event(
        source="client",
        signature=_signature("client", report.kind, msg, normalise_message(first_line)),
        severity=client_severity(report.kind),
        title=f"{'Screen crashed' if report.kind == 'crash' else 'App error'}: {_short(report.message, 150)}",
        route=page_path, path=page_path, message=_short(report.message, 1000),
        detail={"kind": report.kind, "stack": _short(report.stack, 8000), "component_stack": _short(report.component_stack, 4000),
                "version": report.version, "user_agent": _short(user_agent, 300)},
    )
