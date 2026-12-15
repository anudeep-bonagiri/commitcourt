"""The clerk answers how this court was built, from its own Entire checkpoints."""

from pydantic import BaseModel

from court import memory, model, prompts
from court.cases import DEVELOPMENT
from court.errors import NotFound
from court.sdk import Sources, SpeechDraft


class Answer(BaseModel):
    answer: str
    checkpoint_id: str | None
    sources: list[str]


def ask(question: str) -> Answer:
    hits = memory.recall(question, [DEVELOPMENT], 6)
    if not hits:
        raise NotFound("No checkpoint of this court is on the record.")
    sources = Sources(hits)
    draft = model.structured(
        prompts.CLERK,
        f"The question: {question}\n\n{sources.render()}",
        SpeechDraft,
        lambda d: sources.problem(d.sources, lambda _: True, "a checkpoint"),
    )
    used = sources.known(draft.sources)
    node = memory.graph().nodes.get(used[0].node_id or "", {})
    return Answer(
        answer=draft.text,
        checkpoint_id=node.get("checkpoint_id"),
        sources=[hit.text for hit in used],
    )
