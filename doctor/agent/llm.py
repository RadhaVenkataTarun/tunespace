"""The AI model, swappable with one line in doctor/.env (LLM_PROVIDER). Every provider gives the same LangChain
chat-model interface, so the rest of the Doctor never needs to know which one is used."""
from ..config import KEY_NAMES, Settings


class LLMSetupError(Exception):
    """The chosen model cannot be used (missing key or package). The message says what to do."""


def make_llm(cfg: Settings):
    p, model, key = cfg.llm_provider, cfg.llm_model, cfg.llm_api_key
    if KEY_NAMES.get(p) and not key:
        raise LLMSetupError(f"{KEY_NAMES[p]} is empty in doctor/.env (LLM_PROVIDER={p}).")
    # temperature 0: the same evidence should lead to the same diagnosis. max_retries: free tiers answer
    # "too many requests" (429) now and then; the library waits and tries again.
    if p == "gemini":
        from langchain_google_genai import ChatGoogleGenerativeAI
        return ChatGoogleGenerativeAI(model=model, google_api_key=key, temperature=0, max_retries=4)
    if p == "groq":
        from langchain_groq import ChatGroq
        return ChatGroq(model=model, api_key=key, temperature=0, max_retries=4)
    if p == "openai":
        from langchain_openai import ChatOpenAI
        return ChatOpenAI(model=model, api_key=key, max_retries=4)
    if p == "ollama":
        from langchain_ollama import ChatOllama
        return ChatOllama(model=model, temperature=0)
    raise LLMSetupError(f"Unknown LLM_PROVIDER '{p}'. Use gemini, groq, ollama or openai.")
