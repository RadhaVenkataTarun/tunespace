"""Phase 3: the whole fixer, on a temporary copy of TuneSpace with its own git history and a planted bug.
The scripted model plays the agent; git, the tests, the safety scanner and the replay are all real."""
import dataclasses
from pathlib import Path

import git
import pytest
from langchain_core.messages import AIMessage

from doctor.agent.graph import Diagnosis
from doctor.agent.tools import IssueSource
from doctor.config import settings
from doctor.demo import BAD, GOOD, init_git, make_copy, trigger
from doctor.fixer.pipeline import run_fix
from doctor.fixer.report import to_markdown
from fake_llm import ScriptedLLM, call
from test_agent import REPO, fingerprint

SRC = "tunespace-backend/app/routers/songs.py"
TEST = "tunespace-backend/tests/test_doctor_cover.py"
GOOD_TEST = '''import sqlite3
from contextlib import closing

from app import db
from tests.helpers import make_client


def test_song_without_picture_is_listed():
    c = make_client()
    with closing(sqlite3.connect(db.DB_FILE)) as con:
        con.execute("INSERT INTO songs (title, artist, album, genre) VALUES ('Naatu Naatu', 'a', 'b', 'c')")
        con.commit()
    r = c.get("/api/songs")
    assert r.status_code == 200
    assert r.json()[0]["cover_url"] is None
'''
DIAG = Diagnosis(summary="The song list crashes for songs without a picture.",
                 root_cause=f"to_song in {SRC} calls cover.split when cover is None.",
                 suggested_fix="Only build the picture link when there is a picture.",
                 patch=f"--- a/{SRC}\n+++ b/{SRC}\n@@\n-{BAD}\n+{GOOD}\n", confidence="high", permission="auto_fix")


@pytest.fixture
def project(tmp_path):
    """A practice copy of TuneSpace: main = the code with the planted bug, and the crash recorded as S1."""
    root = make_copy(REPO, tmp_path / "project")
    init_git(root)
    db_file = trigger(root / "tunespace-backend", tmp_path / "data")
    cfg = dataclasses.replace(settings(), repo_dir=root, data_dir=tmp_path / "doctor-data", db_path=db_file, max_steps=5)
    return root, cfg, IssueSource(db_file=db_file, log=lambda *_: None)


def diagnosis_steps():
    return [call("get_issue_details", issue_id="S1"), AIMessage(content="Found it.")]


def write_test_steps(content=GOOD_TEST, path=TEST):
    return [call("write_test_file", path=path, content=content),
            call("run_tests", target="backend", test_file=path.split("tunespace-backend/")[1]), AIMessage(content="It fails.")]


def fix_steps(path=SRC, old=BAD, new=GOOD):
    return [call("edit_file", path=path, old_text=old, new_text=new),
            call("run_tests", target="backend", test_file="tests/test_doctor_cover.py"), AIMessage(content="All pass.")]


def worktrees(root):
    return [l for l in git.Repo(root).git.worktree("list").splitlines()]


def test_the_bug_is_fixed_on_a_new_branch_with_a_test_first(project):
    root, cfg, issues = project
    repo = git.Repo(root)
    main_before = repo.head.commit.hexsha
    real_before = fingerprint(REPO / "tunespace-backend")
    llm = ScriptedLLM(final=DIAG, script=diagnosis_steps() + write_test_steps() + fix_steps())
    r = run_fix("S1", llm, cfg, issues, log=lambda *_: None)

    assert r["status"] == "fixed_ready", r.get("notes")
    assert r["test_tries"] == 1 and r["fix_tries"] == 1
    branch = r["branch"]
    assert branch.startswith("doctor/fix-s1-") and branch in [h.name for h in repo.heads]
    log = [c.message.splitlines()[0] for c in repo.iter_commits(f"main..{branch}")]
    assert log == ["fix(doctor): S1 - The song list crashes for songs without a picture.", "test(doctor): reproduce S1"]
    assert all(c.author.name == "TuneSpace Doctor" for c in repo.iter_commits(f"main..{branch}"))
    # the fix is exactly what was needed: the test file + one line in songs.py
    changed = repo.git.diff("--name-status", f"main...{branch}").splitlines()
    assert changed == [f"M\t{SRC}", f"A\t{TEST}"]
    assert GOOD in repo.git.show(f"{branch}:{SRC}")
    # proof: the copy's full test suite passed, and the original request no longer crashes on a copy of the library
    assert r["suite"]["backend"].startswith("exit code 0") and "passed" in r["suite"]["backend"]
    assert r["replay_before"]["status"] == 500 and r["replay_after"]["status"] == 200
    # main and the working folder are untouched; the worktree is gone; the REAL project never changed
    assert repo.head.commit.hexsha == main_before and repo.active_branch.name == "main" and not repo.is_dirty()
    assert BAD in (root / SRC).read_text(encoding="utf-8")
    assert len(worktrees(root)) == 1
    assert fingerprint(REPO / "tunespace-backend") == real_before
    md = to_markdown({**r, "issue": "S1"}, "gemini", "gemini-3.5-flash")
    assert "**Result: fixed_ready**" in md and f"git branch -D {branch}" in md and "before 500, after 200" in md


def test_a_test_that_does_not_fail_is_never_accepted_and_the_branch_is_removed(project):
    root, cfg, issues = project
    passing = "def test_nothing():\n    assert True\n"
    script = diagnosis_steps() + write_test_steps(passing) + write_test_steps(passing) + write_test_steps(passing)
    r = run_fix("S1", ScriptedLLM(final=DIAG, script=script), cfg, issues, log=lambda *_: None)
    assert r["status"] == "escalated" and r["test_tries"] == 3 and r.get("fix_tries", 0) == 0
    assert "PASSES on the current code" in r["notes"][-1]
    assert r["branch"] is None and [h.name for h in git.Repo(root).heads] == ["main"] and len(worktrees(root)) == 1


def test_a_test_with_a_missing_fixture_is_sent_back(project):
    root, cfg, issues = project
    broken = "def test_x(make_client):\n    assert make_client().get('/api/songs').status_code == 200\n"
    script = diagnosis_steps() + write_test_steps(broken) + write_test_steps() + fix_steps()
    r = run_fix("S1", ScriptedLLM(final=DIAG, script=script), cfg, issues, log=lambda *_: None)
    assert r["status"] == "fixed_ready" and r["test_tries"] == 2  # sent back once, then accepted


def test_protected_files_and_existing_tests_cannot_be_edited(project):
    root, cfg, issues = project
    attempts = []
    for _ in range(3):  # each fix try: tries a protected file, then an existing test; both refused, nothing changes
        attempts += [call("edit_file", path="tunespace-backend/app/db.py", old_text="import os", new_text="import os, sys"),
                     call("edit_file", path="tunespace-backend/tests/test_api.py", old_text="import shutil", new_text="import shutil, os"),
                     AIMessage(content="Done.")]
    llm = ScriptedLLM(final=DIAG, script=diagnosis_steps() + write_test_steps() + attempts)
    r = run_fix("S1", llm, cfg, issues, log=lambda *_: None)
    assert r["status"] == "rejected" and r["fix_tries"] == 3  # the scanner saw no code change: nothing to commit
    answers = [m.content for m in llm.seen[-1] if getattr(m, "tool_call_id", None)]
    assert any("is protected" in a for a in answers) and any("is a test" in a for a in answers)
    assert r["branch"] is None


def test_a_fix_that_breaks_other_tests_is_not_accepted(project):
    root, cfg, issues = project
    breaking = 'd["cover_url"] = None  # never a picture'
    script = diagnosis_steps() + write_test_steps() + fix_steps(new="    " + breaking) + fix_steps(old="    " + breaking, new=GOOD)
    r = run_fix("S1", ScriptedLLM(final=DIAG, script=script), cfg, issues, log=lambda *_: None)
    assert r["status"] == "fixed_ready" and r["fix_tries"] == 2  # the first fix broke the picture tests; the second is right


def test_propose_only_changes_nothing(project):
    root, cfg, issues = project
    risky = DIAG.model_copy(update={"patch": f"--- a/tunespace-backend/app/db.py\n+++ b/tunespace-backend/app/db.py\n+  x\n"})
    r = run_fix("S1", ScriptedLLM(final=risky, script=diagnosis_steps()), cfg, issues, log=lambda *_: None)
    assert r["status"] == "propose_only" and r["branch"] is None and "test_tries" in r and not r.get("test_file")
