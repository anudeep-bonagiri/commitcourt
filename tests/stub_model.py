"""A STUB model for tests. It stands in for court.model._complete and knows no law.

It picks sources by matching words, so the tests check the court's own rules (what was
recalled, what may be cited, what the graph links), not the quality of a model.
"""

import json
import re

from court import model

SOURCE = re.compile(r"\[(S\d+)\] (\w+): ([^\n]*)\n(.*?)(?=\n\n\[S\d+\] |\n</sources>)", re.S)
calls: list[str] = []


def _statute_for(sources: list[tuple[str, str, str, str]]) -> str:
    """The statute that shares the most word stems with the evidence."""
    evidence = " ".join(s[3] for s in sources if s[1] in ("Commit", "Checkpoint")).lower()
    stems = {word[:4] for word in re.findall(r"[a-z]{4,}", evidence)}

    def shared(source) -> float:
        words = {word[:4] for word in re.findall(r"[a-z]{4,}", (source[2] + source[3]).lower())}
        return len(words & stems) / len(words)

    return max((s for s in sources if s[1] == "Statute"), key=shared)[0]


def complete(messages: list[dict[str, str]]) -> str:
    system, user = messages[0]["content"], messages[1]["content"]
    calls.append(user)
    sources = SOURCE.findall(user)
    ids = [s[0] for s in sources]
    if '"title": "ChargeDraft"' in system:
        answer = {
            "statute": _statute_for(sources), "supported": True, "facts": "STUB facts.",
        }  # fmt: skip
    elif '"title": "ApplyDraft"' in system:
        name = re.search(r"The room's case: (.+?), \d+ guilty", user).group(1)
        answer = {
            "verdict": "GUILTY", "text": f"STUB ruling. I follow {name}.",
            "holding": "STUB holding.", "sentence": "STUB sentence.", "sources": ids,
        }  # fmt: skip
    elif '"title": "HoldingDraft"' in system:
        answer = {"holding": "STUB holding.", "sentence": "STUB sentence."}
    else:
        answer = {"text": "STUB speech.", "sources": ids}
    return json.dumps(answer)


def install() -> None:
    model._complete = complete
