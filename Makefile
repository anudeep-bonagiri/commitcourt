# Commit Court. Trials and rehearse call the LLM (metered). load and test do not.
HOST ?= $(or $(COURT_HOST),127.0.0.1)
PY ?= .venv/bin/python
PORT ?= 8100

# With no env file (see court/config.py) the embeddings run on this computer,
# so load, run and test start without a key. An env file is left in charge.
ifeq ($(or $(COURT_ENV_FILE),$(wildcard ../.env),$(wildcard ../../.env)),)
export EMBEDDING_PROVIDER ?= fastembed
export EMBEDDING_MODEL ?= sentence-transformers/all-MiniLM-L6-v2
export EMBEDDING_DIMENSIONS ?= 384
endif

.PHONY: scan run load test docket ask live stop-live restart-server rehearse

run:  ## start the web API (and the UI, once web/ exists) on http://localhost:$(PORT)
	$(PY) -m uvicorn server:app --host $(HOST) --port $(PORT)

load:  ## load the statutes, the sample case law and any checkpoint files into the demo store
	$(PY) scripts/demo_cli.py load

test:  ## run every test on throwaway stores, with a stub model
	$(PY) -m pytest tests -q

docket:  ## list this repo's commits and their Entire checkpoints (git and entire only, free)
	$(PY) scripts/demo_cli.py docket

ask:  ## what the court recalls for a question, word for word, no LLM: make ask Q="..."
	$(PY) scripts/demo_cli.py ask "$$Q"

live:  ## put the court behind a tunnel from this Mac, with the guard on
	scripts/go_live.sh

stop-live:  ## stop the tunnel and the server
	scripts/stop_live.sh

restart-server:  ## the demo's restart: kill -9 the live server, start it on the same store
	scripts/go_live.sh restart-server

rehearse:  ## the whole demo on a new store with the real model (metered)
	$(PY) scripts/rehearse.py

scan:  ## scan our code and the packages with Snyk (needs a free Snyk sign-in; exits 1 when it finds something)
	snyk code test
	snyk test --file=requirements.txt --package-manager=pip --command=$(PY)
