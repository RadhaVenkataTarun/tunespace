"""Waits until Render runs the new version: the server's /api/version and the app page's
<meta name="tunespace-commit"> show the pushed commit. Render only rebuilds a service whose folder changed, so only
those services are waited for."""
import re
import time

import httpx

POLL_SECONDS = 20
FALLBACK_MINUTES = 6  # when a service cannot tell its version (older TuneSpace): just wait this long


def backend_commit(http, api: str) -> str | None:
    """None when the server cannot tell (no /api/version yet, or running on a PC)."""
    try:
        r = http.get(f"{api}/api/version")
        return (r.json().get("commit") or None) if r.status_code == 200 else None
    except (httpx.HTTPError, ValueError):
        return None


def frontend_commit(http, app: str) -> str | None:
    if not app:
        return None
    try:
        m = re.search(r'<meta name="tunespace-commit" content="([0-9a-f]*)"', http.get(f"{app}/").text)
        return (m.group(1) or None) if m else None
    except httpx.HTTPError:
        return None


def wait_live(cfg, http, sha: str, services: list[str], log=print, sleep=None, clock=None) -> tuple[bool, str]:
    """(True, how) when every changed service runs `sha`; (False, why) when Render did not start it in time."""
    sleep, clock = sleep or time.sleep, clock or time.monotonic
    getters = {"backend": lambda: backend_commit(http, cfg.api), "frontend": lambda: frontend_commit(http, cfg.app)}
    services = [s for s in services if s in getters]
    if not services:
        return True, "nothing Render needs to rebuild"
    unknown = [s for s in services if getters[s]() is None]
    if unknown:
        wait = min(FALLBACK_MINUTES, cfg.deploy_wait_minutes)
        log(f"   The {' and '.join(unknown)} cannot tell which version it runs; waiting {wait:g} minutes for Render instead.")
        sleep(wait * 60)
        return True, f"version not confirmed ({', '.join(unknown)} has no version info); waited {wait:g} min"
    deadline = clock() + cfg.deploy_wait_minutes * 60
    while True:
        running = {s: getters[s]() for s in services}
        if all((c or "").startswith(sha[:7]) or sha.startswith(c or "-") for c in running.values()):
            return True, f"Render runs {sha[:8]} ({', '.join(services)})"
        if clock() >= deadline:
            return False, f"Render did not start {sha[:8]} within {cfg.deploy_wait_minutes:g} minutes (running: " + \
                ", ".join(f"{s} {(c or '?')[:8]}" for s, c in running.items()) + ")"
        log(f"   waiting for Render to build and start {sha[:8]}…")
        sleep(POLL_SECONDS)
