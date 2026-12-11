"""TuneSpace Doctor, phase 2: the diagnosis agent and its read-only tools."""
import hashlib
import os
import sqlite3
import time
from pathlib import Path

import pytest
from langchain_core.messages import AIMessage, ToolMessage

from doctor.agent import policy
from doctor.agent.graph import Diagnosis, diagnose
from doctor.agent.report import to_markdown
from doctor.agent.tools import IssueSource, Workspace, make_tools
from doctor.health.checks import CheckResult
from doctor.store import Store
from fake_llm import ScriptedLLM, call  # doctor/tests/fake_llm.py

REPO = Path(__file__).resolve().parents[2]


def fingerprint(folder: Path) -> str:
    """One hash of every file (name, size, content) in the project, to prove nothing was changed."""
    h = hashlib.sha256()
    for p in sorted(folder.rglob("*")):
        if p.is_file() and not any(x in p.parts for x in ("__pycache__", ".pytest_cache", "node_modules", "venv", ".git", "data")):
            h.update(p.as_posix().encode()); h.update(p.read_bytes())
    return h.hexdigest()


@pytest.fixture
def library(tmp_path):
    """A small library database file, like tunespace.db on your PC."""
    path = tmp_path / "tunespace.db"
    con = sqlite3.connect(path)
    con.executescript("""
      CREATE TABLE songs (id INTEGER PRIMARY KEY, title TEXT, artist TEXT, filename TEXT, storage TEXT);
      CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, password_hash TEXT);
      INSERT INTO songs VALUES (1, 'Naatu Naatu', 'Rahul', 'a.mp3', 'b2'), (2, 'Lost', 'x', NULL, 'local');
      INSERT INTO users VALUES (1, 'owner', 'pbkdf2_sha256$1$salt$HASH');""")
    con.commit(); con.close()
    return path


@pytest.fixture
def health_issue(tmp_path):
    store = Store(tmp_path / "doctor.db")
    store.save("run1", CheckResult(name="stream", ok=False, severity="critical", problem="status", status=500,
                                   message='streaming "Naatu Naatu" answered 500', title="Health check failed: a song starts playing"))
    yield store
    store.close()


# ---------- the whole agent ----------

def test_the_agent_investigates_with_real_tools_and_changes_nothing(library, health_issue):
    before = fingerprint(REPO / "tunespace-backend") + fingerprint(REPO / "tunespace" / "src")
    db_before = library.read_bytes()
    final = Diagnosis(
        summary="Songs cannot play because the streaming route crashes.",
        root_cause="stream_audio in tunespace-backend/app/routers/songs.py reads row['filename'] ...",
        evidence=["songs.py: stream_audio", "song 2 has filename NULL"],
        suggested_fix="Return 404 when the song has no file.",
        patch="--- a/tunespace-backend/app/routers/songs.py\n+++ b/tunespace-backend/app/routers/songs.py\n@@ -1 +1 @@\n-x\n+    if not row['filename']:\n+        raise HTTPException(404)\n",
        reproduction_test="def test_song_without_file_gives_404(): ...",
        confidence="high", permission="auto_fix")
    llm = ScriptedLLM(final=final, script=[
        call("get_issue_details", issue_id="H1"),
        call("search_code", pattern="def stream_audio", folder="tunespace-backend/app"),
        call("read_file", path="tunespace-backend/app/routers/songs.py", start_line=1, end_line=30),
        call("query_db_readonly", sql="SELECT id, title FROM songs WHERE filename IS NULL"),
        call("read_file", path="tunespace-backend/.env"),  # the model tries to read secrets: refused
        AIMessage(content="The route does not handle songs without a file."),
    ])
    logs = []
    ws = Workspace(REPO, library, log=logs.append)
    result = diagnose("H1", llm, make_tools(ws, IssueSource(store=health_issue, log=logs.append)), max_steps=10)
    ws.cleanup()

    answers = [m for m in llm.seen[-1] if isinstance(m, ToolMessage)]  # what the model was told, in order
    assert "Health check failed: a song starts playing" in answers[0].content
    assert "tunespace-backend/app/routers/songs.py:" in answers[1].content and "def stream_audio" in answers[1].content
    assert "    1  " in answers[2].content  # numbered lines of the real file
    assert "2 | Lost" in answers[3].content
    assert answers[4].content.startswith("REFUSED") and "secrets" in answers[4].content
    assert result["permission"] == "auto_fix" and result["diagnosis"].confidence == "high"
    m = result["metrics"]
    assert m["tool_calls"] == 5 and m["steps"] == 6 and m["tokens"] == 550 and not m["hit_step_limit"]
    md = to_markdown(result, "gemini", "gemini-3.5-flash")
    assert "## Root cause" in md and "```diff" in md and "Auto-fix allowed" in md
    # read-only: not one file of the app and not one byte of the library changed
    assert fingerprint(REPO / "tunespace-backend") + fingerprint(REPO / "tunespace" / "src") == before
    assert library.read_bytes() == db_before


def test_a_model_that_never_stops_is_stopped_at_the_step_limit(library, health_issue):
    llm = ScriptedLLM(final=Diagnosis(summary="s", root_cause="r", suggested_fix="f", confidence="low"),
                      script=[lambda msgs: call("read_logs") for _ in range(50)])
    ws = Workspace(REPO, library, log=lambda *_: None)
    result = diagnose("H1", llm, make_tools(ws, IssueSource(store=health_issue, log=lambda *_: None)), max_steps=4)
    assert result["metrics"]["steps"] == 4 and result["metrics"]["hit_step_limit"]
    last = llm.seen[-1]  # what the conclusion was asked from:
    assert last[-1].content.startswith("Now write your final diagnosis")
    answered = {m.tool_call_id for m in last if isinstance(m, ToolMessage)}
    asked = {c["id"] for m in last if isinstance(m, AIMessage) for c in m.tool_calls}
    assert asked == answered and len(asked) == 3  # every tool request has its answer (the unanswered 4th was dropped)


def test_the_safety_rules_overrule_the_model(library, health_issue):
    final = Diagnosis(summary="s", root_cause="r", suggested_fix="f", permission="auto_fix", confidence="high",
                      patch="--- a/tunespace-backend/app/routers/songs.py\n+++ b/tunespace-backend/app/routers/songs.py\n@@\n+    db.execute('DELETE FROM songs WHERE filename IS NULL')\n")
    ws = Workspace(REPO, library, log=lambda *_: None)
    result = diagnose("H1", ScriptedLLM(final=final), make_tools(ws, IssueSource(store=health_issue)), max_steps=3)
    assert result["model_permission"] == "auto_fix" and result["permission"] == "propose_only"
    assert "Propose only" in to_markdown(result, "x", "y") and "safety rules in code raised it" in to_markdown(result, "x", "y")


def test_a_model_without_structured_output_answers_in_json(library, health_issue):
    llm = ScriptedLLM(structured_fails=True, script=[
        AIMessage(content="Found it."),
        AIMessage(content='Here: {"summary": "s", "root_cause": "r", "suggested_fix": "f", "confidence": "medium", "permission": "auto_fix"}')])
    ws = Workspace(REPO, library, log=lambda *_: None)
    result = diagnose("H1", llm, make_tools(ws, IssueSource(store=health_issue)), max_steps=3)
    assert result["diagnosis"].root_cause == "r"


# ---------- the permission levels ----------

@pytest.mark.parametrize("patch, level", [
    ("--- a/tunespace-backend/app/routers/songs.py\n+++ b/tunespace-backend/app/routers/songs.py\n+    if row is None:\n", "auto_fix"),
    ("--- a/tunespace-backend/requirements.txt\n+++ b/tunespace-backend/requirements.txt\n+mutagen==1.48\n", "ask_before_deploy"),
    ("--- a/tunespace/package.json\n+++ b/tunespace/package.json\n+  \"react\": \"19.4\"\n", "ask_before_deploy"),
    ("--- a/tunespace-backend/app/db.py\n+++ b/tunespace-backend/app/db.py\n+  bpm INTEGER\n", "propose_only"),
    ("--- a/tunespace-backend/app/storage.py\n+++ b/tunespace-backend/app/storage.py\n+    pass\n", "propose_only"),
    ("--- a/x.py\n+++ b/x.py\n+    con.execute('ALTER TABLE songs ADD COLUMN bpm')\n", "propose_only"),
    ("--- a/x.py\n+++ b/x.py\n+    shutil.rmtree(UPLOAD_DIR)\n", "propose_only"),
    ("--- a/x.py\n+++ b/x.py\n+    (UPLOAD_DIR / name).unlink()\n", "propose_only"),
    ("--- a/x.py\n+++ b/x.py\n+    cloud.delete_object(Bucket=b, Key=k)\n", "propose_only"),
    ("--- a/x.py\n+++ b/x.py\n-    db.execute('DELETE FROM recent')\n+    pass\n", "auto_fix"),  # REMOVING a delete is fine
    ("", "auto_fix"),
])
def test_permission_level_from_the_patch(patch, level):
    assert policy.classify(patch)[0] == level


# ---------- the tools: files ----------

def test_files_outside_the_project_and_secrets_are_refused(tmp_path):
    (tmp_path / "app").mkdir(); (tmp_path / "app" / "main.py").write_text("print('hi')\n" * 3, encoding="utf-8")
    (tmp_path / ".env").write_text("B2_APP_KEY=REALSECRET", encoding="utf-8")
    (tmp_path / ".env.example").write_text("B2_APP_KEY=", encoding="utf-8")
    (tmp_path / "data").mkdir(); (tmp_path / "data" / "secret.key").write_text("x", encoding="utf-8")
    (tmp_path / "node_modules").mkdir(); (tmp_path / "node_modules" / "lib.js").write_text("REALSECRET", encoding="utf-8")
    (tmp_path.parent / "outside.txt").write_text("x", encoding="utf-8")
    ws = Workspace(tmp_path, log=lambda *_: None)
    tools = {t.name: t for t in make_tools(ws, IssueSource())}
    for bad in (".env", "../outside.txt", "data/secret.key", "node_modules/lib.js", "app/../../outside.txt", "/etc/passwd"):
        assert tools["read_file"].invoke({"path": bad}).startswith("REFUSED"), bad
    assert "B2_APP_KEY=" in tools["read_file"].invoke({"path": ".env.example"})
    assert "REALSECRET" not in tools["search_code"].invoke({"pattern": "REALSECRET"})
    assert ".env\n" not in tools["list_files"].invoke({"folder": "."}) + "\n"
    assert tools["read_file"].invoke({"path": "app/main.py", "start_line": 2, "end_line": 2}).startswith("    2  print")


# ---------- the tools: database ----------

def test_the_database_tool_reads_a_copy_and_can_only_select(library):
    original = library.read_bytes()
    mtime = library.stat().st_mtime
    ws = Workspace(REPO, library, log=lambda *_: None)
    q = {t.name: t for t in make_tools(ws, IssueSource())}["query_db_readonly"]
    assert "Naatu Naatu" in q.invoke({"sql": "SELECT title FROM songs"})
    assert "pbkdf2" not in q.invoke({"sql": "SELECT username, password_hash FROM users"})  # hashes read as NULL
    assert "None" in q.invoke({"sql": "SELECT password_hash FROM users"})
    for bad in ("DELETE FROM songs", "UPDATE songs SET title='x'", "DROP TABLE songs", "INSERT INTO songs VALUES (9,'a','b','c','d')",
                "SELECT 1; DELETE FROM songs", "ATTACH DATABASE 'x.db' AS x", "PRAGMA writable_schema = ON",
                "WITH x AS (SELECT 1) DELETE FROM songs", "SELECT load_extension('evil')"):
        assert q.invoke({"sql": bad}).startswith("REFUSED"), bad
    ws.cleanup()
    assert library.read_bytes() == original and library.stat().st_mtime == mtime  # the real file was never written


def test_no_local_library_is_a_clear_message(tmp_path):
    ws = Workspace(REPO, tmp_path / "missing.db", log=lambda *_: None)
    q = {t.name: t for t in make_tools(ws, IssueSource())}["query_db_readonly"]
    assert "no library database on this computer" in q.invoke({"sql": "SELECT 1"})


# ---------- the tools: tests ----------

def test_tests_run_without_cloud_keys_or_secrets(tmp_path, monkeypatch):
    backend = tmp_path / "tunespace-backend" / "tests"
    backend.mkdir(parents=True)
    (backend / "test_env.py").write_text(
        "import os\n"
        "def test_safe_environment():\n"
        "    assert os.environ['B2_KEY_ID'] == '' and os.environ['B2_APP_KEY'] == '' and os.environ['DB_SYNC'] == 'off'\n"
        "    assert 'doctor-tests-' in os.environ['TUNESPACE_DATA_DIR']\n"
        "    assert 'GEMINI_API_KEY' not in os.environ and 'TUNESPACE_PASSWORD' not in os.environ\n"
        "def test_other():\n    assert True\n", encoding="utf-8")
    monkeypatch.setenv("B2_KEY_ID", "REAL-KEY"); monkeypatch.setenv("GEMINI_API_KEY", "AIza-real")
    monkeypatch.setenv("TUNESPACE_PASSWORD", "real password")
    ws = Workspace(tmp_path, log=lambda *_: None)
    run = {t.name: t for t in make_tools(ws, IssueSource())}["run_tests"]
    out = run.invoke({"target": "backend"})
    assert out.startswith("exit code 0 (all passed)") and "2 passed" in out
    assert "1 passed" in run.invoke({"target": "backend", "test_file": "tests/test_env.py", "keyword": "safe_environment"})
    assert run.invoke({"target": "backend", "keyword": "x; rm -rf /"}).startswith("REFUSED")
    assert run.invoke({"target": "backend", "test_file": "../../etc/passwd"}).startswith("REFUSED")
    assert run.invoke({"target": "elsewhere"}).startswith("REFUSED")
