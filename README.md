# Commit Court

Commit Court puts a commit on trial. Two agents argue over it, using its Entire checkpoint and its diff as evidence, and the room votes. Cognee remembers every verdict, so the next commit that breaks the same rule is decided by the judge alone, citing the room's case. One human decision is reused.

Justice Jensen is a parody. The lines are written by AI. Not affiliated with or endorsed by anyone.

## Run it

```
uv venv .venv --python 3.12
uv pip install --python .venv/bin/python -r requirements.txt
make load     # the statutes and the sample cases, no LLM
make run      # http://localhost:8100
make test     # throwaway stores and a stub model
```

Trials need a model. Put `LLM_PROVIDER`, `LLM_MODEL`, `LLM_ENDPOINT` and `LLM_API_KEY`, and the `EMBEDDING_*` settings, in an env file outside the repo and point `COURT_ENV_FILE` at it.

| Variable | Meaning |
|---|---|
| `COURT_DOCKET_REPO` | The repo whose commits are tried. Default: this one |
| `COURT_STORE` | Where Cognee keeps its data. Default: `.cognee_store/` |
| `COURT_HOST` | The address to listen on. Default: `127.0.0.1`. The API has no login |
| `COURT_RECALL=off` | Switches recall off, to show that nothing works without it |

Stop the server before `make load` or `demo_cli.py ask`: the store allows one process at a time.

The API is described in `docs/api-contract.md` and the design in `CLAUDE.md`.
