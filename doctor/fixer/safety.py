"""The patch safety scanner: the last word on whether a change may be committed. It reads the REAL git diff of
everything the agent changed (not what the model says it changed), so nothing can slip past it.

REJECTED (never committed, whatever the model says):
- deleting or renaming any file
- changing the database schema, backups, cloud storage or the Doctor itself
  (app/db.py, app/dbsync.py, app/storage.py, app/cleanup_cloud.py, app/monitoring.py, doctor/)
- secrets (.env files, keys), data folders, git settings
- changing or deleting an EXISTING test (a fix must make tests pass, not change them)
- added code with DROP / DELETE / TRUNCATE / ALTER / UPDATE / INSERT / RENAME, file deletion or Backblaze deletion
- a change bigger than MAX_CHANGED_LINES (too big to trust without a person)

ALLOWED, BUT ASK BEFORE DEPLOYING: dependency and settings files (requirements*.txt, package.json, vite.config.js,
app/config.py, .env.example). Everything else that passes: auto-fix.
"""
import re
from dataclasses import dataclass, field

from ..agent.policy import DATA_CODE, DATA_FILES
from ..agent.tools import is_secret

MAX_CHANGED_LINES = 150
PROTECTED = DATA_FILES + ("tunespace-backend/app/monitoring.py",)
PROTECTED_PREFIX = ("doctor/", ".github/", ".git/")
ASK = re.compile(r"(^|/)(requirements[^/]*\.txt|package(-lock)?\.json|vite\.config\.js|\.env\.example|"
                 r"\.env\.production\.example)$|^tunespace-backend/app/config\.py$")
NEW_TEST = re.compile(r"^(tunespace-backend/tests/test_doctor_[\w-]+\.py|tunespace/src/(?:[\w-]+/)*[\w-]+\.doctor\.test\.jsx?)$")
EXISTING_TEST = re.compile(r"(^|/)(tests/|test_[^/]*\.py$|[^/]*\.test\.jsx?$|conftest\.py$)")
# Things a NEW TEST must not do either (tests run on a throwaway library, but they must never reach real files or the cloud).
TEST_FORBIDDEN = [
    (re.compile(r"(\bos\.remove|\bos\.unlink|\bshutil\.rmtree|\.unlink\(|\.rmdir\()"), "deletes files"),
    (re.compile(r"\b(delete_object|delete_stored|prune_versions|boto3|backblaze)\b", re.I), "talks to Backblaze"),
    (re.compile(r"\b(requests\.|httpx\.(get|post|Client)|urllib\.request|onrender\.com)"), "uses the network"),
    (re.compile(r"tunespace\.db['\"]"), "names the real library file"),
]


@dataclass
class ScanResult:
    ok: bool
    level: str = "auto_fix"                 # auto_fix | ask_before_deploy (only meaningful when ok)
    reasons: list[str] = field(default_factory=list)     # why it was rejected
    notes: list[str] = field(default_factory=list)       # why it needs approval
    source_files: list[str] = field(default_factory=list)
    test_files: list[str] = field(default_factory=list)
    changed_lines: int = 0


def parse_diff(diff: str) -> dict[str, dict]:
    """{path: {"added": [...], "removed": [...]}} from a unified diff."""
    files, cur = {}, None
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            m = re.match(r"diff --git a/(\S+) b/(\S+)", line)
            cur = files.setdefault(m.group(2), {"added": [], "removed": []}) if m else None
        elif cur is None or line.startswith(("+++", "---", "@@", "index ", "new file", "deleted file", "similarity", "rename ")):
            continue
        elif line.startswith("+"):
            cur["added"].append(line[1:])
        elif line.startswith("-"):
            cur["removed"].append(line[1:])
    return files


def scan(name_status: list[tuple[str, str]], diff: str, allowed_tests: set[str] | None = None) -> ScanResult:
    """name_status: [(status letter, path)] from `git diff --name-status`; diff: the full unified diff."""
    res = ScanResult(ok=True)
    allowed_tests = allowed_tests or set()
    per_file = parse_diff(diff)
    for status, path in name_status:
        path = path.replace("\\", "/")
        name = path.rsplit("/", 1)[-1]
        change = per_file.get(path, {"added": [], "removed": []})
        if status.startswith("D"):
            res.reasons.append(f"deletes {path}")
            continue
        if status.startswith(("R", "C")):
            res.reasons.append(f"renames or copies {path}")
            continue
        if path in PROTECTED or path.startswith(PROTECTED_PREFIX):
            res.reasons.append(f"changes {path} (database schema, backups, cloud storage or the Doctor itself)")
            continue
        if is_secret(name) or "/data/" in f"/{path}" or name in (".gitignore", ".gitattributes"):
            res.reasons.append(f"changes {path} (secrets, data or git settings)")
            continue
        if NEW_TEST.match(path) and status.startswith("A"):
            if allowed_tests and path not in allowed_tests:
                res.reasons.append(f"adds an unexpected test file {path}")
            for rx, why in TEST_FORBIDDEN:
                if rx.search("\n".join(change["added"])):
                    res.reasons.append(f"the new test {path} {why}")
            res.test_files.append(path)
            continue
        if EXISTING_TEST.search(path):
            res.reasons.append(f"changes the existing test {path} (a fix must make tests pass, not change them)")
            continue
        # source code
        res.source_files.append(path)
        res.changed_lines += len(change["added"]) + len(change["removed"])
        added = "\n".join(change["added"])
        for rx, why in DATA_CODE:
            if rx.search(added):
                res.reasons.append(f"{path}: adds code that {why}")
        if re.search(r"\bRENAME\b", added, re.I):
            res.reasons.append(f"{path}: adds code that renames tables or columns")
        if ASK.search(path):
            res.notes.append(f"changes {path} (dependencies or settings)")
    if res.changed_lines > MAX_CHANGED_LINES:
        res.reasons.append(f"changes {res.changed_lines} lines of code (more than {MAX_CHANGED_LINES}: too big for an automatic fix)")
    if not res.source_files and not res.reasons:
        res.reasons.append("changes no code at all")
    res.ok = not res.reasons
    res.level = "ask_before_deploy" if res.notes else "auto_fix"
    return res
