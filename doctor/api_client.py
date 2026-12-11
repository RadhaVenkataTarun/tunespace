"""Reads the issues the TuneSpace server recorded (server crashes, app errors) through its /api/doctor routes."""
import httpx

from .config import Settings


class TuneSpaceAPI:
    def __init__(self, cfg: Settings, http: httpx.Client | None = None):
        self.cfg = cfg
        self.http = http or httpx.Client(timeout=httpx.Timeout(70.0, connect=20.0))
        self.token = None

    def login(self) -> None:
        r = self.http.post(f"{self.cfg.api}/api/auth/login", json={"username": self.cfg.username, "password": self.cfg.password})
        r.raise_for_status()
        self.token = r.json()["token"]

    def get(self, path: str, **params):
        if self.token is None:
            self.login()
        r = self.http.get(f"{self.cfg.api}{path}", params=params, headers={"Authorization": f"Bearer {self.token}"})
        if r.status_code == 401:  # the login expired: log in once more
            self.login()
            r = self.http.get(f"{self.cfg.api}{path}", params=params, headers={"Authorization": f"Bearer {self.token}"})
        r.raise_for_status()
        return r.json()

    def _send(self, method: str, path: str, **kw):
        if self.token is None:
            self.login()
        for _ in range(2):  # once more after a fresh login if the old one expired
            r = self.http.request(method, f"{self.cfg.api}{path}", headers={"Authorization": f"Bearer {self.token}"}, **kw)
            if r.status_code != 401:
                break
            self.login()
        r.raise_for_status()
        return r

    def download(self, path: str, **params) -> bytes:
        return self._send("GET", path, params=params).content

    def set_issue_status(self, issue_id: int, status: str) -> dict:
        return self._send("PATCH", f"/api/doctor/issues/{issue_id}", json={"status": status}).json()

    def issues(self, status: str = "open") -> list[dict]:
        return self.get("/api/doctor/issues", status=status)

    def issue(self, issue_id: int) -> dict:
        return self.get(f"/api/doctor/issues/{issue_id}")
