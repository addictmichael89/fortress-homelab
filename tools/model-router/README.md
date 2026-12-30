# model-router

**One address for all your local models. A box dies, the next one answers.**

Works with anything that speaks the OpenAI API: llama.cpp, vLLM, Ollama, LM Studio.

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp router.example.yaml router.yaml     # put your own boxes in
.venv/bin/python -m model_router
curl localhost:9000/v1/chat/completions -H 'content-type: application/json' \
  -d '{"model":"fast","messages":[{"role":"user","content":"hi"}]}'
```

## What it does

- Ask for a tier (`fast`, `brain`) or a model name. It picks a live box.
- Fails over on a dead box, 5xx, 404, 408, 429, or an empty answer. A stream fails over only until the first piece arrives.
- Never sends a box more than its `slots_total`. The rest wait: `interactive`, then `family`, `agent`, `batch` (header `X-Priority`).
- Tells you who answered and what failed, in `x_route`. All of it at `/status`.
- Boxes can report in with `POST /v1/beats`. Miss 15 seconds and they're out until they're back. Send `"game_mode": true` and that box gets nothing.

## Settings

| Setting | Default |
|---|---|
| `MODEL_ROUTER_YAML` | `router.yaml` |
| `MODEL_ROUTER_DB` | `data/router.db` |
| `MODEL_ROUTER_HOST` | `127.0.0.1` |
| `MODEL_ROUTER_PORT`, `MODEL_ROUTER_REGISTRY_PORT` | `9000`, `9001` |

An endpoint that needs a key: put `auth_env: MY_KEY_NAME` on it and the key in that environment variable.

## Watch out

- **No login.** Anybody who can reach it can use it and register boxes. It listens on your own machine only, until you change `MODEL_ROUTER_HOST`. Never put it on the open internet.
- A missing or broken `router.yaml` starts it up with no tiers instead of an error. Look at `/v1/models`.

Test: `pip install -r requirements-dev.txt && python -m pytest`
