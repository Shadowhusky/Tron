<h1 align="center">Tron — Your terminal, with an AI agent</h1>
<img width="1440" height="900" alt="Tron with a live zsh session and the agent panel" src="docs/design/workspace.png" />

<h3 align="center">Write code, run commands, and manage remote servers in one open-source terminal.</h3>

<p align="center">
  <a href="https://github.com/Shadowhusky/Tron/stargazers"><img src="https://img.shields.io/github/stars/Shadowhusky/Tron?style=flat&color=yellow" alt="Stars" /></a>
  <a href="https://github.com/Shadowhusky/Tron/blob/main/LICENSE"><img src="https://img.shields.io/github/license/Shadowhusky/Tron?style=flat" alt="License" /></a>
  <a href="https://github.com/Shadowhusky/Tron/releases"><img src="https://img.shields.io/github/v/release/Shadowhusky/Tron?style=flat&color=blue" alt="Release" /></a>
</p>

<p align="center">
  <a href="https://tronai.dev"><strong>Website</strong></a> · <a href="https://github.com/Shadowhusky/Tron/releases">Download</a> · <a href="https://github.com/Shadowhusky/Tron/issues">Issues</a>
</p>

---

<p align="center">
  <em>Use the built-in web server to access your terminal from a phone.</em>
</p>
<p align="center">
  <img src="screenshots/mobile-web.jpg" width="280" />
</p>

## Why Tron?

**You choose where the model runs.** The terminal and web server run on your computer. A cloud model receives the prompt and context used for a request. Choose a local provider to keep inference on your machine.

- **Desktop and web** — run the app on macOS, Windows or Linux. Enable the web server to connect over a trusted private network.
- **Project context** — attach selected text, terminal output or a command result to a question.
- **Agent controls** — review proposed actions, queue follow-ups and stop a turn. A canceled turn stays marked as stopped.
- **Local or cloud models** — connect a provider, discover available models and test the connection before saving it.
- **Remote terminals** — use SSH or open your shell in a browser. The command field stays editable during network delays.
- **Session recovery** — save tabs and reconnect to the running server after a brief interruption.

 

https://github.com/user-attachments/assets/3f83279e-21ea-4b1e-b5a2-786d14d637e5



## Demo

| Terminal & Split Panes | AI Agent |
|:---:|:---:|
| ![Terminal](screenshots/demo-terminal.gif) | ![Agent](screenshots/demo-agent.gif) |

| Agent View | Input Modes |
|:---:|:---:|
| ![Agent View](screenshots/demo-agent-view.gif) | ![Modes](screenshots/demo-modes.gif) |

| Themes | SSH |
|:---:|:---:|
| ![Themes](screenshots/demo-themes.gif) | ![SSH](screenshots/demo-ssh.gif) |

| Web Server |
|:---:|
| ![Web Server](screenshots/demo-web-server.gif) |

## Getting Started

[Download the latest desktop release](https://github.com/Shadowhusky/Tron/releases/latest) or [try the interactive demo](https://tronai.dev/#demo). The demo uses a sample project and scripted responses.

To build from source, use Node.js 22 with npm. A model is optional.

```bash
git clone https://github.com/Shadowhusky/Tron.git
cd Tron && npm ci

# Desktop app
npm run dev

# Web app (self-hosted)
npm run dev:web
```

Tron opens directly into a shell. Click the Tron mark or choose **Guided Setup** in the command palette to set the theme and connect a model. You can skip setup and use the terminal on its own. [Preview Guided Setup](docs/design/setup.png) or [see the phone layout](docs/design/setup-phone.png).

### Working with the agent panel

Open the command palette with `⌘P`, split a pane with `⌘D`, or toggle the agent with `⌘.` on macOS. Drag the divider or focus it and use the arrow keys to resize the panel. Double-click to reset the width. On narrow screens, close the panel to return to the shell. The greeting makes room for long output and full-screen terminal programs. Choose **Hide Session Greeting** in the palette to turn it off.

| Mode | What happens when you send |
| --- | --- |
| Ask | Get a streamed answer without tools. **Insert in input** copies a suggested shell command into the command field for review. |
| Plan | Get a proposed sequence of steps without tools. **Use plan in Agent** prepares a follow-up you can edit before sending. |
| Agent | Work in the active terminal using the selected model and the session's tool permissions. **Review my changes** prepares a Git review request in this mode. |

Ask and Plan support API models, including local servers. CLI integrations use Agent. Use **+** in the composer to attach selected text, visible output, or the last completed command when shell integration is available. Click an attachment to preview it or remove it before sending. Check for secrets before sharing output. The selected model receives recent conversation history along with your prompt and any attached context.

The zsh integration reports the Git branch and exit code. After a failure, **Diagnose failed command** prepares a question with the command and captured output. [See a local model explain Git output](docs/design/assistant.png).

## Deployment Modes

| Mode | How | Use Case |
|------|-----|----------|
| **Desktop** | `npm run dev` | Local Electron app |
| **Built-in web server** | Settings > Web Server | Access from any browser on your network |
| **Standalone web** | `npm run start:web` | Headless server deployment |
| **Gateway** | `TRON_MODE=gateway npm run start:web` | SSH-only relay for cloud |

The **built-in web server** is the easiest way to access Tron from another device — toggle it on in Settings, and it shows your local IPs and port. For headless servers without a desktop, use the standalone web mode. Gateway mode restricts access to SSH by default. It does not provide user isolation or access control. Keep all deployment modes behind a trusted private network or an authenticated proxy.

### Remote access over a private network

1. Connect your devices to a trusted private network, such as a shared [Tailscale](https://tailscale.com) network.
2. On the host computer, enable **Settings → Web Server** and check the configured port.
3. Open the host’s private address in the other device’s browser. For example, use `http://100.x.y.z:3888` with the host’s actual Tailscale IP and port.

Restrict access to your own devices. Anyone who can reach the server may have access to the terminal. Keep this port off the public internet.

### Docker

Review the Compose file first. The default service is privileged, can write to the host filesystem and has access to the Docker socket. Use a trusted host and restrict network access before starting it.

```bash
# Create a configuration file only if one does not already exist
test -f .env || cp .env.example .env
# Review .env and docker-compose.yml before continuing
docker compose up -d

# Rebuild after pulling updates
docker compose build && docker compose up -d

# View logs
docker compose logs -f

# Stop
docker compose down
```

The container runs on port **3888** and auto-restarts on crash or system reboot. Configuration is loaded from your `.env` file.

**What's included:**
- Full terminal access inside the container (bash, git, curl, vim)
- Host filesystem mounted at `/host` (read-write)
- Docker socket access for container management
- `host.docker.internal` resolves to the host machine

**Connecting to host AI providers (e.g. LM Studio, Ollama):**

Use `host.docker.internal` instead of `localhost` for the base URL in Settings:
```
http://host.docker.internal:1234   # LM Studio
http://host.docker.internal:11434  # Ollama
```

**Gateway mode** (SSH-only, no local terminal):
```yaml
# In docker-compose.yml, uncomment:
environment:
  - TRON_MODE=gateway
  - TRON_SSH_ONLY=true
```

## Features

### Terminal
- Tabbed interface with split panes (vertical/horizontal, recursive nesting)
- **Command palette** (`Cmd+P`) covering every app action — tabs, panes, connections, themes, settings
- **Split With…** (`Cmd+Shift+S` or right-click) — mix pane types in one tab: local terminal, SSH profile, remote server, or browser side by side
- Built-in code editor — open files beside the terminal, syntax highlighting, `Cmd+S`/`Ctrl+S` save
- Smart input bar with shell completions, AI ghost text, and command history (`Ctrl+R` fuzzy search)
- **Tab wheel** — hold `⌃Tab` and flick the mouse; a radial switcher jumps to the tab you point at
- **Pane maximize** (`Cmd+Shift+M`) — zoom one split to full size and back without disturbing the layout
- Three themes — Dark, Light, Modern (glass) + system auto-detect
- Persistent history — terminal output survives app restarts
- **Shell-exit recovery** — if a shell process dies, the pane offers Restart Shell with scrollback intact

### AI Agent
- Autonomous multi-step execution with live terminal output and a pinned, collapsible plan card
- **Steering & prompt queue** — send a message while the agent works: `⏎` queues it for after the task, `⌥⏎` steers (injected into the running task at its next step). Queued prompts are a real list: drag to reorder, click to edit in place, send one now, `esc` pops the newest back into the input. Stopping the agent pauses the queue visibly instead of silently dropping it
- **Agent View** — full-height, chat-focused AI-first interface
- 17 tools including `execute_command`, `run_in_terminal`, `write_file` / `read_file` / `edit_file`, `search_dir`, `read_terminal`, `send_text`, `web_search` / `web_fetch`, and `todo_write` for visible planning
- Permission system with dangerous command detection and double-confirm
- Hardened for local models — native tool-call formats (JSON, bare arguments, Hermes-style XML) are all parsed; every retry path is bounded so a weak model fails fast instead of looping
- Auto-execute mode, thinking mode, streaming overlay with diff previews
- Context management with usage ring, auto-summarization near the limit, and `/log` export

### Input Modes
| Mode | Description |
|------|-------------|
| **Auto** | Detects command vs. natural language |
| **Command** | Direct shell with Tab completion |
| **Advice** | AI suggests a single command with explanation |
| **Agent** | Multi-step autonomous execution |

### SSH

Open **New SSH Connection**. Paste a direct address, `ssh://dev@host:2222` or `ssh -p 2222 dev@host`. Choose an SSH agent, a private key file or a password. The agent and key file belong to the computer running Tron. Optional saved passwords and passphrases are written to the host profile file in plain text. Leave this unchecked when using a shared host.

Use **Test** to authenticate without starting a shell. For a new host or an older profile without a pinned key, compare the displayed SHA256 fingerprint with the one supplied independently by the host administrator. A changed key blocks authentication and automatic retries. If an administrator confirms a rotation, remove the old profile and verify the replacement before connecting. Saving a verified profile or opening a connection remembers the key.

**OpenSSH** reads direct aliases from the host's `~/.ssh/config`. The picker extracts explicit HostName, User, Port and IdentityFile values. It does not invoke a shell or resolve wildcard defaults, includes, proxies or conditional commands. Review the filled fields before connecting. [View the connection picker design](docs/design/connection-picker.png).

**Tailscale** in either connection dialog reads device names, addresses and online status from the local [Tailscale CLI](https://tailscale.com/docs/reference/tailscale-cli) on demand. Picking a device only fills the form. Online status does not guarantee a running SSH or Tron server. Use refresh to bypass the 30-second host cache. The browser reads the server's network, so that machine needs the CLI. Discovery is disabled in gateway and SSH-only deployments. Set `TRON_DISABLE_DISCOVERY=1` on a standalone server to turn off discovery.

### Built-in Web Server
- Toggle on in Settings > Web Server — no separate server process needed
- Shows local IP addresses and configurable port
- Access your full terminal from any browser on the network
- Pair with [Tailscale](https://tailscale.com) for secure remote access

### Reconnecting in a browser

Use the activity indicator to inspect the server address, transport and round trip. **Retry now** requests an immediate reconnect. If a connection drops, type a draft in the command field and review it before sending. Tron never queues disconnected terminal writes for later execution.

Running hosts keep detached sessions for up to 24 hours. A reconnect to a mounted terminal requests only the missed output, up to 256 KiB or 2,048 events per connection. A warning appears when the gap exceeds the available history or the host restarted. A full reload uses terminal history and snapshots. Restarting the server ends the original shell and its running jobs.

### Session Persistence
- Terminal output survives app restarts — reopen and see your full history
- Save tabs to disk and restore them anytime (right-click tab → Save)
- **AI CLI auto-resume** — quit while Claude Code or Codex is mid-conversation and Tron finds that exact session and resumes it on relaunch
- Agent threads, overlay state, and scroll position are all preserved

### Providers
Ollama, LM Studio, OpenAI, Anthropic, Gemini, DeepSeek, Kimi, Qwen, GLM, MiniMax, OpenAI Compatible, Anthropic Compatible.

Open **Settings → AI providers** or use the Intelligence step in Guided Setup. [View the connection form](docs/design/settings.png).

1. Pick a provider. For a local server, use an address the Tron host can reach. For a compatible API, you can paste the base URL or its full chat endpoint. Changing the endpoint clears the key in that draft.
2. Enter the API key if required. **Find models** looks up the catalog. Use the arrow next to the model field to filter choices, or paste an exact model ID when a deployment hides its catalog. Some providers have bundled suggestions.
3. **Test connection** sends a short prompt to the selected model. The provider may charge for this request. For Claude Code and Codex, the check verifies installation and sign-in.
4. Choose **Save provider** to update the default and sessions that followed it. **Apply to all** also replaces pinned selections after confirmation. In Guided Setup, finish with **Get Started**. **Skip for now** preserves your existing AI configuration.

Switching providers keeps draft values in the open form. **Reset** discards edits. Saved keys are kept with the app configuration and browser storage. Use a trusted host and browser profile.

### Remote input

Use **Settings → Remote Servers → Connect server** to open a separate terminal. Enter a host and port, a server URL, or a WebSocket URL ending in `/ws`. [View the connection dialog](docs/design/remote.png). The dialog can save a named connection for reuse. HTTP connections are unencrypted.

In the web terminal, the command field edits locally. During a disconnect, keep working on the draft and press Enter after the connection returns. Tron does not queue disconnected keystrokes. If the link drops just after sending, check the shell before resubmitting.

On integrated zsh and OSC 133 prompts, simple characters at the end of the line can appear immediately while the PTY echo is in flight. The preview stays separate from history and model context. Interactive programs, complex edits and unsupported prompts use remote echo. Network latency still affects execution and output. [Run the workflow checks](docs/design/workflow-checks.md).

### Model Recommendations

Tron's agent is designed for **everyday terminal tasks** — running commands, editing files, managing servers, light automation. You don't need the most powerful model for this.

| Tier | Models | Best For |
|------|--------|----------|
| **Local (free)** | [Qwen3.5-9B](https://ollama.com/library/qwen3.5:9b) (via Ollama/LM Studio) | Surprisingly capable for a local model — multimodal, 256K context, thinking mode. Beats models 13× its size on reasoning benchmarks. Handles agent tasks, file editing, and scripting well. Runs on 8GB+ VRAM. |
| **Budget cloud** | Kimi, GLM, MiniMax | Great balance of cost and capability. Handle most agent tasks well — command execution, file editing, debugging. Good daily drivers. |
| **Premium cloud** | Claude, GPT, Gemini | Excellent but overkill for typical terminal agent work. Better suited for direct coding conversations. |

> **Context length matters for local models.** The agent sends terminal history, file contents, and tool results as context. If your model's context window is too small (e.g. 2K–4K tokens), it may fail mid-task — especially when writing or editing files. For local models, use at least **8K context** (16K+ recommended). In Ollama, you can increase context with `OLLAMA_NUM_CTX=16384` or by setting `num_ctx` in a Modelfile. LM Studio has a context length slider in model settings. Cloud models handle this automatically.

> **Tip for complex coding:** Rather than using a premium model through Tron's agent, run a dedicated coding agent like [Claude Code](https://docs.anthropic.com/en/docs/claude-code/overview) or [Codex](https://github.com/openai/codex) directly inside Tron's terminal. Tron's session persistence means you can start a long coding session, close the browser, and come back to it later — the agent keeps running and all output is preserved.

## Keyboard Shortcuts

| Action | macOS | Windows/Linux |
|--------|-------|---------------|
| New tab | `Cmd+T` | `Ctrl+T` |
| Close tab | `Cmd+W` | `Ctrl+W` |
| Command palette | `Cmd+P` | `Ctrl+P` |
| Split vertical | `Cmd+D` | `Ctrl+D` |
| Split horizontal | `Cmd+Shift+D` | `Ctrl+Shift+D` |
| Split With… (SSH / remote / browser) | `Cmd+Shift+S` | `Ctrl+Shift+S` |
| Tab wheel | hold `Ctrl+Tab` | hold `Ctrl+Tab` |
| Maximize pane | `Cmd+Shift+M` | `Ctrl+Shift+M` |
| Steer the running agent | `Option+Enter` | `Alt+Enter` |
| Save file (editor) | `Cmd+S` | `Ctrl+S` |
| Settings | `Cmd+,` | `Ctrl+,` |
| Force agent | `Cmd+Enter` | `Ctrl+Enter` |
| Cycle mode | `Ctrl+Shift+M` | `Ctrl+Shift+M` |

All shortcuts are customizable in Settings.

## Installation FAQ

<details>
<summary><strong>Windows — "Smart App Control blocked this app" (no "Run anyway" button)</strong></summary>

Windows 11's Smart App Control may block unsigned apps entirely, with no option to bypass.

**Option A — Unblock the file:**

1. Right-click the downloaded `.exe` → **Properties**
2. At the bottom, check **"Unblock"** → click **Apply**
3. Double-click the `.exe` to run it

**Option B — Disable Smart App Control** (if Option A doesn't work):

1. Open **Settings** → **Privacy & Security** → **Windows Security**
2. Click **App & browser control** → **Smart App Control settings**
3. Set it to **Off**

> ⚠️ This is a one-way toggle — once turned off, it can't be re-enabled without resetting Windows. This is safe for most users; Windows Defender still protects your system independently.

</details>

<details>
<summary><strong>Windows — "Windows protected your PC" (SmartScreen)</strong></summary>

1. Click **"More info"**
2. Click **"Run anyway"**

This only appears on the first install. Windows remembers your choice for future launches.

</details>

<details>
<summary><strong>macOS — "app is from an unidentified developer"</strong></summary>

**Right-click** the app → **Open** → click **Open** in the dialog.

You only need to do this once — macOS remembers your choice.

</details>

<details>
<summary><strong>macOS — "app is damaged and can't be opened"</strong></summary>

This happens when macOS quarantine flags the downloaded file. Remove the flag:

```bash
xattr -cr /Applications/Tron.app
```

Then open the app normally.

</details>

<details>
<summary><strong>Linux — "Permission denied" when running the AppImage</strong></summary>

Make the file executable first:

```bash
chmod +x Tron-*.AppImage
./Tron-*.AppImage
```

</details>

<details>
<summary><strong>Linux — "FUSE not found" / AppImage won't start</strong></summary>

AppImage requires FUSE to mount. Install it:

```bash
# Ubuntu/Debian
sudo apt install libfuse2

# Fedora
sudo dnf install fuse

# Arch
sudo pacman -S fuse2
```

Alternatively, extract and run without FUSE:

```bash
./Tron-*.AppImage --appimage-extract
./squashfs-root/AppRun
```

</details>

## Development

```bash
npm run dev              # Electron + Vite dev
npm run dev:web          # Web mode dev
npm run build            # Production build
npm run lint             # ESLint
npm run test:e2e         # Playwright E2E tests
```

## Tech Stack

Electron, React 19, TypeScript, Vite, xterm.js, Tailwind CSS, Framer Motion, TanStack Virtual/Query, ssh2, Playwright.

## Community

- [GitHub Issues](https://github.com/Shadowhusky/Tron/issues) — report bugs or request a feature

## License

MIT
