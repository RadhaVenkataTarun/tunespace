"""Free-plan limits: the Doctor paces itself, waits when told "too many requests", and explains a used-up daily quota."""
import dataclasses

import pytest
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda

from doctor.agent import llm as llm_module
from doctor.agent.graph import Diagnosis, diagnose
from doctor.agent.llm import QuotaUsedUp, invoke, is_rate_limit, make_llm, suggested_wait
from doctor.agent.tools import IssueSource, Workspace, make_tools
from doctor.config import settings
from fake_llm import ScriptedLLM, call
from test_agent import REPO, health_issue, library  # noqa: F401 (fixtures)

# The error Tarun's run got (shortened), word for word where it matters.
PER_MINUTE = ("Error calling model 'gemini-3.5-flash' (RESOURCE_EXHAUSTED): 429 RESOURCE_EXHAUSTED. {'error': {'code': 429, "
              "'message': 'You exceeded your current quota... Quota exceeded for metric: generativelanguage.googleapis.com/"
              "generate_content_free_tier_requests, limit: 5, model: gemini-3.6-flash ...Please retry in 983.632778ms.', "
              "'quotaId': 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', 'retryDelay': '0s'}}")
PER_DAY = PER_MINUTE.replace("PerMinute", "PerDay")


class GoogleRateLimitError(Exception):
    pass


def flaky(failures: int, message=PER_MINUTE):
    calls = {"n": 0}
    def run(x):
        calls["n"] += 1
        if calls["n"] <= failures:
            raise GoogleRateLimitError(message)
        return f"answer after {calls['n']} calls"
    return RunnableLambda(run), calls


def test_the_real_error_is_recognised_and_its_wait_read():
    assert is_rate_limit(GoogleRateLimitError(PER_MINUTE))
    assert suggested_wait(GoogleRateLimitError(PER_MINUTE)) == pytest.approx(0.98, abs=0.01)
    assert not is_rate_limit(ValueError("Song not found"))


def test_too_many_requests_waits_and_tries_again():
    waits = []
    r, calls = flaky(2)
    assert invoke(r, "x", log=lambda *_: None, sleep=waits.append) == "answer after 3 calls"
    assert waits == [15.0, 30.0]  # at least 15 s, longer each time


def test_a_used_up_daily_quota_says_so_at_once():
    waits = []
    r, calls = flaky(5, PER_DAY)
    with pytest.raises(QuotaUsedUp, match="DAILY quota"):
        invoke(r, "x", log=lambda *_: None, sleep=waits.append)
    assert waits == [] and calls["n"] == 1


def test_it_gives_up_after_six_waits_and_other_errors_are_not_retried():
    waits = []
    r, _ = flaky(100)
    with pytest.raises(QuotaUsedUp, match="after 6 waits"):
        invoke(r, "x", log=lambda *_: None, sleep=waits.append)
    assert len(waits) == 6 and max(waits) == 70
    def broken(_):
        raise KeyError("title")
    with pytest.raises(KeyError):
        invoke(RunnableLambda(broken), "x", sleep=waits.append)


def test_gemini_is_paced_to_the_free_limit():
    cfg = dataclasses.replace(settings(), llm_provider="gemini", llm_model="gemini-3.5-flash", llm_api_key="k", llm_rpm=5)
    model = make_llm(cfg)
    assert model.rate_limiter.requests_per_second == pytest.approx(5 / 60)
    assert make_llm(dataclasses.replace(cfg, llm_rpm=0)).rate_limiter is None


def test_a_diagnosis_survives_a_rate_limit(library, health_issue, monkeypatch):  # noqa: F811
    waits = []
    monkeypatch.setattr(llm_module.time, "sleep", waits.append)
    hit = {"done": False}
    def limited(msgs):
        if not hit["done"]:
            hit["done"] = True
            raise GoogleRateLimitError(PER_MINUTE)
        return call("read_logs")
    llm = ScriptedLLM(final=Diagnosis(summary="s", root_cause="r", suggested_fix="f"), script=[limited, limited, AIMessage(content="ok")])
    ws = Workspace(REPO, library, log=lambda *_: None)
    result = diagnose("H1", llm, make_tools(ws, IssueSource(store=health_issue, log=lambda *_: None)), max_steps=5)
    assert waits == [15.0] and result["diagnosis"].summary == "s"


def test_ollama_gets_a_big_context_window_and_no_pacing():
    cfg = dataclasses.replace(settings(), llm_provider="ollama", llm_model="qwen3:8b", llm_api_key="", llm_rpm=0, llm_context=32768)
    model = make_llm(cfg)
    assert model.num_ctx == 32768 and model.temperature == 0
