# Commit Court. Trials and rehearse call the LLM (metered). load and test do not.
HOST ?= $(or $(COURT_HOST),127.0.0.1)
PY ?= .venv/bin/python
PORT ?= 8100

.PHONY: run load test docket live stop-live restart-server rehearse

run:  ## start the web API (and the UI, once web/ exists) on http://localhost:$(PORT)
	$(PY) -m uvicorn server:app --host $(HOST) --port $(PORT)

load:  ## load the statutes, the sample case law and any checkpoint files into the demo store
	$(PY) scripts/demo_cli.py load

test:  ## run every test on throwaway stores, with a stub model
	$(PY) -m pytest tests -q

docket:  ## list this repo's commits and their Entire checkpoints (git and entire only, free)
	$(PY) scripts/demo_cli.py docket

live:  ## put the court behind a tunnel from this Mac, with the guard on
	scripts/go_live.sh

stop-live:  ## stop the tunnel and the server
	scripts/stop_live.sh

restart-server:  ## the demo's restart: kill -9 the live server, start it on the same store
	scripts/go_live.sh restart-server

rehearse:  ## the whole demo on a new store with the real model (metered)
	$(PY) scripts/rehearse.py
