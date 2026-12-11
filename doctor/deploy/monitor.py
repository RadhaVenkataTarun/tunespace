"""After a deploy: watch TuneSpace for MONITOR_MINUTES and decide, by rules in code, whether it got WORSE.

Worse means any of:
- a health check that passed before the deploy fails twice in a row (once, if there is only one round)
- a NEW critical or high server issue (a crash that did not exist before)
- the issue that was fixed happens again
- anything was lost: fewer songs, playlists or favourites, or less in cloud storage
"""
import math
import time

from ..health.runner import run_once
from .backup import live_counts, lost


def snapshot(cfg, http, api, store) -> dict:
    results = run_once(cfg, http=http, store=store, quiet=True)
    return {
        "health": {r.name: (r.ok and not r.skipped) for r in results},
        "issues": {i["id"]: i["count"] for i in api.issues("all")},
        "counts": live_counts(api),
    }


def watch(cfg, http, api, store, before: dict, fixed_issue: int | None, log=print, sleep=None) -> dict:
    sleep = sleep or time.sleep
    rounds = max(1, math.ceil(cfg.monitor_minutes * 60 / cfg.monitor_every_seconds))
    need = 1 if rounds == 1 else 2
    streak: dict[str, int] = {}
    reasons: list[str] = []
    for n in range(1, rounds + 1):
        if n > 1:
            sleep(cfg.monitor_every_seconds)
        results = run_once(cfg, http=http, store=store, quiet=True)
        failing = [r for r in results if not r.ok and before["health"].get(r.name)]  # broken now, fine before
        names = {r.name for r in failing}
        for r in results:
            streak[r.name] = streak.get(r.name, 0) + 1 if r.name in names else 0
        for r in failing:
            if streak[r.name] >= need:
                reasons.append(f"health check '{r.name}' fails: {r.message}")
        try:
            for i in api.issues("all"):
                old = before["issues"].get(i["id"])
                if old is None and i["severity"] in ("critical", "high"):
                    reasons.append(f"new {i['severity']} problem: {i['title']}")
                elif fixed_issue is not None and i["id"] == fixed_issue and old is not None and i["count"] > old:
                    reasons.append(f"the fixed problem happened again ({i['count'] - old} times)")
        except Exception as e:
            log(f"   (could not read server issues: {type(e).__name__})")
        log(f"   watching: round {n} of {rounds}: " + ("all fine" if not reasons else "PROBLEM: " + reasons[0]))
        if reasons:
            break
    after = None
    try:
        after = live_counts(api)
        reasons += [f"data went down: {x}" for x in lost(before["counts"], after)]
    except Exception as e:
        reasons.append(f"could not count the library after the deploy ({type(e).__name__})")
    return {"worse": bool(reasons), "reasons": reasons, "rounds": n, "counts_after": after}
