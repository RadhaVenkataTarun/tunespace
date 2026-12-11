"""The diagnosis agent as a LangGraph graph:

    START → investigate ⇄ tools        (the model calls read-only tools until it understands the problem,
                ↓                        or until DOCTOR_MAX_STEPS is reached)
            conclude → END             (the model writes a structured Diagnosis; code then checks the permission level)
"""
import time
from typing import Annotated, Literal, TypedDict

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode
from pydantic import BaseModel, Field

from . import policy
from .llm import invoke
from .prompts import CONCLUDE, SYSTEM


class Diagnosis(BaseModel):
    summary: str = Field(description="One sentence a non-programmer understands")
    root_cause: str = Field(description="Plain words: what goes wrong, where (file:line) and why")
    evidence: list[str] = Field(default_factory=list, description="Facts checked: file:line, traceback, query or test results")
    suggested_fix: str = Field(description="What to change and why, in plain words")
    patch: str = Field(default="", description="Unified diff from the project root; empty if unsure")
    reproduction_test: str = Field(default="", description="A test that fails now and passes after the fix")
    confidence: Literal["low", "medium", "high"] = "medium"
    permission: Literal["auto_fix", "ask_before_deploy", "propose_only"] = "propose_only"


class State(TypedDict, total=False):
    messages: Annotated[list[BaseMessage], add_messages]
    steps: int
    diagnosis: Diagnosis


def build_graph(llm, tools, max_steps: int = 25):
    with_tools = llm.bind_tools(tools)

    def investigate(state: State):
        reply = invoke(with_tools, state["messages"])
        return {"messages": [reply], "steps": state.get("steps", 0) + 1}

    def route(state: State):
        last = state["messages"][-1]
        if isinstance(last, AIMessage) and last.tool_calls and state.get("steps", 0) < max_steps:
            return "tools"
        return "conclude"

    def conclude(state: State):
        msgs = list(state["messages"])
        last = msgs[-1]
        if isinstance(last, AIMessage) and last.tool_calls:
            # Out of steps while the model still wanted a tool: drop that request (every tool request must have an
            # answer) and conclude from what was found so far.
            msgs = msgs[:-1]
        msgs.append(HumanMessage(CONCLUDE))
        return {"diagnosis": _structured(llm, msgs)}

    g = StateGraph(State)
    g.add_node("investigate", investigate)
    g.add_node("tools", ToolNode(tools))
    g.add_node("conclude", conclude)
    g.add_edge(START, "investigate")
    g.add_conditional_edges("investigate", route, {"tools": "tools", "conclude": "conclude"})
    g.add_edge("tools", "investigate")
    g.add_edge("conclude", END)
    return g.compile()


def _structured(llm, msgs) -> Diagnosis:
    """Asks for the Diagnosis in its exact shape. If the model cannot do structured output, asks for JSON instead."""
    try:
        out = invoke(llm.with_structured_output(Diagnosis), msgs)
        if isinstance(out, Diagnosis):
            return out
        if isinstance(out, dict):
            return Diagnosis(**out)
    except Exception as e:
        from .llm import QuotaUsedUp
        if isinstance(e, QuotaUsedUp):
            raise
        print(f"  (structured answer failed: {type(e).__name__}; asking for JSON instead)")
    import json, re
    raw = invoke(llm, msgs + [HumanMessage("Answer with ONLY a JSON object with the fields: " + ", ".join(Diagnosis.model_fields))]).content
    text = raw if isinstance(raw, str) else " ".join(p.get("text", "") for p in raw if isinstance(p, dict))
    match = re.search(r"\{.*\}", text, re.S)
    return Diagnosis(**json.loads(match.group(0))) if match else Diagnosis(
        summary="The model gave no usable answer.", root_cause=text[:2000], suggested_fix="", confidence="low")


def _usage(messages) -> dict:
    tokens = 0
    for m in messages:
        u = getattr(m, "usage_metadata", None) or {}
        tokens += u.get("total_tokens", 0) or 0
    return {"model_calls": sum(isinstance(m, AIMessage) for m in messages), "tokens": tokens}


def diagnose(issue_ref: str, llm, tools, max_steps: int = 25) -> dict:
    """Runs the agent on one issue. Returns the diagnosis, the final permission level (checked in code) and metrics."""
    start = time.time()
    graph = build_graph(llm, tools, max_steps)
    state = graph.invoke(
        {"messages": [SystemMessage(SYSTEM), HumanMessage(f"Diagnose issue {issue_ref}. Start with get_issue_details('{issue_ref}').")],
         "steps": 0},
        {"recursion_limit": 2 * max_steps + 10},
    )
    d: Diagnosis = state["diagnosis"]
    code_level, reasons = policy.classify(d.patch)
    final = policy.stricter(d.permission, code_level)
    tool_calls = sum(len(m.tool_calls) for m in state["messages"] if isinstance(m, AIMessage))
    return {
        "issue": issue_ref,
        "diagnosis": d,
        "permission": final,
        "permission_reasons": reasons,
        "model_permission": d.permission,
        "metrics": {**_usage(state["messages"]), "tool_calls": tool_calls, "steps": state.get("steps", 0),
                    "seconds": round(time.time() - start, 1), "hit_step_limit": state.get("steps", 0) >= max_steps},
    }


def run_tool_loop(llm, tools, messages: list, max_steps: int = 20) -> tuple[list, int]:
    """The model works with the tools until it stops asking for them (or max_steps). Used by each fixer stage.
    Returns all messages and the number of model steps."""
    with_tools = llm.bind_tools(tools)

    def act(state: State):
        return {"messages": [invoke(with_tools, state["messages"])], "steps": state.get("steps", 0) + 1}

    def route(state: State):
        last = state["messages"][-1]
        return "tools" if isinstance(last, AIMessage) and last.tool_calls and state.get("steps", 0) < max_steps else END

    g = StateGraph(State)
    g.add_node("act", act)
    g.add_node("tools", ToolNode(tools))
    g.add_edge(START, "act")
    g.add_conditional_edges("act", route, {"tools": "tools", END: END})
    g.add_edge("tools", "act")
    out = g.compile().invoke({"messages": messages, "steps": 0}, {"recursion_limit": 2 * max_steps + 10})
    return out["messages"], out.get("steps", 0)
