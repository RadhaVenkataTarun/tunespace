"""The fixer as a LangGraph state machine.

  diagnose ──(propose-only?)──────────────────────────────────────────────┐
      │                                                                    │
  write_test ⇄ (test must FAIL for the right reason; at most 3 tries) ─────┤ escalate
      │                                                                    │
  fix ⇄ verify (safety scan, test passes, all tests pass, replay; ≤ 3 tries)┤
      │                                                                    │
  commit (two commits on the new branch: the test, then the fix) ─────────→ finish

Code, not the model, decides every arrow: whether the test really fails, whether the fix is safe, whether all
tests pass. Nothing is merged, pushed or deployed here (that is Phase 4).
"""
import re
import time
from typing import TypedDict

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langgraph.graph import END, START, StateGraph

from ..agent.graph import _usage, diagnose, run_tool_loop
from ..agent.tools import make_tools, venv_python
from . import prompts
from .edit_tools import FixWorkspace, make_fix_tools
from .git_ops import FixBranch
from .replay import replay, replayable
from .safety import scan

STATUS_TEXT = {
    "fixed_ready": "Fixed on a new branch. All checks passed; Phase 4 may deploy it.",
    "fixed_needs_approval": "Fixed on a new branch, but it changes dependencies or settings: you must approve before it is deployed.",
    "propose_only": "Not changed: the fix would touch the database, existing data or stored files. Read the suggestion and decide yourself.",
    "escalated": "Not fixed automatically after the allowed attempts. Over to you (see the notes).",
    "rejected": "Not fixed: every attempt was refused by the safety rules.",
}


class FixState(TypedDict, total=False):
    issue: str
    issue_data: dict
    diag: dict
    status: str
    test_tries: int
    fix_tries: int
    feedback: str
    test_file: str
    test_output: str
    replay_before: dict
    replay_after: dict
    scan: object
    suite: dict
    notes: list
    usage: dict


def _tail(text: str, n: int = 2500) -> str:
    return text if len(text) <= n else "…" + text[-n:]


def _add_usage(state: FixState, messages, steps: int) -> dict:
    u = dict(state.get("usage") or {"model_calls": 0, "tokens": 0, "tool_calls": 0, "steps": 0})
    got = _usage(messages)
    u["model_calls"] += got["model_calls"]
    u["tokens"] += got["tokens"]
    u["tool_calls"] += sum(len(m.tool_calls) for m in messages if isinstance(m, AIMessage))
    u["steps"] += steps
    return u


def target_of(path: str) -> tuple[str, str, str]:
    """('backend' | 'frontend', its folder, the path inside that folder)."""
    if path.startswith("tunespace-backend/"):
        return "backend", "tunespace-backend", path[len("tunespace-backend/"):]
    return "frontend", "tunespace", path[len("tunespace/"):]


def repro_verdict(output: str, target: str) -> str | None:
    """None when the test FAILED for a real reason; otherwise what is wrong with the test."""
    if output.startswith("REFUSED"):
        return output
    if output.startswith("exit code 0"):
        return "The test PASSES on the current code, so it does not reproduce the bug. Make it check exactly what goes wrong."
    if target == "backend":
        if re.search(r"\b\d+ errors?\b", output) or "fixture '" in output or "ERROR collecting" in output:
            return "The test could not run (an error, not a failure): fix imports, names or fixtures. Output:\n" + _tail(output, 1500)
        if not re.search(r"\b\d+ failed\b", output):
            return "No test failed or ran. Output:\n" + _tail(output, 1500)
    else:
        if re.search(r"(Failed to load|Cannot find module|Transform failed|SyntaxError|failed to resolve import)", output) or \
                re.search(r"No test (files|suite) found", output, re.I):
            return "The test file could not run (an error, not a failure). Output:\n" + _tail(output, 1500)
        if not re.search(r"Tests\s+\d+ failed", output):
            return "No test failed. Output:\n" + _tail(output, 1500)
    return None


def build_fixer(llm, cfg, ws: FixWorkspace, issues, branch: FixBranch, max_attempts: int = 3, stage_steps: int = 20, log=print):
    def node_diagnose(state: FixState):
        log("1. Diagnosing (read-only)…")
        res = diagnose(state["issue"], llm, make_tools(ws, issues), cfg.max_steps)
        u = dict(state.get("usage") or {"model_calls": 0, "tokens": 0, "tool_calls": 0, "steps": 0})
        for k in ("model_calls", "tokens", "tool_calls", "steps"):
            u[k] += res["metrics"][k] or 0
        log(f"   → {res['diagnosis'].summary}  [permission: {res['permission']}]")
        return {"diag": res, "usage": u, "test_tries": 0, "fix_tries": 0, "notes": []}

    def after_diagnose(state: FixState):
        return "finish" if state["diag"]["permission"] == "propose_only" else "write_test"

    def node_write_test(state: FixState):
        tries = state.get("test_tries", 0) + 1
        log(f"2. Writing a test that reproduces the bug (try {tries} of {max_attempts})…")
        ws.stage = "test"
        d = state["diag"]["diagnosis"]
        target = "frontend" if any(p.startswith("tunespace/") for p in re.findall(r"(tunespace[\w/.-]*)", d.root_cause + d.patch)) \
            and not any(p.startswith("tunespace-backend/") for p in re.findall(r"(tunespace[\w/.-]*)", d.patch)) else "backend"
        task = prompts.TEST_TASK.format(issue=state["issue"], summary=d.summary, root_cause=d.root_cause, suggested_fix=d.suggested_fix,
                                        test_idea=d.reproduction_test or "(none)", target=target,
                                        folder="tunespace-backend" if target == "backend" else "tunespace",
                                        feedback=f"\nPREVIOUS TRY WAS NOT ACCEPTED: {state['feedback']}" if state.get("feedback") else "")
        msgs, steps = run_tool_loop(llm, make_fix_tools(ws, issues, "test"), [SystemMessage(prompts.SYSTEM), HumanMessage(task)], stage_steps)
        out = {"test_tries": tries, "usage": _add_usage(state, msgs, steps)}
        if not ws.test_files:
            return {**out, "feedback": "You did not write a test file with write_test_file."}
        test_file = sorted(ws.test_files)[-1]
        tgt, _, inner = target_of(test_file)
        result = ws.run_tests(tgt, test_file=inner)  # code checks it, whatever the model said
        verdict = repro_verdict(result, tgt)
        if verdict:
            log(f"   ✗ not accepted: {verdict.splitlines()[0]}")
            return {**out, "feedback": verdict, "test_file": ""}
        log(f"   ✓ {test_file} fails on the current code, as it should")
        out.update(test_file=test_file, test_output=_tail(result), feedback="")
        req = replayable(state.get("issue_data") or {})
        if req:
            out["replay_before"] = replay(ws, req, cfg.db_path if not getattr(issues, "db_file", None) else issues.db_file)
        return out

    def after_write_test(state: FixState):
        if state.get("test_file"):
            return "fix"
        return "finish" if state["test_tries"] >= max_attempts else "write_test"

    def node_fix(state: FixState):
        tries = state.get("fix_tries", 0) + 1
        log(f"3. Fixing the code (try {tries} of {max_attempts})…")
        ws.stage = "fix"
        d = state["diag"]["diagnosis"]
        tgt, _, _ = target_of(state["test_file"])
        task = prompts.FIX_TASK.format(issue=state["issue"], root_cause=d.root_cause, suggested_fix=d.suggested_fix,
                                       test_file=state["test_file"], test_output=state["test_output"], target=tgt,
                                       feedback=f"\nYOUR LAST TRY WAS NOT ACCEPTED: {state['feedback']}" if state.get("feedback") else "")
        msgs, steps = run_tool_loop(llm, make_fix_tools(ws, issues, "fix"), [SystemMessage(prompts.SYSTEM), HumanMessage(task)], stage_steps)
        return {"fix_tries": tries, "usage": _add_usage(state, msgs, steps)}

    def node_verify(state: FixState):
        log("4. Verifying (safety scan, tests, replay)…")
        names, diff = branch.changes()
        result = scan(names, diff, allowed_tests={state["test_file"]})
        if not result.ok:
            # Undo the source changes (the test stays), so the next try starts clean.
            src = [p for _, p in names if p != state["test_file"]]
            branch.wt.git.reset()
            for p in src:
                try:
                    branch.wt.git.checkout(branch.base, "--", p)  # back to how it was
                except Exception:
                    pass  # not in the base commit: left for the scanner to refuse again
            ws.edited.clear()
            why = "; ".join(result.reasons)
            log(f"   ✗ refused by the safety scanner: {why}")
            return {"scan": result, "feedback": f"The safety scanner refused the change: {why}. Your source changes were undone."}
        tgt, _, inner = target_of(state["test_file"])
        repro = ws.run_tests(tgt, test_file=inner)
        if not repro.startswith("exit code 0"):
            log("   ✗ the reproduction test still fails")
            return {"scan": result, "feedback": "Your reproduction test still fails:\n" + _tail(repro, 2000)}
        suite = {"backend": ws.run_tests("backend")}
        if any(p.startswith("tunespace/") for p in result.source_files + result.test_files):
            suite["frontend"] = ws.run_tests("frontend")
        broken = [k for k, v in suite.items() if not v.startswith("exit code 0")]
        if broken:
            log(f"   ✗ other tests now fail ({', '.join(broken)})")
            return {"scan": result, "suite": suite, "feedback": "The fix breaks other tests:\n" + "\n".join(_tail(suite[k], 2000) for k in broken)}
        out = {"scan": result, "suite": suite, "feedback": ""}
        req = replayable(state.get("issue_data") or {})
        if req:
            after = replay(ws, req, cfg.db_path if not getattr(issues, "db_file", None) else issues.db_file)
            out["replay_after"] = after
            if after.get("status") == 500:
                log("   ✗ the original request still crashes")
                return {**out, "feedback": f"Replaying the original request {req['path']} still gives 500: {after.get('body', '')}"}
        log("   ✓ safe, the test passes, all tests pass" + (", the original request no longer crashes" if req else ""))
        return out

    def after_verify(state: FixState):
        if not state.get("feedback"):
            return "commit"
        return "finish" if state["fix_tries"] >= max_attempts else "fix"

    def node_commit(state: FixState):
        d = state["diag"]["diagnosis"]
        result = state["scan"]
        branch.commit([state["test_file"]], f"test(doctor): reproduce {state['issue']}\n\n{d.summary}")
        body = (f"{d.summary}\n\nRoot cause: {d.root_cause}\n\nVerified by TuneSpace Doctor: reproduction test "
                f"{state['test_file']} failed before and passes now; all {', '.join(state['suite'])} tests pass; "
                f"safety scan passed ({result.level}).")
        branch.commit(result.source_files, f"fix(doctor): {state['issue']} - {d.summary[:60]}\n\n{body}")
        status = "fixed_needs_approval" if result.level == "ask_before_deploy" or state["diag"]["permission"] == "ask_before_deploy" else "fixed_ready"
        log(f"5. Committed on branch {branch.name}")
        return {"status": status}

    def node_finish(state: FixState):
        if state.get("status"):
            return {}
        if state.get("diag", {}).get("permission") == "propose_only":
            return {"status": "propose_only"}
        rejected = state.get("scan") is not None and not state["scan"].ok
        return {"status": "rejected" if rejected else "escalated",
                "notes": (state.get("notes") or []) + [f"Last problem: {state.get('feedback', '')[:1500]}"]}

    g = StateGraph(FixState)
    for name, fn in [("diagnose", node_diagnose), ("write_test", node_write_test), ("fix", node_fix),
                     ("verify", node_verify), ("commit", node_commit), ("finish", node_finish)]:
        g.add_node(name, fn)
    g.add_edge(START, "diagnose")
    g.add_conditional_edges("diagnose", after_diagnose, {"finish": "finish", "write_test": "write_test"})
    g.add_conditional_edges("write_test", after_write_test, {"fix": "fix", "finish": "finish", "write_test": "write_test"})
    g.add_edge("fix", "verify")
    g.add_conditional_edges("verify", after_verify, {"commit": "commit", "finish": "finish", "fix": "fix"})
    g.add_edge("commit", "finish")
    g.add_edge("finish", END)
    return g.compile()


def run_fix(issue: str, llm, cfg, issues, repo_dir=None, max_attempts: int = 3, log=print) -> dict:
    """Diagnoses and fixes one issue on a new branch. Always cleans up its worktree; keeps the branch only on success."""
    start = time.time()
    branch = FixBranch(repo_dir or cfg.repo_dir, issue, cfg.data_dir)
    note = branch.uncommitted_note()
    if note:
        log(f"Note: {note}")
    root = branch.create()
    log(f"Working on branch {branch.name} in a separate folder (your files are not touched).")
    ws = FixWorkspace(root, getattr(issues, "db_file", None) or cfg.db_path, log=log, python=venv_python(cfg.repo_dir))
    state, diff = {}, ""
    try:
        issue_data = issues.load(issue)
        graph = build_fixer(llm, cfg, ws, issues, branch, max_attempts, log=log)
        state = graph.invoke({"issue": issue, "issue_data": issue_data}, {"recursion_limit": 60})
        if state.get("status", "").startswith("fixed"):
            diff = branch.wt.git.diff(branch.base, "HEAD")
    finally:
        ws.cleanup()
        kept = state.get("status", "").startswith("fixed")
        branch.remove(keep_branch=kept)
    return {**state, "branch": branch.name if kept else None, "base": branch.base, "base_name": branch.base_name,
            "diff": diff, "commits": branch.commits, "seconds": round(time.time() - start, 1), "uncommitted_note": note}
