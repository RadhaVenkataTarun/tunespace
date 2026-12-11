"""The diagnosis agent's tools. Every one of them only LOOKS; none can change a file, the database or the server.

The safety rules are enforced here, in code, whatever the AI model asks for:
- files: only inside the TuneSpace folder; never secrets (.env files, keys), never venv / node_modules / .git /
  data folders; nothing is ever written
- database: a COPY of the library opened read-only, where only SELECT is allowed and password hashes read as NULL
- tests: run with a throwaway data folder and Backblaze switched off, so they cannot touch your real library
"""
import fnmatch
import functools
import inspect
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from langchain_core.tools import StructuredTool

MAX_OUTPUT = 12000          # characters per tool answer (keeps each step small and cheap)
MAX_LINES = 400             # lines per read_file call
SKIP_DIRS = {"node_modules", "venv", ".venv", ".git", "dist", "__pycache__", "data", ".pytest_cache", "build", "coverage"}
TEXT_EXT = {".py", ".js", ".jsx", ".ts", ".tsx", ".css", ".html", ".md", ".toml", ".txt", ".json", ".yml", ".yaml",
            ".cfg", ".ini", ".webmanifest", ".example", ".svg", ".gitignore"}
SKIP_FILES = {"package-lock.json"}  # huge and machine-written; never useful for a diagnosis
SAFE_ENV_FILES = {".env.example", ".env.production.example"}


def venv_python(root: Path) -> str | None:
    """The backend's own Python (tunespace-backend/venv), in the form this computer uses, if it exists."""
    rel = "tunespace-backend/venv/Scripts/python.exe" if sys.platform == "win32" else "tunespace-backend/venv/bin/python"
    p = Path(root) / rel
    return str(p) if p.is_file() else None


class Refused(Exception):
    """A request the safety rules do not allow. The message is shown to the model."""


def _clip(text: str, limit: int = MAX_OUTPUT) -> str:
    return text if len(text) <= limit else text[:limit] + f"\n… [cut: {len(text) - limit} more characters. Ask for a smaller part.]"


def is_secret(name: str) -> bool:
    n = name.lower()
    if n in SAFE_ENV_FILES:
        return False
    return n == ".env" or n.startswith(".env.") or n.endswith((".key", ".pem", ".p12")) or n in {"secret.key", "credentials.json"}


class Workspace:
    """The TuneSpace folder, seen through the safety rules."""

    def __init__(self, root: Path, db_path: Path | None = None, log=print, python: str | None = None):
        self.python = python  # the Python that runs backend tests (None: find tunespace-backend/venv, else this one)
        self.root = Path(root).resolve()
        self.db_path = Path(db_path) if db_path else None
        self.log = log
        self._db_copy: Path | None = None
        self.calls = 0

    # ---------- paths ----------
    def resolve(self, path: str) -> Path:
        p = (self.root / (path or ".").replace("\\", "/").lstrip("/")).resolve()
        if p != self.root and self.root not in p.parents:
            raise Refused(f"'{path}' is outside the TuneSpace folder.")
        rel = p.relative_to(self.root)
        if any(part in SKIP_DIRS for part in rel.parts):
            raise Refused(f"'{path}' is in a folder the Doctor does not read ({', '.join(sorted(SKIP_DIRS))}).")
        if is_secret(p.name):
            raise Refused(f"'{path}' may contain secrets (passwords, keys). The Doctor never reads it; use the .example file instead.")
        return p

    def rel(self, p: Path) -> str:
        return p.relative_to(self.root).as_posix() or "."

    def _walk(self, start: Path):
        for dirpath, dirnames, filenames in os.walk(start):
            dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".git"))
            for f in sorted(filenames):
                if not is_secret(f) and f not in SKIP_FILES:
                    yield Path(dirpath) / f

    def _note(self, text: str):
        self.calls += 1
        self.log(f"  🔧 {text}")

    # ---------- tools ----------
    def list_files(self, folder: str = ".", pattern: str = "*") -> str:
        """List the files in a folder of the TuneSpace project (recursively), for example folder='tunespace-backend/app'
        or folder='tunespace/src', pattern='*.jsx'."""
        self._note(f"list_files {folder} {pattern}")
        start = self.resolve(folder)
        if not start.is_dir():
            raise Refused(f"'{folder}' is not a folder.")
        out = []
        for f in self._walk(start):
            if fnmatch.fnmatch(f.name, pattern):
                try:
                    lines = sum(1 for _ in f.open("rb")) if f.suffix in TEXT_EXT else None
                except OSError:
                    lines = None
                out.append(f"{self.rel(f)}" + (f"  ({lines} lines)" if lines is not None else ""))
            if len(out) >= 300:
                out.append("… (more files; narrow the folder or pattern)")
                break
        return "\n".join(out) or "No files found."

    def read_file(self, path: str, start_line: int = 1, end_line: int = 0) -> str:
        """Read a text file with line numbers. For big files read a part: start_line and end_line (at most 400 lines
        per call). Example: path='tunespace-backend/app/routers/songs.py', start_line=200, end_line=260."""
        p = self.resolve(path)
        if not p.is_file():
            raise Refused(f"'{path}' is not a file. Use list_files to find the right name.")
        if p.suffix not in TEXT_EXT and p.name not in {"Dockerfile", "Procfile"}:
            raise Refused(f"'{path}' is not a text/code file.")
        lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
        start = max(1, int(start_line or 1))
        end = min(len(lines), int(end_line) if end_line else start + MAX_LINES - 1, start + MAX_LINES - 1)
        self._note(f"read_file {self.rel(p)} lines {start}-{end} of {len(lines)}")
        body = "\n".join(f"{n:>5}  {lines[n - 1]}" for n in range(start, end + 1))
        more = f"\n[{self.rel(p)} has {len(lines)} lines; showing {start}-{end}]" if end < len(lines) or start > 1 else ""
        return _clip(body + more)

    def search_code(self, pattern: str, folder: str = ".", file_pattern: str = "*", regex: bool = False) -> str:
        """Search the code for a word or phrase (like grep). Returns 'file:line: text'. Use regex=true for a regular
        expression. Example: pattern='def stream_audio', folder='tunespace-backend'."""
        self._note(f"search_code '{pattern}' in {folder}")
        start = self.resolve(folder)
        try:
            rx = re.compile(pattern if regex else re.escape(pattern), re.I)
        except re.error as e:
            raise Refused(f"Not a valid regular expression: {e}")
        hits = []
        files = [start] if start.is_file() else self._walk(start)
        for f in files:
            if f.suffix not in TEXT_EXT or not fnmatch.fnmatch(f.name, file_pattern):
                continue
            try:
                for n, line in enumerate(f.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
                    if rx.search(line):
                        hits.append(f"{self.rel(f)}:{n}: {line.strip()[:200]}")
                        if len(hits) >= 80:
                            return "\n".join(hits) + "\n… (more matches; search more precisely)"
            except OSError:
                continue
        return "\n".join(hits) or "No matches."

    # ---------- database ----------
    def _copy(self) -> Path:
        """One copy of the library per diagnosis, made the safe way (SQLite's own backup). The real file is only read."""
        if self._db_copy is None:
            if not self.db_path or not self.db_path.is_file():
                raise Refused(f"There is no library database on this computer at {self.db_path}. (The hosted library lives on Render.)")
            tmp = Path(tempfile.mkdtemp(prefix="doctor-db-")) / "copy.db"
            src = sqlite3.connect(f"file:{self.db_path.as_posix()}?mode=ro", uri=True)
            dst = sqlite3.connect(tmp)
            try:
                src.backup(dst)
            finally:
                dst.close(); src.close()
            self._db_copy = tmp
        return self._db_copy

    @staticmethod
    def _authorizer(action, arg1, arg2, dbname, source):
        allowed = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, getattr(sqlite3, "SQLITE_RECURSIVE", -1)}
        if action == sqlite3.SQLITE_READ and arg1 == "users" and arg2 == "password_hash":
            return sqlite3.SQLITE_IGNORE  # reads as NULL: password hashes never reach the model
        return sqlite3.SQLITE_OK if action in allowed else sqlite3.SQLITE_DENY

    def query_db_readonly(self, sql: str) -> str:
        """Run ONE read-only SQL SELECT on a copy of the TuneSpace library database (SQLite). Tables: songs, users,
        playlists, playlist_songs, favourites, recent, plays, doctor_issues, doctor_events. At most 50 rows.
        Example: SELECT id, title, storage, filename FROM songs WHERE filename IS NULL"""
        self._note(f"query_db_readonly {sql.strip()[:120]}")
        if not re.match(r"^\s*(select|with)\b", sql, re.I):
            raise Refused("Only SELECT queries are allowed.")
        con = sqlite3.connect(f"file:{self._copy().as_posix()}?mode=ro", uri=True)
        try:
            con.execute("PRAGMA query_only = ON")
            con.set_authorizer(self._authorizer)
            cur = con.execute(sql)
            cols = [d[0] for d in cur.description or []]
            rows = cur.fetchmany(51)
        except sqlite3.Error as e:
            raise Refused(f"SQL error: {e}")
        finally:
            con.close()
        more = len(rows) > 50
        lines = [" | ".join(cols)] + [" | ".join(str(v)[:200] for v in r) for r in rows[:50]]
        note = "\n(note: this is the copy of the library on this computer; the hosted one on Render may differ)"
        return _clip("\n".join(lines) + ("\n… (more than 50 rows)" if more else "") + note)

    # ---------- tests ----------
    def test_env(self, data_dir: str) -> dict:
        env = {k: v for k, v in os.environ.items() if not re.search(r"KEY|TOKEN|SECRET|PASSWORD", k, re.I)}
        env.update({"TUNESPACE_DATA_DIR": data_dir, "DB_SYNC": "off", "REQUIRE_CLOUD": "", "SETUP_CODE": "",
                    "B2_KEY_ID": "", "B2_APP_KEY": "", "B2_BUCKET": "", "B2_ENDPOINT": "", "SECRET_KEY": "test-secret-key",
                    "PASSWORD_ITERATIONS": "1000", "PYTHONDONTWRITEBYTECODE": "1"})
        return env

    def backend_python(self) -> str:
        if self.python:
            return self.python
        found = venv_python(self.root)
        return found or sys.executable

    def run_tests(self, target: str = "backend", test_file: str = "", keyword: str = "") -> str:
        """Run the automated tests and get the result. target='backend' (pytest) or 'frontend' (vitest).
        Optional test_file (for example 'tests/test_api.py' or 'src/player.test.jsx') and keyword (pytest -k) to
        run only some tests. Tests use a throwaway library, never the real one."""
        self._note(f"run_tests {target} {test_file} {keyword}".strip())
        if target not in ("backend", "frontend"):
            raise Refused("target must be 'backend' or 'frontend'.")
        if keyword and not re.fullmatch(r"[\w\s.]{1,100}", keyword):
            raise Refused("keyword may only contain letters, digits, spaces, dots and underscores.")
        folder = self.root / ("tunespace-backend" if target == "backend" else "tunespace")
        if test_file:
            f = self.resolve(f"{folder.name}/{test_file}")
            if not f.is_file() or not re.search(r"(^test_.*\.py|\.test\.jsx?)$", f.name):
                raise Refused(f"'{test_file}' is not a test file.")
            test_file = f.relative_to(folder).as_posix()
        data_dir = tempfile.mkdtemp(prefix="doctor-tests-")
        if target == "backend":
            cmd = [self.backend_python(), "-m", "pytest", "-q", "-p", "no:cacheprovider", "--no-header"]
            cmd += [test_file] if test_file else []
            cmd += ["-k", keyword] if keyword else []
        else:
            npx = shutil.which("npx.cmd") or shutil.which("npx")
            if not npx:
                raise Refused("npx (Node.js) is not installed, so frontend tests cannot run.")
            cmd = [npx, "vitest", "run"] + ([test_file] if test_file else [])
        start = time.time()
        try:
            r = subprocess.run(cmd, cwd=folder, env=self.test_env(data_dir), capture_output=True, text=True,
                               encoding="utf-8", errors="replace", timeout=300)
        except subprocess.TimeoutExpired:
            return "exit code -1 (FAILED): the tests did not finish within 5 minutes."
        except OSError as e:
            return f"exit code -1 (FAILED): the tests could not start ({e}). Is {cmd[0]} the right Python?"
        finally:
            shutil.rmtree(data_dir, ignore_errors=True)
        out = (r.stdout + "\n" + r.stderr).strip()
        return f"exit code {r.returncode} ({'all passed' if r.returncode == 0 else 'FAILED'}), {time.time() - start:.0f} s\n" + out[-6000:]

    def cleanup(self):
        if self._db_copy:
            shutil.rmtree(self._db_copy.parent, ignore_errors=True)
            self._db_copy = None


class IssueSource:
    """Where issues come from: the TuneSpace server (S = server crash or app error) and this computer (H = health check)."""

    def __init__(self, api=None, store=None, log=print, db_file=None):
        # db_file: read server issues straight from a TuneSpace database instead of the server (used by the demo)
        self.api, self.store, self.log, self.db_file = api, store, log, db_file

    def _issue_from_db(self, n: int) -> dict:
        con = sqlite3.connect(f"file:{Path(self.db_file).as_posix()}?mode=ro", uri=True)
        con.row_factory = sqlite3.Row
        try:
            row = con.execute("SELECT * FROM doctor_issues WHERE id = ?", (n,)).fetchone()
            if row is None:
                raise Refused(f"No server issue S{n}.")
            events = []
            for e in con.execute("SELECT id, at, method, path, status, message, detail FROM doctor_events WHERE issue_id = ? ORDER BY id DESC LIMIT 20", (n,)):
                d = dict(e)
                d["detail"] = json.loads(d["detail"] or "{}")
                events.append(d)
            return {**dict(row), "events": events}
        finally:
            con.close()

    def load(self, ref: str) -> dict:
        ref = ref.strip().upper()
        if not re.fullmatch(r"[SH]\d+", ref):
            raise Refused("An issue id looks like S3 (server / app issue) or H2 (health-check issue).")
        n = int(ref[1:])
        if ref[0] == "S":
            if self.db_file is not None:
                issue = self._issue_from_db(n)
            elif self.api is None:
                raise Refused("The TuneSpace server is not configured.")
            else:
                issue = self.api.issue(n)
            for ev in issue.get("events", [])[5:]:  # the newest 5 events in full; older ones short
                if isinstance(ev.get("detail"), dict):
                    ev["detail"] = {k: v for k, v in ev["detail"].items() if k not in ("traceback", "stack", "component_stack")}
            return {"id": ref, **issue}
        rows = [i for i in self.store.issues("all") if i["id"] == n]
        if not rows:
            raise Refused(f"No health-check issue {ref}.")
        issue = rows[0]
        checks = self.store.con.execute(
            "SELECT at, ok, status, ms, problem, message FROM health_checks WHERE check_name = ? ORDER BY id DESC LIMIT 10",
            (issue["check_name"],)).fetchall()
        return {"id": ref, **issue, "recent_checks": [dict(c) for c in checks]}

    def get_issue_details(self, issue_id: str) -> str:
        """Get everything recorded about an issue: title, severity, count, when, and its latest events with the
        traceback (server), stack (app) or check results (health). issue_id looks like S3 or H2."""
        self.log(f"  🔧 get_issue_details {issue_id}")
        return _clip(json.dumps(self.load(issue_id), indent=1, default=str), 15000)

    def read_logs(self) -> str:
        """The latest picture of TuneSpace's health: the last health-check run, and every open issue (one line each)."""
        self.log("  🔧 read_logs")
        out = {}
        if self.store is not None:
            out["last_health_check"] = [{k: c[k] for k in ("check_name", "ok", "status", "ms", "problem", "message")} for c in self.store.last_run()]
            out["open_health_issues"] = [{k: i[k] for k in ("id", "severity", "title", "count", "last_message")} for i in self.store.issues()]
        if self.api is not None:
            try:
                out["open_server_issues"] = [{k: i[k] for k in ("id", "severity", "title", "count", "route")} for i in self.api.issues()]
            except Exception as e:
                out["open_server_issues"] = f"could not read ({type(e).__name__})"
        return _clip(json.dumps(out, indent=1, default=str))


def make_tools(ws: Workspace, issues: IssueSource) -> list:
    """The tools, wrapped so a refused request becomes a short message to the model instead of a crash."""
    def safe(fn):
        @functools.wraps(fn)  # keeps the parameter names, so the model is told exactly what to pass
        def run(*a, **k):
            try:
                return fn(*a, **k)
            except Refused as e:
                ws.log(f"     ⛔ refused: {e}")
                return f"REFUSED: {e}"
        return run
    fns = [ws.list_files, ws.read_file, ws.search_code, ws.query_db_readonly, ws.run_tests, issues.get_issue_details, issues.read_logs]
    return [StructuredTool.from_function(func=safe(fn), name=fn.__name__, description=inspect.getdoc(fn)) for fn in fns]
