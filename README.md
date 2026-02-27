# fast-rlm · Local Setup Guide

> All changes made to run fast-rlm locally with Ollama, including a web UI and log viewer.

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│  Your Query  →  Python (fast_rlm.run)  →  Deno (TypeScript Engine)  │
│                                              │                       │
│                                              ├── calls Ollama LLM    │
│                                              ├── gets Python code    │
│                                              ├── runs code in Pyodide│
│                                              │   (sandboxed WASM)    │
│                                              ├── can spawn sub-agents│
│                                              │   via llm_query()     │
│                                              └── returns FINAL()     │
│                                                                      │
│  Web UI (Flask + SSE)  ←  tails JSONL log  ←  Deno writes log live   │
└──────────────────────────────────────────────────────────────────┘
```

**Key components:**

| Component | File(s) | Purpose |
|-----------|---------|---------|
| Python wrapper | `fast_rlm/_runner.py` | Bridges Python → Deno subprocess |
| TypeScript engine | `src/subagents.ts` | Core recursive agent loop |
| LLM caller | `src/call_llm.ts` | Talks to Ollama/OpenRouter via OpenAI SDK |
| System prompts | `src/prompt.ts` | Instructions the LLM follows |
| REPL sandbox | Deno + Pyodide | Executes LLM-generated Python safely |
| Config | `rlm_config.yaml` | Model names, limits, timeouts |
| Web UI | `app/server.py`, `app/index.html` | Browser interface with live log viewer |

---

## What We Changed

### New Files

| File | Description |
|------|-------------|
| `.env` | Environment variables for Ollama connection |
| `run_local.py` | CLI script to run RLM queries locally |
| `app/server.py` | Flask backend — runs queries, streams log via SSE |
| `app/index.html` | Dark-mode web UI — file upload, chat, live execution trace |

### Modified Files

| File | Change |
|------|--------|
| `rlm_config.yaml` | Model set to `qwen2.5-coder:7b`, timeout increased to 120s |
| `tui_log_viewer/src/index.tsx` | Fixed crash when `cost` is `undefined` (Ollama doesn't return cost) |

### Installed Tools

| Tool | Purpose | Install command |
|------|---------|-----------------|
| **Ollama** | Runs LLMs locally | `curl -fsSL https://ollama.com/install.sh \| sh` |
| **Deno** | TypeScript runtime for the RLM engine | `curl -fsSL https://deno.land/install.sh \| sh` |
| **Bun** | Required for the TUI log viewer | `curl -fsSL https://bun.sh/install \| bash` |
| **uv** | Fast Python package manager | `curl -LsSf https://astral.sh/uv/install.sh \| sh` |

---

## Prerequisites

```bash
# 1. Pull a model in Ollama (keep this running in a terminal tab)
ollama run qwen2.5-coder:7b

# 2. Verify tools are available
deno --version
bun --version
```

---

## Quick Start

### Option A: Command-Line

```bash
cd /Volumes/externalHDD/rlm/fast-rlm

# Edit the query in run_local.py, then:
.venv/bin/python run_local.py
```

### Option B: Web UI

```bash
cd /Volumes/externalHDD/rlm/fast-rlm

# Start the server
.venv/bin/python app/server.py

# Open in browser
open http://localhost:5001
```

In the web UI:
1. (Optional) Drag & drop `.txt`, `.csv`, `.json` files into the upload zone
2. Type your query
3. Click **▶ Run**
4. Watch the recursive agent tree build up live on the right panel

### Option C: TUI Log Viewer

```bash
cd /Volumes/externalHDD/rlm/fast-rlm
export PATH="$HOME/.bun/bin:$PATH"

# Stats view
.venv/bin/fast-rlm-log logs/<your-log-file>.jsonl

# Interactive TUI
.venv/bin/fast-rlm-log logs/<your-log-file>.jsonl --tui
```

TUI keyboard shortcuts: `↑↓` navigate steps, `←→` parent/child agent, `H/J` scroll code, `K/L` scroll output, `q` quit.

---

## Configuration

### `.env` — LLM Provider

**Local Ollama (default):**
```env
RLM_MODEL_API_KEY=ollama
RLM_MODEL_BASE_URL=http://localhost:11434/v1
```

**OpenRouter (cloud API):**
```env
RLM_MODEL_API_KEY=sk-or-v1-your-key-here
RLM_MODEL_BASE_URL=https://openrouter.ai/api/v1
```

### `rlm_config.yaml` — Agent Settings

```yaml
primary_agent: "qwen2.5-coder:7b"      # root agent model
sub_agent: "qwen2.5-coder:7b"          # sub-agent model
max_depth: 3                            # max recursion depth
max_calls_per_subagent: 20              # max REPL steps per agent
max_money_spent: 1.0                    # budget cap in dollars (0.0 = unlimited for local)
api_timeout_ms: 120000                  # timeout per LLM call (ms)
truncate_len: 2000                      # max output chars shown to LLM
```

### Recommended Models

| Provider | Model | Cost | Quality | Config |
|----------|-------|------|---------|--------|
| Ollama (local) | `qwen2.5-coder:7b` | Free | Decent | Default |
| Ollama (local) | `qwen2.5-coder:14b` | Free | Better | Needs 16GB+ RAM |
| OpenRouter | `deepseek/deepseek-chat` | ~$0.001/run | Good | Cheap & fast |
| OpenRouter | `anthropic/claude-3.5-sonnet` | ~$0.05/run | Excellent | Best results |
| OpenRouter | `openai/gpt-4o` | ~$0.03/run | Excellent | Great all-round |

---

## How It Works (Step by Step)

1. **You send a query** (via `run_local.py`, the web UI, or Python code)
2. **Python wrapper** (`fast_rlm/_runner.py`) spawns a **Deno subprocess**
3. **Deno engine** (`src/subagents.ts`) starts the root agent:
   - Sends the system prompt + your query to the LLM
   - The LLM responds with Python code inside ` ```repl ``` ` blocks
   - Deno extracts the code and runs it in **Pyodide** (sandboxed WebAssembly Python)
   - If the code calls `llm_query("sub-task")`, a **sub-agent** is spawned recursively
   - If the code calls `FINAL(result)`, the agent returns that value
4. **Every step is logged** to a `.jsonl` file in `logs/`
5. **The web UI** tails this log file via SSE and renders it as a live tree

### System Prompts

Located in `src/prompt.ts`:

- **`SYSTEM_PROMPT`** — Used by all agents except the deepest leaf. Instructs the LLM to write Python, use `llm_query()` for sub-tasks, chunk large contexts, and call `FINAL()` when done.
- **`LEAF_AGENT_SYSTEM_PROMPT`** — Used by the deepest agents (at `max_depth`). Same as above but **without** `llm_query()` — they must solve tasks directly.

---

## Input Formats

The input is always a **plain string**. Embed any data format directly in the query:

```python
# Simple instruction
result = fast_rlm.run("Name 10 fruits and count the letter r")

# With CSV data
csv = open("sales.csv").read()
result = fast_rlm.run(f"Analyze this CSV:\n{csv}")

# With JSON
result = fast_rlm.run(f"Summarize this data:\n{json.dumps(my_data)}")

# The web UI handles file upload automatically — it prepends file contents to your query
```

---

## Project Structure

```
fast-rlm/
├── .env                     # ← NEW: Ollama/OpenRouter connection
├── run_local.py             # ← NEW: CLI entry point
├── app/
│   ├── server.py            # ← NEW: Flask backend + SSE
│   └── index.html           # ← NEW: Web UI
├── rlm_config.yaml          # ← MODIFIED: local model config
├── fast_rlm/
│   ├── __init__.py
│   ├── _runner.py            # Python → Deno bridge
│   └── _cli.py               # fast-rlm-log CLI
├── src/
│   ├── subagents.ts          # Core recursive engine
│   ├── call_llm.ts           # LLM API calls
│   ├── prompt.ts             # System prompts
│   ├── logging.ts            # JSONL log writer
│   └── ui.ts                 # Terminal display
├── tui_log_viewer/
│   └── src/index.tsx         # ← MODIFIED: fixed cost crash
├── logs/                     # Run logs (auto-created)
└── .venv/                    # Python virtual environment
```

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `command not found: deno` | Run `export PATH="$HOME/.deno/bin:$PATH"` |
| `command not found: bun` | Run `export PATH="$HOME/.bun/bin:$PATH"` |
| Port 5000 in use | We use port 5001 (macOS AirPlay uses 5000) |
| `Log file did not appear` | Make sure Ollama is running: `ollama run qwen2.5-coder:7b` |
| TUI shows `$NaN` | Already fixed in `tui_log_viewer/src/index.tsx` |
| Model gives wrong output | 7B models struggle with complex RLM prompts — try a bigger model or OpenRouter |
| `UnicodeDecodeError` on venv | Use `uv` instead of standard `venv` |
