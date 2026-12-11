"""A safe practice run for the diagnosis agent: `python -m doctor demo`.

1. Copies the TuneSpace code into a temporary folder (never your real files, never your library or Backblaze).
2. Plants a realistic bug in that COPY: the song list crashes for a song without a picture.
3. Starts the copied server in memory, adds a song, opens the song list: the crash is recorded as issue S1.
4. The agent (your real model, for example Gemini) diagnoses S1 by reading the copied code.
5. Shows the report, checks whether the agent found the planted bug, and deletes the temporary folder.
"""
import importlib
import os
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

BUG_FILE = "tunespace-backend/app/routers/songs.py"
GOOD = '''    d["cover_url"] = f"/api/songs/{d['id']}/cover?v={cover}" if cover else None'''
BAD = '''    d["cover_url"] = f"/api/songs/{d['id']}/cover?v={cover.split('.')[0]}"'''
COPY = ["tunespace-backend/app", "tunespace-backend/tests", "tunespace-backend/requirements.txt",
        "tunespace-backend/requirements-dev.txt", "tunespace/src", "tunespace/package.json"]
SAFE_ENV = {"DB_SYNC": "off", "REQUIRE_CLOUD": "", "SETUP_CODE": "", "B2_KEY_ID": "", "B2_APP_KEY": "", "B2_BUCKET": "",
            "B2_ENDPOINT": "", "SECRET_KEY": "demo-secret", "PASSWORD_ITERATIONS": "1000"}


def make_copy(repo: Path, dest: Path) -> Path:
    ignore = shutil.ignore_patterns("__pycache__", ".pytest_cache", "node_modules", "venv", "data", ".env", "*.db", "secret.key")
    for rel in COPY:
        src = repo / rel
        if src.is_dir():
            shutil.copytree(src, dest / rel, ignore=ignore)
        elif src.is_file():
            (dest / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest / rel)
    f = dest / BUG_FILE
    code = f.read_text(encoding="utf-8")
    if GOOD not in code:
        raise RuntimeError(f"The demo could not find the line it changes in {BUG_FILE}; the code has changed since the demo was written.")
    f.write_text(code.replace(GOOD, BAD), encoding="utf-8")
    return dest


def init_git(root: Path) -> None:
    """Gives the temporary copy its own git history (main = the code with the planted bug), so the fixer can branch."""
    import git
    from .fixer.git_ops import AUTHOR
    (root / ".gitignore").write_text("node_modules/\nvenv/\ndata/\n__pycache__/\n.pytest_cache/\n.env\n", encoding="utf-8")
    repo = git.Repo.init(root, initial_branch="main")
    repo.git.add("-A")
    with repo.git.custom_environment(**AUTHOR):
        repo.git.commit("-m", "Practice copy of TuneSpace (with a planted bug)", "--no-verify")
    repo.close()


def trigger(backend: Path, data_dir: Path) -> Path:
    """Runs the copied (buggy) server in memory and makes it crash once. Returns its database file."""
    saved_env = {k: os.environ.get(k) for k in [*SAFE_ENV, "TUNESPACE_DATA_DIR"]}
    saved_mods = {k: m for k, m in sys.modules.items() if k == "app" or k.startswith("app.")}
    for k in saved_mods:
        del sys.modules[k]
    os.environ.update(SAFE_ENV, TUNESPACE_DATA_DIR=str(data_dir))
    sys.path.insert(0, str(backend))
    try:
        main = importlib.import_module("app.main")
        importlib.import_module("app.db").init_db()
        from fastapi.testclient import TestClient
        c = TestClient(main.app)
        token = c.post("/api/auth/setup", json={"username": "demo", "password": "demo password"}).json()["token"]
        c.headers["Authorization"] = f"Bearer {token}"
        db_file = Path(importlib.import_module("app.db").DB_FILE)
        con = sqlite3.connect(db_file)  # a song added earlier, without a picture (like most uploads without tags)
        con.execute("INSERT INTO songs (title, artist, album, genre, duration) VALUES ('Naatu Naatu', 'Rahul Sipligunj', 'RRR', 'Folk', 210)")
        con.commit(); con.close()
        r = c.get("/api/songs")
        if r.status_code != 500:
            raise RuntimeError(f"The planted bug did not crash the copy (answer {r.status_code}).")
        return db_file
    finally:
        sys.path.remove(str(backend))
        for k in [k for k in sys.modules if k == "app" or k.startswith("app.")]:
            del sys.modules[k]
        sys.modules.update(saved_mods)
        for k, v in saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


def grade(result: dict) -> dict:
    """Did the agent find the planted bug? (A preview of Phase 5's evaluation.)"""
    d = result["diagnosis"]
    text = " ".join([d.root_cause, d.suggested_fix, d.patch, *d.evidence]).lower()
    return {
        "named_the_right_file": "songs.py" in text,
        "named_the_right_function": "to_song" in text,
        "understood_missing_picture": any(w in text for w in ("none", "null", "no cover", "without a cover", "no picture", "missing cover")),
        "patch_touches_the_file": "songs.py" in d.patch,
    }


def run_demo(cfg, llm, log=print, keep: bool = False) -> dict:
    from .agent.graph import diagnose
    from .agent.tools import IssueSource, Workspace, make_tools
    tmp = Path(tempfile.mkdtemp(prefix="doctor-demo-"))
    try:
        root = make_copy(cfg.repo_dir, tmp / "project")
        log(f"1. Copied the code to a temporary folder and planted a bug in its {BUG_FILE}:")
        log(f"     before: {GOOD.strip()}\n     after:  {BAD.strip()}")
        db_file = trigger(root / "tunespace-backend", tmp / "data")
        log("2. Started the copied server in memory, added a song without a picture, opened the song list: it crashed (issue S1).")
        log("3. The agent investigates (it is not told what the bug is):")
        ws = Workspace(root, db_file, log=log)
        try:
            result = diagnose("S1", llm, make_tools(ws, IssueSource(db_file=db_file, log=log)), cfg.max_steps)
        finally:
            ws.cleanup()
        result["grade"] = grade(result)
        return result
    finally:
        if not keep:
            shutil.rmtree(tmp, ignore_errors=True)
