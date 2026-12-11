"""The deploy, step by step. Code decides every step; any doubt means: do not deploy, or roll back.

  1. check      the fix branch sits on top of what is live, and contains only the Doctor's commits
  2. approve    fixes that change dependencies or settings need your "yes"
  3. baseline   health checks, server issues and library counts BEFORE
  4. backup     a full copy of the live library, checked (no backup, no deploy)
  5. push       to main; Render rebuilds only the parts that changed
  6. live       wait until Render runs the new version (or roll back if it never does)
  7. watch      MONITOR_MINUTES of health checks, new crashes, the fixed issue, library counts
  8. decide     worse → push revert commits (rollback) and wait for them; fine → mark the issue resolved
  9. report     saved, and sent to you (Telegram or email)
"""
import time
from pathlib import Path

from . import notify
from .backup import BackupError, download_backup
from .live import wait_live
from .monitor import snapshot, watch
from .release import DeployError, Release

STATUS_TEXT = {
    "deployed": "Deployed and watched: TuneSpace is fine.",
    "rolled_back": "Deployed, but TuneSpace got worse, so it was rolled back automatically.",
    "not_deployed": "Not deployed.",
    "rollback_failed": "Deployed, got worse, and the automatic rollback FAILED: please look now.",
}


def deploy_branch(branch: str, cfg, api, http, store, issue: str | None = None, approved: bool = False,
                  log=print, sleep=None) -> dict:
    start = time.time()
    r = {"branch": branch, "issue": issue, "status": "not_deployed", "reasons": [], "notes": []}
    rel = Release(cfg.repo_dir, cfg.git_remote, cfg.git_branch, cfg.data_dir, log=log)
    try:
        log(f"1. Checking {branch}…")
        info = rel.check(branch)
        r.update(sha=info["sha"], base=info["base"], services=info["services"], files=info["files"])
        log(f"   {info['commits']} commit(s), changes: {', '.join(info['files'])}; Render will rebuild: {', '.join(info['services']) or 'nothing'}")
        fix = store.fix_for_branch(branch) or {}
        r["issue"] = issue = issue or fix.get("issue")
        if fix.get("status") == "fixed_needs_approval" and not approved:
            r["reasons"].append("this fix changes dependencies or settings and needs your approval")
            return _finish(r, cfg, store, start, log)
        log("2. Measuring TuneSpace before the deploy…")
        before = snapshot(cfg, http, api, store)
        r["counts_before"] = before["counts"]
        log("3. Backing up the live library…")
        r["backup"] = download_backup(api, cfg.data_dir / "backups", f"before-{branch.split('/')[-1]}")
        log(f"   saved {r['backup']['path']} ({r['backup']['bytes'] // 1024} KB, {r['backup']['counts']['songs']} songs, "
            f"{r['backup']['counts']['playlists']} playlists): integrity ok")
        log(f"4. Pushing {info['sha'][:8]} to {cfg.git_remote}/{cfg.git_branch}…")
        rel.push(info["sha"])
        log("5. Waiting for Render…")
        live, how = wait_live(cfg, http, info["sha"], info["services"], log=log, sleep=sleep)
        r["live"] = how
        if not live:
            r["reasons"].append(how)
        else:
            log(f"   {how}")
            log(f"6. Watching TuneSpace for {cfg.monitor_minutes:g} minutes…")
            fixed_id = int(issue[1:]) if issue and issue.upper().startswith("S") else None
            w = watch(cfg, http, api, store, before, fixed_id, log=log, sleep=sleep)
            r["counts_after"], r["watch_rounds"] = w["counts_after"], w["rounds"]
            r["reasons"] += w["reasons"]
        if r["reasons"]:
            log("7. It got worse: rolling back…")
            try:
                r["rollback_sha"] = rel.revert(info["base"], info["sha"], "; ".join(r["reasons"]))
                ok, how = wait_live(cfg, http, r["rollback_sha"], info["services"], log=log, sleep=sleep)
                r["status"] = "rolled_back"
                r["notes"].append(f"Rollback {r['rollback_sha'][:8]}: {how}")
            except DeployError as e:
                r["status"] = "rollback_failed"
                r["notes"].append(str(e))
        else:
            r["status"] = "deployed"
            if fixed_id is not None:
                try:
                    api.set_issue_status(fixed_id, "resolved")
                except Exception:
                    pass
            log("7. Deployed, and TuneSpace is fine.")
    except (DeployError, BackupError) as e:
        r["reasons"].append(str(e))
    r["notes"] += rel.notes
    return _finish(r, cfg, store, start, log)


def _finish(r: dict, cfg, store, start: float, log) -> dict:
    r["seconds"] = round(time.time() - start, 1)
    text = to_markdown(r)
    folder = cfg.data_dir / "reports"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"DEPLOY-{(r.get('issue') or 'fix')}-{time.strftime('%Y%m%d-%H%M%S')}.md"
    path.write_text(text, encoding="utf-8")
    store.save_deploy(r, str(path))
    r["report"], r["report_path"] = text, str(path)
    subject = {"deployed": f"Fixed and deployed: {r.get('issue') or r['branch']}",
               "rolled_back": f"Rolled back: {r.get('issue') or r['branch']}",
               "rollback_failed": f"ACTION NEEDED, rollback failed: {r.get('issue') or r['branch']}"}.get(
        r["status"], f"Not deployed: {r.get('issue') or r['branch']}")
    attach = [path] + ([Path(p) for p in [r.get("fix_report_path")] if p])
    problem = notify.send(cfg, subject, text, attach)
    r["email"] = problem or f"sent ({notify.where(cfg)})"
    log(f"   report: {r['email']}")
    return r


def to_markdown(r: dict) -> str:
    out = [f"# Deploy report: {r.get('issue') or ''} {r['branch']}", "",
           f"**Result: {r['status']}**: {STATUS_TEXT.get(r['status'], '')}", ""]
    if r.get("reasons"):
        out += ["## Why", *[f"- {x}" for x in r["reasons"]], ""]
    if r.get("sha"):
        out += ["## What was deployed", f"- Commit {r['sha'][:8]} on top of {r.get('base', '')[:8]}",
                f"- Files: {', '.join(r.get('files') or [])}", f"- Render rebuilt: {', '.join(r.get('services') or []) or 'nothing'}"]
        if r.get("live"):
            out.append(f"- Live: {r['live']}")
        out.append("")
    if r.get("backup"):
        b = r["backup"]
        out += ["## Your data", f"- Backup before the deploy: `{b['path']}` (integrity ok; {b['counts']['songs']} songs, "
                f"{b['counts']['playlists']} playlists, {b['counts']['favourites']} favourites)"]
    if r.get("counts_before"):
        out.append(f"- Live before: {r['counts_before']}")
    if r.get("counts_after"):
        out.append(f"- Live after:  {r['counts_after']}")
        out.append("- Song files are in Backblaze; a deploy never touches them.")
    out.append("")
    if r.get("notes"):
        out += ["## Notes", *[f"- {n}" for n in r["notes"]], ""]
    out.append(f"Time: {r.get('seconds')} s")
    return "\n".join(out) + "\n"


def heal(issue: str, cfg, llm, api, http, store, ask=None, log=print, sleep=None) -> dict:
    """The whole self-healing loop for one issue: fix on a branch (Phase 3), then deploy (Phase 4).
    ask(question) -> bool is used for fixes that need approval; None means: never deploy those without a person."""
    from ..agent.report import save
    from ..agent.tools import IssueSource
    from ..fixer.pipeline import run_fix
    from ..fixer.report import to_markdown as fix_markdown
    fix = run_fix(issue, llm, cfg, IssueSource(api=api, store=store), log=log)
    fix["issue"] = issue
    text = fix_markdown(fix, cfg.llm_provider, cfg.llm_model)
    path = save(text, cfg.data_dir, f"FIX-{issue}")
    store.save_fix(fix, f"{cfg.llm_provider}/{cfg.llm_model}", str(path))
    status = fix.get("status", "")
    if status == "fixed_ready" or (status == "fixed_needs_approval" and ask and ask(
            f"The fix for {issue} changes dependencies or settings. Deploy it now?")):
        r = deploy_branch(fix["branch"], cfg, api, http, store, issue=issue, approved=True, log=log, sleep=sleep)
        r["fix"] = fix
        return r
    subject = {"fixed_needs_approval": f"Approval needed: fix for {issue} is ready on {fix.get('branch')}",
               "propose_only": f"Your decision needed: {issue} touches data (suggestion only)"}.get(
        status, f"Could not fix {issue} automatically")
    body = text + (f"\nTo deploy it after reading: python -m doctor deploy {fix['branch']} --approve\n" if fix.get("branch") else "")
    problem = notify.send(cfg, subject, body, [path])
    log(f"   report: {problem or 'sent (' + notify.where(cfg) + ')'}")
    return {"status": "not_deployed", "fix": fix, "reasons": [subject], "email": problem}
