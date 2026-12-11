"""TuneSpace Doctor command line. Run from the tunespace-phase1 folder:

  python -m doctor health --once    check everything once and print the result
  python -m doctor health           keep checking every CHECK_EVERY_MINUTES (Ctrl+C stops)
  python -m doctor issues           all open problems: server crashes, app errors and failed health checks
  python -m doctor issues --all     also the resolved and ignored ones
  python -m doctor issue 7          one server / app issue with its latest events and traceback
  python -m doctor diagnose S3      the AI agent explains issue S3 (or H2) and suggests a fix (changes nothing)
  python -m doctor demo             practice: plant a bug in a temporary COPY of the code and let the agent find it
  python -m doctor fix S3           diagnose + fix S3 on a NEW git branch (test first; nothing is merged or deployed)
  python -m doctor fix --demo       practice: the whole fix, on a temporary copy of the project with a planted bug
  python -m doctor fixes            the fixes tried so far
  python -m doctor deploy BRANCH    back up, deploy a fix branch, watch 10 min, roll back if worse, email a report
  python -m doctor heal S3          fix S3 and deploy it (asks you first if it changes dependencies or settings)
  python -m doctor deploys          the deploys so far
  python -m doctor notify-test      send a test report (Telegram or email)
  python -m doctor telegram-setup   find your Telegram chat id (after you sent your bot a message)
  python -m doctor watch            health checks every few minutes, emails when TuneSpace breaks, and with
                                    AUTO_HEAL=on fixes and deploys new crashes by itself
"""
import argparse
import json
import sys
import time

from .api_client import TuneSpaceAPI
from .config import settings
from .health.runner import run_forever, run_once
from .store import Store

ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}


def all_issues(status: str = "open") -> tuple[list[dict], str | None]:
    """Server and app issues (from the TuneSpace server) plus health-check issues (from this computer), worst first."""
    cfg = settings()
    out, note = [], None
    try:
        for i in TuneSpaceAPI(cfg).issues(status):
            out.append({**i, "id": f"S{i['id']}"})
    except Exception as e:
        note = f"Could not read issues from the server ({type(e).__name__}); showing health-check issues only."
    store = Store(cfg.data_dir / "doctor.db")
    try:
        for i in store.issues(status):
            out.append({**i, "id": f"H{i['id']}", "source": "health", "route": i["check_name"]})
    finally:
        store.close()
    out.sort(key=lambda i: (ORDER.get(i["severity"], 9), -i["last_seen"]))
    return out, note


def ago(t: float) -> str:
    s = time.time() - t
    return f"{s / 60:.0f} min ago" if s < 3600 else f"{s / 3600:.1f} h ago" if s < 86400 else f"{s / 86400:.0f} days ago"


def print_issues(status: str) -> None:
    issues, note = all_issues(status)
    if note:
        print(note)
    if not issues:
        print("No problems found. 🎵" if status == "open" else "No issues.")
        return
    print(f"{'ID':<6}{'SEVERITY':<10}{'SOURCE':<8}{'COUNT':>6}  {'LAST SEEN':<14}{'STATUS':<9}TITLE")
    for i in issues:
        print(f"{i['id']:<6}{i['severity']:<10}{i['source']:<8}{i['count']:>6}  {ago(i['last_seen']):<14}{i['status']:<9}{i['title']}")


def main(argv=None) -> int:
    # Windows terminals may not use UTF-8: never crash on a character such as 🔧 or a song title in Telugu.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    p = argparse.ArgumentParser(prog="python -m doctor", description="TuneSpace Doctor")
    sub = p.add_subparsers(dest="cmd", required=True)
    h = sub.add_parser("health", help="run the health checks")
    h.add_argument("--once", action="store_true", help="check once and stop")
    i = sub.add_parser("issues", help="list problems")
    i.add_argument("--all", action="store_true", help="include resolved and ignored issues")
    one = sub.add_parser("issue", help="show one server / app issue (the number after S)")
    one.add_argument("issue_id", type=int)
    dg = sub.add_parser("diagnose", help="the AI agent explains an issue and suggests a fix (changes nothing)")
    dg.add_argument("issue_ref", help="for example S3 (server / app issue) or H2 (health-check issue)")
    sub.add_parser("demo", help="plant a bug in a temporary copy of the code and let the agent find it (safe)")
    fx = sub.add_parser("fix", help="diagnose and fix an issue on a new git branch (nothing is merged or deployed)")
    fx.add_argument("issue_ref", nargs="?", help="for example S3 or H2")
    fx.add_argument("--demo", action="store_true", help="practice on a temporary copy of the project with a planted bug")
    sub.add_parser("fixes", help="list the fixes tried so far")
    dp = sub.add_parser("deploy", help="back up, deploy a fix branch, watch it, roll back if worse, email a report")
    dp.add_argument("branch")
    dp.add_argument("--approve", action="store_true", help="you have read the fix and approve it (needed for dependency or settings changes)")
    hl = sub.add_parser("heal", help="fix an issue and deploy the fix")
    hl.add_argument("issue_ref")
    sub.add_parser("deploys", help="list the deploys so far")
    sub.add_parser("notify-test", help="send a test report (Telegram or email)")
    sub.add_parser("email-test", help=argparse.SUPPRESS)
    sub.add_parser("telegram-setup", help="find your Telegram chat id (send your bot a message first)")
    sub.add_parser("watch", help="keep checking; email when TuneSpace breaks; AUTO_HEAL=on fixes crashes by itself")
    a = p.parse_args(argv)
    if a.cmd == "health":
        if a.once:
            results = run_once()
            return 1 if any(r.problem and not r.ok for r in results) else 0
        run_forever()
    elif a.cmd == "issues":
        print_issues("all" if a.all else "open")
    elif a.cmd == "issue":
        print(json.dumps(TuneSpaceAPI(settings()).issue(a.issue_id), indent=2, ensure_ascii=False))
    elif a.cmd == "diagnose":
        return run_diagnosis(a.issue_ref)
    elif a.cmd == "demo":
        return run_demo_command()
    elif a.cmd == "fix":
        if not a.demo and not a.issue_ref:
            print("Say which issue to fix, for example: python -m doctor fix S3   (or practice: python -m doctor fix --demo)")
            return 2
        return run_fix_command(None if a.demo else a.issue_ref)
    elif a.cmd == "deploy":
        return run_deploy_command(a.branch, a.approve)
    elif a.cmd == "heal":
        return run_heal_command(a.issue_ref)
    elif a.cmd == "deploys":
        store = Store(settings().data_dir / "doctor.db")
        rows = store.deploys()
        store.close()
        if not rows:
            print("No deploys yet.")
        for d in rows:
            print(f"{ago(d['at']):<14}{(d['issue'] or '-'):<6}{d['status']:<16}{d['branch']}  {d['reasons'] or ''}"[:200])
    elif a.cmd in ("notify-test", "email-test"):
        from .deploy import notify
        cfg = settings()
        problem = notify.send(cfg, "Test message", "If you can read this, TuneSpace Doctor can send you its reports.")
        print(problem or f"Sent ({notify.where(cfg)}). Check it now.")
        return 1 if problem else 0
    elif a.cmd == "telegram-setup":
        from .deploy import telegram
        cfg = settings()
        if not cfg.telegram_token:
            print("First put your bot's token in doctor/.env: TELEGRAM_BOT_TOKEN=... (from @BotFather)")
            return 2
        try:
            chats = telegram.find_chat_ids(cfg)
        except Exception as e:
            print(telegram._hide(f"Telegram did not answer: {type(e).__name__}: {e}. Is the token right?", cfg))
            return 1
        if not chats:
            print("No messages yet. Open your bot in Telegram, press Start (or send 'hi'), then run this again.")
            return 1
        for chat_id, name in chats:
            print(f"Chat with {name}: TELEGRAM_CHAT_ID={chat_id}")
        print("Copy that line into doctor/.env, then run: python -m doctor notify-test")
    elif a.cmd == "watch":
        from .deploy.watcher import run_watch
        run_watch()
    elif a.cmd == "fixes":
        store = Store(settings().data_dir / "doctor.db")
        rows = store.fixes()
        store.close()
        if not rows:
            print("No fixes tried yet.")
        for f in rows:
            print(f"{ago(f['at']):<14}{f['issue']:<6}{f['status']:<22}{f['branch'] or '-'}")
    return 0


def run_diagnosis(ref: str) -> int:
    from .agent.graph import diagnose
    from .agent.llm import LLMSetupError, make_llm
    from .agent.report import save, to_markdown
    from .agent.tools import IssueSource, Workspace, make_tools
    cfg = settings()
    try:
        llm = make_llm(cfg)
    except LLMSetupError as e:
        print(f"Cannot start the AI model: {e}")
        return 2
    store = Store(cfg.data_dir / "doctor.db")
    ws = Workspace(cfg.repo_dir, cfg.db_path)
    try:
        issues = IssueSource(api=TuneSpaceAPI(cfg), store=store)
        issues.load(ref)  # fails early, with a clear message, if the issue does not exist
        print(f"Diagnosing {ref.upper()} with {cfg.llm_provider} / {cfg.llm_model} (read-only: nothing will be changed)...")
        result = diagnose(ref.upper(), llm, make_tools(ws, issues), cfg.max_steps)
        text = to_markdown(result, cfg.llm_provider, cfg.llm_model)
        print("\n" + text)
        print(f"Saved: {save(text, cfg.data_dir, ref.upper())}")
        return 0
    except Exception as e:
        print(f"The diagnosis stopped: {type(e).__name__}: {e}")
        return 1
    finally:
        ws.cleanup()
        store.close()



def run_demo_command() -> int:
    from .agent.llm import LLMSetupError, make_llm
    from .agent.report import save, to_markdown
    from .demo import run_demo
    cfg = settings()
    try:
        llm = make_llm(cfg)
    except LLMSetupError as e:
        print(f"Cannot start the AI model: {e}")
        return 2
    print(f"TuneSpace Doctor demo with {cfg.llm_provider} / {cfg.llm_model}. Your real files and library are not touched.\n")
    try:
        result = run_demo(cfg, llm)
    except Exception as e:
        print(f"The demo stopped: {type(e).__name__}: {e}")
        return 1
    text = to_markdown(result, cfg.llm_provider, cfg.llm_model)
    print("\n" + text)
    g = result["grade"]
    print("Did the agent find the planted bug?")
    for k, v in g.items():
        print(f"  {'yes' if v else 'no ':<4} {k.replace('_', ' ')}")
    print(f"Saved: {save(text, cfg.data_dir, 'DEMO')}")
    return 0


def run_fix_command(ref: str | None) -> int:
    """ref None = the practice run on a temporary copy with a planted bug."""
    import dataclasses
    import shutil
    import tempfile
    from pathlib import Path
    from .agent.llm import LLMSetupError, make_llm
    from .agent.report import save
    from .agent.tools import IssueSource
    from .fixer.git_ops import GitError
    from .fixer.pipeline import run_fix
    from .fixer.report import to_markdown
    cfg = settings()
    try:
        llm = make_llm(cfg)
    except LLMSetupError as e:
        print(f"Cannot start the AI model: {e}")
        return 2
    store = Store(cfg.data_dir / "doctor.db")
    tmp = None
    try:
        if ref is None:
            from .demo import make_copy, trigger, init_git
            tmp = Path(tempfile.mkdtemp(prefix="doctor-fix-demo-"))
            root = make_copy(cfg.repo_dir, tmp / "project")
            init_git(root)
            db_file = trigger(root / "tunespace-backend", tmp / "data")
            print("Practice run: a temporary copy of the project, with its own git history and a planted bug")
            print("(the song list crashes for songs without a picture). Your real project is not touched.\n")
            issues = IssueSource(db_file=db_file)
            run_cfg = dataclasses.replace(cfg, repo_dir=root, data_dir=tmp / "doctor-data", db_path=db_file)
            ref = "S1"
        else:
            issues = IssueSource(api=TuneSpaceAPI(cfg), store=store)
            issues.load(ref)
            run_cfg = cfg
            print(f"Fixing {ref.upper()} with {cfg.llm_provider} / {cfg.llm_model}. This can take several minutes on a free plan.\n")
        result = run_fix(ref.upper(), llm, run_cfg, issues)
        result["issue"] = ref.upper()
        text = to_markdown(result, cfg.llm_provider, cfg.llm_model)
        print("\n" + text)
        path = save(text, cfg.data_dir, f"FIX-{'DEMO' if tmp else ref.upper()}")
        store.save_fix({**result, "branch": None if tmp else result.get("branch")}, f"{cfg.llm_provider}/{cfg.llm_model}", str(path))
        print(f"Saved: {path}")
        if tmp:
            print("(Practice run: the branch was made in the temporary copy and is deleted with it.)")
        return 0 if result.get("status", "").startswith("fixed") else 1
    except GitError as e:
        print(f"Cannot fix: {e}")
        return 1
    except Exception as e:
        print(f"The fix stopped: {type(e).__name__}: {e}")
        return 1
    finally:
        store.close()
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)


def _yes(question: str) -> bool:
    try:
        return input(f"{question} Type yes to continue: ").strip().lower() in ("yes", "y")
    except EOFError:
        return False


def run_deploy_command(branch: str, approve: bool) -> int:
    import httpx
    from .deploy.flow import deploy_branch
    cfg = settings()
    store = Store(cfg.data_dir / "doctor.db")
    fix = store.fix_for_branch(branch) or {}
    if fix.get("status") == "fixed_needs_approval" and not approve:
        approve = _yes(f"{branch} changes dependencies or settings (see its report: {fix.get('report')}).")
    if not _yes(f"Deploy {branch} to {cfg.git_remote}/{cfg.git_branch} (Render will rebuild TuneSpace)?"):
        print("Not deployed.")
        return 1
    http = httpx.Client(timeout=httpx.Timeout(70.0, connect=20.0))
    try:
        r = deploy_branch(branch, cfg, TuneSpaceAPI(cfg, http), http, store, approved=approve)
        print("\n" + r["report"])
        return 0 if r["status"] == "deployed" else 1
    finally:
        http.close()
        store.close()


def run_heal_command(ref: str) -> int:
    import httpx
    from .agent.llm import LLMSetupError, make_llm
    from .deploy.flow import heal
    cfg = settings()
    try:
        llm = make_llm(cfg)
    except LLMSetupError as e:
        print(f"Cannot start the AI model: {e}")
        return 2
    store = Store(cfg.data_dir / "doctor.db")
    http = httpx.Client(timeout=httpx.Timeout(70.0, connect=20.0))
    try:
        api = TuneSpaceAPI(cfg, http)
        print(f"Healing {ref.upper()}: fix on a new branch, then back up, deploy, watch and report.\n")
        r = heal(ref.upper(), cfg, llm, api, http, store, ask=_yes)
        print("\n" + (r.get("report") or "\n".join(r.get("reasons") or [])))
        return 0 if r["status"] == "deployed" else 1
    except Exception as e:
        print(f"Healing stopped: {type(e).__name__}: {e}")
        return 1
    finally:
        http.close()
        store.close()


if __name__ == "__main__":
    sys.exit(main())
