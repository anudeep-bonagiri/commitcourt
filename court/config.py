"""Settings. configure() must run before cognee is imported.

Cognee reads its settings at import time and by default stores everything inside
site-packages, so the paths are set here first.
"""

import os
import sys
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
FIXED = {
    # "auto" quietly swaps in a local extractor when the key is missing.
    "GRAPH_EXTRACTOR": "llm",
    "TELEMETRY_DISABLED": "1",
    # One user, one dataset, one graph.
    "ENABLE_BACKEND_ACCESS_CONTROL": "false",
    # The court runs constant read-only graph queries through cognee.recall.
    "ALLOW_CYPHER_QUERY": "true",
    # Its probe calls the LLM, but writes to the court's memory need embeddings only.
    "COGNEE_SKIP_CONNECTION_TEST": "true",
    # An appeal is a feedback signal. The other stages rewrite sessions with an LLM.
    "IMPROVE_AUTO_ENABLED": "false",
    "IMPROVE_STAGES_DISABLED": (
        "persist_agent_traces,extract_agent_context,distill_sessions,"
        "update_user_preferences,review_conflicts,global_context_index"
    ),
    "CACHING": "true",
}
# Unless the operator chose an embedding service, meaning is worked out on this computer.
# Without this, a process with no settings waits for a paid service it has no key for.
LOCAL_EMBEDDINGS = {
    "EMBEDDING_PROVIDER": "fastembed",
    "EMBEDDING_MODEL": "sentence-transformers/all-MiniLM-L6-v2",
    "EMBEDDING_DIMENSIONS": "384",
}
_configured = False


def store_dir() -> Path:
    """The folder the operator named at start, as an absolute path. No request can set it."""
    return Path(os.environ.get("COURT_STORE") or ROOT / ".cognee_store").resolve()


def env_file() -> Path | None:
    named = os.environ.get("COURT_ENV_FILE")
    candidates = [Path(named).resolve()] if named else [ROOT.parent / ".env", ROOT.parent.parent / ".env"]
    return next((path for path in candidates if path.is_file()), None)


def configure() -> None:
    """Set the environment for Cognee. Safe to call more than once."""
    global _configured
    if _configured:
        return
    if "cognee" in sys.modules:
        raise RuntimeError("cognee was imported before court.config.configure() ran")
    if path := env_file():
        load_dotenv(path)
        os.environ["COGNEE_ENV_FILE"] = str(path)
    os.environ.update(FIXED)
    if not os.environ.get("EMBEDDING_PROVIDER"):
        os.environ.update(LOCAL_EMBEDDINGS)
    os.environ.setdefault("LOG_LEVEL", "ERROR")
    for name, folder in {
        "DATA_ROOT_DIRECTORY": "data",
        "SYSTEM_ROOT_DIRECTORY": "system",
        "CACHE_ROOT_DIRECTORY": "cache",
        "COGNEE_LOGS_DIR": "logs",
    }.items():
        (store_dir() / folder).mkdir(parents=True, exist_ok=True)
        os.environ[name] = str(store_dir() / folder)
    _configured = True
