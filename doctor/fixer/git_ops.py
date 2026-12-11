"""Git for the fixer, with GitPython.

Every fix gets its own NEW branch (doctor/fix-<issue>-<time>) in a separate git WORKTREE: a second checkout of your
repo in doctor/data/worktrees/. Your own files (the folder you work in) are never touched, main is never changed,
and nothing is pushed. If the fix does not succeed, its branch is deleted again.
"""
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import git

AUTHOR = {"GIT_AUTHOR_NAME": "TuneSpace Doctor", "GIT_AUTHOR_EMAIL": "doctor@tunespace.local",
          "GIT_COMMITTER_NAME": "TuneSpace Doctor", "GIT_COMMITTER_EMAIL": "doctor@tunespace.local"}


class GitError(Exception):
    """Git is not in a state where a fix can be made. The message says why."""


class FixBranch:
    def __init__(self, repo_dir: Path, issue: str, data_dir: Path):
        try:
            self.repo = git.Repo(repo_dir)
        except (git.InvalidGitRepositoryError, git.NoSuchPathError):
            raise GitError(f"{repo_dir} is not a git repository.")
        if not self.repo.head.is_valid():
            raise GitError("The repository has no commits yet.")
        self.base = self.repo.head.commit.hexsha
        self.base_name = self.repo.active_branch.name if not self.repo.head.is_detached else self.base[:8]
        self.name = f"doctor/fix-{re.sub(r'[^a-z0-9]+', '-', issue.lower())}-{time.strftime('%Y%m%d-%H%M%S')}"
        self.path = Path(data_dir) / "worktrees" / self.name.replace("/", "-")
        self.wt: git.Repo | None = None
        self.commits: list[str] = []

    def uncommitted_note(self) -> str | None:
        """The fix starts from your last commit; uncommitted changes in your folder are not part of it."""
        if self.repo.is_dirty(untracked_files=False):
            return f"You have uncommitted changes; the fix starts from your last commit on {self.base_name} ({self.base[:8]})."
        return None

    def create(self) -> Path:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.repo.git.worktree("prune")  # forget worktrees whose folder was deleted by hand
        self.repo.git.worktree("add", "-b", self.name, str(self.path), self.base)
        self.wt = git.Repo(self.path)
        self._link_node_modules()
        return self.path

    def _link_node_modules(self):
        """Frontend tests need node_modules; link your existing one instead of installing it again (it is in .gitignore)."""
        src = self.repo.working_tree_dir and Path(self.repo.working_tree_dir) / "tunespace" / "node_modules"
        dst = self.path / "tunespace" / "node_modules"
        if not src or not src.is_dir() or dst.exists() or not dst.parent.is_dir():
            return
        try:
            if sys.platform == "win32":  # a "junction" works on Windows without administrator rights
                subprocess.run(["cmd", "/c", "mklink", "/J", str(dst), str(src)], check=True, capture_output=True)
            else:
                os.symlink(src, dst, target_is_directory=True)
        except (OSError, subprocess.CalledProcessError):
            pass  # frontend tests will say node_modules is missing; backend fixes still work

    def changes(self) -> tuple[list[tuple[str, str]], str]:
        """Everything changed in the worktree since the base commit: [(status, path)] and the full diff."""
        self.wt.git.add("-A")
        names = []
        for line in self.wt.git.diff("--cached", "--name-status", "-M", self.base).splitlines():
            parts = line.split("\t")
            if len(parts) >= 2:
                names.append((parts[0], parts[-1]))
        return names, self.wt.git.diff("--cached", "-M", self.base)

    def commit(self, paths: list[str], message: str) -> str:
        self.wt.git.reset()  # unstage everything, then stage exactly these paths
        self.wt.git.add("--", *paths)
        with self.wt.git.custom_environment(**AUTHOR):
            self.wt.git.commit("-m", message, "--no-verify")
        sha = self.wt.head.commit.hexsha
        self.commits.append(sha)
        return sha

    def _unlink_node_modules(self) -> bool:
        """Removes the node_modules LINK (never the real folder it points to). True when no link is left."""
        nm = self.path / "tunespace" / "node_modules"
        try:
            if nm.is_symlink():
                nm.unlink()
            elif getattr(os.path, "isjunction", lambda _: False)(nm):
                os.rmdir(nm)  # on a junction, rmdir removes only the link itself
        except OSError:
            pass
        return not (nm.is_symlink() or getattr(os.path, "isjunction", lambda _: False)(nm))

    def remove(self, keep_branch: bool) -> None:
        """Removes the worktree folder. The branch stays only if the fix succeeded."""
        if not self._unlink_node_modules():
            # Safety first: never delete a folder that still links to your real node_modules.
            print(f"  (left {self.path} in place: remove its tunespace/node_modules link by hand, then the folder)")
        else:
            try:
                self.repo.git.worktree("remove", "--force", str(self.path))
            except git.GitCommandError:
                shutil.rmtree(self.path, ignore_errors=True)
                self.repo.git.worktree("prune")
        if not keep_branch:
            try:
                self.repo.git.branch("-D", self.name)
            except git.GitCommandError:
                pass
