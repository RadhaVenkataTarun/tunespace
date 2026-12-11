"""The fix report: what broke, the root cause, what was changed, the proof, and what to do next."""
from .pipeline import STATUS_TEXT


def to_markdown(r: dict, provider: str, model: str) -> str:
    d = r.get("diag", {}).get("diagnosis")
    u = r.get("usage") or {}
    status = r.get("status", "escalated")
    out = [f"# Fix report for {r.get('issue')}", "", f"**Result: {status}**: {STATUS_TEXT.get(status, '')}", ""]
    if r.get("branch"):
        out += [f"**Branch:** `{r['branch']}` (from {r.get('base_name')} at {r.get('base', '')[:8]}); nothing was merged, pushed or deployed.", ""]
    if d:
        out += ["## What broke", d.summary, "", "## Root cause", d.root_cause, ""]
    if r.get("diff"):
        out += ["## The change (test + fix)", "", "```diff", r["diff"].strip(), "```", ""]
    elif d and d.patch.strip():
        out += ["## Suggested change (NOT applied)", "", "```diff", d.patch.strip(), "```", ""]
    out += ["## Proof"]
    if r.get("test_file"):
        out.append(f"- Reproduction test `{r['test_file']}`: failed before the fix" + (", passes after it" if status.startswith("fixed") else ""))
    for name, res in (r.get("suite") or {}).items():
        out.append(f"- All {name} tests: " + res.splitlines()[0])
    if r.get("replay_before") or r.get("replay_after"):
        b, a = r.get("replay_before") or {}, r.get("replay_after") or {}
        out.append(f"- Replay of the original request on {b.get('library') or a.get('library')}: "
                   f"before {b.get('status', b.get('error', '?'))}, after {a.get('status', a.get('error', 'not run'))}")
    sc = r.get("scan")
    if sc is not None:
        out.append("- Safety scan: " + ("passed" + (f" (needs your approval: {'; '.join(sc.notes)})" if sc.notes else "") if sc.ok
                                        else "REFUSED: " + "; ".join(sc.reasons)))
    if r.get("notes"):
        out += ["", "## Notes", *[f"- {n}" for n in r["notes"]]]
    if r.get("uncommitted_note"):
        out += [f"- {r['uncommitted_note']}"]
    out += ["", "## Metrics",
            f"- Model: {provider} / {model}",
            f"- Time: {r.get('seconds')} s; test tries: {r.get('test_tries', 0)}, fix tries: {r.get('fix_tries', 0)}; "
            f"model calls: {u.get('model_calls', 0)}, tool calls: {u.get('tool_calls', 0)}, tokens: {u.get('tokens', 0) or 'unknown'}"]
    if r.get("branch"):
        out += ["", "## Next steps (you decide)", "```",
                f"git log --oneline {r.get('base_name')}..{r['branch']}     # the two commits",
                f"git diff {r.get('base_name')}...{r['branch']}           # every changed line",
                f"git branch -D {r['branch']}                              # throw the fix away",
                "```", "Deploying it automatically (with backup, monitoring and rollback) comes in Phase 4."]
    return "\n".join(out) + "\n"
