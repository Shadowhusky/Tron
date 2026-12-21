import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { initWebSocketBridge, modeReady } from './services/ws-bridge'
import { installRemoteRouting } from './services/remote-bridge'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ui/ErrorBoundary'
import { WindowTrouble } from './components/ui/WindowTrouble'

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

/** Terminals measure a character once, so their font has to be in before they open. */
const fontsReady = () =>
  Promise.race([
    Promise.all(["400 14px 'Tron Mono'", "700 14px 'Tron Mono'", "400 14px 'Tron Sans'"].map((font) => document.fonts.load(font))),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ])

async function boot() {
  const fonts = fontsReady()
  // The web shim also sets window.electron. Only the preload exposes the native bridge.
  if (!(window as any)._electronBridge) {
    // Web — wait for server mode message, but don't block forever if server is down.
    // After 5s timeout, render anyway so the user sees their tabs with a retry overlay.
    await Promise.race([
      modeReady,
      new Promise<void>((resolve) => setTimeout(resolve, 5000)),
    ]);
  }

  await fonts

  createRoot(document.getElementById('root')!).render(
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
