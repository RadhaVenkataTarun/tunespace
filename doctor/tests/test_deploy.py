"""Phase 4: backup, deploy, watch, roll back, email. The real TuneSpace backend runs in memory; git is real (a bare
repository plays GitHub); a small fake plays Render (it 'starts' whatever commit is pushed)."""
import dataclasses
import os
import shutil
import sqlite3
from pathlib import Path

import git
import pytest
from fastapi.testclient import TestClient

from app import db
from app.main import app
from app.routers import auth as auth_router
from app.routers import songs as songs_router
from doctor.api_client import TuneSpaceAPI
from doctor.config import settings
from doctor.deploy import emailer, flow, live, release
from doctor.deploy.watcher import one_round, pick_issue
from doctor.fixer.git_ops import AUTHOR
from doctor.store import Store

USER, PASSWORD = "owner", "correct horse"
ME = {"GIT_AUTHOR_NAME": "Tarun", "GIT_AUTHOR_EMAIL": "t@example.com", "GIT_COMMITTER_NAME": "Tarun", "GIT_COMMITTER_EMAIL": "t@example.com"}


class FakeSMTP:
    sent = []
    def __init__(self, host, port, timeout=None): self.host = host
    def __enter__(self): return self
    def __exit__(self, *a): pass
    def starttls(self): pass
    def login(self, u, p): pass
    def send_message(self, m): FakeSMTP.sent.append(m)


def commit(repo, path, text, msg, who):
    f = Path(repo.working_tree_dir) / path
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(text, encoding="utf-8")
    repo.git.add(path)
    with repo.git.custom_environment(**who):
        repo.git.commit("-m", msg)
    return repo.head.commit.hexsha


@pytest.fixture
def world(tmp_path, monkeypatch):
    # the server: the real TuneSpace backend, a fresh library with 2 songs, 1 playlist, 1 favourite
    shutil.rmtree(db.DATA_DIR, ignore_errors=True)
    db.init_db()
    auth_router.FAILS.clear()
    http = TestClient(app)
    token = http.post("/api/auth/setup", json={"username": USER, "password": PASSWORD}).json()["token"]
    h = {"Authorization": f"Bearer {token}"}
    for t in ("Naatu Naatu", "Kesariya"):
        http.post("/api/songs", json={"title": t}, headers=h)
    http.post("/api/playlists", json={"name": "Road trip"}, headers=h)
    http.put("/api/favourites/1", headers=h)
    # git: "GitHub" (bare) and your clone, with main pushed
    origin = git.Repo.init(tmp_path / "github.git", bare=True, initial_branch="main")
    repo = git.Repo.init(tmp_path / "project", initial_branch="main")
    repo.create_remote("origin", str(tmp_path / "github.git"))
    base = commit(repo, "tunespace-backend/app/routers/songs.py", "v1\n", "TuneSpace", ME)
    repo.git.push("origin", "main")
    repo.git.branch("--set-upstream-to=origin/main", "main")
    # a Doctor fix branch on top of main
    repo.git.checkout("-b", "doctor/fix-s1-test")
    commit(repo, "tunespace-backend/tests/test_doctor_s1.py", "def test(): pass\n", "test(doctor): reproduce S1", AUTHOR)
    fix = commit(repo, "tunespace-backend/app/routers/songs.py", "v2\n", "fix(doctor): S1", AUTHOR)
    repo.git.checkout("main")
    # "Render": runs whatever is pushed (the version shows in /api/version); `on_deploy` simulates what the new code does
    monkeypatch.setenv("RENDER_GIT_COMMIT", base)
    render = {"on_deploy": None, "on_rollback": None, "start": True}
    real_push, real_revert = release.Release.push, release.Release.revert
    def push(self, sha):
        real_push(self, sha)
        if render["start"]:
            os.environ["RENDER_GIT_COMMIT"] = sha
            if render["on_deploy"]:
                render["on_deploy"]()
    def revert(self, base_, sha, reason):
        new = real_revert(self, base_, sha, reason)
        os.environ["RENDER_GIT_COMMIT"] = new
        if render["on_rollback"]:
            render["on_rollback"]()
        return new
    monkeypatch.setattr(release.Release, "push", push)
    monkeypatch.setattr(release.Release, "revert", revert)
    FakeSMTP.sent = []
    monkeypatch.setattr(emailer.smtplib, "SMTP", FakeSMTP)
    cfg = dataclasses.replace(settings(), api="http://testserver", app="", username=USER, password=PASSWORD,
                              repo_dir=tmp_path / "project", data_dir=tmp_path / "doctor-data", monitor_minutes=3,
                              monitor_every_seconds=60, deploy_wait_minutes=1, smtp_host="smtp.example.com",
                              smtp_user="me@example.com", smtp_password="app-password", email_to="me@example.com",
                              notify_via="email", telegram_token="", telegram_chat_id="")  # this file checks reports by email
    store = Store(cfg.data_dir / "doctor.db")
    yield {"cfg": cfg, "http": http, "api": TuneSpaceAPI(cfg, http), "store": store, "repo": repo, "origin": origin,
           "base": base, "fix": fix, "render": render, "headers": h}
    store.close()
    os.environ.pop("RENDER_GIT_COMMIT", None)


def deploy(w, **kw):
    return flow.deploy_branch("doctor/fix-s1-test", w["cfg"], w["api"], w["http"], w["store"], log=lambda *_: None,
                              sleep=lambda s: None, **kw)


def crash_once(w):
    """A real recorded server crash (issue S1), seen before the deploy."""
    real = songs_router.to_song
    songs_router.to_song = lambda r: 1 / 0
    w["http"].get("/api/songs", headers=w["headers"])
    songs_router.to_song = real




@pytest.fixture
def w(world):
    return world


def test_good_fix_is_backed_up_deployed_watched_and_reported(w):
    crash_once(w)
    r = deploy(w, issue="S1")
    assert r["status"] == "deployed", r["reasons"]
    assert w["origin"].commit("main").hexsha == w["fix"]                    # live on "GitHub"
    assert w["repo"].head.commit.hexsha == w["fix"] and not w["repo"].is_dirty()  # your local main fast-forwarded
    b = r["backup"]
    assert Path(b["path"]).is_file() and b["counts"]["songs"] == 2 and b["counts"]["playlists"] == 1 and b["counts"]["favourites"] == 1
    con = sqlite3.connect(b["path"]); assert con.execute("SELECT COUNT(*) FROM songs").fetchone()[0] == 2; con.close()
    assert r["counts_before"] == r["counts_after"] == {"songs": 2, "playlists": 1, "favourites": 1, "cloud_bytes": 0}
    assert r["watch_rounds"] == 3
    assert w["api"].issue(1)["status"] == "resolved"                        # the fixed issue is closed
    [mail] = FakeSMTP.sent
    assert mail["Subject"] == "[TuneSpace Doctor] Fixed and deployed: S1" and "Result: deployed" in mail.get_body().get_content()
    assert "app-password" not in mail.as_string()
    assert w["store"].deploys()[0]["status"] == "deployed"


def test_a_fix_that_makes_things_worse_is_rolled_back(w):
    real = songs_router.to_song
    def bad_code():  # the deployed version crashes on the song list
        songs_router.to_song = lambda r: 1 / 0
    def old_code():
        songs_router.to_song = real
    w["render"].update(on_deploy=bad_code, on_rollback=old_code)
    try:
        r = deploy(w, issue="S1")
    finally:
        songs_router.to_song = real
    assert r["status"] == "rolled_back"
    assert any("library" in x for x in r["reasons"])
    live_main = w["origin"].commit("main")
    assert live_main.hexsha == r["rollback_sha"] and "Rolled back by TuneSpace Doctor" in live_main.message
    assert w["origin"].git.diff(w["base"], "main") == ""                    # the code is exactly as before the fix
    assert w["origin"].git.rev_list("--count", "main") == "5"                # history kept: base, test, fix, 2 reverts
    assert FakeSMTP.sent[0]["Subject"] == "[TuneSpace Doctor] Rolled back: S1"


def test_lost_data_after_a_deploy_means_rollback(w):
    w["render"]["on_deploy"] = lambda: w["http"].delete("/api/favourites/1", headers=w["headers"])
    r = deploy(w, issue="S1")
    assert r["status"] == "rolled_back" and any("favourites: 1 before, 0 after" in x for x in r["reasons"])


def test_render_never_starting_the_new_version_means_rollback(w, monkeypatch):
    w["render"]["start"] = False
    t = {"now": 0.0}
    monkeypatch.setattr(live.time, "monotonic", lambda: t["now"])
    def sleep(s):
        t["now"] += s
    r = flow.deploy_branch("doctor/fix-s1-test", w["cfg"], w["api"], w["http"], w["store"], log=lambda *_: None, sleep=sleep)
    assert r["status"] == "rolled_back" and "did not start" in r["reasons"][0]


def test_nothing_is_deployed_when_main_moved_or_the_branch_has_foreign_commits(w):
    other = git.Repo.clone_from(w["origin"].working_dir if hasattr(w["origin"], "working_dir") else w["origin"].git_dir, Path(w["cfg"].repo_dir).parent / "other")
    commit(other, "README.md", "hi\n", "someone else's change", ME)
    other.git.push("origin", "main")
    r = deploy(w)
    assert r["status"] == "not_deployed" and "has changed since this fix was made" in r["reasons"][0]
    assert w["origin"].commit("main").hexsha == other.head.commit.hexsha  # untouched


def test_foreign_commits_are_never_pushed(w):
    w["repo"].git.checkout("doctor/fix-s1-test")
    commit(w["repo"], "notes.txt", "my unfinished work\n", "wip", ME)
    w["repo"].git.checkout("main")
    r = deploy(w)
    assert r["status"] == "not_deployed" and "not the Doctor's" in r["reasons"][0]
    assert w["origin"].commit("main").hexsha == w["base"]


def test_no_backup_means_no_deploy(w, monkeypatch):
    monkeypatch.setattr(w["api"], "download", lambda *a, **k: b"<html>not a database</html>")
    r = deploy(w)
    assert r["status"] == "not_deployed" and "not a database" in r["reasons"][0]
    assert w["origin"].commit("main").hexsha == w["base"]


def test_dependency_changes_wait_for_approval(w):
    w["store"].save_fix({"issue": "S1", "status": "fixed_needs_approval", "branch": "doctor/fix-s1-test"}, "m", "r.md")
    r = deploy(w)
    assert r["status"] == "not_deployed" and "approval" in r["reasons"][0]
    assert w["origin"].commit("main").hexsha == w["base"]
    assert deploy(w, approved=True)["status"] == "deployed"


def test_email_without_settings_is_explained_not_fatal(w):
    cfg = dataclasses.replace(w["cfg"], smtp_host="")
    assert "not set up" in emailer.send(cfg, "x", "y")


def test_watch_alerts_once_and_picks_only_repeated_serious_crashes(w, monkeypatch):
    real = songs_router.to_song
    songs_router.to_song = lambda r: 1 / 0
    try:
        out1 = one_round(w["cfg"], w["http"], w["api"], w["store"], log=lambda *_: None)
        out2 = one_round(w["cfg"], w["http"], w["api"], w["store"], log=lambda *_: None)
    finally:
        songs_router.to_song = real
    assert "library" in out1["bad"] and out1["alerted"] and out2["alerted"] == []  # one email, not one per round
    assert "TuneSpace problem" in FakeSMTP.sent[0]["Subject"]
    assert pick_issue(w["api"], w["store"], w["cfg"]) == "S1"                      # the crash, seen several times
    w["store"].save_fix({"issue": "S1", "status": "escalated"}, "m", "r")
    assert pick_issue(w["api"], w["store"], w["cfg"]) is None                      # tried today: not again


def test_deploy_reports_go_to_telegram(w, monkeypatch):
    from doctor.deploy import telegram
    calls = []
    monkeypatch.setattr(telegram, "_call", lambda cfg, method, http=None, **kw: calls.append((method, kw)) or {"ok": True})
    w["cfg"] = dataclasses.replace(w["cfg"], notify_via="telegram", telegram_token="1:T", telegram_chat_id="42")
    r = deploy(w, issue="S1")
    assert r["status"] == "deployed" and r["email"] == "sent (Telegram)"
    assert calls[0][0] == "sendMessage" and "Fixed and deployed: S1" in calls[0][1]["json"]["text"]
    assert calls[1][0] == "sendDocument" and FakeSMTP.sent == []  # Telegram only, no email
