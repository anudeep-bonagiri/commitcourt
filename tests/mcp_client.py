"""Talk to the court's MCP server the way a coding agent does: a subprocess over stdio.

Usage: mcp_client.py TOOL [JSON_ARGUMENTS]   (prints the answer as JSON)
"""

import asyncio
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from mcp import ClientSession, StdioServerParameters  # noqa: E402
from mcp.client.stdio import stdio_client  # noqa: E402

from court.config import ROOT  # noqa: E402

# What the server needs from the caller's environment. No model setting is passed on.
PASSED_ON = ("PATH", "HOME", "COURT_STORE", "COURT_RECALL", "COURT_DOCKET_REPO", "HF_HOME")


def server_env(**extra: str) -> dict[str, str]:
    env = {name: os.environ[name] for name in PASSED_ON if name in os.environ}
    env |= {name: value for name, value in os.environ.items() if name.startswith("EMBEDDING_")}
    # Never the env file of the machine: the server gets no model key.
    return {**env, "COURT_ENV_FILE": str(ROOT / "no-env-file"), "PYTHONPATH": str(ROOT), **extra}


async def _session(work, env: dict[str, str]):
    # As docs/MCP.md says to add it: the agent works in some other repo, not in this one.
    elsewhere = os.environ.get("COURT_DOCKET_REPO") or str(ROOT)
    params = StdioServerParameters(
        command=sys.executable, args=["-m", "court.mcp_server"], env=env, cwd=elsewhere
    )
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            return await work(session)


def tools(**env: str) -> list[dict]:
    async def work(session):
        return [tool.model_dump() for tool in (await session.list_tools()).tools]

    return asyncio.run(_session(work, server_env(**env)))


def ask(calls: list, **env: str) -> list:
    """Start the server, make these calls in one session, and stop it again.

    Each answer is {"error": bool, "data": the structured answer, "text": the text}.
    """

    async def work(session):
        answers = []
        for call in calls:
            if callable(call):  # something to do while the server stays up
                answers.append(await asyncio.to_thread(call))
                continue
            name, arguments = call
            result = await session.call_tool(name, arguments)
            text = "\n".join(part.text for part in result.content if part.type == "text")
            answers.append(
                {"error": bool(result.isError), "data": result.structuredContent, "text": text}
            )
        return answers

    return asyncio.run(_session(work, server_env(**env)))


if __name__ == "__main__":
    arguments = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
    answer = ask([(sys.argv[1], arguments)])[0]
    print(json.dumps(answer["data"] or answer["text"], indent=2, ensure_ascii=False))
