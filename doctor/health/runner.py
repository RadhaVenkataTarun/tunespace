"""Runs the health checks once, or every few minutes with APScheduler."""
import uuid
from datetime import datetime

import httpx

from ..config import Settings, settings as load_settings
from ..store import Store
from .checks import CHECKS, CheckResult, Context, run_check

TIMEOUT = httpx.Timeout(70.0, connect=20.0)  # a sleeping free server can take about a minute to wake up


def run_once(cfg: Settings | None = None, http: httpx.Client | None = None, store: Store | None = None,
             quiet: bool = False) -> list[CheckResult]:
    cfg = cfg or load_settings()
    own_http, own_store = http is None, store is None
    http = http or httpx.Client(timeout=TIMEOUT, headers={"User-Agent": "TuneSpace-Doctor/1"})
    store = store or Store(cfg.data_dir / "doctor.db")
    ctx = Context(http=http, api=cfg.api, app=cfg.app, username=cfg.username, password=cfg.password, slow_ms=cfg.slow_ms)
    run_id = uuid.uuid4().hex[:12]
    results = []
    try:
        server_down = False
        for check in CHECKS:
            if server_down and check.name != "frontend":  # the app page is hosted separately, so it is still checked
                res = CheckResult(name=check.name, ok=True, skipped=True, message="skipped: the server is not answering")
            else:
                res = run_check(check, ctx)
            if check.name == "server_alive" and res.problem in ("down", "status", "wrong_answer"):
                server_down = True  # one clear issue ("server down") instead of eight
            store.save(run_id, res)
            results.append(res)
    finally:
        if own_http:
            http.close()
        if own_store:
            store.close()
    if not quiet:
        print_results(results)
    return results


def print_results(results: list[CheckResult]) -> None:
    print(f"\nTuneSpace health check, {datetime.now():%d %b %Y %H:%M}")
    for r in results:
        mark = "SKIP" if r.skipped else "FAIL" if not r.ok else "SLOW" if r.problem == "slow" else "WARN" if r.problem else "OK  "
        took = f"{r.ms:>6} ms" if r.ms else " " * 9
        print(f"  {mark}  {r.name:<13} {took}  {r.message}")
    bad = [r for r in results if r.problem and not r.ok]
    print("  -> all fine" if not bad else f"  -> {len(bad)} problem(s). See them with: python -m doctor issues")


def run_forever() -> None:
    """Checks now, then every CHECK_EVERY_MINUTES. Stop with Ctrl+C."""
    from apscheduler.schedulers.blocking import BlockingScheduler
    cfg = load_settings()
    sched = BlockingScheduler()
    # max_instances=1 + coalesce: if a run is slow, runs never pile up on top of each other.
    sched.add_job(run_once, "interval", minutes=cfg.every_minutes, next_run_time=datetime.now(),
                  max_instances=1, coalesce=True, kwargs={"cfg": cfg})
    print(f"TuneSpace Doctor: checking {cfg.api} every {cfg.every_minutes:g} minutes. Stop with Ctrl+C.")
    try:
        sched.start()
    except (KeyboardInterrupt, SystemExit):
        print("Stopped.")
