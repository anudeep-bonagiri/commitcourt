# Commit Court. The shared venv lives one directory up; run, load and test call the LLM (metered).
PY := ../.venv/bin/python
PORT ?= 8100

.PHONY: run load test docket

run:  ## start the web API (and the UI, once web/ exists) on http://localhost:$(PORT)
	$(PY) -m uvicorn server:app --port $(PORT)

load:  ## load the statutes, the sample case law and any checkpoint files into the demo store (metered)
	$(PY) scripts/demo_cli.py load

test:  ## run every test in order on the test store (metered)
	$(PY) tests/run_all.py

docket:  ## list this repo's commits and their Entire checkpoints (git and entire only, free)
	$(PY) scripts/demo_cli.py docket
