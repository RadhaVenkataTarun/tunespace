"""The practice demo plants a bug only in a temporary copy, and the agent's tools see the real crash."""
import dataclasses

from langchain_core.messages import AIMessage, ToolMessage

from doctor.agent.graph import Diagnosis
from doctor.config import settings
from doctor.demo import BAD, GOOD, run_demo
from fake_llm import ScriptedLLM, call
from test_agent import REPO, fingerprint


def test_demo_plants_the_bug_in_a_copy_and_the_tools_see_the_crash(tmp_path):
    before = fingerprint(REPO / "tunespace-backend") + fingerprint(REPO / "tunespace" / "src")
    final = Diagnosis(summary="s", root_cause="to_song in songs.py calls cover.split when cover is None",
                      suggested_fix="Only build the cover link when the song has a cover.",
                      patch="--- a/tunespace-backend/app/routers/songs.py\n+++ b/tunespace-backend/app/routers/songs.py\n@@\n-x\n+y\n",
                      confidence="high", permission="auto_fix")
    llm = ScriptedLLM(final=final, script=[
        call("get_issue_details", issue_id="S1"),
        call("read_file", path="tunespace-backend/app/routers/songs.py", start_line=38, end_line=48),
        call("run_tests", target="backend", test_file="tests/test_api.py"),
        AIMessage(content="Found it."),
    ])
    cfg = dataclasses.replace(settings(), repo_dir=REPO, max_steps=8)
    result = run_demo(cfg, llm, log=lambda *_: None)
    seen = [m.content for m in llm.seen[-1] if isinstance(m, ToolMessage)]
    assert "AttributeError" in seen[0] and "to_song" in seen[0] and "app/routers/songs.py" in seen[0]  # the real recorded crash
    assert "cover.split('.')[0]" in seen[1]  # the agent reads the COPY, which has the bug
    assert "FAILED" in seen[2]  # the copy's own tests notice the bug too
    assert all(result["grade"].values())
    # the real project was never changed
    assert fingerprint(REPO / "tunespace-backend") + fingerprint(REPO / "tunespace" / "src") == before
    real = (REPO / "tunespace-backend/app/routers/songs.py").read_text(encoding="utf-8")  # utf-8: the file has “curly quotes”
    assert GOOD in real and BAD not in real
