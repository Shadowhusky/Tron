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

**From the push to the repair.** When checks fail on GitHub, the key says Fix, and your agent gets the logs.

<img alt="The checks of a branch on GitHub, one of them failed, and the box with the key that says Fix" src="docs/design/app/checks.webp" />

**Let two try.** Claude Code and Codex get the same request, each in a copy of your project. You compare what they did, and keep one.

<img alt="The work of Claude Code and Codex side by side, with their answers and their changed lines, and the question which one to keep" src="docs/design/app/two.webp" />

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
- **You see what changed, and can take it back.** When a request changed files, one line under the answer undoes it. The Changes sheet shows every line, and you answer with comments.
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

**Remote access** is the easiest way to use Tron from another device. Turn it on in Settings, which shows the addresses to open. For headless servers without a desktop, use the standalone web mode. Gateway mode restricts access to SSH by default.

### Signing in

A browser or another Tron signs in once and is remembered until you remove it. **Settings → Remote access → Add a device** shows a QR code, an address and a code of eight characters that works once, for ten minutes. The list below it shows every device that can use this computer.

A server without the app prints an address with a code while no device is known. `npm run pair` makes another one, and so does any device that is signed in.

| Variable | What it does |
| --- | --- |
| `TRON_PASSWORD` | The server asks for this password instead of a code. A changed one signs out everybody who used the old one |
| `TRON_OPEN=1` | Nobody signs in. Whoever reaches the port can use the computer |

A gateway asks for nothing unless `TRON_PASSWORD` is set. It does not keep its users apart.

Connections over HTTP are not encrypted. Keep Tron on a network you trust, such as Tailscale, or put a proxy with HTTPS in front of it.

### Remote access over a private network

1. Connect your devices to a trusted private network, such as a shared [Tailscale](https://tailscale.com) network.
2. On the host computer, open **Settings → Remote access**, turn on **Open Tron in a browser** and check the address.
3. Press **Add a device** and scan the code with your phone, or open the address in the other device’s browser and type the code. For example, use `http://100.x.y.z:3888` with the host’s actual Tailscale IP and port.

Everybody who signs in can use the terminal as you do. Keep the port off the public internet.

Web sites from the internet cannot connect, even in a browser on the same computer. If a proxy changes the name Tron is opened with, list that address in `TRON_ORIGINS`, for example `TRON_ORIGINS=https://tron.example.com`.

### Notifications on a phone

A phone can be told when an agent needs you, and when it or a long command has finished, also while Tron is closed there. Browsers allow that only at an address with HTTPS, and Tailscale has one for every computer:

1. In the [admin console of Tailscale](https://login.tailscale.com/admin/dns), turn on MagicDNS and HTTPS certificates.
2. In Tron, open **Settings → Remote access** and turn on **HTTPS over Tailscale**. Like every certificate, this one stands in a public list with the name of the computer.
3. Press **Add a device** and scan the code with the phone.
4. On an iPhone or iPad, Tron has to be on the Home Screen first. **Settings → Agent → Notify this iPhone when an agent needs you** shows how, and turns the notifications on once Tron is opened from there.

The messages go through the push service of the browser's maker, encrypted so that only the phone can read them. Nobody is notified who sits at the computer or looks at Tron.

A server without the app gets the same address with `TRON_HTTPS=tailscale`, or uses a certificate of yours with `TRON_HTTPS_CERT` and `TRON_HTTPS_KEY`. A proxy with HTTPS in front of it works as well.

### Docker

Review the Compose file first. The default service is privileged, can write to the host filesystem and has access to the Docker socket. Use a trusted host and restrict network access before starting it.

```bash
# Create a configuration file only if one does not already exist
test -f .env || cp .env.example .env
# Review .env and docker-compose.yml before continuing
docker compose up -d

# Rebuild after pulling updates
docker compose build && docker compose up -d

# View logs. The first start prints an address with a code to sign in with
docker compose logs -f

# A code for another device
docker compose exec tron-web npm run pair

# Stop
docker compose down
```

The container runs on port **3888** and auto-restarts on crash or system reboot. Configuration is loaded from your `.env` file.

**What's included:**
- Full terminal access inside the container (bash, git, curl, vim)
- Host filesystem mounted at `/host` (read-write)
- Docker socket access for container management
- `host.docker.internal` resolves to the host machine
- Settings, sessions and signed-in devices are kept in a volume, so they outlive a rebuild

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
- **Command palette** (`⌘P`) for every action, and **Find a session** (`⌘⇧P`) by its name, by what it printed or by what was said in it. A press leads to that line
- **Find** (`⌘F`) in the terminal or in the conversation, whichever you used last
- **Tab wheel**: hold `⌃Tab` and flick the mouse towards a session
- Works with zsh, bash, fish and PowerShell, on top of your own setup. `TRON_SHELL_INTEGRATION=0` turns off what Tron adds to them
- However much a program prints, the window keeps up and `⌃C` works at once
- Completions from your shell, earlier commands, and a suggestion from the model while the box is empty
- Failed commands get a red mark beside the scrollbar. `⌘↑` and `⌘↓` jump between commands
- While a dev server runs, its address stands at the top of its terminal. A press opens the page in your browser, in Tron or beside the terminal
- Built-in editor for the files you open from the terminal
- Pictures in the terminal, from programs that draw them with sixel or the iTerm protocol (`imgcat`)
- The session list shows whether Claude Code, Codex and other agents work, wait for you or are done, and on a phone what each of them said last. What ended while you were away has a dot until you have seen it, and `⌘⇧U` takes you there. Programs can say so themselves (OSC 7501)
- Closing asks only when something is still running. The middle button of the mouse closes a session too. **Bring back** (`⌘⇧T`) opens what was closed last, with its output
- If a shell ends, its pane offers a new one and keeps the output

### Agent
- Works step by step in your terminal and shows each command, its output and each change as a diff
- Follows the `AGENTS.md` or `CLAUDE.md` of your project
- **Tools**: uses the MCP servers you already set up for Claude Code, Codex or Cursor, and those you add in Settings → Tools. Each one is off until you switch it on, and each use asks first
- **Fix it**: after a failed command, `Tab` offers the way on. A typo is corrected without a model. Anything else asks the model that is named there
- Waits up to five minutes for a local model that is still loading, and says so
- **Queue and steer**: drag what is waiting into order, edit it in place, or tell the agent now. Stopping the agent pauses the queue instead of dropping it
- Finds commands, reads and edits files, searches the web, watches running servers and answers prompts in the terminal
- **Works beside what runs**: your dev server goes on, and the agent's commands get a terminal of their own below the session, until the agent is done. A second server it starts stays there
- Repairs malformed tool calls from local models and gives up after a fixed number of tries instead of looping
- Shows how much of the model's context is used and summarises before it is full. `/log` saves the conversation

### Claude Code and Codex as text
- **Start one in a project with two presses.** "Start an agent" in the `+` menu lists the folders where you have worked with Claude Code or Codex, the last one first, on a phone too. In the palette (`⌘P`) the first letters of a project are enough
- What they say in a terminal can be read beside it as a conversation: headings, tables and lists, code to copy, links and files to open, each step with its result and each change as a diff
- Press the button at the top right of the terminal. On a phone a session with Claude Code or Codex opens with its words, and the terminal is one swipe away
- Below its words the box writes to the agent, answers its questions and stops it
- **`/` lists what it can do:** the commands and skills of that Claude Code or Codex, your own, those of the project and of its plugins, with what each one does. `@` finds a file by any part of its name, and those that have just changed come first. Both are in the `+` menu. Skills that claude.ai keeps in sync are not in the list, but can be typed
- A conversation of any length is there at once. Scroll up for what was said earlier, or search it with `⌘F`
- **See what the agent has seen.** Pictures that you sent stand above its steps, and a step like "Looked at page.png" opens the screenshot. A press shows it in full, two fingers or a pinch on the trackpad make it larger
- **Find any past conversation** with `⌘P` (`Ctrl+Shift+P` elsewhere), by its name, its folder or the words of any request, and press Enter to go on with it. "Past conversations" in the `+` menu lists them all, on a phone too, and also finds words that the agent has said. Such a conversation opens at that place to be read, with its steps and pictures, and only goes on when you press "Go on". One that is open already is shown instead of opened twice. Claude Code deletes its conversations after 30 days, unless you set another time there
- **When the limit of your plan stops them, they go on later.** Tron says which limit it is and until when. Claude Code often goes on by itself, and then Tron only shows the time. Where it does not, as after a weekly limit that is days away, after a restart or in a session with Remote Control, "Go on then" counts for all agents that have stopped: each gets a "continue" when the limit is over, also when a menu is in the way or Tron was started again meanwhile. The computer stays awake up to eight hours for either. Whoever writes to an agent before goes on themselves, and nothing is typed then
- **How full the context is** stands beside the agent's name, wherever the box belongs to it. A press shows more, for Codex also how much of its limits is used, and "Shorten it now" sends `/compact`
- Tron reads the files that Claude Code and Codex keep on the computer they run on: this one, another one where Tron runs, or **a server over SSH**. There a small Python program reads them for as long as you are connected. It changes nothing of theirs, and it goes through your SSH connection. This needs Python 3 on the server, and a shell that goes on without a connection, see [SSH](#ssh). Past conversations are those of the computer that Tron runs on

### Agents that open terminals

Claude Code, Codex and every other program in a terminal of Tron can open more of them with the `tron` command. A dev server runs beside the agent instead of blocking it, and you see everything it does.

```bash
tron run --name server --until "ready in" "npm run dev"   # starts it and waits until this text shows
tron read server                                          # what it shows now
tron run --wait "npm test"                                # prints the output and ends with its code
tron run --name docs "claude 'Write the docs'"            # another agent
tron wait docs                                            # until it has finished its turn
tron open src/app.ts:42                                   # shows you a file, or a page
```

- **You are asked first.** The question stands in the box of the agent's session, also on your phone. "Always allow here" holds for that session, and commands that can do harm ask each time. What you type at the prompt yourself just runs
- **The command reaches only what was opened with it** from the same terminal, never your other sessions
- Its terminals stand below its session in the sidebar, and it can close them again
- Settings → Agent → "Let agents open terminals" teaches Claude Code and Codex the command with a small skill in `~/.claude` and `~/.agents`. It is off until you turn it on, and turning it off removes the skill. `tron help` lists everything

### Point at a page
- Open the page of your dev server in Tron, press the pointer in its head, and click what you mean. A ring shows what you hit, `↑` takes in more, and a second click a little beside it takes the right part instead
- Say what should change, point at more, and send all of it at once. Claude Code or Codex gets your words, a picture with a numbered ring around each place, the selector, the size and the looks. A page of React, Vue or Svelte in development also names the component and its file, so nobody has to search for it
- It goes to the agent that works in the project of the page, also when the server runs in another session. Without one, the model that you use in Tron gets it
- You stay on the page and see it change. On a phone or in another browser it works too, for the pages of a dev server that Tron opens there

### Let two try
- Choose **Let two try** in the menu of the key and say what you want. Claude Code and Codex both get it, each in a copy of the project, with what you have not committed yet. Your own folder stays as it is, and you go on in it
- Two cards in the box show what each of them does and how long it takes. When one of them has a question, you answer it right there
- When both are done, the key says **Compare**: their last words, files and lines stand side by side, on a phone one behind the other. You keep one, and its changes come into your folder. Undo takes them back
- Both copies stay for a week, in the menu of the branch. With only one of the two installed, it tries twice. This needs a Git repository on this computer

### Checks on GitHub
- After a `git push`, by you or by an agent, Tron follows the checks of that commit and shows beside the branch how they go. Press the branch for the whole list. You hear when they are through, also on a phone with notifications turned on
- When one has failed, it stands in the box and the key says **Fix**. Claude Code, Codex or Tron's own agent gets the names of what failed, the logs as files, and the end of the first. With no agent there, the one you used last in this project starts with it
- **Fix and push until they pass**, in the menu of the branch or behind the small arrow of the key, gives an agent by itself whatever fails, up to three times. You hear when everything has passed, or when that did not help. Tron waits while the agent asks you something or while you type to it, and putting the card away ends it
- **Run failed checks again** in the menu of the branch is for a test that fails only now and then. A check that was cancelled, for example because no machine was free, is no success either, and can run again there too. Tron also notices when somebody does that on GitHub. What has failed stays in the box until it passes, you hand it on or put it away, also when Tron starts again
- Tron asks with [`gh`](https://cli.github.com), GitHub's own program, as the account that you have signed in there, and only github.com or a host that you have signed in to. It asks after a push from this computer until everything has passed, and when you open the list. **Settings → Agent → Follow the checks on GitHub** turns that off
- Sessions over SSH have none of this

### Changes

- The number at the right end of the header opens everything that changed in the folder. Mark lines, write what should change, and send all comments together, to Tron's agent or to a Claude Code or Codex running in the terminal
- **Undo** under an answer puts back the files that request changed. A file you edited since then stays as it is and is named
- **Work in a copy**: the branch in the header opens a second folder on a branch of its own, so an agent can work there while you go on. Bring everything back at once, or throw the copy away. Your `.env` files come along, and on a drive that can clone files, like that of any current Mac, so does what is installed (`node_modules`, `vendor`, `target`), at once and without using more room
- Undo works in any folder. The list of changes and copies need a Git repository
- **On a server over SSH** the number and the list are there too, and comments go to the agent there. The Git of the server compares, 2.25 or newer, in a temporary folder that is gone again after each look, so nothing in the project is touched. That needs what reading its words needs, see [SSH](#ssh). Undo and copies are only for folders on the computer that Tron runs on

### SSH

Choose **Connect a machine** and type or paste an address, `ssh://dev@host:2222` or `ssh -p 2222 dev@host`. Sign in with your SSH agent, a key file or a password. The agent and the key file belong to the computer running Tron. Saved passwords and passphrases are encrypted with a key that the system's keychain holds. Where there is no keychain, as on many servers, only the permissions of the file protect them.

Use **Test** to authenticate without starting a shell. For a new host or an older profile without a pinned key, compare the displayed SHA256 fingerprint with the one supplied independently by the host administrator. A changed key blocks authentication and automatic retries. If an administrator confirms a rotation, remove the old profile and verify the replacement before connecting. Saving a verified profile or opening a connection remembers the key.

**A lost connection ends nothing.** The shell on the server goes on with what runs in it, and Tron comes back to it by itself: after a break in the network, after sleep, and after a restart or an update of Tron, for up to a day. What was printed meanwhile is there, and nothing appears twice. The server needs Python 3 for that, as most have. Tron sends a small program through the connection, which keeps the shell and its last output in memory. All it writes is in `/tmp/tron-<uid>`: a socket, and a start script for zsh, bash or fish. With that a shell on a server tells Tron as much as one at home: failed commands are marked and can be fixed with `Tab`, long ones say when they are over, and the folder follows. Closing the session ends the shell. A second program reads what Claude Code and Codex in it say, and what has changed in the project. It writes nothing but a temporary folder that is gone again at once, and it ends with the connection. Where there is no Python, or with Settings → Machines → "Shells on servers go on without a connection" turned off, a shell ends with its connection and a new one starts in its place.

**OpenSSH** reads direct aliases from the host's `~/.ssh/config`. The list uses explicit HostName, User, Port and IdentityFile values. It does not invoke a shell or resolve wildcard defaults, includes, proxies or conditional commands. Review the filled fields before connecting.

**Tailscale** reads device names, addresses and online status from the local [Tailscale CLI](https://tailscale.com/docs/reference/tailscale-cli) on demand. Picking a device only fills the form. Online status does not guarantee a running SSH or Tron server. Use refresh to bypass the 30-second host cache. The browser reads the server's network, so that machine needs the CLI. Discovery is disabled in gateway and SSH-only deployments. Set `TRON_DISABLE_DISCOVERY=1` on a standalone server to turn off discovery.

### Remote access
- Part of the app, without a separate server. It is off until you turn it on in Settings. If you had Tron before 1.12.1, it stays as it was
- Settings shows the addresses and the port, and lets you choose who can open them
- Use this computer’s shell from a phone, a tablet or another computer
- Devices sign in once, with a QR code or a code you type. See [Signing in](#signing-in)
- **The same sessions everywhere.** The terminals open in the app are there too, marked "In the app". Opening one shows the same shell. A new one that you open on the phone stands in the app as well, with the name of the device until you open it there
- **One conversation with Tron's agent.** It runs in the app, so it goes on when you put the phone away. Read along, answer its questions, stop it or give it more to do on whichever screen is at hand
- **Claude Code and Codex like a chat.** Read what they say as text, write to them below it, and see each step as it happens. Its terminal keeps the size that it has at the computer meanwhile, and takes that of the phone only while the phone shows it
- **What you send stands there at once**, and says "Waits" while the agent still works on something else. If nothing comes of it, because a menu is open in the terminal, the phone says so and leads there
- **Made for the road.** On a slow connection the phone shows the words after a few ways there and back, and waits for them. An agent that works all the time costs about 2 MB an hour. A new session is there with the press, and what you type waits for its shell
- **Answer Claude Code with one press.** On a touch screen its questions stand in the box with their own answers to press, and so do those of Codex. No arrow keys needed
- **The computer stays awake** while an agent works and while you use it from another device. The screen can go dark. Settings → Agent turns the first off, and Settings → Remote access can keep it awake for devices that may come at any time. On battery, or with the lid closed, a laptop sleeps as usual
- SSH sessions of the app stand under the name of their machine. The phone needs no key for it: typing, files, pictures and one more terminal there go through your computer
- **Your saved machines are there too.** "Connect a machine" on the phone lists what is saved in the app, with the same names and colours, and one press connects. Your computer does that with the password that it has. The phone never gets to see it. When something is missing, the phone asks for it, and what you save there is saved in the app
- A link to `localhost` opens on the phone, also when the dev server only listens on the computer itself or on a server behind it. Tron gives each such page a port of its own, usually 40000 and the last four digits, and lets in only the device that pressed the link. Changes arrive live, as at the computer. This does not work behind a reverse proxy or in a container, where only Tron's own port can be reached
- After sleep, terminals on other machines are checked at once and reconnect in place
- After an update of Tron, pages that are still open load the new version as soon as you are not busy with them
- **On a Mac you can close the window, and everything goes on**: sessions, agents, and whatever a phone or another computer has open. Click Tron in the Dock and the window is back as it was. `⌘Q` quits. On Windows and Linux the program ends with its window

### Reconnecting in a browser

The signal icon in the header shows the server address and the round trip. **Retry now** requests an immediate reconnect. If a connection drops, type a draft in the command field and review it before sending. Tron never queues disconnected terminal writes for later execution.

Running hosts keep detached sessions for up to 24 hours. A reconnect to a mounted terminal requests only the missed output, up to 256 KiB or 2,048 events per connection. A warning appears when the gap exceeds the available history or the host restarted. A full reload uses terminal history and snapshots. Restarting the server ends the original shell and its running jobs. Agents go on with their conversation once you open their session.

### Session Persistence
- Terminal output survives app restarts — reopen and see your full history
- Save a session for later and open it whenever you want
- **Agents go on where they were** — after an update, a crash or a restart of the computer, Claude Code comes back with its conversation and the options you started it with, as soon as you open its session. So does Codex. Settings → Agent turns that off
- **Sessions wait for their drive.** Started without the drive of a session, Tron says so, keeps what it showed, and goes on there with its agent as soon as the drive is back
- Any program can come back that tells its terminal how ([OSC 7577](https://www.superlogical.com/rex/docs/build/program-resume)). Those that Tron does not know, and whatever else was running, stand in the box instead, one `Tab` away
- **Updates wait for your agents** — asked to restart while one is working, Tron does it when they are done. What is new since the version you had is said then, and stays in Settings → Updates
- Conversations and drafts come back too

### Providers
Ollama, LM Studio, OpenAI, Anthropic, Gemini, DeepSeek, Kimi, Qwen, GLM, MiniMax, OpenAI Compatible, Anthropic Compatible.

Open **Settings → Models**.

1. Pick a provider. Tron looks for Ollama and LM Studio on this computer by itself. For another server, enter its address or its full chat endpoint.
2. Enter the key if the provider needs one. Tron checks it and does not save a key that is refused.
3. Choose a model from the list, or enter an exact model ID.
4. **Send a test message** asks the model for one short reply. The provider may charge for it.

Keys are kept with the app's settings, encrypted with a key that the system's keychain holds, and never in the browser's storage. Where there is no keychain, only the permissions of the file protect them.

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
| Bring back what was closed | `Cmd+Shift+T` | `Ctrl+Shift+Z` |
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
