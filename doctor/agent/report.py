"""Turns a diagnosis into a readable report (shown in the terminal and saved in doctor/data/reports/)."""
import time
from pathlib import Path

LEVEL_TEXT = {
    "auto_fix": "Auto-fix allowed (Phase 3 may fix and deploy this by itself)",
    "ask_before_deploy": "Fix, but ask you before deploying",
    "propose_only": "Propose only: never applied automatically (touches data, schema or stored files)",
}


def to_markdown(result: dict, provider: str, model: str) -> str:
    d, m = result["diagnosis"], result["metrics"]
    lines = [
        f"# Diagnosis of {result['issue']}",
        "",
        f"**Summary:** {d.summary}",
        "",
        "## Root cause",
        d.root_cause,
        "",
        "## Evidence",
        *[f"- {e}" for e in d.evidence or ["(none given)"]],
        "",
        "## Suggested fix (not applied)",
        d.suggested_fix,
    ]
    if d.patch.strip():
        lines += ["", "```diff", d.patch.strip(), "```"]
    if d.reproduction_test.strip():
        lines += ["", "## Test that should fail now and pass after the fix", "", "```", d.reproduction_test.strip(), "```"]
    lines += [
        "",
        "## Decision",
        f"- Confidence: **{d.confidence}**",
        f"- Permission: **{result['permission']}**: {LEVEL_TEXT[result['permission']]}",
    ]
    if result["permission"] != result["model_permission"]:
        lines.append(f"  - The model said {result['model_permission']}; the safety rules in code raised it because: "
                     + "; ".join(result["permission_reasons"]))
    lines += [
        "",
        "## Metrics",
        f"- Model: {provider} / {model}",
        f"- Time: {m['seconds']} s, steps: {m['steps']}, tool calls: {m['tool_calls']}, model calls: {m['model_calls']}, tokens: {m['tokens'] or 'unknown'}"
        + (" (stopped at the step limit)" if m["hit_step_limit"] else ""),
    ]
    return "\n".join(lines) + "\n"


def save(text: str, data_dir: Path, issue: str) -> Path:
    folder = data_dir / "reports"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{issue}-{time.strftime('%Y%m%d-%H%M%S')}.md"
    path.write_text(text, encoding="utf-8")
    return path
