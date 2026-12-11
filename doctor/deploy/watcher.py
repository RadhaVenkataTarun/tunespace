"""`python -m doctor watch`: the Doctor on duty.

Every CHECK_EVERY_MINUTES:
1. runs the health checks;
2. alerts you (Telegram or email) when a critical check fails (at most once every 6 hours per problem);
3. with AUTO_HEAL=on: heals ONE new server crash (critical or high, seen at least twice, not tried in the last
   24 hours), at most HEAL_PER_DAY a day, and only fixes at the auto-fix level are deployed without you.
"""
import time
from datetime import datetime

import httpx

from ..api_client import TuneSpaceAPI
from ..config import settings
from ..health.runner import run_once
from ..store import Store
from . import notify
from .flow import heal

DAY = 86400


def pick_issue(api, store, cfg) -> str | None:
    if store.heals_since(time.time() - DAY) >= cfg.heal_per_day:
        return None
    for i in api.issues("open"):  # worst first
        ref = f"S{i['id']}"
        if i["source"] == "server" and i["severity"] in ("critical", "high") and i["count"] >= 2 \
                and not store.tried_since(ref, time.time() - DAY):
            return ref
    return None


def one_round(cfg, http, api, store, llm=None, log=print) -> dict:
    results = run_once(cfg, http=http, store=store, quiet=True)
    bad = [r for r in results if not r.ok and r.severity == "critical"]
    log(f"{datetime.now():%H:%M} health: " + ("all fine" if not bad else ", ".join(f"{r.name} FAILS" for r in bad)))
    alerted = []
    for r in bad:
        if store.should_alert(f"health:{r.name}"):
            problem = notify.send(cfg, f"TuneSpace problem: {r.title}", f"{r.title}\n\n{r.message}\n\nChecked at {datetime.now():%d %b %Y %H:%M}.")
            alerted.append(r.name)
            log(f"   alert: {problem or 'sent (' + notify.where(cfg) + ')'}")
    healed = None
    if cfg.auto_heal and llm is not None and not bad:  # never heal while the server itself is down
        try:
            ref = pick_issue(api, store, cfg)
        except Exception as e:
            ref = None
            log(f"   could not read server issues ({type(e).__name__})")
        if ref:
            log(f"   healing {ref}…")
            healed = heal(ref, cfg, llm, api, http, store, ask=None, log=log)
            log(f"   {ref}: {healed['status']}")
    return {"bad": [r.name for r in bad], "alerted": alerted, "healed": healed}


def run_watch():
    from ..agent.llm import LLMSetupError, make_llm
    cfg = settings()
    llm = None
    if cfg.auto_heal:
        try:
            llm = make_llm(cfg)
        except LLMSetupError as e:
            print(f"AUTO_HEAL is on, but the AI model cannot start ({e}); only checking and alerting.")
    print(f"TuneSpace Doctor on duty: every {cfg.every_minutes:g} min; auto-heal {'ON' if llm else 'off'}; "
          f"reports: {notify.where(cfg) if notify.configured(cfg) else 'NOT set up'}. Stop with Ctrl+C.")
    http = httpx.Client(timeout=httpx.Timeout(70.0, connect=20.0))
    store = Store(cfg.data_dir / "doctor.db")
    api = TuneSpaceAPI(cfg, http)
    try:
        while True:
            try:
                one_round(cfg, http, api, store, llm)
            except Exception as e:  # one bad round must not stop the watch
                print(f"   this round failed: {type(e).__name__}: {e}")
            time.sleep(cfg.every_minutes * 60)
    except KeyboardInterrupt:
        print("Stopped.")
    finally:
        store.close()
        http.close()
