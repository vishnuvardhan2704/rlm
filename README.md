# fast-rlm: Recursive LLM Agent Architecture

**fast-rlm** is a high-performance framework for building recursive Large Language Model (LLM) agents. It empowers an LLM to write and execute Python code in a secure sandbox, analyze the output, and spawn sub-agents recursively to solve increasingly complex, multi-step tasks. 

If you are new to the project, this guide will explain everything from the core philosophy to the underlying technical architecture, so you understand exactly how `fast-rlm` works under the hood.

---

## 🧠 The Core Concept: Recursive Agents

At its heart, `fast-rlm` gives an LLM two superpowers:
1. **A Python REPL Sandbox:** The LLM can write Python code, execute it immediately, and see the results (just like a human using a Jupyter notebook).
2. **Recursion (`llm_query`):** If a task is too big, the LLM can write code that calls `llm_query("sub-task")`. This spawns a completely new "sub-agent" to handle that piece of the puzzle. That sub-agent can also spawn sub-agents, up to a configured `max_depth`.

This approach breaks down massive problems into smaller, manageable chunks that smaller/cheaper models (like local 7B models or affordable cloud APIs) can solve reliably.

---

## 🏗️ Technical Architecture

How do these pieces fit together? `fast-rlm` uses a hybrid **Python + TypeScript** architecture to maximize speed and security.

### 1. The Python Wrapper
When you run a query using `fast_rlm.run("some prompt")`, it starts in standard Python (`fast_rlm/_runner.py`). This wrapper prepares your configuration and spins up the core engine as a standalone process.

### 2. The Core Engine (Deno + TypeScript)
The actual agent logic runs in **Deno** (a fast, modern TypeScript runtime), located in `src/subagents.ts`. 
- **Why Deno?** Deno natively supports WebAssembly (WASM), which is crucial for the sandbox. It's also incredibly fast at handling asynchronous LLM API calls.
- **The Event Loop:** Deno sends a prompt to the LLM (via Ollama or OpenRouter). The LLM replies with a planned approach and a block of Python code wrapped in ` ```repl ` tags.
- **Execution:** Deno extracts this code.

### 3. The Secure Sandbox (Pyodide)
Deno does NOT run the generated Python code on your actual hard drive. That would be wildly unsafe. Instead, it spins up **Pyodide** (Python compiled to WebAssembly) *inside* Deno memory. 
- The generated code runs strictly inside this WASM sandbox.
- It cannot read or delete your private files.
- If the code contains `llm_query("...")`, Pyodide intercepts it and asks Deno to spin up a new LLM agent to handle the request.

### 4. Real-time Logging & UI Streaming State
Every time an agent starts, writes code, executes it, or finishes, Deno writes a JSONLine (JSONL) event to a log file in the `logs/` directory.

The included **Flask Web Server** (`app/server.py`) tails this log file in real-time. It pushes these events via Server-Sent Events (SSE) to the frontend (`app/index.html`), which draws a beautiful, collapsible tree UI showing exactly what the agents are thinking and doing live.

---

## 🗂️ File Structure Breakdown

Here is a tour of the repository.

### Front-facing & Python Interfaces
* `run_local.py`: The simplest way to run a query from the terminal. 
* `app/server.py`: The Flask web server. It handles file uploads, triggers runs in a background thread, and streams logs to the frontend.
* `app/index.html`: A vanilla JS/HTML frontend. Uses zero external framework dependencies for maximum speed. Plots the agent tree in real time.
* `.env`: Where you put your API keys and endpoints (`RLM_MODEL_BASE_URL` and `RLM_MODEL_API_KEY`).
* `rlm_config.yaml`: The master configuration file where you set model names, max recursion depth, budgets, and timeouts.
* `NEW_readme.md` / `README.md`: You are here.

### The Deno / TypeScript Engine (`src/`)
* `src/subagents.ts`: The absolute brain of the operation. Contains the `subagent()` recursive function loop that manages the REPL, injects Pyodide, handles LLM responses, and manages depth/budgets.
* `src/call_llm.ts`: Handles the actual HTTP communication with the LLM API (OpenAI compatibility layer used for both OpenRouter and local Ollama), tracking cost and token usage.
* `src/prompt.ts`: The master instructions fed to the LLM. It contains `SYSTEM_PROMPT` (teaches the LLM to write code and use `llm_query`) and `LEAF_AGENT_SYSTEM_PROMPT` (the prompt used when the agent is at max depth, forbidding further recursion).
* `src/logging.ts`: Writes the structured JSONL events (agent_start, code_generated, execution_result) to disk.

### Internal Python Package (`fast_rlm/`)
* `fast_rlm/_runner.py`: The Python bridge that calls Deno using `subprocess`.
* `fast_rlm/_cli.py`: The code backing the `fast-rlm-log` terminal command.

### The TUI Log Viewer (`tui_log_viewer/`)
* A React-based terminal UI (built on Ink/OpenTUI) to visualize logs interactively in your terminal if you prefer that over the Web UI.

---

## 🚀 Setup & Installation

You need a few runtimes installed because of the hybrid architecture.

### 1. Install Prerequisites
* **Python (uv recommended):** For the web server and wrapper. `curl -LsSf https://astral.sh/uv/install.sh | sh`
* **Deno:** For the core agent engine. `curl -fsSL https://deno.land/install.sh | sh`
* **Bun:** (Only required if you want the TUI log viewer). `curl -fsSL https://bun.sh/install | bash`
* **Ollama:** (Optional, if running local models). `curl -fsSL https://ollama.com/install.sh | sh`

*Make sure you restart your terminal or source your profiles so `deno` and `bun` are on your `PATH`.*

### 2. Install Dependencies
Navigate to the root folder.
```bash
# Create a virtual environment and install dependencies
uv venv
source .venv/bin/activate
uv pip install -e .
```

### 3. Configure the Environment
Copy or edit the `.env` file for your primary LLM source.

**For Local Ollama (Free but demands heavy RAM/GPU):**
```env
RLM_MODEL_API_KEY=ollama
RLM_MODEL_BASE_URL=http://localhost:11434/v1
```

**For OpenRouter (Recommended: cheap, fast, access to DeepSeek/Claude/GPT):**
```env
RLM_MODEL_API_KEY=sk-or-v1-your-key-here
RLM_MODEL_BASE_URL=https://openrouter.ai/api/v1
```

Edit `rlm_config.yaml` to specify the model string (e.g., `"deepseek/deepseek-chat"` for OpenRouter, or `"qwen2.5-coder:7b"` for Ollama).

---

## 🎮 Using the Application

### Method 1: The Visual Web UI (Recommended)
This gives you a beautiful interface, drag-and-drop file support, and live traces.
```bash
# Activate your venv if not active
source .venv/bin/activate

# Start the server (runs on port 5001)
python app/server.py
```
Open `http://localhost:5001` in your browser.

### Method 2: The Command Line
Edit the query block in `run_local.py`, then run:
```bash
python run_local.py
```
Wait for the run to finish. It will print the final output and the path to a `.jsonl` log file.

### Method 3: Parsing Past Logs (The TUI)
If you rely on Method 2, you can replay the thought process using the terminal UI:
```bash
# Must have bun installed and on your PATH
fast-rlm-log logs/your-log-file-name.jsonl --tui
```
*(Press `q` to exit, use arrow keys to navigate the agent tree).*

---

## ⚙️ Configuration & Hardware

### `rlm_config.yaml` Settings explained:
- **`max_calls_per_subagent`**: How many times an agent can write code, fail, and try again before giving up (prevents infinite loops).
- **`max_depth`**: The maximum depth of the recursion tree. `depth = 0` is the root agent. `depth = 2` means a sub-agent of a sub-agent. High depths solve harder problems but consume exponentially more tokens.
- **`max_money_spent`**: A hard safety limit in dollars (useful for OpenRouter APIs) to prevent runaway costs. Set to `0.0` for unlimited local runs.
- **`api_timeout_ms`**: Keep this high (e.g., 120000ms) for local models, which take time to boot into VRAM.

### Optimizing for Hardware (Mac unified memory)
Local models consume massive amounts of memory. If you run `qwen3-coder:30b` (18GB size) on a Mac Mini with 16GB RAM, it will spill over into CPU paging, making execution incredibly slow (3 tokens/sec vs 30 tokens/sec).
- **For 16GB RAM:** Stick to 7B parameter models (like `qwen2.5-coder:7b`).
- **For larger models:** Use an API via OpenRouter. You get access to massive 600B+ parameter models for fractions of a penny, executing instantly.

---

## 🛠️ Extending `fast-rlm`

The system is highly modular:
- **Change how the agent thinks:** Edit `src/prompt.ts`. You can add rules, change the required output formatting, or forbid certain actions.
- **Change how subagents are executed:** Edit `src/subagents.ts`.
- **Change the UI colors/layout:** The HTML frontend uses zero frameworks. You can style the tree by editing `app/index.html` directly.

Happy coding! Build something amazing.
