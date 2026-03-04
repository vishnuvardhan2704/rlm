<p align="center">
  <h1 align="center">⚡ fast-rlm</h1>
  <p align="center"><strong>A High-Performance Recursive Language Model Framework</strong></p>
  <p align="center">
    <em>Empower LLMs to write code, execute it in a secure sandbox, and spawn sub-agents recursively to solve complex multi-step tasks.</em>
  </p>
  <p align="center">
    <a href="https://arxiv.org/abs/2512.24601">📄 Paper</a> · 
    <a href="https://avbiswas.github.io/fast-rlm/">📚 Docs</a> · 
    <a href="https://github.com/avbiswas/fast-rlm">🔗 GitHub</a>
  </p>
</p>

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
  - [System Architecture Diagram](#system-architecture-diagram)
  - [Data Flow: Query Lifecycle](#data-flow-query-lifecycle)
  - [Recursive Agent Execution Loop](#recursive-agent-execution-loop)
- [Repository Structure](#repository-structure)
- [Configuration Reference](#configuration-reference)
  - [rlm_config.yaml](#rlm_configyaml)
  - [Environment Variables (.env)](#environment-variables-env)
- [Setup & Installation](#setup--installation)
- [Usage](#usage)
  - [Web UI (Recommended)](#web-ui-recommended)
  - [Command Line](#command-line)
  - [Python API](#python-api)
- [Technical Deep Dive](#technical-deep-dive)
  - [The Pyodide Sandbox](#the-pyodide-sandbox)
  - [System Prompts & Agent Behavior](#system-prompts--agent-behavior)
  - [map_query: Parallel Sub-Agent Processing](#map_query-parallel-sub-agent-processing)
  - [Logging & Real-Time Streaming](#logging--real-time-streaming)
- [File Reference](#file-reference)
- [Troubleshooting](#troubleshooting)

---

## Overview

**fast-rlm** implements the Recursive Language Model (RLM) architecture — a paradigm where an LLM is given two key capabilities:

1. **A Python REPL Sandbox** — The LLM writes Python code, executes it immediately in a WebAssembly sandbox (Pyodide), and observes the output. This is analogous to a human using a Jupyter notebook.

2. **Recursive Sub-Agents (`llm_query`)** — If a task is too large for a single context window, the LLM can programmatically spawn sub-agents to handle subtasks. Each sub-agent operates in its own sandbox and can spawn further sub-agents, up to a configurable depth limit.

This approach enables smaller, cheaper models (local 7B models or affordable API models) to solve problems that would normally require massive context windows — by **decomposing** the problem rather than brute-forcing it with a single large prompt.

### Key Features

| Feature | Description |
|---------|-------------|
| **Recursive Agents** | LLM-driven task decomposition with configurable depth limits |
| **Secure WASM Sandbox** | Code executes in Pyodide (Python → WebAssembly), isolated from the host filesystem |
| **Parallel Execution** | Sub-agents run concurrently via `asyncio.gather` for 5-10× speedups |
| **Multi-Provider Support** | Works with Ollama (local), OpenRouter, or any OpenAI-compatible API |
| **Live Web UI** | Real-time agent tree visualization via Server-Sent Events |
| **TUI Log Viewer** | Terminal-based interactive log viewer (React/OpenTUI) |
| **Token Budget Controls** | Hard limits on completion tokens, prompt tokens, and monetary cost |
| **Structured JSONL Logging** | Every agent action recorded for debugging and analysis |

---

## Architecture

### System Architecture Diagram

```mermaid
graph TB
    subgraph "User Interfaces"
        UI_WEB["🌐 Web UI<br/>(app/index.html)"]
        UI_CLI["💻 CLI<br/>(run_local.py)"]
        UI_API["🐍 Python API<br/>(fast_rlm.run())"]
    end

    subgraph "Python Orchestration Layer"
        FLASK["Flask Server<br/>(app/server.py)<br/>Routes: /run, /stream, /abort"]
        RUNNER["Python SDK<br/>(fast_rlm/_runner.py)<br/>Config merge, Deno subprocess"]
    end

    subgraph "TypeScript Engine (Deno Runtime)"
        SUBAGENTS["subagents.ts<br/>━━━━━━━━━━━━━━━━━<br/>Recursive agent loop<br/>Pyodide lifecycle<br/>Step execution<br/>Budget enforcement"]
        CALL_LLM["call_llm.ts<br/>━━━━━━━━━━━━━━━━━<br/>OpenAI API client<br/>Code block extraction<br/>Usage tracking"]
        PROMPT["prompt.ts<br/>━━━━━━━━━━━━━━━━━<br/>SYSTEM_PROMPT<br/>LEAF_AGENT_SYSTEM_PROMPT<br/>Defensive coding rules"]
        LOGGING["logging.ts<br/>━━━━━━━━━━━━━━━━━<br/>Pino JSONL writer<br/>Logger class"]
        UI_TS["ui.ts<br/>━━━━━━━━━━━━━━━━━<br/>Terminal panels<br/>Spinners & colors"]
        USAGE["usage.ts<br/>━━━━━━━━━━━━━━━━━<br/>Global token counter"]
    end

    subgraph "Execution Layer"
        PYODIDE["🐍 Pyodide<br/>(Python in WebAssembly)<br/>REPL sandbox with:<br/>context, llm_query,<br/>map_query, FINAL"]
        LLM["🤖 LLM API<br/>(Ollama / OpenRouter /<br/>Any OpenAI-compatible)"]
    end

    subgraph "Storage"
        LOGS["📝 logs/*.jsonl<br/>Structured JSONL events"]
        CONFIG["⚙️ rlm_config.yaml"]
        ENV[".env<br/>API keys & endpoints"]
    end

    UI_WEB -->|"POST /run"| FLASK
    UI_WEB -->|"SSE /stream"| FLASK
    UI_CLI --> RUNNER
    UI_API --> RUNNER

    FLASK -->|"background thread"| RUNNER
    RUNNER -->|"subprocess"| SUBAGENTS

    SUBAGENTS --> CALL_LLM
    SUBAGENTS --> PYODIDE
    SUBAGENTS --> LOGGING
    SUBAGENTS --> UI_TS
    SUBAGENTS --> USAGE
    CALL_LLM --> PROMPT
    CALL_LLM --> LLM

    PYODIDE -->|"llm_query()"| SUBAGENTS
    LOGGING --> LOGS
    SUBAGENTS --> CONFIG
    CALL_LLM --> ENV

    FLASK -->|"tail & SSE"| LOGS

    style SUBAGENTS fill:#1a1a2e,color:#e0e0ff,stroke:#4a4aff
    style PYODIDE fill:#0d3b2e,color:#b0ffb0,stroke:#40cc40
    style LLM fill:#3b0d0d,color:#ffb0b0,stroke:#cc4040
```

### Data Flow: Query Lifecycle

```mermaid
sequenceDiagram
    participant User
    participant Flask as Flask Server
    participant Runner as _runner.py
    participant Deno as subagents.ts
    participant LLM as LLM API
    participant Pyodide as Pyodide Sandbox
    participant Log as JSONL Log

    User->>Flask: POST /run {query, config}
    Flask->>Runner: fast_rlm.run(query, config)
    Runner->>Deno: deno run src/subagents.ts (stdin: query)

    Note over Deno: Initialize Pyodide sandbox<br/>Set context = query<br/>Inject llm_query, map_query, FINAL

    Deno->>Log: agent_start event
    Deno->>LLM: Step 0 context preview → Generate code
    LLM-->>Deno: ```repl\n...python code...\n```
    Deno->>Pyodide: Execute extracted Python code
    Pyodide-->>Deno: stdout output + __final_result__
    Deno->>Log: execution_result event

    alt Model calls llm_query()
        Pyodide->>Deno: llm_query("sub-task + context")
        Note over Deno: Spawn recursive sub-agent<br/>(depth + 1)
        Deno->>LLM: Sub-agent prompt
        LLM-->>Deno: Sub-agent code
        Deno->>Pyodide: Execute sub-agent code
        Pyodide-->>Deno: FINAL(result)
        Deno-->>Pyodide: Return result to parent
    end

    alt Model calls FINAL()
        Deno->>Log: final_result event
        Deno-->>Runner: JSON output file
        Runner-->>Flask: {results, usage, log_file}
        Flask-->>User: SSE stream + final result
    end
```

### Recursive Agent Execution Loop

```mermaid
flowchart TD
    START["Agent Start<br/>(depth=N)"] --> INIT["Initialize Pyodide<br/>Set context variable<br/>Inject helpers"]
    INIT --> STEP0["Step 0: Show context preview<br/>to LLM via chat message"]
    STEP0 --> LLM_CALL["Send messages to LLM<br/>(system prompt + history)"]
    LLM_CALL --> EXTRACT["Extract ```repl``` code blocks"]

    EXTRACT --> HAS_CODE{Code found?}
    HAS_CODE -->|No| EMPTY["Guardrail: empty code<br/>→ warn model"]
    EMPTY --> BUDGET_CHECK

    HAS_CODE -->|Yes| EXEC["Execute Python in Pyodide"]
    EXEC --> CHECK_FINAL{"FINAL() called?"}

    CHECK_FINAL -->|Yes| VALIDATE{"Result valid<br/>(non-empty)?"}
    VALIDATE -->|Yes| DONE["✅ Return result<br/>Log final_result"]
    VALIDATE -->|No| REJECT["Guardrail: trivial result<br/>→ force retry"]
    REJECT --> BUDGET_CHECK

    CHECK_FINAL -->|No| BUDGET_CHECK{"Budget OK?<br/>Steps < max?"}
    BUDGET_CHECK -->|Yes| LLM_CALL
    BUDGET_CHECK -->|No| FATAL["❌ Fatal: budget exceeded<br/>or step limit hit"]

    style START fill:#1a1a2e,color:#fff
    style DONE fill:#0d3b2e,color:#fff
    style FATAL fill:#3b0d0d,color:#fff
```

---

## Repository Structure

```
fast-rlm/
├── src/                          # TypeScript Engine (Deno)
│   ├── subagents.ts              # Core recursive agent loop (455 lines)
│   ├── call_llm.ts               # OpenAI API client & code extraction (126 lines)
│   ├── prompt.ts                 # System prompts for primary & leaf agents (256 lines)
│   ├── logging.ts                # Pino JSONL structured logger (174 lines)
│   ├── ui.ts                     # Terminal UI with boxen panels (208 lines)
│   ├── usage.ts                  # Global token/cost tracker (41 lines)
│   └── view_logs.ts              # CLI log viewer (tree/stats/linear) (224 lines)
│
├── fast_rlm/                     # Python Package (pip installable)
│   ├── __init__.py               # Exports: RLMConfig, run
│   ├── _runner.py                # Python→Deno bridge, config merge, subprocess
│   └── _cli.py                   # `fast-rlm-log` CLI entry point
│
├── app/                          # Web Interface
│   ├── server.py                 # Flask backend (SSE streaming, file upload, abort)
│   └── index.html                # Vanilla JS frontend (live agent tree)
│
├── examples/                     # Example Scripts
│   ├── parallel_r_count.py       # Multi-category parallel sub-agent example
│   ├── podcast.py                # Lex Fridman podcast analysis example
│   ├── counting_r_test.py        # Basic R-counting test (Python)
│   └── counting_r_test.ts        # Basic R-counting test (TypeScript)
│
├── benchmarks/                   # Benchmark Suites
│   ├── longbench_benchmark.py    # LongBench NarrativeQA benchmark
│   └── oolong_synth_benchmark.py # OolongBench synthetic benchmark
│
├── scripts/                      # Utility Scripts
│   └── agent_timeline.py         # Visualize agent concurrency from logs
│
├── tui_log_viewer/               # Terminal Log Viewer (Bun + React/OpenTUI)
│   ├── src/index.tsx             # TUI entry point
│   ├── package.json              # Bun dependencies
│   └── tsconfig.json             # TypeScript config
│
├── logs/                         # Runtime log output (gitignored)
├── sample_logs/                  # Example JSONL logs for reference
├── data/                         # Test data files
│   └── testcontext.txt           # D&D transcript (152KB test context)
│
├── rlm_config.yaml               # Master configuration
├── .env                          # API keys & endpoints
├── deno.json                     # Deno tasks & import map
├── pyproject.toml                # Python package build config
├── deno.lock                     # Deno dependency lock
├── uv.lock                       # Python dependency lock
├── run_local.py                  # Quick-start CLI runner
├── viewlog                       # Shell shortcut for TUI viewer
└── .gitignore                    # Git exclusions
```

---

## Configuration Reference

### `rlm_config.yaml`

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `primary_agent` | `string` | `"deepseek-coder-v2:16b"` | Model name for the root agent |
| `sub_agent` | `string` | `"qwen2.5-coder:7b"` | Model name for recursive sub-agents |
| `max_depth` | `int` | `3` | Maximum recursion depth (0 = root only) |
| `max_calls_per_subagent` | `int` | `10` | Max code-execute cycles per agent before forced stop |
| `truncate_len` | `int` | `2000` | Characters shown from REPL output back to the LLM |
| `max_completion_tokens` | `int` | `50000` | Cumulative completion token budget across all steps |
| `max_prompt_tokens` | `int` | `200000` | Cumulative prompt token budget |
| `max_money_spent` | `float` | `1.0` | Hard dollar limit (for paid APIs). Set `0.0` for local Ollama |
| `api_max_retries` | `int` | `3` | API retry attempts on failure |
| `api_timeout_ms` | `int` | `600000` | API call timeout in milliseconds (10 min default) |

### Environment Variables (`.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `RLM_MODEL_API_KEY` | Yes | API key for the primary agent. Use `"ollama"` for local models |
| `RLM_MODEL_BASE_URL` | Yes | Base URL for primary agent API. `http://localhost:11434/v1` for Ollama |
| `RLM_SUB_MODEL_API_KEY` | No | Separate API key for sub-agents (falls back to `RLM_MODEL_API_KEY`) |
| `RLM_SUB_MODEL_BASE_URL` | No | Separate base URL for sub-agents (falls back to `RLM_MODEL_BASE_URL`) |
| `OPENROUTER_API_KEY` | No | Legacy fallback for OpenRouter |

---

## Setup & Installation

### Prerequisites

| Tool | Purpose | Install Command |
|------|---------|----------------|
| **Python 3.10+** | Web server, Python SDK | `curl -LsSf https://astral.sh/uv/install.sh \| sh` |
| **Deno** | TypeScript engine runtime | `curl -fsSL https://deno.land/install.sh \| sh` |
| **Ollama** | Local LLM inference (optional) | `curl -fsSL https://ollama.com/install.sh \| sh` |
| **Bun** | TUI log viewer only (optional) | `curl -fsSL https://bun.sh/install \| bash` |

### Quick Start

```bash
# 1. Clone and enter the project
cd fast-rlm

# 2. Create virtual environment and install
uv venv
source .venv/bin/activate
uv pip install -e .

# 3. Configure .env for local Ollama
cat > .env << 'EOF'
RLM_MODEL_API_KEY=ollama
RLM_MODEL_BASE_URL=http://localhost:11434/v1
RLM_SUB_MODEL_API_KEY=ollama
RLM_SUB_MODEL_BASE_URL=http://localhost:11434/v1
EOF

# 4. Pull a model (if using Ollama)
ollama pull qwen2.5-coder:7b

# 5. Start the Web UI
python app/server.py
# Open http://localhost:5001
```

---

## Usage

### Web UI (Recommended)

```bash
source .venv/bin/activate
python app/server.py
```

Open `http://localhost:5001`. The UI provides:
- **Query input** with optional file upload (dragged files are prepended to the query)
- **Model configuration** override (primary/sub agent, depth, budget)
- **Live agent tree** — real-time visualization of code execution, sub-agent spawning, and results
- **Abort button** — kills running Deno processes and flushes Ollama models from RAM

### Command Line

Edit the query in `run_local.py`, then:

```bash
python run_local.py
```

### Python API

```python
import fast_rlm

config = fast_rlm.RLMConfig()
config.primary_agent = "deepseek-coder-v2:16b"
config.sub_agent = "qwen2.5-coder:7b"
config.max_depth = 3

result = fast_rlm.run(
    "Analyze this transcript and list all unique speakers.",
    prefix="my_run",
    config=config,
    verbose=True
)

print(result["results"])   # The agent's final answer
print(result["usage"])     # Token usage statistics
print(result["log_file"])  # Path to JSONL log
```

---

## Technical Deep Dive

### The Pyodide Sandbox

The agent's Python code does **not** execute on the host system. Instead, `subagents.ts` loads [Pyodide](https://pyodide.org) — a full CPython interpreter compiled to WebAssembly — inside the Deno runtime.

**Pre-injected globals:**

| Global | Type | Description |
|--------|------|-------------|
| `context` | `str` | The query/data passed to this agent |
| `llm_query(prompt)` | `async function` | Spawns a recursive sub-agent. Returns the sub-agent's `FINAL()` result |
| `map_query(query, data, chunk_size=5000)` | `async function` | Splits `data` into chunks, sends each to a parallel sub-agent, filters garbage results |
| `FINAL(result)` | `function` | Returns the final answer to the parent agent or user |

**Auto-imported modules:** `re`, `json`, `math`, `datetime`, `collections`, `asyncio`, `typing` (all of `*`)

### System Prompts & Agent Behavior

Two system prompts control agent behavior (defined in `src/prompt.ts`):

| Prompt | Used When | Key Rules |
|--------|-----------|-----------|
| `SYSTEM_PROMPT` | Root and intermediate agents | Use `map_query` for contexts >10K chars. Use `asyncio.gather` for parallelism. Call `FINAL()` when done. |
| `LEAF_AGENT_SYSTEM_PROMPT` | Agents at `max_depth` | No access to `llm_query`. Must solve the task with Python only. Must call `FINAL()`. |

**Defensive coding rules** (enforced in both prompts):
- Always use `try/except` when parsing data
- Always use `dict.get(key, default)` instead of `dict[key]`
- Always validate `llm_query()` return types with `isinstance()`

### map_query: Parallel Sub-Agent Processing

`map_query` is the primary tool for processing large contexts. It is defined in Python inside `subagents.ts`:

```python
results = await map_query("Extract all speaker names", context, chunk_size=5000)
```

**How it works:**
1. Splits `data` into chunks of `chunk_size` characters (default: 5,000)
2. Creates one `llm_query()` call per chunk, prefixed with the task instruction
3. Runs all calls in parallel via `asyncio.gather`
4. Filters out garbage results (empty dicts, `None`, strings containing "no meaningful data")
5. Returns the filtered list of results

**Why 5,000 character chunks?** Small models (7B parameters) have limited effective context windows. Even if the model can technically accept 32K tokens, its comprehension degrades rapidly beyond a few thousand characters. The 5K default ensures each sub-agent receives a digestible chunk.

### Logging & Real-Time Streaming

Every agent action is logged as a JSON line to `logs/<prefix>_<timestamp>.jsonl`:

```json
{"event_type": "agent_start", "run_id": "...", "depth": 0}
{"event_type": "execution_result", "step": 1, "code": "...", "output": "...", "hasError": false}
{"event_type": "final_result", "result": "..."}
```

The Flask server tails this file and pushes events to the frontend via **Server-Sent Events (SSE)**, enabling real-time visualization.

**Log analysis tools:**
- `fast-rlm-log <file.jsonl> --stats` — Summary statistics
- `fast-rlm-log <file.jsonl> --tui` — Interactive terminal viewer
- `python scripts/agent_timeline.py <file.jsonl>` — Agent concurrency timeline

---

## File Reference

### Core Engine (`src/`)

| File | Lines | Description |
|------|-------|-------------|
| `subagents.ts` | 455 | **The brain.** Loads config from YAML, initializes Pyodide, manages the step loop (generate code → execute → check FINAL → repeat). Handles recursion depth, token budgets, guardrails (empty code, trivial results), and the llm_query/map_query bridge between JS and Python. |
| `call_llm.ts` | 126 | OpenAI-compatible API client. Sends system prompt + message history, receives completion, extracts Python code from ````repl` fences. Handles separate API keys/URLs for primary vs sub-agents. |
| `prompt.ts` | 256 | Two exported template literals: `SYSTEM_PROMPT` (full agent with llm_query access, map_query examples, defensive coding rules) and `LEAF_AGENT_SYSTEM_PROMPT` (no recursion, must solve directly). |
| `logging.ts` | 174 | Pino-based JSONL logger. `Logger` class emits: `agent_start`, `llm_start`, `code_generated`, `execution_result`, `final_result`, `agent_end`. Also drives the terminal UI via `printStep()`. |
| `ui.ts` | 208 | Terminal rendering using `boxen` (rounded panels), `chalk` (colors), and `yocto-spinner`. Formats code with line numbers, output with error highlighting, and usage summaries. |
| `usage.ts` | 41 | Singleton accumulator for prompt/completion/cached/reasoning tokens and cost. `trackUsage()` adds, `getTotalUsage()` reads, `resetUsage()` clears. |
| `view_logs.ts` | 224 | CLI log viewer. Parses JSONL, builds a run tree (parent→child relationships), and can print as tree, linear list, or summary statistics. |

### Python Layer (`fast_rlm/`)

| File | Lines | Description |
|------|-------|-------------|
| `_runner.py` | 178 | `RLMConfig` dataclass (all 10 config fields with defaults). `run()` function: merges config defaults with overrides, writes temp YAML, launches Deno subprocess, reads JSON output. Handles both pip-installed (`_engine/`) and dev-install paths. |
| `_cli.py` | 96 | Implements `fast-rlm-log` command. `--stats` mode prints summary in Python. `--tui` mode launches the Bun-based TUI viewer. |
| `__init__.py` | 4 | Re-exports `RLMConfig` and `run`. |

### Web Interface (`app/`)

| File | Lines | Description |
|------|-------|-------------|
| `server.py` | 278 | Flask app with routes: `GET /` (serve HTML), `GET /config` (return YAML config), `POST /run` (start background thread), `GET /stream/<id>` (SSE tail of JSONL), `POST /abort/<id>` (kill Deno + flush Ollama). |
| `index.html` | ~1500 | Zero-framework frontend. Drag-and-drop file upload, config override form, real-time agent tree built from SSE events, collapsible depth visualization, abort button. |

---

## Troubleshooting

| Problem | Cause | Fix |
|---------|-------|-----|
| `NameError: name 'Set' is not defined` | Pyodide sandbox missing typing imports | **Fixed** — `from typing import *` is auto-imported |
| `TypeError: unhashable type: 'pyodide.ffi.JsProxy'` | `llm_query` returned JS objects, not Python | **Fixed** — results converted via `pyodide.toPy()` |
| `Completion token budget exceeded` | `max_completion_tokens` too low for multi-step runs | Increase in `rlm_config.yaml` or Web UI config (default: 50,000) |
| Model ignores `map_query` and writes manual loops | Prompt not strong enough for small models | Increase model size or use OpenRouter with a stronger model |
| Sub-agents return empty results | Chunks too large for small model's context window | Reduce `chunk_size` in `map_query` call (default: 5,000) |
| `Error: The module's source code could not be parsed` | Syntax error in `prompt.ts` template string | Check for trailing characters after closing backtick |
| Ollama very slow (< 3 tok/s) | Model too large for available RAM, spilling to disk | Use a smaller model (7B for 16GB RAM) or switch to OpenRouter |
| `Log file not found` on Web UI | Ollama not running or model not pulled | Run `ollama pull <model-name>` first |
| `Deno is required but not found` | Deno not on PATH | Add `~/.deno/bin` to PATH in your shell profile |

---

## Hardware Recommendations

| RAM | Recommended Model | Notes |
|-----|--------------------|-------|
| **8GB** | API only (OpenRouter) | Local models will be too slow |
| **16GB** | `qwen2.5-coder:7b` | Fits in memory with room for OS |
| **32GB** | `deepseek-coder-v2:16b` | Good balance of quality and speed |
| **64GB+** | `qwen3-coder:30b` | Best local quality; use as primary with 7B sub-agent |

---

## License

See [LICENSE](LICENSE) for details.

## Acknowledgments

Based on the Recursive Language Model architecture described in [arXiv:2512.24601](https://arxiv.org/abs/2512.24601).
