<h1 align="center">Tron</h1>

<h3 align="center">One box for commands and requests, on every machine you use. Open source.</h3>

<img alt="Tron with three machines in the sidebar, a terminal, and the agent's work beside it" src="docs/design/app/workspace.webp" />

<p align="center">
  <a href="https://github.com/Shadowhusky/Tron/stargazers"><img src="https://img.shields.io/github/stars/Shadowhusky/Tron?style=flat&color=yellow" alt="Stars" /></a>
  <a href="https://github.com/Shadowhusky/Tron/blob/main/LICENSE"><img src="https://img.shields.io/github/license/Shadowhusky/Tron?style=flat" alt="License" /></a>
  <a href="https://github.com/Shadowhusky/Tron/releases"><img src="https://img.shields.io/github/v/release/Shadowhusky/Tron?style=flat&color=blue" alt="Release" /></a>
</p>

<p align="center">
  <a href="https://tronai.dev"><strong>Website</strong></a> · <a href="https://github.com/Shadowhusky/Tron/releases">Download</a> · <a href="https://github.com/Shadowhusky/Tron/issues">Issues</a>
</p>

---

## Type it, or ask for it

You read above and act below. The terminal and the conversation are for reading. Everything you decide happens in one box: run a command, ask for something, approve a step, add the next thing, stop.

The key at the end of the box tells you what Enter will do before you press it. Type `git status` and it says **Run**. Type "why is the build slow?" and it says **Ask**.

| Before anything risky | Every session at once |
|:---:|:---:|
| ![A question about running a deploy command on the production machine, with a red key](docs/design/app/approval.webp) | ![Three sessions on three machines, one waiting for an answer](docs/design/app/overview.webp) |
| Commands and file changes wait for your yes, unless you allow them for the session. Destructive ones always ask twice. | `⌘⇧O` shows what each session is doing. One that needs you is outlined. |

| Light | Colour |
|:---:|:---:|
| ![The light look](docs/design/app/light.webp) | ![The colour look](docs/design/app/colour.webp) |

<p align="center">
  <img alt="Approving a command from a phone" src="docs/design/app/phone-approval.webp" width="280" />
  &nbsp;&nbsp;
  <img alt="Reading what the agent changed on a phone" src="docs/design/app/phone.webp" width="280" />
</p>
<p align="center"><em>With remote access, the shell on your computer opens in a phone’s browser.</em></p>

## Why Tron

- **Every machine has its own colour.** This computer, your SSH hosts and other computers running Tron share one sidebar. The key takes the colour of the machine it acts on, and anything named like production is red.
- **You choose the model.** Use a cloud provider, a model on your own computer, or your Claude or ChatGPT plan through Claude Code and Codex. A cloud model receives the prompt and the context of a request. A local one keeps both on your machine.
- **It stays where you left it.** Sessions survive a restart of the app or a page reload, with their output and their conversation.
- **It works without a model.** The terminal, the machines and the sessions need no account.

## Getting Started

[Download the latest desktop release](https://github.com/Shadowhusky/Tron/releases/latest) for macOS 13 or later, Windows 10 or later, or Linux.

To build from source, use Node.js 22 with npm. A model is optional.

```bash
git clone https://github.com/Shadowhusky/Tron.git
cd Tron && npm ci

# Desktop app
npm run dev

# Web app (self-hosted)
npm run dev:web
```

Tron opens in your shell. **Set up a model** in the command palette (`⌘P`, or `Ctrl+Shift+P` on Windows and Linux) picks a look and connects a model. You can skip it and use the terminal on its own.

### The box

| You do this | This happens |
| --- | --- |
| Type a command | It runs in the terminal |
| Type anything else | The agent works on it, with the terminal and your files |
| Press the small arrow on the key | You choose yourself: run, ask, answer only, make a plan first, or suggest a command |
| Send something while the agent works | It waits in a queue. `⌥⏎` tells the agent right away instead |
| Press `+` | Add images, selected text, what is on screen, or the last command and its output |
| Press `⌃R` | Search what you typed before |

**Answer only** and **Make a plan first** use no tools, so nothing changes on your machine. They work with API models, including local ones. The model receives recent conversation along with your prompt, so check output for secrets before you share it.

`⌘.` shows or hides the conversation. `⌘⇧H` hides the box if you would rather type in the terminal.

## Deployment Modes

| Mode | How | Use Case |
|------|-----|----------|
| **Desktop** | `npm run dev` | Local Electron app |
| **Remote access** | Settings > Remote access | Use the desktop app from any browser on your network |
| **Standalone web** | `npm run build:web && npm run start:web` | Headless server deployment |
| **Gateway** | `npm run build:web && TRON_MODE=gateway npm run start:web` | SSH-only relay for cloud |

**Remote access** is the easiest way to use Tron from another device. Turn it on in Settings, which shows the addresses to open. For headless servers without a desktop, use the standalone web mode. Gateway mode restricts access to SSH by default. It does not provide user isolation or access control. Keep all deployment modes behind a trusted private network or an authenticated proxy.

### Remote access over a private network

1. Connect your devices to a trusted private network, such as a shared [Tailscale](https://tailscale.com) network.
2. On the host computer, open **Settings → Remote access**, turn on **Open Tron in a browser** and check the address.
3. Open the host’s private address in the other device’s browser. For example, use `http://100.x.y.z:3888` with the host’s actual Tailscale IP and port.

Restrict access to your own devices. Anyone who can reach the server may have access to the terminal. Keep this port off the public internet.

Web sites from the internet cannot connect, even in a browser on the same computer. If a proxy changes the name Tron is opened with, list that address in `TRON_ORIGINS`, for example `TRON_ORIGINS=https://tron.example.com`.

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
- Sessions grouped by machine, with splits in both directions. A split can hold this computer, another machine or a web page
- **Command palette** (`⌘P`) for every action, and **Find a session** (`⌘⇧P`)
- **Tab wheel**: hold `⌃Tab` and flick the mouse towards a session
- Completions from your shell, earlier commands, and a suggestion from the model while the box is empty
- Failed commands get a red mark beside the scrollbar. `⌘↑` and `⌘↓` jump between commands
- Built-in editor for the files you open from the terminal
- If a shell ends, its pane offers a new one and keeps the output

### Agent
- Works step by step in your terminal and shows each command, its output and each change as a diff
- **Queue and steer**: drag what is waiting into order, edit it in place, or tell the agent now. Stopping the agent pauses the queue instead of dropping it
- Finds commands, reads and edits files, searches the web, watches running servers and answers prompts in the terminal
- Repairs malformed tool calls from local models and gives up after a fixed number of tries instead of looping
- Shows how much of the model's context is used and summarises before it is full. `/log` saves the conversation

### SSH

Choose **Connect a machine** and type or paste an address, `ssh://dev@host:2222` or `ssh -p 2222 dev@host`. Sign in with your SSH agent, a key file or a password. The agent and the key file belong to the computer running Tron. Saved passwords and passphrases are written to its profile file in plain text, so do not save them on a shared computer.

Use **Test** to authenticate without starting a shell. For a new host or an older profile without a pinned key, compare the displayed SHA256 fingerprint with the one supplied independently by the host administrator. A changed key blocks authentication and automatic retries. If an administrator confirms a rotation, remove the old profile and verify the replacement before connecting. Saving a verified profile or opening a connection remembers the key.

**OpenSSH** reads direct aliases from the host's `~/.ssh/config`. The list uses explicit HostName, User, Port and IdentityFile values. It does not invoke a shell or resolve wildcard defaults, includes, proxies or conditional commands. Review the filled fields before connecting.

**Tailscale** reads device names, addresses and online status from the local [Tailscale CLI](https://tailscale.com/docs/reference/tailscale-cli) on demand. Picking a device only fills the form. Online status does not guarantee a running SSH or Tron server. Use refresh to bypass the 30-second host cache. The browser reads the server's network, so that machine needs the CLI. Discovery is disabled in gateway and SSH-only deployments. Set `TRON_DISABLE_DISCOVERY=1` on a standalone server to turn off discovery.

### Remote access
- Part of the app, without a separate server. It is off until you turn it on in Settings. If you had Tron before 1.12.1, it stays as it was
- Settings shows the addresses and the port, and lets you choose who can open them
- Use this computer’s shell from a phone, a tablet or another computer. Each browser has its own sessions
- There is no password. Pair it with [Tailscale](https://tailscale.com) or keep it on a network you trust

### Reconnecting in a browser

The signal icon in the header shows the server address and the round trip. **Retry now** requests an immediate reconnect. If a connection drops, type a draft in the command field and review it before sending. Tron never queues disconnected terminal writes for later execution.

Running hosts keep detached sessions for up to 24 hours. A reconnect to a mounted terminal requests only the missed output, up to 256 KiB or 2,048 events per connection. A warning appears when the gap exceeds the available history or the host restarted. A full reload uses terminal history and snapshots. Restarting the server ends the original shell and its running jobs.

### Session Persistence
- Terminal output survives app restarts — reopen and see your full history
- Save a session for later and open it whenever you want
- **AI CLI auto-resume** — quit while Claude Code or Codex is mid-conversation and Tron finds that exact session and resumes it on relaunch
- Conversations and drafts come back too

### Providers
Ollama, LM Studio, OpenAI, Anthropic, Gemini, DeepSeek, Kimi, Qwen, GLM, MiniMax, OpenAI Compatible, Anthropic Compatible.

Open **Settings → Models**.

1. Pick a provider. Tron looks for Ollama and LM Studio on this computer by itself. For another server, enter its address or its full chat endpoint.
2. Enter the key if the provider needs one. Tron checks it and does not save a key that is refused.
3. Choose a model from the list, or enter an exact model ID.
4. **Send a test message** asks the model for one short reply. The provider may charge for it.

Keys are kept with the app's settings and in the browser's storage. Use a computer and a browser profile you trust.

### Remote input

To use another computer that runs Tron, choose **Connect a machine** and enter its address. It is saved under the name that computer gives itself. HTTP connections are unencrypted.

In a browser, the box edits locally. During a disconnect, keep working on the draft and press Enter after the connection returns. Tron does not queue disconnected keystrokes. If the link drops just after sending, check the shell before resubmitting.

On integrated zsh and OSC 133 prompts, simple characters at the end of the line can appear immediately while the PTY echo is in flight. The preview stays separate from history and model context. Interactive programs, complex edits and unsupported prompts use remote echo. Network latency still affects execution and output. [Run the workflow checks](docs/design/workflow-checks.md).

### Model Recommendations

Tron's agent is designed for **everyday terminal tasks** — running commands, editing files, managing servers, light automation. You don't need the most powerful model for this.

| Tier | Models | Best For |
|------|--------|----------|
| **Local (free)** | [Qwen3.5-9B](https://ollama.com/library/qwen3.5:9b) (via Ollama/LM Studio) | Surprisingly capable for a local model — multimodal, 256K context, thinking mode. Beats models 13× its size on reasoning benchmarks. Handles agent tasks, file editing, and scripting well. Runs on 8GB+ VRAM. |
| **Budget cloud** | Kimi, GLM, MiniMax | Great balance of cost and capability. Handle most agent tasks well — command execution, file editing, debugging. Good daily drivers. |
| **Premium cloud** | Claude, GPT, Gemini | Excellent but overkill for typical terminal agent work. Better suited for direct coding conversations. |

> **Context length matters for local models.** The agent sends terminal history, file contents, and tool results as context. If your model's context window is too small (e.g. 2K–4K tokens), it may fail mid-task — especially when writing or editing files. For local models, use at least **8K context** (16K+ recommended). In Ollama, you can increase context with `OLLAMA_CONTEXT_LENGTH=16384` or by setting `num_ctx` in a Modelfile. LM Studio has a context length slider in model settings. Cloud models handle this automatically.

> **Tip for complex coding:** Rather than using a premium model through Tron's agent, run a dedicated coding agent like [Claude Code](https://docs.anthropic.com/en/docs/claude-code/overview) or [Codex](https://github.com/openai/codex) directly inside Tron's terminal. Tron's session persistence means you can start a long coding session, close the browser, and come back to it later — the agent keeps running and all output is preserved.

## Keyboard Shortcuts

| Action | macOS | Windows/Linux |
|--------|-------|---------------|
| Find anything | `Cmd+P` | `Ctrl+Shift+P` |
| New session | `Cmd+T` | `Ctrl+Shift+T` |
| Find a session | `Cmd+Shift+P` | `Ctrl+Shift+G` |
| See every session | `Cmd+Shift+O` | `Ctrl+Shift+O` |
| Go to a session | `Cmd+1` to `Cmd+9` | `Alt+1` to `Alt+9` |
| Flip through sessions | hold `Ctrl+Tab` | hold `Ctrl+Tab` |
| Split to the right | `Cmd+D` | `Ctrl+Shift+D` |
| Split downwards | `Cmd+Shift+D` | `Ctrl+Shift+E` |
| Split with another machine | `Cmd+Shift+S` | `Ctrl+Shift+S` |
| Fill the window with one pane | `Cmd+Shift+M` | `Ctrl+Shift+X` |
| Close a pane | `Cmd+W` | `Ctrl+Shift+W` |
| Show or hide the conversation | `Cmd+.` | `Ctrl+.` |
| Ask the agent, whatever is typed | `Cmd+Enter` | `Ctrl+Enter` |
| Run as a command, whatever is typed | `Cmd+Shift+Enter` | `Ctrl+Shift+Enter` |
| Tell the working agent now | `Option+Enter` | `Alt+Enter` |
| Stop the agent | `Ctrl+C` | `Ctrl+C` |
| Show or hide the box | `Cmd+Shift+H` | `Ctrl+Shift+H` |
| Settings | `Cmd+,` | `Ctrl+,` |

Every shortcut can be changed in **Settings → Shortcuts**.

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
