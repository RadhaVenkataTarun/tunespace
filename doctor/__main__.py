"""TuneSpace Doctor command line. Run from the tunespace-phase1 folder:

  python -m doctor health --once    check everything once and print the result
  python -m doctor health           keep checking every CHECK_EVERY_MINUTES (Ctrl+C stops)
  python -m doctor issues           all open problems: server crashes, app errors and failed health checks
  python -m doctor issues --all     also the resolved and ignored ones
  python -m doctor issue 7          one server / app issue with its latest events and traceback
  python -m doctor diagnose S3      the AI agent explains issue S3 (or H2) and suggests a fix (changes nothing)
  python -m doctor demo             practice: plant a bug in a temporary COPY of the code and let the agent find it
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


if __name__ == "__main__":
    sys.exit(main())
