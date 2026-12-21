# Tron workflow checks

The test suite uses isolated terminal profiles. Run the commands from the project root with dependencies installed.

## Application

```sh
npm test
npm run build
node_modules/.bin/playwright test --config e2e/playwright.config.ts --reporter=list
```

The desktop windows stay hidden and never take the focus. Set `SHOW_UI=true` to watch them.

The approval check uses a scripted model response with a real shell. It checks that an idle terminal requests approval for `pwd`, waits, then reports the actual result. The provider stream tests exercise partial UTF-8, missing stop markers, invalid tool arguments, authentication failures, rate limits and cancellation.

## Browser and network

Use an isolated loopback server with zsh integration. The browser checks use a test shell, a delayed WebSocket and a simulated provider. The local test server must serve the built React bundle. With a Playwright Chromium installation, run the following in a POSIX shell.

```sh
(
  set -eu
  profile=$(mktemp -d)
  HOME="$profile" TRON_HOST=127.0.0.1 TRON_PORT=14904 node dist-server/index.js &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true' EXIT
  until curl -fsS http://127.0.0.1:14904/ >/dev/null 2>&1; do
    kill -0 "$pid"
    sleep 0.2
  done
  TRON_TEST_URL=http://127.0.0.1:14904 node_modules/.bin/playwright test \
    --config e2e/playwright.config.ts 16-web-latency --reporter=list
)
```

To use a specific Chromium binary, set `TRON_TEST_CHROMIUM` to its full executable path. The tests check the following behavior.

- With output delayed by 700 ms, the local preview displays the command before any corresponding PTY echo. The shell receives one command.
- Pressing Enter offline keeps the draft local. Reconnection does not submit it.
- Cancelling a stalled connection leaves no extra session. A subsequent connection opens a usable PTY.
- A refused API key says so and is not saved. An address that answers can be tested, used and is still there after a reload.
- The button of the setup stays in one place from step to step at a 390 × 800 viewport.

## Manual checks

- Use an installed model in Settings, under Models. Send it a test message, then repeat from **Set up a model** in the palette. Reload and look at the chosen model.
- Choose **Suggest a command** on the key, describe one, and check that it waits in the box for you to run.
- Check a full-screen program and an input prompt with echo disabled. Neither should receive speculative terminal output. Use a disposable test account and dummy text.
- In a production browser build, record cold startup, moving between sessions and sections of the settings, and opening the overview. Inspect layout shifts, long tasks and frame intervals separately. Frame intervals vary with hardware and workload.
