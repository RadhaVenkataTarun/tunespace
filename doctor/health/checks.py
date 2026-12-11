"""The health checks: the most important things TuneSpace must always be able to do.

Every check only READS. None of them uploads, edits, deletes, marks a favourite or counts a play, so running
them can never change your library. (Uploading is checked by the test suite instead, never against the real server.)

Order matters: later checks use what earlier ones found (the login token, a song to stream).
"""
import time
from dataclasses import dataclass, field

import httpx


@dataclass
class CheckResult:
    name: str
    ok: bool
    severity: str = "low"           # used when there is a problem: critical | high | medium | low
    problem: str | None = None      # None, or: down | status | wrong_answer | slow | nearly_full
    status: int | None = None
    ms: int = 0
    message: str = ""
    skipped: bool = False
    title: str = ""


@dataclass
class Context:
    """Shared by the checks of one run."""
    http: httpx.Client
    api: str
    app: str
    username: str
    password: str
    slow_ms: int
    token: str | None = None
    songs: list = field(default_factory=list)

    def auth(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"} if self.token else {}


@dataclass(frozen=True)
class Check:
    name: str
    what: str           # in plain words, for reports
    critical: bool      # True: if this fails, you cannot use TuneSpace at all
    run: object
    slow_ms: int | None = None  # None: use SLOW_MS from the settings
    needs_login: bool = False


def _timed(ctx: Context, method: str, url: str, **kw):
    start = time.perf_counter()
    r = ctx.http.request(method, url, **kw)
    return r, int((time.perf_counter() - start) * 1000)


# Each check returns (status, ms, None) when fine, or (status, ms, "what is wrong") for a wrong answer.

def check_alive(ctx):
    r, ms = _timed(ctx, "GET", f"{ctx.api}/api/health")
    ok = r.status_code == 200 and r.json().get("status") == "ok"
    return r.status_code, ms, None if ok else f"answered {r.status_code} instead of status ok"


def check_login(ctx):
    if not ctx.username or not ctx.password:
        raise SkipCheck("TUNESPACE_USERNAME / TUNESPACE_PASSWORD are not set in doctor/.env")
    r, ms = _timed(ctx, "POST", f"{ctx.api}/api/auth/login", json={"username": ctx.username, "password": ctx.password})
    if r.status_code == 200 and r.json().get("token"):
        ctx.token = r.json()["token"]
        return r.status_code, ms, None
    if r.status_code in (401, 429):
        return r.status_code, ms, "the login was refused (wrong password in doctor/.env, or too many tries)"
    return r.status_code, ms, f"login answered {r.status_code}"


def check_library(ctx):
    r, ms = _timed(ctx, "GET", f"{ctx.api}/api/songs", headers=ctx.auth())
    if r.status_code != 200 or not isinstance(r.json(), list):
        return r.status_code, ms, f"the song list answered {r.status_code}"
    ctx.songs = r.json()
    return r.status_code, ms, None


def check_search(ctx):
    if not ctx.songs:
        raise SkipCheck("the library is empty, nothing to search for")
    title = ctx.songs[0]["title"]
    word = title[:4]
    r, ms = _timed(ctx, "GET", f"{ctx.api}/api/songs", params={"q": word}, headers=ctx.auth())
    if r.status_code != 200:
        return r.status_code, ms, f"search answered {r.status_code}"
    if not any(s.get("id") == ctx.songs[0]["id"] for s in r.json()):
        return r.status_code, ms, f"searching for '{word}' did not find '{title}'"
    return r.status_code, ms, None


def check_stream(ctx):
    """Asks for the first 2 bytes of one song, the way the player starts a song. Songs in Backblaze answer with a
    short-lived link (307), which is then followed, so this also proves the file really is in the bucket."""
    song = next((s for s in ctx.songs if s.get("audio_url")), None)
    if song is None:
        raise SkipCheck("no song with an audio file to try")
    rng = {"Range": "bytes=0-1"}
    r, ms = _timed(ctx, "GET", f"{ctx.api}{song['audio_url']}", headers={**ctx.auth(), **rng}, follow_redirects=False)
    if r.status_code in (301, 302, 307, 308) and r.headers.get("location"):
        r2, ms2 = _timed(ctx, "GET", r.headers["location"], headers=rng, follow_redirects=False)
        ms += ms2
        if r2.status_code not in (200, 206):
            return r2.status_code, ms, f"Backblaze answered {r2.status_code} for \"{song['title']}\" (file missing or link broken)"
        return r2.status_code, ms, None
    if r.status_code not in (200, 206):
        return r.status_code, ms, f"streaming \"{song['title']}\" answered {r.status_code}"
    return r.status_code, ms, None


def _list_check(path: str, label: str):
    def run(ctx):
        r, ms = _timed(ctx, "GET", f"{ctx.api}{path}", headers=ctx.auth())
        ok = r.status_code == 200 and isinstance(r.json(), list)
        return r.status_code, ms, None if ok else f"{label} answered {r.status_code}"
    return run


NEARLY_FULL = 0.9


def check_storage(ctx):
    r, ms = _timed(ctx, "GET", f"{ctx.api}/api/storage", headers=ctx.auth())
    if r.status_code != 200:
        return r.status_code, ms, f"storage info answered {r.status_code}"
    info = r.json()
    used, quota = info.get("cloud_bytes") or 0, info.get("cloud_quota_bytes") or 0
    if info.get("cloud_enabled") and quota and used >= NEARLY_FULL * quota:
        raise Warning_(r.status_code, ms, "nearly_full",
                       f"Backblaze is {used / quota:.0%} full ({used / 1024**3:.2f} of {quota / 1024**3:.0f} GB); new uploads will soon be refused")
    return r.status_code, ms, None


def check_frontend(ctx):
    if not ctx.app:
        raise SkipCheck("TUNESPACE_APP is not set in doctor/.env")
    r, ms = _timed(ctx, "GET", f"{ctx.app}/")
    ok = r.status_code == 200 and 'id="root"' in r.text
    return r.status_code, ms, None if ok else f"the app page answered {r.status_code} without the app in it"


class SkipCheck(Exception):
    """This check cannot run right now (not a failure)."""


class Warning_(Exception):
    """The check worked, but something needs attention soon."""
    def __init__(self, status, ms, problem, message):
        super().__init__(message)
        self.status, self.ms, self.problem, self.message = status, ms, problem, message


# Waking up a sleeping free server takes up to about a minute, so the first check may wait that long.
CHECKS = [
    Check("server_alive", "the server answers", True, check_alive, slow_ms=20000),
    Check("login", "you can log in", True, check_login),
    Check("library", "your song list loads", True, check_library, needs_login=True),
    Check("stream", "a song starts playing", True, check_stream, slow_ms=5000, needs_login=True),
    Check("search", "search finds songs", False, check_search, needs_login=True),
    Check("playlists", "playlists load", False, _list_check("/api/playlists", "playlists"), needs_login=True),
    Check("favourites", "favourites load", False, _list_check("/api/favourites", "favourites"), needs_login=True),
    Check("storage", "cloud storage has room", False, check_storage, slow_ms=10000, needs_login=True),
    Check("frontend", "the app page opens", True, check_frontend, slow_ms=10000),
]


def run_check(check: Check, ctx: Context) -> CheckResult:
    """Runs one check and turns whatever happened into a CheckResult. Never raises."""
    fail_severity = "critical" if check.critical else "high"
    res = CheckResult(name=check.name, ok=False)
    if check.needs_login and not ctx.token:
        res.ok, res.skipped, res.message = True, True, "skipped: not logged in"
        return res
    try:
        status, ms, wrong = check.run(ctx)
        res.status, res.ms = status, ms
        if wrong:
            res.problem, res.severity, res.message = ("status" if status and status >= 400 else "wrong_answer"), fail_severity, wrong
        else:
            res.ok, res.message = True, "ok"
            if ms > (check.slow_ms or ctx.slow_ms):
                res.problem, res.severity, res.message = "slow", "low", f"took {ms / 1000:.1f} s"
    except SkipCheck as e:
        res.ok, res.skipped, res.message = True, True, f"skipped: {e}"
    except Warning_ as w:
        res.ok, res.status, res.ms, res.problem, res.severity, res.message = True, w.status, w.ms, w.problem, "high", w.message
    except (httpx.HTTPError, ValueError) as e:  # cannot connect, timed out, or the answer was not JSON
        res.problem, res.severity = "down", fail_severity
        res.message = f"{type(e).__name__}: {e}" if str(e) else type(e).__name__
    res.title = f"Health check failed: {check.what}" if res.problem in ("down", "status", "wrong_answer") else \
        f"Slow: {check.what}" if res.problem == "slow" else f"Warning: {check.what}"
    return res
