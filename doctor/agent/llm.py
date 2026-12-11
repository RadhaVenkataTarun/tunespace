"""The AI model, swappable with one line in doctor/.env (LLM_PROVIDER). Every provider gives the same LangChain
chat-model interface, so the rest of the Doctor never needs to know which one is used.

Free plans limit how many requests you may send per minute (Gemini's free Flash: 5). The Doctor therefore
1. paces itself: never more than LLM_RPM requests a minute (a rate limiter inside the model), and
2. when the provider still says "too many requests" (429), waits as long as it asks and tries again (invoke()).
A used-up DAILY quota cannot be waited out; that gives a clear message instead.
"""
import os
import re
import time
import warnings

from langchain_core.rate_limiters import InMemoryRateLimiter

from ..config import KEY_NAMES, Settings


# Some Gemini models always use their own sampling settings and warn on every request that "temperature will be
# ignored". Harmless, so it is hidden.
warnings.filterwarnings("ignore", message=r".*uses fixed sampling defaults.*")


class LLMSetupError(Exception):
    """The chosen model cannot be used (missing key or package). The message says what to do."""


def make_llm(cfg: Settings):
    p, model, key = cfg.llm_provider, cfg.llm_model, cfg.llm_api_key
    if KEY_NAMES.get(p) and not key:
        raise LLMSetupError(f"{KEY_NAMES[p]} is empty in doctor/.env (LLM_PROVIDER={p}).")
    # temperature 0: the same evidence should lead to the same diagnosis.
    pace = {"rate_limiter": limiter(cfg.llm_rpm)} if cfg.llm_rpm > 0 else {}
    if p == "gemini":
        from langchain_google_genai import ChatGoogleGenerativeAI
        return ChatGoogleGenerativeAI(model=model, google_api_key=key, temperature=0, max_retries=1, **pace)
    if p == "groq":
        from langchain_groq import ChatGroq
        return ChatGroq(model=model, api_key=key, temperature=0, max_retries=1, **pace)
    if p == "openai":
        from langchain_openai import ChatOpenAI
        return ChatOpenAI(model=model, api_key=key, max_retries=1, **pace)
    if p == "ollama":
        from langchain_ollama import ChatOllama
        # Runs on this computer: no limits. num_ctx: Ollama's default window is small and it silently drops the
        # beginning of longer conversations (the instructions!), so the Doctor asks for a big one.
        return ChatOllama(model=model, temperature=0, num_ctx=cfg.llm_context, base_url=os.getenv("OLLAMA_HOST") or None)
    raise LLMSetupError(f"Unknown LLM_PROVIDER '{p}'. Use gemini, groq, ollama or openai.")


def limiter(rpm: float) -> InMemoryRateLimiter:
    """At most `rpm` requests per minute, evenly spaced (5 a minute = one every 12 seconds)."""
    return InMemoryRateLimiter(requests_per_second=rpm / 60, check_every_n_seconds=0.2, max_bucket_size=1)


class QuotaUsedUp(Exception):
    """The provider's DAILY free quota is used up: waiting a minute will not help."""


MAX_WAITS = 6


def is_rate_limit(e: Exception) -> bool:
    text = f"{type(e).__name__} {e}"
    return bool(re.search(r"RateLimit|RESOURCE_EXHAUSTED|\b429\b|rate limit|too many requests", text, re.I))


def suggested_wait(e: Exception) -> float:
    """Seconds the provider asks us to wait ("retry in 983ms", "retryDelay: '12s'", "try again in 7.5s")."""
    text = str(e)
    m = re.search(r"retry in ([\d.]+)\s*(ms|s)\b", text, re.I) or re.search(r"retryDelay'?:?\s*'?([\d.]+)(s)", text) \
        or re.search(r"try again in ([\d.]+)\s*(ms|s)\b", text, re.I)
    if not m:
        return 0.0
    v = float(m.group(1))
    return v / 1000 if m.group(2).lower() == "ms" else v


def invoke(runnable, value, log=print, sleep=None):
    """runnable.invoke(value), waiting and trying again (up to MAX_WAITS times) when the provider says "too many
    requests". Waits at least 15 s, longer each time, up to a bit over a minute (per-minute limits reset by then)."""
    for attempt in range(1, MAX_WAITS + 2):
        try:
            return runnable.invoke(value)
        except Exception as e:
            if not is_rate_limit(e):
                raise
            if re.search(r"PerDay|per day|daily", str(e), re.I):
                raise QuotaUsedUp(
                    "The AI model's free DAILY quota is used up. Try again tomorrow, or set LLM_MODEL to another "
                    "model (for example a Flash-Lite one) or LLM_PROVIDER to groq in doctor/.env.") from e
            if attempt > MAX_WAITS:
                raise QuotaUsedUp(f"The AI model kept saying 'too many requests' after {MAX_WAITS} waits. "
                                  "Lower LLM_RPM in doctor/.env, or try again later.") from e
            wait = min(70.0, max(15.0 * attempt, suggested_wait(e) + 2))
            log(f"     ⏳ free-plan limit reached; waiting {wait:.0f} s, then trying again ({attempt}/{MAX_WAITS})")
            (sleep or time.sleep)(wait)
