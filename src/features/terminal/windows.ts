import type { Terminal } from "@xterm/xterm";

/**
 * The console of Windows keeps a screen of its own behind the terminal's. It clears it as a shell starts, which would
 * take with it what was put back there, and when the terminal grows it writes over the lines that come back from above.
 */
export function suitWindows(term: Terminal, sessionId: string) {
  term.options.scrollOnEraseInDisplay = true;
  term.options.windowsPty = { backend: "conpty" };
  // How it wraps lines changed with Windows 11. An older server only tells which Windows it runs on.
  void window.electron?.ipcRenderer
    ?.getSystemInfo?.(sessionId)
    .then(({ platform, release, consoleBuild }) => {
      const build = consoleBuild ?? Number(release.split(".")[2]);
      if (platform === "win32" && build) term.options.windowsPty = { backend: "conpty", buildNumber: build };
    })
    .catch(() => {});
}
