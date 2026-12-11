"""TuneSpace Doctor endpoints.

POST /api/client-errors        the app reports its own errors here (open, because an error can happen before login;
                               limited per address and in size)
GET  /api/doctor/issues        the grouped problems, worst first (login needed)
GET  /api/doctor/issues/{id}   one issue with its latest events (login needed)
PATCH /api/doctor/issues/{id}  mark an issue open, resolved or ignored (login needed)
"""
import json
import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .. import monitoring
from ..db import get_db
from .auth import client_ip

client_router = APIRouter(tags=["doctor"])
router = APIRouter(prefix="/doctor", tags=["doctor"])

REPORTS: dict[str, list[float]] = {}  # reports per address, to stop one device flooding the log
MAX_REPORTS, REPORT_WINDOW = 20, 600  # 20 reports per 10 minutes per address


class ClientError(BaseModel):
    kind: Literal["error", "rejection", "crash"]
    message: str = Field(min_length=1, max_length=2000)
    stack: str = Field(default="", max_length=10000)
    component_stack: str = Field(default="", max_length=5000)
    url: str = Field(default="", max_length=500)
    version: str = Field(default="", max_length=100)


class IssueStatus(BaseModel):
    status: Literal["open", "resolved", "ignored"]


def _allowed(ip: str, now: float) -> bool:
    for key in [k for k, v in REPORTS.items() if not v or now - v[-1] > REPORT_WINDOW]:
        REPORTS.pop(key, None)  # forget quiet addresses, so this list never keeps growing
    recent = [t for t in REPORTS.get(ip, []) if now - t < REPORT_WINDOW]
    if len(recent) >= MAX_REPORTS:
        REPORTS[ip] = recent
        return False
    REPORTS[ip] = recent + [now]
    return True


@client_router.post("/client-errors", status_code=204)
def client_error(report: ClientError, request: Request):
    """Always answers 204 (even when the report is dropped), so a failing report never shows the user an error."""
    if _allowed(client_ip(request), time.time()):
        monitoring.record_client_error(report, request.headers.get("user-agent", ""))
    return Response(status_code=204)


ORDER = "CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END"


def _issue(row) -> dict:
    return dict(row)


@router.get("/issues")
def list_issues(status: Literal["open", "resolved", "ignored", "all"] = "open", db=Depends(get_db)):
    sql, args = "SELECT * FROM doctor_issues", []
    if status != "all":
        sql += " WHERE status = ?"
        args.append(status)
    rows = db.execute(f"{sql} ORDER BY {ORDER}, last_seen DESC", args).fetchall()
    return [_issue(r) for r in rows]


@router.get("/issues/{issue_id}")
def read_issue(issue_id: int, events: int = 20, db=Depends(get_db)):
    row = db.execute("SELECT * FROM doctor_issues WHERE id = ?", (issue_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Issue not found")
    evs = db.execute(
        "SELECT id, at, method, path, status, message, detail FROM doctor_events WHERE issue_id = ? ORDER BY id DESC LIMIT ?",
        (issue_id, max(1, min(events, 50))),
    ).fetchall()
    out = []
    for e in evs:
        d = dict(e)
        try:
            d["detail"] = json.loads(d["detail"] or "{}")
        except ValueError:
            pass
        out.append(d)
    return {**_issue(row), "events": out}


@router.patch("/issues/{issue_id}")
def set_issue_status(issue_id: int, body: IssueStatus, db=Depends(get_db)):
    if db.execute("UPDATE doctor_issues SET status = ? WHERE id = ?", (body.status, issue_id)).rowcount == 0:
        raise HTTPException(404, "Issue not found")
    return _issue(db.execute("SELECT * FROM doctor_issues WHERE id = ?", (issue_id,)).fetchone())
