"""The fixer's tools: the read-only tools of Phase 2, plus two that change files, both limited in code.

  write_test_file   only while writing the reproduction test; only a NEW file named
                    tunespace-backend/tests/test_doctor_<name>.py or tunespace/src/<name>.doctor.test.jsx
  edit_file         only while fixing; replaces one exact piece of text in an existing source file;
                    never a test, never a protected file, never code that deletes data (checked at once)

All changes happen in the fix's own worktree (a separate checkout), never in your folder.
"""
import difflib
import functools
import inspect
import re

from langchain_core.tools import StructuredTool

from ..agent.policy import DATA_CODE
from ..agent.tools import Refused, Workspace, is_secret
from .safety import EXISTING_TEST, NEW_TEST, PROTECTED, PROTECTED_PREFIX, TEST_FORBIDDEN

MAX_FILE = 200_000


def _read(p):
    """Text with \n line ends, and the line end the file uses (kept when writing, so only real changes show in git)."""
    raw = p.read_bytes()
    nl = "\r\n" if b"\r\n" in raw else "\n"
    return raw.decode("utf-8").replace("\r\n", "\n"), nl


def _write(p, text: str, nl: str):
    p.write_bytes(text.replace("\n", nl).encode("utf-8"))


class FixWorkspace(Workspace):
    def __init__(self, root, db_path=None, log=print, python=None):
        super().__init__(root, db_path, log, python)
        self.stage = "test"            # "test": may write the reproduction test; "fix": may edit source code
        self.test_files: set[str] = set()
        self.edited: set[str] = set()

    def rel_of(self, path: str) -> str:
        return self.rel(self.resolve(path))

    def write_test_file(self, path: str, content: str) -> str:
        """Create the NEW test file that reproduces the bug (it must FAIL now). Backend:
        path='tunespace-backend/tests/test_doctor_<short_name>.py'. Frontend: path='tunespace/src/<name>.doctor.test.jsx'.
        Calling it again with the same path replaces your earlier version."""
        if self.stage != "test":
            raise Refused("The test is finished; now fix the source code with edit_file. Tests cannot be changed while fixing.")
        p = self.resolve(path)
        rel = self.rel(p)
        if not NEW_TEST.match(rel):
            raise Refused("A reproduction test must be a NEW file named tunespace-backend/tests/test_doctor_<name>.py "
                          "or tunespace/src/<name>.doctor.test.jsx.")
        if p.exists() and rel not in self.test_files:
            raise Refused(f"{rel} already exists; choose a new name.")
        for rx, why in TEST_FORBIDDEN:
            if rx.search(content):
                raise Refused(f"The test must not do this: it {why}. Tests run on a throwaway library only.")
        if len(content) > 20000:
            raise Refused("The test is too long; one or two short tests are enough.")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content if content.endswith("\n") else content + "\n", encoding="utf-8")
        self.test_files.add(rel)
        self._note(f"write_test_file {rel} ({content.count(chr(10)) + 1} lines)")
        return f"Wrote {rel}. Now run it with run_tests to check that it FAILS for the reason in the diagnosis."

    def edit_file(self, path: str, old_text: str, new_text: str) -> str:
        """Fix the code: replace old_text with new_text in an existing source file. old_text must appear EXACTLY ONCE
        in the file (copy it exactly, with its indentation; include a few lines around it if it is not unique).
        Make the smallest change that fixes the root cause."""
        if self.stage != "fix":
            raise Refused("First write the reproduction test with write_test_file; editing source comes after.")
        p = self.resolve(path)
        rel = self.rel(p)
        if not p.is_file():
            raise Refused(f"{rel} does not exist. Only existing files can be edited.")
        if rel in PROTECTED or rel.startswith(PROTECTED_PREFIX) or is_secret(p.name):
            raise Refused(f"{rel} is protected (database schema, backups, cloud storage, secrets or the Doctor). It cannot be changed by an automatic fix.")
        if EXISTING_TEST.search(rel):
            raise Refused(f"{rel} is a test. A fix must make the tests pass, not change them.")
        if p.stat().st_size > MAX_FILE:
            raise Refused(f"{rel} is too big to edit safely.")
        text, nl = _read(p)
        old_text, new_text = old_text.replace("\r\n", "\n"), new_text.replace("\r\n", "\n")
        if not old_text:
            raise Refused("old_text is empty.")
        n = text.count(old_text)
        if n != 1:
            raise Refused(f"old_text appears {n} times in {rel}; it must appear exactly once. "
                          + ("Read the file again and copy the text exactly." if n == 0 else "Include more lines around it."))
        added = "\n".join(l for l in new_text.splitlines() if l not in old_text.splitlines())
        for rx, why in DATA_CODE:
            if rx.search(added):
                raise Refused(f"This change adds code that {why}. Automatic fixes may never do that.")
        new = text.replace(old_text, new_text, 1)
        _write(p, new, nl)
        self.edited.add(rel)
        diff = "".join(difflib.unified_diff(text.splitlines(True), new.splitlines(True), f"a/{rel}", f"b/{rel}", n=1))
        self._note(f"edit_file {rel} (-{old_text.count(chr(10)) + 1} +{new_text.count(chr(10)) + 1} lines)")
        return f"Edited {rel}:\n{diff[:3000]}"


def make_fix_tools(ws: FixWorkspace, issues, stage: str) -> list:
    def safe(fn):
        @functools.wraps(fn)
        def run(*a, **k):
            try:
                return fn(*a, **k)
            except Refused as e:
                ws.log(f"     ⛔ refused: {e}")
                return f"REFUSED: {e}"
            except UnicodeDecodeError:
                return "REFUSED: this file is not UTF-8 text."
        return run
    read = [ws.list_files, ws.read_file, ws.search_code, ws.query_db_readonly, ws.run_tests, issues.get_issue_details]
    extra = [ws.write_test_file] if stage == "test" else [ws.edit_file]
    return [StructuredTool.from_function(func=safe(fn), name=fn.__name__, description=inspect.getdoc(fn)) for fn in read + extra]
