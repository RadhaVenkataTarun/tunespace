"""Deploying = pushing the fix's commits to the branch Render deploys from (main). Rolling back = pushing REVERT
commits (new commits that undo the fix), so history is never rewritten and nothing is force-pushed.

Rules (checked in code):
- the fix must sit directly on top of what is live (origin/main); if main moved since the fix was made, stop
- only the Doctor's own commits may be pushed: your unpushed work is never deployed by accident
- never force-push; the push fails rather than overwrite anything
"""
import re
import shutil
import time
from pathlib import Path

import git

from ..fixer.git_ops import AUTHOR

DOCTOR_EMAIL = AUTHOR["GIT_AUTHOR_EMAIL"]


class DeployError(Exception):
    pass


class Release:
    def __init__(self, repo_dir: Path, remote: str, branch: str, data_dir: Path, log=print):
        try:
            self.repo = git.Repo(repo_dir)
        except (git.InvalidGitRepositoryError, git.NoSuchPathError):
            raise DeployError(f"{repo_dir} is not a git repository.")
        self.remote, self.branch, self.data_dir, self.log = remote, branch, Path(data_dir), log
        self.notes: list[str] = []

    def live_ref(self) -> str:
        return f"{self.remote}/{self.branch}"

    def fetch(self):
        try:
            self.repo.git.fetch(self.remote, self.branch)
        except git.GitCommandError as e:
            raise DeployError(f"could not reach {self.remote} (git fetch failed): {e.stderr.strip()[:300]}")

    def check(self, fix_branch: str) -> dict:
        """What would be deployed. Raises DeployError when it must not be."""
        self.fetch()
        try:
            fix = self.repo.commit(fix_branch)
        except (git.BadName, ValueError):
            raise DeployError(f"there is no branch {fix_branch}.")
        live = self.repo.commit(self.live_ref())
        if not self.repo.is_ancestor(live, fix):
            raise DeployError(f"{self.branch} has changed since this fix was made, so it cannot be added on top safely. "
                              f"Run the fix again on the current code.")
        commits = list(self.repo.iter_commits(f"{live.hexsha}..{fix.hexsha}"))
        if not commits:
            raise DeployError(f"{fix_branch} has nothing new compared with {self.live_ref()} (already deployed?).")
        foreign = [c for c in commits if c.author.email != DOCTOR_EMAIL]
        if foreign:
            raise DeployError("the branch contains commits that are not the Doctor's "
                              f"({', '.join(c.hexsha[:8] for c in foreign)}); only Doctor fixes are deployed automatically.")
        files = self.repo.git.diff("--name-only", live.hexsha, fix.hexsha).splitlines()
        services = sorted({"backend" if f.startswith("tunespace-backend/") else "frontend" for f in files
                           if f.startswith(("tunespace-backend/", "tunespace/"))})
        return {"sha": fix.hexsha, "base": live.hexsha, "commits": len(commits), "files": files, "services": services}

    def push(self, sha: str) -> None:
        try:
            self.repo.git.push(self.remote, f"{sha}:refs/heads/{self.branch}")  # no --force: refuses to overwrite
        except git.GitCommandError as e:
            raise DeployError(f"git push failed: {e.stderr.strip()[:400]}")
        self.update_local(sha)

    def update_local(self, sha: str) -> None:
        """Brings your local main up to date too (only by fast-forward; your own work is never overwritten)."""
        try:
            on_branch = not self.repo.head.is_detached and self.repo.active_branch.name == self.branch
            if on_branch:
                if self.repo.is_dirty(untracked_files=False):
                    self.notes.append(f"Your {self.branch} has uncommitted changes, so it was not updated: run `git pull` later.")
                    return
                self.repo.git.merge("--ff-only", sha)
            elif self.branch in [h.name for h in self.repo.heads]:
                self.repo.git.fetch(".", f"{sha}:{self.branch}")  # fast-forward a branch that is not checked out
        except git.GitCommandError:
            self.notes.append(f"Your local {self.branch} could not be fast-forwarded: run `git pull`.")

    def revert(self, base: str, sha: str, reason: str) -> str:
        """Pushes commits that undo base..sha on top of what is live now. Returns the new live commit."""
        self.fetch()
        path = self.data_dir / "worktrees" / f"rollback-{time.strftime('%Y%m%d-%H%M%S')}"
        path.parent.mkdir(parents=True, exist_ok=True)
        self.repo.git.worktree("prune")
        self.repo.git.worktree("add", "--detach", str(path), self.live_ref())
        try:
            wt = git.Repo(path)
            with wt.git.custom_environment(**AUTHOR):
                wt.git.revert("--no-edit", f"{base}..{sha}")
                msg = wt.head.commit.message
                wt.git.commit("--amend", "-m", f"{msg.strip()}\n\nRolled back by TuneSpace Doctor: {reason}"[:4000])
            new = wt.head.commit.hexsha
            try:
                wt.git.push(self.remote, f"HEAD:refs/heads/{self.branch}")
            except git.GitCommandError as e:
                raise DeployError(f"the rollback push failed: {e.stderr.strip()[:400]}")
        finally:
            try:
                self.repo.git.worktree("remove", "--force", str(path))
            except git.GitCommandError:
                shutil.rmtree(path, ignore_errors=True)
                self.repo.git.worktree("prune")
        self.update_local(new)
        return new


def changed_services(files: list[str]) -> list[str]:
    return sorted({"backend" if f.startswith("tunespace-backend/") else "frontend" for f in files
                   if re.match(r"tunespace(-backend)?/", f)})
