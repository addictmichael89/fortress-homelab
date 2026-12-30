#!/bin/bash
# BrickForge on http://localhost:9390. For your whole home network: HOST=0.0.0.0 ./start.sh (there is no login, so never put it on the internet).
cd "$(dirname "$0")" && exec .venv/bin/uvicorn backend.api.app:app --host "${HOST:-127.0.0.1}" --port "${PORT:-9390}" --no-access-log
