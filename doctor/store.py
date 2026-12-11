"""The Doctor's own small database (doctor/data/doctor.db, on this computer only).

It keeps every health-check result, and groups failures into issues the same way the TuneSpace server does:
the same check failing the same way is one issue with a count. When the check passes again, the issue is
marked resolved automatically; if it fails again later, it opens again.
"""
import sqlite3
import time
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS health_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at REAL NOT NULL, run_id TEXT NOT NULL, check_name TEXT NOT NULL,
  ok INTEGER NOT NULL, status INTEGER, ms INTEGER, problem TEXT, message TEXT
);
CREATE INDEX IF NOT EXISTS health_checks_at ON health_checks (at);
CREATE TABLE IF NOT EXISTS health_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  signature TEXT NOT NULL UNIQUE, check_name TEXT NOT NULL, problem TEXT NOT NULL,
  severity TEXT NOT NULL, title TEXT NOT NULL, last_message TEXT,
  status TEXT NOT NULL DEFAULT 'open', count INTEGER NOT NULL DEFAULT 0,
  first_seen REAL NOT NULL, last_seen REAL NOT NULL
);
"""
KEEP_DAYS = 30
FIX_SCHEMA = """
CREATE TABLE IF NOT EXISTS fixes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at REAL NOT NULL, issue TEXT NOT NULL, status TEXT NOT NULL, branch TEXT, base TEXT,
  test_tries INTEGER, fix_tries INTEGER, seconds REAL, model_calls INTEGER, tokens INTEGER, model TEXT, report TEXT
);
CREATE TABLE IF NOT EXISTS deploys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at REAL NOT NULL, issue TEXT, branch TEXT NOT NULL, status TEXT NOT NULL, sha TEXT, rollback_sha TEXT,
  backup TEXT, reasons TEXT, seconds REAL, report TEXT
);
CREATE TABLE IF NOT EXISTS alerts (key TEXT PRIMARY KEY, at REAL NOT NULL);
"""


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        # check_same_thread=False: the agent's tools run in a helper thread (one at a time, never together)
        self.con = sqlite3.connect(path, check_same_thread=False)
        self.con.row_factory = sqlite3.Row
        self.con.executescript(SCHEMA + FIX_SCHEMA)

    def close(self):
        self.con.close()

    def save(self, run_id: str, result) -> None:
        """Stores one check result and updates its issue."""
        now = time.time()
        self.con.execute(
            "INSERT INTO health_checks (at, run_id, check_name, ok, status, ms, problem, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (now, run_id, result.name, int(result.ok), result.status, result.ms, result.problem, result.message),
        )
        if result.problem:
            sig = f"health:{result.name}:{result.problem}"
            row = self.con.execute("SELECT id FROM health_issues WHERE signature = ?", (sig,)).fetchone()
            if row is None:
                self.con.execute(
                    "INSERT INTO health_issues (signature, check_name, problem, severity, title, last_message, count, first_seen, last_seen)"
                    " VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)",
                    (sig, result.name, result.problem, result.severity, result.title, result.message, now, now),
                )
            else:
                self.con.execute(
                    "UPDATE health_issues SET count = count + 1, last_seen = ?, last_message = ?, severity = ?,"
                    " status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END WHERE id = ?",
                    (now, result.message, result.severity, row["id"]),
                )
        # A check that works now closes its other open problems (a "slow" or "nearly full" warning stays open
        # while it is still true). A skipped check (for example: no songs to try) proves nothing, so it closes nothing.
        if result.ok and not result.skipped:
            self.con.execute(
                "UPDATE health_issues SET status = 'resolved' WHERE check_name = ? AND status = 'open' AND problem != ?",
                (result.name, result.problem or ""),
            )
        self.con.execute("DELETE FROM health_checks WHERE at < ?", (now - KEEP_DAYS * 86400,))
        self.con.commit()

    def save_fix(self, r: dict, model: str, report_path: str) -> None:
        u = r.get("usage") or {}
        self.con.execute(
            "INSERT INTO fixes (at, issue, status, branch, base, test_tries, fix_tries, seconds, model_calls, tokens, model, report)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (time.time(), r.get("issue"), r.get("status"), r.get("branch"), r.get("base"), r.get("test_tries"), r.get("fix_tries"),
             r.get("seconds"), u.get("model_calls"), u.get("tokens"), model, report_path))
        self.con.commit()

    def save_deploy(self, r: dict, report_path: str) -> None:
        self.con.execute(
            "INSERT INTO deploys (at, issue, branch, status, sha, rollback_sha, backup, reasons, seconds, report)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (time.time(), r.get("issue"), r["branch"], r["status"], r.get("sha"), r.get("rollback_sha"),
             (r.get("backup") or {}).get("path"), "; ".join(r.get("reasons") or []), r.get("seconds"), report_path))
        self.con.commit()

    def deploys(self) -> list[dict]:
        return [dict(r) for r in self.con.execute("SELECT * FROM deploys ORDER BY id DESC LIMIT 50")]

    def fix_for_branch(self, branch: str) -> dict | None:
        row = self.con.execute("SELECT * FROM fixes WHERE branch = ? ORDER BY id DESC LIMIT 1", (branch,)).fetchone()
        return dict(row) if row else None

    def heals_since(self, since: float) -> int:
        return self.con.execute("SELECT COUNT(*) FROM fixes WHERE at >= ?", (since,)).fetchone()[0]

    def tried_since(self, issue: str, since: float) -> bool:
        return self.con.execute("SELECT 1 FROM fixes WHERE issue = ? AND at >= ?", (issue, since)).fetchone() is not None

    def should_alert(self, key: str, every_hours: float = 6) -> bool:
        """True (and remembered) unless this alert was already sent in the last few hours."""
        row = self.con.execute("SELECT at FROM alerts WHERE key = ?", (key,)).fetchone()
        if row and time.time() - row[0] < every_hours * 3600:
            return False
        self.con.execute("INSERT OR REPLACE INTO alerts (key, at) VALUES (?, ?)", (key, time.time()))
        self.con.commit()
        return True

    def fixes(self) -> list[dict]:
        return [dict(r) for r in self.con.execute("SELECT * FROM fixes ORDER BY id DESC LIMIT 50")]

    def issues(self, status: str = "open") -> list[dict]:
        order = "CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END"
        where, args = ("", []) if status == "all" else (" WHERE status = ?", [status])
        return [dict(r) for r in self.con.execute(f"SELECT * FROM health_issues{where} ORDER BY {order}, last_seen DESC", args)]

    def last_run(self) -> list[dict]:
        row = self.con.execute("SELECT run_id FROM health_checks ORDER BY id DESC LIMIT 1").fetchone()
        if row is None:
            return []
        return [dict(r) for r in self.con.execute("SELECT * FROM health_checks WHERE run_id = ? ORDER BY id", (row["run_id"],))]
