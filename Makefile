# Commit Court. Trials call the LLM (metered). load and test do not.
HOST ?= $(or $(COURT_HOST),127.0.0.1)
PY ?= .venv/bin/python
PORT ?= 8100

.PHONY: run load test docket

run:  ## start the web API (and the UI, once web/ exists) on http://localhost:$(PORT)
	$(PY) -m uvicorn server:app --host $(HOST) --port $(PORT)

load:  ## load the statutes, the sample case law and any checkpoint files into the demo store
	$(PY) scripts/demo_cli.py load

test:  ## run every test on throwaway stores, with a stub model
	$(PY) -m pytest tests -q

docket:  ## list this repo's commits and their Entire checkpoints (git and entire only, free)
	$(PY) scripts/demo_cli.py docket
