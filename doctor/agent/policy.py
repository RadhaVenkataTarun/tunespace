"""Which of the three permission levels a suggested fix needs. Decided by CODE from what the patch touches, so the
model can never talk its way into a lower level: the final level is the stricter of the model's and this one.

  auto_fix           crashes, logic bugs, missing error handling, wrong config values
  ask_before_deploy  dependencies, versions, environment / build settings
  propose_only       anything that touches the database schema, existing data or stored song files
"""
import re

LEVELS = ["auto_fix", "ask_before_deploy", "propose_only"]

# Files where the schema, backups and the song storage live. Any change to them is propose-only.
DATA_FILES = ("tunespace-backend/app/db.py", "tunespace-backend/app/dbsync.py", "tunespace-backend/app/storage.py",
              "tunespace-backend/app/cleanup_cloud.py")
ASK_FILES = re.compile(r"(requirements[^/]*\.txt|package(-lock)?\.json|\.env[^/]*|vite\.config\.js|render\.ya?ml|"
                       r"Dockerfile|Procfile|app/config\.py)$")
# Added code that could remove or change stored data.
DATA_CODE = [
    (re.compile(r"\b(DROP|DELETE|TRUNCATE|ALTER|UPDATE|INSERT|REPLACE)\b", re.I), "SQL that changes or removes data/schema"),
    (re.compile(r"(\bos\.remove|\bos\.unlink|\bshutil\.rmtree|\bshutil\.move|\.unlink\(|\.rmdir\(|\bos\.rename|\.rename\()"), "deletes or moves files"),
    (re.compile(r"\b(delete_object|delete_stored|prune_versions|release_cover|delete_objects)\b"), "deletes files in Backblaze"),
    (re.compile(r"\b(executescript|SCHEMA)\b"), "changes the database schema"),
]


def files_in(patch: str) -> list[str]:
    names = re.findall(r"^\+\+\+ (?:b/)?(\S+)", patch or "", re.M) + re.findall(r"^--- (?:a/)?(\S+)", patch or "", re.M)
    return sorted({n for n in names if n != "/dev/null"})


def classify(patch: str) -> tuple[str, list[str]]:
    """The level the patch needs, and why."""
    reasons, level = [], "auto_fix"
    def raise_to(lv, why):
        nonlocal level
        reasons.append(why)
        if LEVELS.index(lv) > LEVELS.index(level):
            level = lv
    for f in files_in(patch):
        if any(f.endswith(d) or d.endswith(f) for d in DATA_FILES):
            raise_to("propose_only", f"changes {f} (database schema, backups or song storage)")
        elif ASK_FILES.search(f):
            raise_to("ask_before_deploy", f"changes {f} (dependencies or settings)")
    added = "\n".join(l[1:] for l in (patch or "").splitlines() if l.startswith("+") and not l.startswith("+++"))
    for rx, why in DATA_CODE:
        if rx.search(added):
            raise_to("propose_only", f"adds code that {why}")
    return level, reasons


def stricter(a: str, b: str) -> str:
    return a if LEVELS.index(a) >= LEVELS.index(b) else b
