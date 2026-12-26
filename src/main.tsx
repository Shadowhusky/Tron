import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { initWebSocketBridge, modeReady, onConnectionChange, theDoor, watchDoor } from './services/ws-bridge'
import { installRemoteRouting } from './services/remote-bridge'
import { offerInstall, tellPresence } from './services/calls'
import { loadAgain } from './services/page'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ui/ErrorBoundary'
import { WindowTrouble } from './components/ui/WindowTrouble'
import { SignInPage } from './features/signin/SignInPage'
import { ignoreStrayDrops } from './hooks/useFileDrop'
import { leaveWordsAlone } from './services/keys'

const queryClient = new QueryClient()

// Electron preload exposes the API as frozen "_electronBridge" (contextBridge).
// Copy it to a writable "window.electron" so remote-bridge.ts can swap
// ipcRenderer with a routing wrapper for remote server connections.
if ((window as any)._electronBridge && !(window as any).electron) {
  const bridge = (window as any)._electronBridge;
  const ipcCopy: any = {};
  for (const key of Object.keys(bridge.ipcRenderer)) {
    const val = bridge.ipcRenderer[key];
    ipcCopy[key] = typeof val === 'function' ? val.bind(bridge.ipcRenderer) : val;
  }
  (window as any).electron = { ipcRenderer: ipcCopy };
}

// In web mode (no Electron), install WebSocket shim and wait for mode
// detection before rendering so LayoutContext knows the deployment mode.
initWebSocketBridge()

// Install remote IPC routing — wraps ipcRenderer to transparently route
// remote session calls through their remote server's WebSocket.
installRemoteRouting()

leaveWordsAlone()
ignoreStrayDrops()

/** Terminals measure a character once, so their font has to be in before they open. */
const fontsReady = () =>
  Promise.race([
    Promise.all(["400 14px 'Tron Mono'", "700 14px 'Tron Mono'", "400 14px 'Tron Sans'"].map((font) => document.fonts.load(font))),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ])

/** While the page still loads, its screen says when it waits for the connection. */
function tellLoader() {
  let wasThere = false
  let late: ReturnType<typeof setTimeout>
  onConnectionChange((isThere) => {
    clearTimeout(late)
    wasThere ||= isThere
    if (isThere) document.documentElement.classList.remove("tries")
    else if (wasThere) late = setTimeout(() => document.documentElement.classList.add("tries"), 1000)
  })
}

const atTheDoor = () => new Promise<void>((resolve) => watchDoor(() => theDoor() && resolve()))

async function boot() {
  try {
    sessionStorage.removeItem("tron_tries")
  } catch { /* some browsers keep nothing for a page */ }
  const fonts = fontsReady()
  // The web shim also sets window.electron. Only the preload exposes the native bridge.
  if (!(window as any)._electronBridge) {
    tellLoader()
    // Web — wait for server mode message, but don't block forever if server is down.
    // After 5s timeout, render anyway so the user sees their tabs with a retry overlay.
    await Promise.race([
      modeReady,
      atTheDoor(),
      new Promise<void>((resolve) => setTimeout(resolve, 5000)),
    ]);
  }

  await fonts

  const root = createRoot(document.getElementById('root')!)
  if (theDoor()) {
    root.render(<StrictMode><SignInPage /></StrictMode>)
    await modeReady
  }
  tellPresence()
  offerInstall()
  // A device that was removed, or a server that asks for signing in only now.
  void atTheDoor().then(loadAgain)
  root.render(
    <StrictMode>
      <ErrorBoundary name="The window" fallback={() => <WindowTrouble />}>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>,
  )
}

boot()
