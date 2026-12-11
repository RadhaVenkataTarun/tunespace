"""A scripted stand-in for Gemini, so the agent can be tested without an API key, for free, and the same every time.
It answers with the messages it is given, in order (tool calls or text), and returns a fixed final Diagnosis."""
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.runnables import RunnableLambda
from pydantic import Field


def call(name: str, **args) -> AIMessage:
    call.n = getattr(call, "n", 0) + 1
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": f"call_{call.n}"}],
                     usage_metadata={"input_tokens": 100, "output_tokens": 10, "total_tokens": 110})


class ScriptedLLM(BaseChatModel):
    script: list[Any] = Field(default_factory=list)
    final: Any = None
    structured_fails: bool = False
    seen: list[Any] = Field(default_factory=list)

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        self.seen.append(list(messages))
        step = self.script.pop(0) if self.script else AIMessage(content="I have found the cause.")
        msg = step(messages) if callable(step) else step
        return ChatResult(generations=[ChatGeneration(message=msg)])

    def bind_tools(self, tools, **kwargs):
        return self

    def with_structured_output(self, schema, **kwargs):
        if self.structured_fails:
            raise NotImplementedError("this model has no structured output")
        def answer(msgs):
            self.seen.append(list(msgs))  # remember what the conclusion was asked from
            return self.final
        return RunnableLambda(answer)
