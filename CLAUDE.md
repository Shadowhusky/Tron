# Tron — AI-Powered Terminal

Electron + React + TypeScript terminal application with AI-powered features.

## Architecture

```
src/
  constants/          # String constants (IPC channels, localStorage keys)
  types/index.ts      # Single source of truth for all shared types
  services/
    ai/               # AIService class — multi-provider streaming, agent loop (runAgent)
      index.ts        # Provider handling, streaming, tool dispatch, safety mechanisms
      claude.ts, dialects.ts   # What a request to each kind of model looks like, from the providers' documentation
      refusals.ts     # Fields a server refused, left out from then on
      agent.md        # Compact system prompt appended to agent instructions (keep concise — sent every call)
    mode.ts           # TronMode singleton (local/gateway/demo) and predicates
    ws-bridge.ts      # WebSocket IPC bridge for web mode, modeReady promise
    demo-bridge.ts    # Mock IPC handlers for demo mode (no server)
  hooks/              # Custom React hooks (useAgentRunner, useModels, useHotkey)
  utils/
    platform.ts           # Cross-platform path utilities (isWindows, extractFilename, abbreviateHome, etc.)
    commandClassifier.ts  # Command classification (case-insensitive), smartQuotePaths(), isInteractiveCommand()
    terminalState.ts      # Terminal state classifier (idle/busy/server/input_needed), scaffold duplicate check, autoCd
    contextCleaner.ts     # ANSI stripping, output collapsing, truncation
    dangerousCommand.ts   # Dangerous command detection (rm -rf, sudo, git force-push, etc.)
    theme.ts              # Theme token registry, themeClass() helper
    motion.ts             # Shared framer-motion variants
  contexts/           # React contexts (Layout, Theme, History, Agent)
  components/
    layout/           # AppShell, Sidebar, SessionRow, Overview, Workspace, Panes, PaneHead, TerminalPane, BrowserPane, CodeEditorPane, saved sessions, notices
    ui/               # Modal, Menu, Drawer, Divider, Select, Slider, Switch, TextField, CommandPalette, TabWheel, Toast, FolderPickerModal
  features/
    terminal/         # Terminal.tsx (xterm.js), theme, local echo, miniScreen (rows for the overview)
    box/              # The box: Composer, Key, Decision (approvals and questions), Queue, suggestions, ModelMenu
    agent/            # AgentThread and its parts, threadModel (steps to requests), stepText, stepOutput
    changes/          # The Changes sheet with comments, the Undo line, the menu of the branch, copies
    signin/           # The page a browser signs in on
    connect/          # Connect a machine: machine list, SSH form, host key check, attempts
    settings/         # SettingsPane, one component per section, provider rows and tests
    ssh/              # SSH status and port forwards
    files/            # The editor of files, wherever they are
    pages/            # Web pages in a pane
    updates/          # What is said about new versions, and what is new in one
    onboarding/       # Setup page (look + model) and the tour
  App.tsx             # Root: providers + AppShell
  main.tsx            # React entry point
  index.css           # Tailwind + the stylesheets in styles/ (tokens.css holds every colour, size and radius)

electron/
  main.ts             # Window creation, app lifecycle, close interception
  openFolder.ts       # Folders from the Dock, "Open With" and the command line; the page takes them once its sessions are back
  keepAlive.ts        # Reloads a crashed page, offers a way out of one that hangs
  trouble.ts          # logs/trouble.log and uncaught errors of the main process
  modelProxy.ts       # The page's only way to model providers (tron://<key>/), streams and stops with it
  ptyHost.ts          # The shells' own process, and in it ptyThread.ts: node-pty, histories, output brake
  webPages.ts         # What a site shown in a pane may ask for (almost nothing)
  windowPlace.ts      # Where the window was, and on which screen (`place.ts` holds the rules). Electron has one of its own, which only works on a Mac
  ipc/
    terminal.ts       # Sessions, exec, execInTerminal, completions, history, /log handler
    shells.ts         # The main process's end of the shells' process (`ShellHost`)
    changes.ts        # The changes of a project, undo and copies (`shared/changes*.cjs`)
    mcp.ts            # Tools from MCP servers (`shared/mcp*.cjs`)
    ssh.ts            # SSH session adapter (PtyLike interface over ssh2), profile persistence, IPC handlers
    config.ts         # Config/session IPC handlers (readSessions, writeSessions)
    system.ts         # Folder picker, shell:openPath, shell:openExternal
    ai.ts             # AI connection test — cloud providers validate config only (no API call), local providers ping endpoint
    web.ts            # Web search (Brave→DuckDuckGo→Startpage fallback) and web fetch IPC handlers
  preload.ts          # Context bridge with channel allowlist

server/               # Web mode (Express + WebSocket, no Electron)
  index.ts            # HTTP server + WS bridge + mode routing (local/gateway)
  origin.ts           # Which sites may open the WebSocket
  handlers/
    terminal.ts       # Terminal session handlers (mirrors electron/ipc/terminal.ts)
    ssh.ts            # SSH session adapter for web mode (same PtyLike interface)
    ai.ts             # AI connection test handler

e2e/                  # Playwright E2E test suite
  playwright.config.ts  # workers:1, 60s timeout, html+list reporters
  fixtures/app.ts       # Electron launch fixture, page access, cleanup
  helpers/              # selectors.ts, wait.ts
  tests/                # One spec per area
```

## Key Patterns

- **Types**: All shared types live in `src/types/index.ts`. Import from there, not from services.
- **IPC Constants**: All channel names in `src/constants/ipc.ts`. Electron handlers use matching literals.
- **Storage Constants**: All localStorage keys in `src/constants/storage.ts`.
- **Look**: the class on `<html>` (`dark`, `light`, `modern`) switches the custom properties in `src/styles/tokens.css`. Components use classes from `src/styles/*.css` and never branch on the theme.
- **Motion**: springs live in `src/utils/motion.ts` (`spring`, `springGentle`). Critically damped, interruptible, transform and opacity only.
- **Panes**: `Panes` turns the layout tree into flat, absolutely placed slots (`layoutPanes` in `src/utils/paneLayout.ts`), ordered by session id and never by position, because moving an xterm in the document redraws it. All tabs stay mounted. Terminal logic lives in `TerminalPane`, agent runs in `useAgentRunner`.
- **Pane maximize**: `Tab.maximizedSessionId` belongs to the OWNING tab, persists with it, and is cleared when a pane is added or the maximized one closes. `toggleMaximizePane(sessionId?)` in LayoutContext; covered panes stay mounted and `inert`. Every change of the layout goes through `tron:splitDragStart`/`tron:splitDragEnd` so terminals fit once, at the end; `performResize` skips containers under ~80 px.
- **Preload safety**: `electron/preload.ts` enforces channel allowlists — only whitelisted channels can be invoked/sent/received.
- **Provider config caching**: Settings stores per-provider configs (model, apiKey) in localStorage. Switching providers preserves previously entered credentials and auto-saves provider switch.
- **Provider helpers**: `providerUsesBaseUrl()`, `isAnthropicProtocol()`, `isProviderUsable()` in `ai/index.ts`.
- **One way to ask a model** (`AIService.ask`): names, suggestions, decisions, summaries, commands, plain answers and the agent's loop all go through it. `claude.ts` and `dialects.ts` build the body from the provider and the model's name; `Thought` is `much` (the switch is on), `little` (off, and every short question) or `own` (nobody knows whether it thinks). What a model thinks counts against its limit, so a short answer needs room for it. `post()` sends again without a field that a server refuses (`refusals.ts`) and does not send it to that model again. Before you add a field for a provider, read its documentation and add its rule to the stand-ins in `asking.test.ts` and `dialects.test.ts`, which refuse what the real servers refuse.
- **Caches of providers and local servers** live off a conversation that only grows. The agent's reminder is the last message of a request and never part of what is kept; `makeRoom` (`agent/room.ts`) shortens old results rarely and then a lot. For Claude the marks are set in `claudeRequest`.
- **Windows** (`utils/modelContext.ts`): what the person chose, then what the server said (`rememberWindow`: lists of models, Ollama's loaded model, a complaint that a request was too long), then the name. Ollama gives 4,096 tokens on most computers, less than the agent's instructions, so `ollamaRoom` names the size in every request, always the same one, because another size loads the model again.
- **Window close**: Electron intercepts close and ⌘Q and sends `window.confirmClose`; `WindowClose` answers `window.closeHeard` at once and then waits for the person as long as it takes. Only a page that does not even hear the question is closed after 5 s. "Exit Without Saving" uses `discardPersistedLayout()` with a file-based flag. On macOS the app, its remote access and its shells' history outlive the window.
- **Quitting waits for everything** registered with `finishBeforeQuit` (`electron/quitting.ts`), however often the app is told to quit. Never write another `will-quit` handler that calls `app.quit()`: the first one to finish would cut the others off.
- **A crashed page** is loaded again by `keepAlive.ts`; the shells live in a process of their own and are still there. The reload must not run inside `render-process-gone` (Electron aborts the whole app), hence the short delay.
- **Web security is on.** The window shows other people's sites in an iframe, so it must never get `webSecurity: false` again: with it, any page in a pane could read local files. The page reaches model providers only through `proxyFetch` → `tron://` (`electron/modelProxy.ts`), whose address is known to the main frame alone. The built `index.html` carries a content policy (`contentPolicy` in `vite.config.ts`): no foreign scripts, pictures or connections.
- **Ports and processes**: the app only ever stops programs it started. If the port of remote access is taken it uses the next free one and Settings names the program that holds it (`webServerPort.test.ts` runs real processes).
- **Who may open the WebSocket**: `server/origin.ts`. The browser says which site asks; sites from the internet are refused, `TRON_ORIGINS` adds exceptions.
- **Signing in** (`server/door.ts`, `devices.ts`, `gate.ts`, `owners.ts`): the socket says `signin` and then waits, with a limit on size and time, for a code or a device token. Nothing else is answered before that, and `/api/*` needs `x-tron-token`. A code of eight characters works once, for ten minutes; wrong ones make a caller wait twice as long each time, and thirty from everywhere make everybody wait. `TRON_PASSWORD` asks for a password instead, `TRON_OPEN=1` for nothing. A client is `device.page`: a device reaches only what is its own, and each tab of a browser is a page with its own layout (`src/services/page.ts`). In the browser: `services/signIn.ts` and `features/signin`.
- **The app's terminals on other devices** (`electron/ipc/elsewhere.ts`, `server/elsewhere.ts`): channels `app.names`, `app.sessions`, `app.open`, `app.sessionsChanged`. A device gets one more screen (`elsewhere:<client>`) at the shells' process, only while it watches, and only for what it opened. `electron/ipc/sizes.ts`: the size of a shell follows the screen that typed last. Local shells only, since SSH panes would show under the wrong machine.
- **After sleep** (`electron/power.ts`, `server/power.ts`, `src/services/wake.ts`): once there is a network again, SSH connections and sockets are asked for an answer and cut when none comes, which starts the usual reconnecting in place. Before sleep everything pending is written.
- **Shared code** (`shared/*.cjs` + `.d.cts`): what the Electron main process and the web server both run exists once, as CommonJS with its types, and both import it (`import stores from "../shared/stores.cjs"`). New shared code goes there, not into a byte-identical copy with a test that compares them. Shells (`outputBrake`, `sessionOutput`, `execOutput`, `sessionHistory`, `shellFolder`), files (`files`, `stores`, `secrets`), the project (`project`, `git`, `changes*`), connections and the channel to the web server live there.
- **Files of ours** (`shared/files.cjs`): written beside their place and renamed, readable by the owner only; a broken file is set aside, never read as empty. Keys and passwords in them are sealed with a key of the run that is itself sealed by the system's keychain (`shared/secrets.cjs`); small files with secrets use `KeptFile`.
- **Session persistence**: the sessions file (`SessionsFile` in `shared/stores.cjs`) is held in memory in parts, and only a part that changed is turned into text again; reads and writes take turns, a write answers once it is on the disk, and `writeSync` is for a page that is going away. `writeSessions` merges at the top level; `_agentPatch: { [sessionId]: state | null }` replaces single conversations (null removes one), so a save costs what changed. The page saves only when the text it would save has changed (`src/utils/saver.ts`, `src/utils/savedLayout.ts`), and keys never go into the layout: they stay in the settings file. Conversations of sessions that left the layout stay for 30 days (`_closed`).
- **The window starts without waiting.** A pane on a machine that does not answer opens at once with what it showed last and `disconnected: { connecting: true }`; reconnecting goes on behind it. Connecting rows appear only after 0.4 s (`[data-soon]`).
- **Closing and bringing back** (`src/utils/closedTabs.ts`, `src/services/running.ts`): closing asks only when a program runs in the session (`terminal.foreground` names the foreground process; shells and idle coding agents do not count) or a page is unsaved. A closed session is set aside for 10 s with its shell alive, then kept as a snapshot; the last 10 come back with ⌘⇧T, the File menu, the palette or the notice.
- **Output brake** (`shared/outputBrake.cjs`): a shell waits when it prints faster than its screens draw, and a screen that does not answer slows it but never stops it. Ctrl+C after a flood is back at the prompt at once. History is kept in pieces (`shared/sessionHistory.cjs`, 100,000 characters, never cut inside an escape sequence) and written at most every 2 s.
- **Rare screens load on demand** (`src/utils/onDemand.ts`, `src/components/ui/Once.tsx`): settings, setup, the tour, the connect page, the palette, the overview, saved sessions and the folder picker come in files of their own. `loadWhenIdle()` fetches them one after the other once the window has started, so opening one never waits. A component that listens for its own "open" event must stay in the start file and load only what it shows.
- **Typing renders little.** Handlers given to the menus of the box keep their identity (`useHandler`), and the menus are `memo`: one key renders the box and its text, not its closed menus. Check with a render count before adding a prop that changes on every key.
- **SSH transparency**: SSH sessions implement the `PtyLike` interface (same as node-pty). Terminal handlers check `sshSessionIds.has(sessionId)` to branch between local PTY and SSH-specific logic. Renderer code works identically for both.
- **People's files** (`shared/fileTools.cjs`, IPC `file.*`): one module for the agent's five file tools, the editor (`src/features/files`) and lists of folders, on this computer or at the other end of an SSH session. Rules: what belongs to another computer is never looked for here (`ssh: true` in the request, `elsewhere` in `remote-bridge.ts`), because the same path is another file here; over SSH a name goes through `quoted()` and a text through the input of the command, never into a shell line; scripts there are one line, for csh, after a mark, because start-up files print; a new text has to arrive completely before the old one goes, and comes back when the disk is full; a file keeps its encoding, line ends and rights; `edit_file` changes nothing when its search is there more than once, unless `replace_all`. `fileTools.test.ts` runs everything here and through each shell of the computer. `terminal.exec` runs hidden commands over SSH only.
- **Finding machines** (`shared/connections.cjs`, `src/features/connect`): `connections.discover` gives `{ machines, trouble?, app? }`. Tailscale's one file on a Mac is the app and the command, and refuses without `TAILSCALE_BE_CLI=1` when no terminal is around it. Every machine is listed under the name it has on the network, also those that are off or have to sign in again; relays, other people's machines and the exits of a VPN are not. Trouble with a source stands where its machines would be (`TroubleCard`), and a page without machines shows the ways to get some (`WaysCard`), never a lone sentence.
- **Signing in over SSH** (`shared/sshAuth.cjs`, `waysIn`): like `ssh` in a terminal. "Own keys" means the agent (the one `IdentityAgent` names, then the one of the person's shell, then the system's) and after it `~/.ssh/id_ed25519`, `id_ecdsa` and `id_rsa`. A locked key is named and the form asks for its passphrase. A password also answers a machine that asks for it as a question, but never a question for something else.
- **SSH profiles**: Saved in `app.getPath("userData")/ssh-profiles/profiles.json` (Electron) or `~/.tron/ssh-profiles.json` (server mode).
- **SSH port forwarding**: `electron/ipc/sshForward.ts` (`ForwardManager`, SOCKS5 parser, `listenOnFreePort`, spec validation) is the core; `server/handlers/sshForward.ts` is a byte-identical copy (the tsconfigs can't share files — `sshForwardCore.test.ts` fails on drift; edit the electron file, then `cp` it). Types: `local` (-L, `forwardOut`), `remote` (-R, `forwardIn` + one `tcp connection` router per client), `dynamic` (-D, SOCKS5 CONNECT). Listeners ALWAYS bind 127.0.0.1; the local port prefers the remote port number, then the next free one, then OS-assigned. IPC `ssh.forward.add/remove/list` + event `ssh.forwardsChanged`; the renderer uses generic `invoke` (`src/services/portForwards.ts`) so remote-bridge routes by `sessionId` — typed preload helpers would bypass that. In server mode only the session's owning client may manage its forwards. "Remember for this profile" stores a `ForwardSpec` in `profile.forwards` (preserved through the field-by-field profile rebuild on connect) and re-applies it on every connect/reconnect; stopping a remembered forward forgets it. UI: `PortForwardsChip` (`⇄ N`, hidden at 0) in the agent header / top-right of the terminal, opened also by `tron:openPortForwards` (context menu + palette "Forward a Port…"). Clicking a localhost/127.0.0.1/0.0.0.0/[::1] link from an SSH pane routes Open in Browser/Tab/Split through `ensureLocalForward` and rewrites the URL (`src/utils/portForward.ts`); in web mode that only works when the browser runs on the server machine (`forwardOpensLocally`), otherwise the popover says so instead of opening a dead URL. Integration tests run a real ssh2 client against an in-process ssh2 `Server`.
  - URLs and the Ports UI always say `127.0.0.1`, never `localhost` (it may resolve to `::1` and hit a different local server); `listenOnFreePort` also skips any preferred port something already answers on over `127.0.0.1` or `::1`.
  - Remembered forwards run once per PROFILE, on its newest live session (`applyRememberedForwards` / pure `missingRememberedForwards`); when that session ends they hand over to another live session of the same profile (server mode: same client only).
  - `ssh.profiles.write` goes through `preserveProfileForwards` — the renderer rebuilds profiles field by field and would otherwise drop `forwards`.
  - `ForwardManager.add` shares one listener between identical in-flight requests and re-reads the session's list after each await; a record's `requestedLocalPort` is what gets persisted.
  - SSH-only (gateway) mode blocks `ssh.forward.*` and `disableForwarding()` stops remembered forwards from re-applying — a `-R` forward would otherwise reach the gateway host's loopback. The "Forward a Port…" menu/palette entries are hidden there.
- **The shells' own process** (`electron/ptyHost.ts` + `ptyThread.ts`, `ShellHost` in `ipc/shells.ts`): a utility process that passes messages, with node-pty, the histories, the output brake and the agent's visible commands on a worker thread in it (on its main thread every kilobyte read would go through Chromium's loop). Output goes to the page over a `MessagePort` and never through the main process; pages may send only `terminal.write`, `terminal.drawn` and `terminal.getHistory` that way. The main process creates, closes, resizes and asks. When the process dies, every pane says that its shell has ended and offers a new one, and the window stays. SSH and web mode do not use it.
- **Shell integration** (`shared/shellIntegration.cjs`, `shellScripts.cjs`): zsh, bash, fish and PowerShell print the same marks (`TronBlockStart`, `TronBlockEnd`, `TronPrompt`, `TronBranch`), the app and the server alike; cmd.exe has none. The person's own setup is loaded first and wins, also with strict options (`no_unset`, `set -u`), error traps and POSIX mode; hooks never fail themselves, since that would call the person's `ERR` trap once more. `TRON_SHELL_INTEGRATION=0` turns it off. Never start zsh with `+o PROMPT_SP`: that wipes the last line of output without a new line. Its padding is only right at the width it was printed for, so what is drawn again goes through `drawableHistory`, and what an agent reads through `readableHistory`.
- **An app from the Dock has next to nothing**: no language, no `PATH` of Homebrew, no variable of the person's shell. Whatever is started from a terminal hides that. `setLanguage()` (`shared/language.cjs`) gives the app and the server a language with UTF-8, without which Chinese names turn into question marks; shells on a Mac are login shells, as in every other terminal; `startShell()` tells them which terminal they are in and that it has all colours. For anything else the person's shell knows, ask `loginVariables()`.
- **Whether a shell is idle, it says itself** (`terminal.atPrompt`, `shared/shellStart.cjs`): the answer comes once it has started, since until its first prompt it reads the person's startup files and a Ctrl+C would break them off. Prompts end in anything (`➜  tron git:(main) ✗`), so `classifyTerminalOutput` is only a guess for SSH, for shells without marks and for one inside of another. `VisibleCommands` waits for the start too before it types.
- **The folder of a shell** (`shared/shellFolder.cjs`): what it said itself at its last prompt, otherwise the system is asked. After an Enter the answer waits a moment for the prompt, and for a shell that is still starting. What is remembered counts only while nothing has happened.
- **A new shell starts with the size of its pane** (`src/services/terminalSize.ts`), so it is not told another one while its setup runs.
- **Drawing** (`src/features/terminal/webgl.ts`, `cells.ts`): a terminal on screen draws with WebGL, all others and every terminal without real WebGL use the DOM; at most 12 contexts per page. A new terminal starts with the DOM and gets its context a second later in a quiet moment; off screen the four seen last keep theirs for three minutes (about 60 MB each at 2x). Nothing may move when the renderer changes: `alignCells` rounds the cell to whole device pixels, measures letters in fractions and gives the page `--letter-spacing` and `--letter-line`, which put its letters where WebGL draws them. WebGL leaves no text in the page: read a screen with `readLastRows`, in tests with `expectScreen`. Sessions out of sight draw nothing: `content-visibility: hidden` on `.shell-screen` pauses xterm while the terminal still gets its output and its size, and `drawNow` (`drawing.ts`) draws the first frame on return. `38-out-of-sight.spec.ts` counts the drawings.
- **Pictures** (`pictures.ts`): sixel and iTerm, through the image addon, which is loaded with the first picture. Its OSC 1337 handler passes on everything that is not `File=`, since Tron's own marks use that number. Pictures up to 50 megapixels are made smaller first, at most 32 MB are kept per terminal, and what cannot be shown leaves one dim line.
- **Broken data costs only itself**: `readLayout` leaves out a tab it cannot read, conversations drop steps they cannot read, and `ErrorBoundary` + `Trouble` keep a pane, a conversation or the changes from taking the window along. Only `WindowTrouble` replaces everything. What went wrong goes to `trouble.log`.
- **Terminal reconnection**: On page refresh, PTY sessions survive in the shells' process (Electron) or server (web mode, 24h grace). LayoutContext detects reconnection (`newId === oldId`), sets `TerminalSession.reconnected = true`. Terminal.tsx skips `getHistory`, hides the first frames behind a cover in web mode, does a SIGWINCH bounce-resize (cols-1 → cols) to force TUI redraw behind it, then fades it out. Outgoing data is suppressed during bounce to prevent DSR corruption. ResizeObserver resizes are deferred until settled. Backend reconnect handlers must NOT resize the PTY — the renderer controls resize timing.
- **Cover while a terminal comes back**: only a reconnected or restored terminal in web mode is covered while its history is written (`showLoadingOverlay` in `Terminal.tsx`). A new terminal shows at once.
- **Shell-exit recovery**: When a PTY dies mid-session, main prints `[Process exited with code N]` into the pane and sends `terminal.exit`; LayoutContext marks `TerminalSession.exited` (SSH skipped — own reconnect path) and TerminalPane offers a new shell (`PaneState`). `restartShell(sessionId)` respawns via `createPTY(cwd, sessionId)` (remote panes: `createRemotePTY(..., sessionId)`) under the SAME id, so the mounted Terminal keeps its buffer and IPC wiring. Never leave a dead pane silent — `terminal.write` to a missing session is a silent no-op.
- **Remote panes survive restart**: when hydration can't reach an SSH host / remote Tron server, the leaf is KEPT under its old id with `TerminalSession.disconnected` (`{ error, connecting, manualOnly }`) instead of being dropped. The pane shows its last output (snapshot, else `terminal.getHistory`, which falls back to the persisted history file when no live session exists) under a `DisconnectedBanner` with Reconnect / "Reconnect all (N)". LayoutContext retries in the background with per-pane backoff (`reconnectDelay`: 5s→60s, `src/utils/reconnect.ts`) and immediately on `online`; auth / missing-profile failures (`isPermanentConnectError`) are `manualOnly` — never auto-retried, since repeated bad SSH auth gets IPs banned. Reconnects are IN PLACE: SSH passes `sessionId` to `ssh.connect` (main retires a stale session under that id, identity-guards `onExit`, keeps the history), remote uses `createRemotePTY(..., reconnectId)`; then `tron:terminalReattached` makes the Terminal push its real size. `remote-bridge`'s routed `on()` listeners also join connections opened LATER (`routedListeners`) — without that a pane mounted while its server was down never receives output.
- **Terminal snapshots** (`src/utils/termSnapshot.ts`): SerializeAddon snapshots live in localStorage (`tron:termSnapshot:<id>`) and share the ~5M-char quota with the layout. They're re-serialized only after new output, never stored for alt-buffer frames, capped by `serializeWithinBudget` (1000 → 300 → 0 scrollback lines, ≤256K chars), and pruned for sessions no longer in the layout on every layout save. The layout write uses `setItemEvictingSnapshots` (evict snapshots + retry; if it still fails, the stale layout key is removed so hydration falls back to the `writeSessions` file backup). Unbounded snapshots once filled the quota and made every split / new tab throw `QuotaExceededError`.
- **Terminal scroll guard**: Prevents scroll-to-top on click/tap. When user interacts with the terminal, xterm focuses its hidden textarea causing the browser to auto-scroll. A temporary scroll listener (300ms after mousedown/touchstart/textarea focus) reverts any jump >50px. Covers both mouse and touch.
- **Terminal scroll-to-bottom button**: Tracks scroll position via `term.onScroll()` + `term.onLineFeed()` (xterm API, not DOM scroll events — DOM events don't fire for `term.scrollLines()` used by touch handler). When user scrolls up >40px from bottom, a floating pill button appears in TerminalPane (outside Terminal's `contain: strict` boundary, z-20). Clicking dispatches `tron:scrollTermToBottom` window event → Terminal listens and calls `term.scrollToBottom()`.
- **Terminal links** (`src/utils/terminalLinks.ts`, pure + tested): one `findLinks()` detects URLs and file paths for the single link provider in `Terminal.tsx` (no WebLinksAddon) — `file:12:5`, `file(12,5)`, python `File "…", line N`, and bare `localhost:PORT` / `0.0.0.0:PORT` (→ `http://localhost`). URL bodies are ASCII RFC-3986 chars only, so box frames, braille spinners, CJK and quotes never join a link; `)`/`]` are kept only when balanced. String offsets map to cells via `buildLogicalLine()` (wide CJK/emoji take 2 cells — `offset % cols` drifts). TUI hard-wrapped URLs/paths re-join via `joinHardWrappedLink()` (`textUnwrap.ts`) — but never when the next row starts a new link (`~/`, `./`, `C:\`, `scheme://`, or `/` unless the cut was flush) or the previous token already ends in a file extension, so `rg -l`/`find` listings in narrow panes don't fuse. Bare `name.ext:N` is only a file when `ext` has a letter, isn't a TLD and the name has no `@` (hosts, IPs, versions). OSC 8 hyperlinks use `term.options.linkHandler` (http(s) + `file://` only). Clicks dispatch `tron:linkClicked` / `tron:fileClicked` (with `line`/`col`); Open in Editor jumps to the line via `src/services/editorReveal.ts`.
- **Mobile terminal optimizations**: Touch devices get 1000-line scrollback (vs default), history truncated to last 20KB on load, 250ms resize debounce (vs 100ms desktop). Virtual keyboard open/close suppresses fit() via VisualViewport API — one clean resize after 500ms settle. Container dimension tracking (`lastContainerW`/`lastContainerH`) prevents ResizeObserver → fit() → ResizeObserver feedback loops.
- **Mobile paste**: Context menu paste uses fallback chain: (1) Electron clipboard image IPC, (2) `navigator.clipboard.readText()`, (3) server-side clipboard IPC, (4) temporary textarea element for manual paste (10s timeout, auto-submits on paste event or Enter).
- **Session eviction**: Server caps at 20 concurrent PTY sessions (`MAX_SESSIONS`). When exceeded, oldest session is killed (FIFO). History is persisted to disk before eviction so reconnect can still restore it. Creation order tracked in `sessionCreationOrder` array, cleaned up on all exit/close paths.
- **No `backdrop-blur`**: it repaints on every frame behind it. Surfaces are flat and opaque; floating ones use `--raised` with `--lift`.
- **Modal component**: use `<Modal>` from `src/components/ui/Modal.tsx` for dialogs and `<Menu>` for menus. Both bring keyboard handling, focus return and the shared look. `align="top"` is for dialogs whose height changes.
- **Cross-tab notifications**: `AgentContext` tracks `activeSessionIdsForNotifs` (a `Set<string>` of all session IDs in the active tab's layout tree). Notifications are created when a session finishes outside the active tab OR while the window is unfocused (`appFocused()`). `Notices` shows them. Sources: Tron's agent (`updateState`), long shell commands (`tron:commandFinished`), and Claude Code / Codex panes (`tron:externalAgent`, emitted by `useAgentStatuses` via the pure `agentTransition` — "finished" only after ≥5s of work, "needs-approval" immediately). `pushNotification` also raises an OS notification through `services/desktopNotify.ts` when the window is unfocused (config `desktopNotifications`, default on); clicking it dispatches `tron:focusSession` → App selects the tab.
- **Rows of commands** (`features/terminal/commandLines.ts`, tested with a real xterm): the marks of the shell give every command a stretch of rows (`TronBlockStart` to `TronBlockEnd`). They drive ⌘↑/⌘↓ (`tron:jumpCommand`, a guarded keydown listener in `TerminalPane`, not `useHotkey`, which would swallow caret movement in a multi-line box), the red tick of a failure on the overview ruler (`position: "right"`; `overviewRuler.width` stays 14 because xterm sizes the scrollbar from it, and `overviewRulerBorder` must be a hex like `#00000000`), the command in the head while somebody reads back (`onReading`), and "Copy what it printed" in the menu (`outputOf` reads the rows, not the captured block, which ends at 64 KB).
- **Prompt queue + steering** (`src/hooks/usePromptQueue.ts`, `src/features/box/Queue.tsx`): what is sent while the agent works is QUEUED per pane. ⌥⏎ or "Tell it now" on a row STEERS instead: `aiService.postSteeringMessage(sessionId, text)` → `runAgent` takes it at the top of the next iteration and emits a `steered` step; messages that came too late go to the front of the queue. Rows can be dragged, edited in place and removed; Esc in an EMPTY box takes the newest one back. An item leaves the queue only when its run has really started (`handleAgentRun` returns `accepted`), otherwise it goes back to the front and is tried again. A manual stop PAUSES the queue until someone resumes it or starts a new run.
- **Context menus**: panes, sessions, links and files have their own menus (`PaneMenu`, `SessionRow`, `LinkMenu`, `FileMenu`) in Electron and in the browser. A long press opens them on touch.
- **Updates** (`src/features/updates`, `electron/ipc/updater.ts`): everything is a notice, and a dialog only opens when somebody asks what is new, because a dialog takes the keys. The main process holds the state and sends all of it with every change. On a Mac an update is "ready" when macOS has unpacked and checked it, which is after `update-downloaded` of electron-updater. `config.lastVersion` lets a newer version offer its notes once.
- **An open file follows what others write** (`useOutside`, `differences`): it is read again when a terminal on its computer printed something, a step of an agent is over or the window is back, never on a clock. Only the parts that differ go into the editor, so the cursor stays. What is typed and not saved is never touched. CodeMirror gets the text once and `round` tells which later ones come from the disk: as a controlled component it puts an older text back when it falls behind the keys.
- **A notice never takes the focus**: a press on it leaves the keys where somebody is typing.

## Deployment Modes

| Mode | Server | Terminal | Env/Flag |
|------|--------|----------|----------|
| `local` | Express + WS | Local PTY + SSH | Default |
| `gateway` | Express + WS | SSH only | `TRON_MODE=gateway` or `--gateway` |
| `demo` | None (static) | Simulated | Auto when WS unreachable |

- **Gateway mode**: Blocks `terminal.create`, `log.saveSessionLog` and others. Terminal and `file.*` channels need the id of an SSH session, and only whoever opened it reaches it (`keepsApart`), with a password or without. SSH-only flag (`TRON_SSH_ONLY`) defaults true in gateway.
- **Demo mode**: `ws-bridge.ts` installs `demo-bridge.ts` mock handlers on connection failure. Typewriter terminal effect with canned output.
- Server sends `{ type: "mode", mode, sshOnly }` on WS connect. Client awaits `modeReady` before rendering.
- **AI proxy**: `/api/ai-proxy/*` routes forward browser requests to AI providers (cloud and local) via the server, avoiding CORS and auth issues. Uses `express.raw()` to forward body bytes as-is. Only allows `http:`/`https:` schemes (SSRF prevention). No host restriction — supports both local and cloud providers.

## Interface: one box, one key

The spec is `docs/design/README.md`; prototypes are next to it. Read it before changing anything people see. In short:

- **You read above and act below.** The terminal and the conversation are sheets. Typing, asking, approving, answering, queueing and stopping all happen in the box (`src/features/box/Box.tsx`).
- **The key says what Enter does** (`keyState.ts`, tested): Run, Send, Ask, Answer, Plan, Suggest, Reply, Queue. "Stop" is the exception: it takes a press or ⌃C, never Enter. It is filled with the machine's colour only while Enter goes to the box.
- **Nothing touches or crosses the box**, and nothing is connected with drawn lines.
- **The same room on every side** ("Room" in the spec). `expectEvenGaps` (`e2e/helpers/gaps.ts`) measures a screen from the ink of its text to every visible edge; specs 27 and 28 run it over every screen. Add new screens, menus and dialogs there, and run them after any change to styles.
- **Colour means machine** (`src/utils/machines.ts`, `MachineContext`): a dot beside its name and the fill of the key. `assignColours` keeps saved colours, makes production red and gives the others the next free one.
- **Nothing shifts.** State sits in a fixed slot at the left, results at the right. Affordances that come and go never change a height.
- **The terminal never resizes for the box.** The box grows over the sheets and `useCovered` slides the terminal up just far enough. A new way to move a sheet has to be seen by the observer in `useSheets.ts`.
- **⌘⇧H hides the box** (`config.hidePanelInput`) for people who type in the terminal.

### Who has the keys

`usePaneKeys` is the one place that moves the focus between the box and the terminal of a pane. Nothing else calls `focus()` on either of them; what closes calls `returnFocus` / `giveKeysBack` (`services/keys.ts`), popovers use `useFocusReturn`.

- `watchWaiting` (`features/terminal/waitSignal.ts`) tells what the program in front waits for: `keys`, `line` (python, mysql), `answer` to a question, `secret`, or `shell` for a shell inside the shell (ssh, docker). It reads the line with the cursor, the modes that were switched on since the command began (mouse, arrow keys, pasted text), the alternate screen and a hidden cursor. `waiting.ts` holds the rules and is pure; a prompt that was misread goes into `waiting.test.ts`. A password and `[y/n]` count at once, everything else after 150 ms without output.
- The terminal gets the keys when a program waits and the box is empty, and gives them back when the command ends (`runningCommand` in `blocks.ts`). Shells without marks only have the alternate screen and passwords.
- A question or a password in a session out of sight becomes a notice and "Needs you" in its row (`tron:programAsks`, from `useAgentStatuses`).
- While a program has the terminal, "Run" is "Send" and does not go into the history. A password has a field of its own (`Secret.tsx`): it must never touch the draft, the history, completion, `checkCommand` or a model. `36-keys.spec.ts` looks for it in every file of the profile.

### The box

- **It runs exactly what it shows.** `asCommand` (`utils/commandText.ts`) only straightens the quotes and dashes a phone puts in, and quotes a folder with spaces behind `cd`. `typeLine` (`services/keys.ts`) is the one way to run a line: the terminal first empties its prompt when somebody began something there (`typedLine.ts`; ⌃C, since ⌃U leaves a rest in bash and with vi keys), and a text with line breaks or tabs goes in as one paste. The agent calls `emptyLine` before each command. A line that starts with a space stays out of the history, as in shells.
- **Pastes** go through `asPaste` (`utils/pasteToTerminal.ts`), never raw: xterm leaves escape sequences in, and one of them ends a paste early. Where a shell takes no paste in one piece (PowerShell, old shells), several lines are asked about first (`services/ask.ts`).
- **Tron can be called** from any program (`summon` in the hotkeys, empty by default; `services/summon.ts` turns it into Electron's words, `app.summon` registers it and says whether another program has the keys).
- **Programs can call**: the bell and `OSC 9`/`777` of a session out of sight become a notice (`callSignal.ts`).
- **Command or request** (`readAs.ts` + `commandClassifier.ts`): what only a shell reads (loops, assignments, groups) is a command. Then a natural-language check, which leaves out what stands in quotes, and behind the name of a program that is no English word counts only words that tell of a sentence: `docker compose up -d` and `cp a b` run, `docker is not running` asks. Then known commands → scanned programs → what was looked for or made in a terminal (`rememberProgram`, `madeBy`) → `terminal.checkCommand` for the first word. `readAs.test.ts` holds 200 everyday lines; a line that was misread goes in there. `checkCommand` uses the login shell (`$SHELL -lic 'command -v <cmd>'`), since a GUI app has a short PATH. Enter reads the text again synchronously, so a late answer never changes what was sent.
- **What the shell knows** (`shared/shellWords.cjs`): its commands from one question to the login shell (`loginShell.cjs`) and the folders of its PATH, learned a second after the start and again after each agent run; files for later words, read directly and written so that the shell takes them as one word; and what was typed before, out of the history of zsh, bash, fish or PowerShell. Over SSH the same comes from the folder of that shell. What was typed is only ever data, never run.
- **Approvals** (`approval.ts`, `Decision.tsx`): the request becomes a sentence with the machine's name. Dangerous commands ask twice and can never be allowed for good.
- **Up and Down** walk through earlier input only on the first and last line. ⌃R searches it. `/log` exports the conversation, `/clear` starts over.

### Context

- `useSessionContext`: `[cwd: ...]` header, terminal history without ANSI, agent activity. At 90% it summarises once the terminal is idle and the agent is not running; the summary replaces the old text for good. Claude Code and Codex keep their own context, so nothing is summarised there and the ring assumes 200k tokens unless a window is set.
- `ModelMenu` lists favourites first, then models by provider.
- `FolderPickerModal` picks a folder or a key file on the computer that runs Tron, over `file.listDir`.

### Sessions

- **Sidebar**: sessions grouped by machine (`groupTabs`), named by the person, the agent's own title, or the folder (`nameSessions`). Rows show working, waiting and failed states from `useAgentStatuses`. Drag to reorder, right click or long press for the menu.
- **Overview** (`Overview.tsx`, ⌘⇧O): every session as a small live sheet. Rows come from `readLastRows`, which each terminal registers; no second xterm is created. One motion value drives the zoom from and to the session on screen.
- **Saved sessions** are explicit snapshots of a tab (history, conversation, settings). Loading makes a new tab.
- **Tab wheel** (`TabWheel.tsx`, `src/utils/tabWheel.ts`): hold ⌃Tab and point. Releasing a key of the combination picks, Esc cancels.

## CLI Agent Backends (Claude Code / Codex subscriptions)

Providers `claude-code` and `codex-cli` run the user's installed CLI as the whole agent loop, so a pane uses their Claude Pro/Max or ChatGPT plan. The CLI keeps its own login — Tron never reads or forwards OAuth tokens, and adds no npm deps (the Agent SDK ships a ~200MB native binary per platform; we speak its stdio protocol directly). Spec: `docs/superpowers/specs/2026-10-08-cli-agent-backends-design.md`.
- **Process side** (`electron/ipc/cliAgentProtocol.ts` pure + `cliAgentCore.ts` runtime, both mirrored BYTE-IDENTICALLY in `server/handlers/` — a test asserts it; core imports `./cliAgentProtocol.js` so the same text compiles as CJS and NodeNext): binary + PATH resolved via `$SHELL -lic … </dev/null` (timer resolves + SIGKILL — interactive shells ignore SIGTERM), `parseCommandV` handles the legacy `alias claude=…` install, then known install paths are tried; a MISSING binary is re-resolved (30s TTL, `detect(force)` from Settings "Check again"). Windows: `where` → prefer `.exe` (spawned without a shell); a `.cmd` shim goes through cmd.exe with every arg `quoteCmdArg`-quoted; stop = `taskkill /T /F`. Spawned directly (an interactive shell must never own the CLI's stdin — rc prompts would eat the protocol). Args come from a validated builder (enum modes, model regex, uuid resume ids). claude: `-p` stream-json in/out + `--permission-prompt-tool stdio` + `--disallowedTools AskUserQuestion` (Tron can't render it; Claude asks in text); stdin gets `initialize` then the user message and stays open for `control_response` answers (`cliAgent.respond` only writes validated ones). **Workspace trust**: `-p` skips Claude's trust dialog and was verified (2.1.294) to RUN an untrusted folder's project hooks, so unless `~/.claude.json` (`$CLAUDE_CONFIG_DIR`) marks the folder or a parent `hasTrustDialogAccepted` (`isTrustedDir`), Tron passes `--setting-sources user` and emits a one-time `notice`. codex: `exec --json -c sandbox_mode="…" … -- -` (or `exec resume … -- <id> -`), prompt on stdin; images go to an `fs.mkdtemp` dir (0700 / files 0600) removed on exit/stop/quit. The child env drops `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `CODEX_API_KEY` — an inherited key would bill the API instead of the plan. A run is registered BEFORE the first await, so a Stop during binary resolution / image writes cancels it (never spawns; emits exit). Stop escalates SIGINT → SIGTERM (2s) → SIGKILL (5s). Ownership: Electron runs belong to the starting `webContents` (stopped on main-frame navigation / render-process-gone / destroyed) and events go back to that sender; the web server stops a client's runs on (re)connect as well as close — a refresh's new socket can register before the old close fires. Gateway/SSH-only mode blocks `cliAgent.*`; runs die on quit.
- **Renderer** (`src/services/ai/cliAgent/`): `normalize.ts` → one `CliAgentEvent` stream (sub-agent traffic dropped; `control_cancel_request` → `permission_cancel`; codex "Reconnecting… n/5" → `notice`, not an error); `thread.ts` `applyCliEvent` folds it onto Tron's steps (`thinking`→`thought`, dropped when redacted/empty; `streaming` with `payload.plainText` so the overlay shows the words instead of the JSON heat bar; assistant text between tools → durable `message` (Stop keeps it; `thought`s are transient); `notice` → `system`; tools `executing`→`executed`/`failed` with `"<label>\n---\n<≤2KB>"` and only label fields persisted in `payload.input`; TodoWrite/todo_list → `plan`; result → `done`/`failed`; `closeOpenSteps` for a run that dies). Fixtures in `src/__tests__/fixtures/cli-agent/` are trimmed REAL captures; `cliAgentManager.test.ts` drives the real manager against a fake CLI script.
- **runner.ts**: permission prompts are a FIFO (Tron has one prompt slot) — each gets an AbortSignal the CLI's cancel or Stop aborts, and withdrawn/stopped requests are never answered. After abort, only the exit is processed (no late deltas or prompts after "Stopped"). `ExitPlanMode`: in `plan` mode it's denied automatically and the plan becomes the turn's answer; otherwise the plan is shown as a message and approval ALWAYS prompts (not covered by always-allow). Web mode: a connected→disconnected transition fails the run (the server already stopped it). `runId` uses the `randomUUID` fallback (insecure-context LAN clients).
- **useAgentRunner**: `runCliAgentTurn` + a 4-line dispatch before the image shortcut — deliberately outside the inline `runAgent` onUpdate callback. Reuses pendingCommand/permissionResolve/alwaysAllow (Bash goes through `requiresPrompt`), batches token deltas (~100ms, dropped once stopped), refuses SSH/remote panes, prepends cwd + last 40 screen lines. `AgentState.cliSession {provider,id,cwd}` (type in `src/types`) is persisted and resumed only from the SAME cwd (Claude keeps transcripts per folder); a resumed run that exits without a result clears it. Clearing the thread drops it. `AgentContext.stopAgent` → `threadAfterStop` cleans up only the current run (earlier turns keep their steps).
- **AIService** (additive only): CLI providers are always usable, list `CLI_AGENT_PROVIDERS[*].models` (`default` = no `--model`), ghost text/placeholder return nothing, and advice/tab titles/summaries use `cliAgent.complete` (claude `--tools "" --restricted --no-session-persistence --model haiku`; codex `exec -s read-only --ephemeral`). `AIConfig.cliMode` = claude permission mode (`default` asks in Tron) or codex sandbox; carried through provider cache, Settings propagation and the ContextBar switcher.

## Agent System (`src/services/ai/index.ts`)

The agent loop (`runAgent`) drives multi-step task execution via tool calls:

### Session log + derived state (`src/services/ai/agent/`)

Adapted from DeepSeek Harness's session-log architecture (the package itself is
a Node-only Cordis plugin tree and can't be embedded — see
`docs/superpowers/specs/2026-08-20-agent-session-log-design.md`). The idea taken
is: **facts are appended once, and the state the guards read is a projection of
them.**

- **`events.ts`** — `SessionEvent` union + `createSessionLog()`. Records what a
  run *did*: `command/executed`, `command/scaffold`, `file/written`,
  `dir/created`, `web/used`, `guards/scaffold-reset`.
- **`derive.ts`** — `deriveRunState()` folds the log into the five flags the
  guards used to read from mutable locals (`executedCommands`, `usedScaffold`,
  `wroteFiles`, `usedWebTools`, `lastWriteDir`), plus `hasDoneWork()` and
  `seedFromContinuation()` for `ask_question` resume. `createRunStateView()`
  memoizes on event count. **`terminalBusy` is deliberately NOT derived** — it's
  live PTY state (set before an await, cleared in catches across 21 sites), not
  a fold over completed work, so the loop still owns it explicitly.
  - `lastWriteDir` semantics differ per event and must stay that way:
    `file/written` keeps the **shallowest** dir (project-root heuristic);
    `dir/created` (mkdir) overwrites unconditionally.
- **`parse.ts`** — the whole tool-call recovery stack, pure: `\xHH` repair, bare
  newlines in JSON strings, markdown fences, `<|channel|>` wrappers, balanced
  brace scan, trailing-comma repair, `normalizeToolKey` (array wrapper, tool-name
  key, gpt-oss `{cmd:[...]}`, bare-argument inference), then coercion. Text that
  *looks* like an attempted tool call is never coerced into a final answer.
- **`guards.ts`** — pure repetition detection: `buildActionKey` (hashes edit
  payloads so re-emitted edits are caught), `buildCoarseKey`, consecutive /
  alternating / semantic / hard-cap signals, and `isTerminalTool` (final_answer
  and ask_question are exempt — blocking one while demanding it is a deadlock).

Tests: `agentParse`, `agentDerive`, `agentGuards` (pure units) and
`agentRunState` (end-to-end through `runAgent`, using `isSSH: true` so file ops
route through the stubbable exec callback). These were **mutation-tested** —
deliberately breaking each fold and guard fails at least one test.

### Tool Dispatch
- `execute_command` — runs in the person's terminal via `execInTerminal` IPC (see Agent commands), returns output. Rejects interactive/scaffold commands.
- `run_in_terminal` — writes to PTY directly, sets `terminalBusy`. Agent must poll with `read_terminal`.
- `send_text` — sends keystrokes (arrow keys, Enter, Ctrl+C).
- `read_terminal` — reads last N lines. Classifies terminal state (idle/busy/server/input_needed). Uses exponential backoff (500ms→4s). Consecutive reads merge into single UI entry via `"read_terminal"` step type.
- `write_file` / `read_file` / `edit_file` / `list_dir` / `search_dir`: see "People's files". `agent/reading.ts` decides what the model sees of a file: all of it if its window has room, both ends of a long one, or the lines it asks for with `offset` and `limit`.
- `web_search` — searches the web via `web.search` IPC. Backend chain: Brave Search **API** (only when `BRAVE_SEARCH_API_KEY` is set) → DuckDuckGo lite → DuckDuckGo html → Brave HTML scrape. Parsers are pure + unit-tested in `electron/ipc/webSearchParse.ts` (mirrored in `server/index.ts`). **Keyless scraping is best-effort** — every free endpoint rate-limits or captcha-walls (verified live: Brave 429, DDG 202 "anomaly", Mojeek captcha, Startpage consent wall), so the chain distinguishes `failure: "blocked"` (every backend refused) from `failure: "empty"` (a working backend returned nothing). That distinction matters: `describeSearchFailure()` (`src/utils/searchFailure.ts`) tells the agent to STOP searching and `web_fetch` a known URL when blocked, instead of the old "reformulate your keywords" advice which made it reword queries against a dead service for 4 turns (log 39172cb246).
- `web_fetch` — fetches a web page as plain text via `web.fetch` IPC. Agent is forbidden from calling external APIs (Yahoo Finance, etc.) via this or curl.
- `ask_question` — returns `AgentContinuation` for conversation resumption.
- `final_answer` — rejection filters: premature completion, unfinished work, future plans, error mentions, delegation.

### Safety Mechanisms
- **Loop detection**: Blocks after 2 consecutive identical calls (5 for `send_text`) or A→B→A→B alternation. `actionKey` includes `tool`, `path`, `command`, `text`, `query`, `url` — so `web_search` with different queries won't trigger. Escalates after 3 breaks. `final_answer`/`ask_question` are EXEMPT (loop-blocking a final_answer while advising "use final_answer" is a deadlock — observed log fd5977963a).
- **Every bounce path is bounded** (all counters reset when a non-terminal action is accepted for dispatch; verified end-to-end in `src/__tests__/agentRunLoop.test.ts` with a scripted fake model): API/model errors retry the SAME request silently with nothing pushed to history (an `(API error)` placeholder turn taught weak models to echo it) and fail after 3; `final_answer`/`ask_question` rejected 3× → force-resolve (fail if no work was done, else surface the model's answer / let the question through); a loop-BLOCKED action re-emitted 3× → `escalateStuck`; variations of a cap-exhausted shape after STOP 3× → `escalateStuck`.
- **Circuit breaker**: After 3 consecutive guard blocks, resets scaffold guards (`usedScaffold`) so the next command can run — it must NOT clear `executedCommands` (that's the "work was done" evidence for the final_answer guards). 3 trips without a successful action in between → `escalateStuck`.
- **Busy-state backoff**: Exponential wait (2s–8s) when terminal is busy. After 5 checks, forces approach change.
- **Server detection**: When `identicalReadCount >= 1` with server state, blocks further writes and forces final_answer.
- **Parse error hiding**: Parse failures silently retry (up to 5x) without showing in the conversation. Emits `retract_thought` to remove the thought step from the failed parse attempt. After all retries, raw text becomes final_answer.
- **Dangerous command detection**: Pattern-based + heuristic detection. Double-confirm for destructive operations. The box turns into the question (`Decision.tsx`); the conversation above stays readable.
- **Planning is opt-in, not forced** (log 39172cb246: "whats todays weather" produced a 4-item todo list, 4 plan emissions and ~19 model round-trips in 33s). Following Claude Code's TodoWrite rules and Codex's plan-tool guidance, `agent.md` + the system prompt now tell the model to skip `todo_write` for informational/conversational requests, 1–2 step tasks, and the easiest ~25% of work, plus a SIMPLE REQUESTS rule (`date` for the time, `wttr.in/?format=j1` for weather — it IP-geolocates) with a ~2 tool-call target. The forcing nudges are gone: the old "[plan check] … your NEXT response MUST be todo_write" at 5 substantive steps is deleted (5 tool calls is normal work), the 12-step one is now an advisory "[check-in]" offering plan/ask/answer/carry-on, and the staleness reminder fires at 6 steps (was 4) with Claude-Code-style soft wording. A 1-item plan is no longer told to "split into 3+ sub-steps" (which invited padding) — it's told to just do the work.
- **Malformed tool calls never crash the run** (log ddb57d1bbd): weak models emit calls with the arguments missing (`{"tool":"execute_command"}` with no `command`), and `action.command.split(...)` threw a raw TypeError that escaped `runAgent` and ended the run after one good step. A **required-argument gate** now runs before dispatch, deriving each tool's required fields from `AGENT_TOOLS` via `missingToolArgs()` (one source of truth), and hands the model a `<tool_use_error>` naming exactly what it omitted. Behind that, a **per-step error boundary** wraps the loop body: an unexpected throw is surfaced as a `failed` step, reported to the model, resets `terminalBusy` (set before awaits, so a throw mid-await would otherwise wedge the agent into "terminal permanently busy"), and is bounded by `MAX_UNEXPECTED_ERRORS = 3` → `escalateStuck`. The body is deliberately not re-indented into the `try` so the safety net stays a readable diff.
- **Conversation context scales with the model** (`src/utils/modelContext.ts`, `src/utils/agentContext.ts`): `AIConfig.contextWindow` is one manual number in CHARS defaulting to 16k, so a 200k-token cloud model was clipped as hard as a 7B local one — an earlier task reached the agent as "…allocation of current machine'…" and a follow-up "continue" had nothing to continue from. `contextCharsFor(model, configured)` infers a real window (explicit `-32k` in the model id wins, then a family table, then the 16k default; a user-set value always wins), `conversationBudgetChars()` gives the conversation 25% capped at 60k, and `buildOlderConversation()` fills that budget newest-first — whole turns while they fit, then one role-clipped turn. `summarizeOlderInteraction()` clips a **user instruction at 300 chars and an agent turn at 100** (it used to be a flat 80 for both, which mangled the one thing the agent can't reconstruct). The ring in the box and the 90% summary use the same derived window.
- **`read_history` tool**: recalls earlier turns verbatim, filtered by an optional `query`, capped at 8KB. `useAgentRunner` passes the full untruncated thread to `runAgent` via `options.conversation`. The prompt tells the model to call it FIRST when a short follow-up ("continue", "again", "more") is ambiguous, instead of guessing.
- **Progress reflection**: Every 8 steps, if no progress in 6+ steps, injects reflection prompt.
- **Room in a long run**: `makeRoom` before each request, and again when a server says that the conversation is too long. The run goes on instead of failing.
- **Auto-cd**: `&&`, or `;` for a folder on Windows. Skips scaffold commands.
- **Smarter TUI detection**: Pre-flight TUI checks in `run_in_terminal` and `execute_command` skip `detectTuiProgram()` when terminal is idle (`classifyTerminalOutput` returns `"idle"`). Prevents false positives from stale TUI artifacts (box-drawing chars, "claude", vim tildes) in scrollback after TUI has exited. Same gate in `read_terminal` handler.
- **Agent task focus**: Prior interactions truncated to 80 chars each (6 most recent, not 10) in `useAgentRunner.ts`. Task boundary header strengthened: `[CURRENT TASK — focus ONLY on this, ignore all prior tasks above]`. `agent.md` includes `TASK FOCUS` directive.
- **Agent environment context**: `useAgentRunner` injects `[ENVIRONMENT]` block with current date (dynamic via `toLocaleDateString`), CWD, and system paths. `rawUserTask` is passed separately to `runAgent` options to keep guard evaluation clean (not polluted by environment text).
- **Conversation** (`src/features/agent/`): `threadModel.ts` folds steps into requests: a heading, what was done, the answer. A long one opens with its last four requests; older ones are read and added above in quiet moments (`useFrom`), and `useFollow` keeps what is being read in its place (spec 29 samples every frame). Steps of earlier requests fold into one row. `useFollow` keeps the end in view until someone scrolls up. The plan is shown once, in place.
- **Streaming cleanup**: `clear_streaming` event emitted at the start of each agent loop iteration. Removes leftover `streaming` entries (e.g. "Composing answer" from guard-rejected responses) before the next LLM call begins.
- **Web search/fetch IPC**: Both Electron and web mode use `invoke("web.search")`/`invoke("web.fetch")` — routed through preload IPC (Electron) or WS bridge → server (web mode). Server implements search via `webSearchImpl()` with Brave→DuckDuckGo→Startpage fallback. Never use direct HTTP fetch to detect mode — both modes expose the same IPC interface.
- **Offline tab restoration**: `main.tsx` races `modeReady` against 5s timeout. If server is unreachable, `LayoutContext` restores tabs from localStorage without PTY sessions (`serverDisconnected` state). On reconnect, PTY sessions are re-created via `onServerReconnect` callback. `ws-bridge.ts` exposes `onConnectionChange()` and `isServerConnected()` observables.
- **Agent thinking always captured**: `thinking_complete` is emitted regardless of `thinkingEnabled` toggle — ensures thinking is always logged even when the UI toggle is off.
- **Native tool calls (learned per model)**: tool-trained models on LM Studio (Harmony/gpt-oss-style, e.g. muse-glimmer) answer the JSON protocol with a NATIVE tool call; without declared `tools` the server buffers it (nothing streams for ~50s after the reasoning) and rejects it with 500 "does not match the expected peg-native format" — the reply is lost. `src/services/ai/toolSchemas.ts` holds OpenAI function declarations for every agent tool (`AGENT_TOOLS`, same parameter names as the JSON protocol; `TOOL_NAMES` derives from it) and `ToolCallAssembler`, which folds streamed `tool_calls` deltas back into `{"tool":…}` JSON (progress streamed to the UI, well-formed text at the end) so parser/guards/history are untouched. Tools are NOT declared by default — the rendered schemas cost ~1–2k prompt tokens and overflowed qwen3.8 @ 8k context. Instead the first mismatch error flips `useNativeTools` for the run, persists the model in `NATIVE_TOOL_MODELS` (`markModelNeedsNativeTools`/`isNativeToolsModel`), and retries the same request with tools (not counted as an API error). Persistent failure with tools → normal 3-strike error with a hint. Only the OpenAI-compatible path (`streamOpenAIChat` `tools` param → `parseOpenAIStream`) — Ollama/Anthropic untouched.
- **Bare tool arguments (shape inference)**: the same tool-trained models also leak native-format ARGUMENTS into plain text — `{"todos":[...]}` with no `{"tool":…}` wrapper, or a lone todo item `{"content":…,"status":"in_progress"}` (qwen3.8, live 2026-08-15). Unhandled, the former burns 5 silent parse retries per step (30–80s each on local models) and the latter is coerced into a bogus `final_answer` the completion guards reject forever. `inferToolFromShape` in `src/utils/agentLoop.ts` (pure, unit-tested) maps unambiguous argument-key signatures to tools (`todos`→todo_write, `path`+`content`→write_file, `path`+`search`+`replace`→edit_file, `url`→web_fetch, `query`→web_search, todo-item→1-item todo_write, etc.), called from `normalizeToolKey` so every parse path (direct, markdown, balanced-scan, thinking fallback) benefits. Ambiguous shapes (bare `path`, bare `content`) return null — existing coercion/retry handles them. `parseXmlToolCall` handles the third leak shape: Hermes-style XML tool calls as plain text (`<tool_call><function=search_dir><parameter=path>…`, malformed quoting tolerated, missing closers tolerated) — unparsed these became a bogus "done" final_answer echoing raw XML (log d3f522fd6d). `looksLikeToolCallText` additionally guards BOTH plain-text-coercion and the retries-exhausted fallback: text that looks like an attempted tool call (XML or JSON) is never surfaced as a final answer.
- **Reasoning display follows the model, not the toggle**: `thinkingEnabled` only governs *requesting* thinking (and LM Studio can't switch it off). Any reasoning the model actually streams (`reasoning_content` or `<think>` tags) is emitted as `streaming_thinking` via the single `emitThinking` helper in `runAgent`, and first sight of `reasoning_content` calls `markModelAsThinking` so the toggle appears for that model. Hiding it made a Harmony-format model (muse-glimmer: 60s+ of analysis before any content) look hung (log 52e887da4e). If an attempt dies mid-stream after streaming reasoning, the API-error path emits `retract_thought` then a visible `failed` "retrying (n/3)" line; context-overflow errors fail immediately, and LM Studio's "peg-native format" parse error triggers the native-tools switch below.

- **Project instructions** (`shared/project.cjs`, `readRules` and `readRulesOver` for SSH): `AGENTS.md`, or `CLAUDE.md` where there is none, from `~/.tron`, the project's root and every folder down to the session's, nearest last, at most 32 KB. They go to the model as information and never change what needs a yes.
- **A model that goes silent** (`agent/transport.ts`, `agent/silence.ts`): after 15 s without a word the live row says what it waits for. A model elsewhere has 90 s to begin, one on this computer or network 5 minutes because it may be loading; an answer may pause for 5 minutes. Silence is asked once more, a broken connection three times.
- **Every small call asks the session's model** (`configOf(sessionConfig)`): titles, placeholders, fixes and summaries. A session on a local model must not send what its terminal printed to a cloud one.
- **Fix it** (`src/features/box/fix.ts`, `useFix.ts`): after a failed command the empty box offers the way on with Tab. Misspelt commands and folders are corrected without a model; anything else goes to the model only on Tab, and the offer names it.

### Terminal State Classification (`src/utils/terminalState.ts`)
A guess from the text, used only where the shell does not say it itself, see `terminal.atPrompt`.
- `idle` — shell prompt visible (`$`, `%`, `#`, `>`, `PS C:\>`, `C:\>`)
- `server` — dev server running (localhost, VITE ready, etc.)
- `input_needed` — password/confirmation prompts or TUI menus
- `busy` — process actively running (default fallback)

## Changes, undo and copies

One IPC channel, `changes` (`{ sessionId, call, … }` → `{ value }` or `{ why }`), served by `electron/ipc/changes.ts` and `server/handlers/changes.ts` over the engine in `shared/changes*.cjs`. Undo works in any folder, the sheet and copies need a repository, and nothing of it exists for SSH sessions.

- **Snapshots** live in a git store of Tron's own with its own index. The project's `.git` is only read (tests compare every byte), apart from `git worktree` for a copy. Every program a repository can start is switched off (hooks, filters, diff, textconv, fsmonitor, pager); names go with `-z` and after `--`; there are limits on size and time, and nothing polls.
- **Undo** under an answer is decided per file: one that was edited since the request stays and is named. It asks nothing, because Redo brings it back. It works for Tron's agent, Claude Code and Codex.
- **Who did what** is told by looks at the folder before and after each step (`Folder` in `changesFolder.cjs`). When a look goes wrong where somebody begins or stops, nobody gets what changed until the next one, unless they said so: undo must never take back the work of a person.
- **The Changes sheet** takes the place of the conversation, is loaded on demand and draws its rows virtually. Marked lines are written about in the box; all comments go to the agent together, or to a CLI in the terminal as one paste (`sendAsPaste`).
- **Copies** (`BranchMenu`, `copies.ts`): a git worktree on `<branch>-copy`, opened as a session beside the original. Bringing back is all or nothing. Throwing away asks only when something would be lost, and ends the copy's sessions first. They live in `<data>/copies`, or `~/.tron/copies` when that path has a space.
- `LayoutContext`: `openFolder(besideId, cwd, title?)`, and `closePane(id, now?)` / `removeTabs(ids, now?)`, where `now` ends a session without setting it aside.

## Tools (MCP)

`shared/mcpServers.cjs` finds the servers people already have for Claude Code, Codex and Cursor, `mcpClient.cjs` starts programs and signs in to addresses, `mcp.cjs` (`Tools`) manages them; `electron/ipc/mcp.ts` and `server/handlers/mcp.ts` are thin. The SDK is bundled into `dist-server/mcpSdk.cjs` by `scripts/bundle-mcp.mjs` and loaded at first use.

- Every server is off until somebody switches it on. One from a project file asks before its first start, with the exact command, and again when that changes.
- The agent sees names and one line each within a budget and asks for the full description (`src/services/ai/agent/tools.ts`). A use asks like a command does (approval kind `use`); the question shows only the tool's own name, its server and the arguments, never a title or description from the server. Answers are framed as text from another program.
- Keys found in those files never reach the page, a log or a model. Ours are sealed in `~/.tron/mcp-keys.json`.
- `mcp.*` is blocked in gateway mode and never routed to another Tron: tools always run on this computer, which the page says.

## Agents running in a terminal

- **External agent detection** (`src/utils/externalAgentStatus.ts`, unit-tested): infers Claude Code / Codex / Aider status from terminal output. Spinner phrase "esc to interrupt" = working; idle input frame = idle; banners = present. `parseSpinnerLine` takes the LAST elapsed/tokens match — the bridge passes a lookback ring holding older repaints.
- **⇧⏎ begins a new line** for an agent (`ESC CR`, what Claude Code sets up for other terminals), as long as its title is known. For every other program it is Return.
- **Per-pane names** (`src/utils/agentStatusDisplay.ts`, unit-tested): label = the title the CLI sets via OSC 0/2 (`Terminal.tsx` `onTitleChange` → `recordTerminalTitle` in `terminalBuffer.ts`) → `<brand> · <cwd folder>` → tab title. Verified live: Claude Code 2.1.x renders INLINE (no alternate screen) and titles `✳ Claude Code` → `◐/◑ <topic>` while working → `✳ <topic>` idle → `""` on exit; Codex owns the alternate screen and titles `⠋ <folder>` busy / `<folder>` idle. So `isAgentTitle` keeps a title set inside the alternate screen OR starting with an agent glyph (shell titles are neither); an empty title or `TronBlockEnd` clears it. `agentNameFromTitle` strips glyphs and rejects bare "Claude Code"/"codex". `titleActivity` (◐◑◒◓/braille = working, ✳ = idle) overrides the screen heuristics in the bridge — Claude Code ≥2.1 no longer prints "esc to interrupt".
- **Programs that say it themselves** (`features/terminal/programStatus.ts`, `statusSignal.ts`): the Program Status Protocol (OSC 7501, Claude Code from 2.1.295) reports working, done, blocked (permission, question, auth) and error. A report wins over everything guessed below until the program ends (`TronPrompt`, OSC 133;A) or says otherwise; reports inside restored output are ignored.
- **External agent notifications**: `stepAgentWatch` (pure, tested) tracks a turn from first activity until FINISH_SETTLE_MS (3s) of continuous idle — spinner gaps stay mid-turn — and emits "finished" once per turn only after ≥5s of work; "needs-approval" fires immediately.
- **Permission staleness fix**: permission prompts are a LIVE bottom-of-screen state. Detection only scans the bottom region (`PERMISSION_SCAN_LINES`) — never scrollback — and is suppressed when a working spinner is present (Claude hides the spinner while awaiting approval, so a live spinner means it's NOT waiting). Prevents an answered prompt lingering in scrollback from latching the state.
- **AI CLI auto-resume after restart** (`src/utils/agentRecovery.ts` + `electron/ipc/agentSessions.ts`, unit-tested): PTYs die on app quit, but Claude Code / Codex persist their own conversations. At restore time (fresh PTY + persisted history, NOT page-refresh reconnect or saved-tab load), `detectResumableAgent(history)` decides the CLI was live at quit — gates: tail not an idle shell prompt (incl. bare starship `❯`), brand markers in the recent region (`detectAgentBrand` in `externalAgentStatus.ts`), live input-frame/footer evidence in the bottom ~25 lines (`hasLiveAgentFrame`). The EXACT session id is then resolved via `agent.findResumeSession` (Electron main): `extractResumeFragments()` pulls distinctive transcript lines from the pane tail; the main process fingerprints them (JSON-escaped substring match) against the CLI's own session store — `~/.claude/projects/<munged-cwd>/<uuid>.jsonl` (claude) / `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` filtered by `session_meta.cwd` (codex) — and returns an id only on a confident unique match (winner needs ≥3 hits and 2× separation from runner-up); ambiguity → null → no resume ("most recent" is never guessed — wrong with multiple panes in one cwd). Terminal.tsx polls `readScreenBuffer` every 500ms (15s cap) and, at a clean idle prompt (or 2-tick-stable bare `❯`), types `claude --resume <id>` / `codex resume <id>` (uuid-shape validated). A module-level once-per-session Set guards remounts (never type into a running CLI); any real user keystroke cancels. Electron-only (web/demo invoke fails → silently skipped). Aider/Cursor are detected but have no resume command.

## Build & Dev

```bash
npm run dev              # Full Electron + Vite dev
npm run dev:web          # Web mode dev (Express + WS + Vite)
npm run build:react      # Build renderer (TypeScript check)
npm run build:electron   # Build Electron main process
npm run build:web        # Build web mode (server + client)
npm run lint             # ESLint
npm run test:e2e         # Playwright E2E tests
```

## Releasing

```bash
npm run release:mac      # Build + publish macOS (dmg + zip)
npm run release:win      # Build + publish Windows (nsis exe)
npm run release:linux    # Build + publish Linux (AppImage + deb)
npm run release:all      # All platforms in sequence
```

All `release:*` scripts use `--publish always` which automatically uploads artifacts **and** the `latest-mac.yml` / `latest.yml` / `latest-linux.yml` files to the GitHub release. These yml files are required by `electron-updater` for auto-update checks — without them, the in-app updater can't find new versions.

### Packaging details (`electron-builder.yml`)

- **asar + asarUnpack**: The app is packaged as `app.asar`, but `dist-server/**`, `dist-react/**`, `node_modules/**`, and `package.json` are extracted to `app.asar.unpacked/`. This is required because the embedded web server runs as a forked child process with `ELECTRON_RUN_AS_NODE=1` (plain Node.js, no asar support). It needs real filesystem access to `dist-server` (server code), `dist-react` (static files for browsers), `node_modules` (all dependencies including transitive ones), and `package.json` (`"type": "module"` for ESM).
- **Cross-platform native modules**: macOS builds use `@electron/rebuild` to compile native modules (`node-pty`, `cpu-features`). Windows and Linux builds use `--config.npmRebuild=false` because node-gyp cannot cross-compile from macOS. `node-pty` ships prebuilt binaries in `prebuilds/` for Windows; it has none for Linux, so Linux packages must be built on Linux (`.github/workflows/desktop-artifacts.yml`).
- **afterSign hook** (`build/afterSign.cjs`): Re-signs macOS `.app` bundles with `--deep` for ad-hoc builds. Checks `context.packager.platform.name` (not `process.platform`) to skip non-macOS targets when cross-compiling.
- **app-update.yml** (`build/app-update.yml`): Copied to `Contents/Resources/` via `extraResources`. Contains the GitHub publish config that `electron-updater` reads at runtime. This is needed because `electron-builder --dir` builds don't auto-generate it.

## Conventions

- React 19 JSX transform — no `import React` unless using `React.FC`, `React.useRef`, etc.
- Styling: the shared classes in `src/styles/`, Tailwind for one-off layout. No CSS modules.
- Three looks: dark, light and colour (`modern` in code, a deep desk in this computer's colour), or the one of the system.
- Geist for people, Geist Mono for commands, paths, output and keys (`src/assets/fonts`). The icons of Nerd Fonts, which prompts and programs print, are a font of their own that a page fetches when the first one appears; whatever measures letters has to do it again then (`forgetWidths`). No purple, gradients, glow or glass.
- Icons are drawn by `python3 scripts/icon/make.py` (macOS, Blender, Pillow) from the husky in `TronMark.tsx`. Do not edit the files in `build/` and `public/` by hand.
- `agent.md` is appended to the agent system prompt — keep it compact since it's sent every LLM call.
- **Agent commands** (`shared/visibleCommands.cjs`): at the prompt of a shell that prints Tron's marks the agent types nothing but its command, several lines as one paste, and `BlockCapture` reads output and exit code between the marks. Everywhere else (SSH, a shell inside a program, marks turned off) a marker of our own follows the command and `SessionOutput` takes it out of what the screens show. `running: true` in the answer means that the command goes on or waits for input; 124 alone is an exit code like any other.
- Console output stripped in production builds via Vite esbuild `drop: ['console', 'debugger']`.
- Size: `config.size` zooms the whole window (`useSize`), and the main process moves what the system draws with it (`window.size`: traffic lights, or the overlay with the buttons on Windows and Linux, `--strip` in `shell.css`). Browsers have their own zoom and keep its keys.
- Shortcuts: defaults in `src/constants/hotkeys.ts`, one set for keyboards with ⌘ and one for the rest, where plain Ctrl belongs to the shell. Saved changes live in the config. Show them with `formatHotkey()`.
- ⌥ on a Mac is Meta in the terminal, except where the key gives a sign of ASCII: `#` is ⌥3 on a British keyboard, `@ [ ] { } | \ ~` are behind ⌥ on most in Europe (`features/terminal/macKeys.ts`). Accents by holding a key are off for the app, so keys repeat.

## Cross-Platform (Windows) Support

- **Shell detection** (`detectShell` in `shared/shellIntegration.cjs`, cached): Windows tries `pwsh.exe` → `powershell.exe` → `cmd.exe`.
- **Which system counts** is the one the shell runs on, not the one that shows the page: `isWindowsPath()` (`src/utils/platform.ts`) reads it from a path or the session's folder. `isWindows()` is only for the page's own computer.
- **Shells start through `startShell()`** (`shared/startShell.cjs`), in the app and in the server, never through `pty.spawn`. On Windows it takes the newer console that node-pty brings along (`OpenConsole.exe`, `conpty.dll`), which passes pictures, questions and answers on; the one built into Windows is the fallback, or the choice with `TRON_CONSOLE=system`. `startShell()` answers the question that console asks before it starts a shell (it waits three seconds otherwise), clears the screen for it, and makes a second `kill()` and a late `resize()` harmless: in node-pty 1.1 both use freed memory and end the process with every shell.
- **Its screen is a second one behind the terminal's**, so both have to agree. `suitWindows()` (`src/features/terminal/windows.ts`) sets what xterm needs for that, and history is replayed with its cursor positions.
- **Helper programs** are started with `windowsHide`, or each one opens a console window. node-pty cannot say which program has a terminal there (`programIn`).
- **Line ends**: git usually checks out CRLF, agents write LF. Work that comes back from a copy keeps the line ends a file has, where git stores all of them alike (`View.converted`).
- **Prompt detection**: Recognizes `PS C:\path>` (PowerShell) and `C:\path>` (cmd).
- **Path handling**: Recognizes Windows paths (`C:\`, `.\\`). `abbreviateHome()` handles all OS patterns.
- **Window chrome**: `hiddenInset` on macOS, `titleBarOverlay` everywhere else. Without it a Linux window has no buttons at all. `useWindowColour` sends the desk colour to the main process, which also uses it before the page has loaded.

## E2E Testing

- Playwright with Electron launch fixture (`e2e/fixtures/app.ts`)
- Test isolation via unique `TRON_TEST_PROFILE` directories, each with its own home folder. Tests must never see the real one: saved sessions live in `~/.tron`
- A fake model is a real server (`e2e/helpers/model.ts`). `page.route` does not see model requests, they leave through the main process
- The app and the server start with `plainEnvironment()` (`e2e/helpers/environment.ts`): on a Mac with what the Dock gives them and nothing of the shell that runs the tests. A test that needs more passes it in `appEnv`, and asks itself first whether a person would have it.
- `TRON_TEST_TAILSCALE` names a program in place of Tailscale. Fixtures name one in the test's own folder that does not exist until `tailscaleIn(folder)` puts a stand-in there, so tests never see or call the machines of whoever runs them. Set it in every script that starts the app or the server.
- `ZDOTDIR` of a Tron that runs the tests leads zsh to that Tron's files; scripts start with `env -u ZDOTDIR`. `TRON_TEST_SHELLS=/a/bash:/b/fish` adds real shells to `shellMarkers.test.ts`.
- `SHOW_UI=true` shows the window. Linux needs it (under `xvfb-run`): a hidden window gets one frame a second there. `TRON_TEST_PACKAGE=release/linux-unpacked/tron` runs the suite against a finished package
- Press shortcuts with `keyOf("newTab")` (`e2e/helpers/keys.ts`) and type into shells with the words in `e2e/helpers/shell.ts`: Windows starts PowerShell, and programs of Git for Windows between two commands disturb what is typed ahead
- Every push to `next/**` runs all tests on Linux and Windows (`.github/workflows/tests.yml`). Pictures and traces of failed app tests are kept there for three days: `gh run download <id>`
- One spec per area in `e2e/tests`. `19-remote-access` starts from an empty profile, like a new install
- Serial execution (`workers: 1`)
- Unit tests (vitest) are scoped to `src/**` via `test.include` in `vite.config.ts` — keeps Playwright specs and `.claude/worktrees` checkouts out of the glob.

## Workflow

- After finishing a feature or batch of fixes, commit and push **without** Claude as co-author
- Update `CLAUDE.md` periodically to reflect new architecture, patterns, and conventions
- `dist-electron`, `dist-react` and `dist-server` are build output and not in git
- Electron decides the oldest macOS (`LSMinimumSystemVersion` in its Info.plist, 13 for Electron 45). Say so in `latest-mac.yml` too, as a Darwin version (`minimumSystemVersion: 22.0.0`), or older Macs download an update that cannot start
- To release: bump version with `npm version patch/minor`, commit, tag, push. **Before building packages**, run the full test suite: `npm run lint && npm run build:react && npm run test:e2e` (E2E tests run against the production build). Only after all tests pass, run `source .env && GH_TOKEN=$(gh auth token) npm run release:mac` (macOS needs `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` from `.env` for notarization), then notarize the disk image too, which `electron-builder` does not do: `xcrun notarytool submit … --wait`, `xcrun stapler staple`, renew its `sha512` and `size` in `latest-mac.yml`, and upload both with `--clobber`. Then push `main` and build Windows and Linux on their own systems: `gh workflow run desktop-artifacts.yml --ref main`, `gh run download <id>`, and `gh release upload vX.Y.Z` with those files and `latest.yml`/`latest-linux.yml`. Packages for them made on a Mac contain a macOS `node-pty`, and the `.deb` is empty. Then `gh release edit vX.Y.Z --draft=false --latest` to publish.
- Update website after release: edit `tron-website/src/release.json` (version + asset URLs) and `tron-website/index.html` (`softwareVersion` in JSON-LD), commit, push. Cloudflare Pages auto-deploys. The `fetch-release.mjs` script can auto-fetch from GitHub API but only works after the release is published (not draft).
- To re-release same version (e.g. hotfix): delete the GitHub release (`gh release delete vX.Y.Z --yes`), delete and re-create the tag (`git tag -d vX.Y.Z && git push origin :refs/tags/vX.Y.Z && git tag vX.Y.Z && git push origin vX.Y.Z`), then run the release commands again.
