import type { Terminal } from "@xterm/xterm";

/**
 * An optimistic display layer only. Every byte still goes straight to the PTY.
 * Never insert predictions in xterm, history, screenshots of the buffer or AI
 * context. Require a shell integration marker for every new command line.
 */
export function installLocalEcho(term: Terminal) {
  const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
  if (!screen) return;
  const layer = document.createElement("span");
  layer.className = "pending-echo";
  layer.setAttribute("aria-hidden", "true");
  layer.hidden = true;
  screen.append(layer);
  let atPrompt = false;
  let pending: {
    row: number;
    start: number;
    text: string;
    furthest: number;
  } | null = null;
  let expires: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    if (!pending) return;
    pending = null;
    layer.hidden = true;
    layer.textContent = "";
    clearTimeout(expires);
  }
  function suspend() {
    atPrompt = false;
    clear();
  }
  function prompt() {
    clear();
    atPrompt = true;
  }
  function draw() {
    if (!pending) return;
    const { text, row, start, furthest } = pending;
    const buf = term.buffer.active;
    if (
      buf.type !== "normal" ||
      buf.cursorY + buf.baseY !== row ||
      buf.viewportY !== buf.baseY
    )
      return suspend();
    const acknowledged = buf.cursorX - start;
    if (acknowledged < 0 || acknowledged > furthest) return suspend();
    const current =
      buf.getLine(row)?.translateToString(false, start, buf.cursorX) ?? "";
    if (acknowledged === text.length && current === text) return clear();
    // Compare only the acknowledged prefix, allowing a pending backspace.
    if (!text.startsWith(current) && !current.startsWith(text))
      return suspend();
    const cell = 100 / term.cols;
    layer.style.left = start * cell + "%";
    layer.style.top = (buf.cursorY * 100) / term.rows + "%";
    layer.style.width = (furthest + 1) * cell + "%";
    layer.style.height = 100 / term.rows + "%";
    layer.style.fontFamily = term.options.fontFamily || "monospace";
    layer.style.fontSize = (term.options.fontSize || 14) + "px";
    layer.textContent = text;
    layer.hidden = false;
  }
  function type(data: string) {
    if (!atPrompt) return;
    const buf = term.buffer.active;
    // Application cursor keys say nothing here: Debian's zsh and oh-my-zsh turn them on at every prompt.
    if (buf.type !== "normal" || buf.viewportY !== buf.baseY) return suspend();
    if (!/^[ -~]{1,128}$/.test(data) && data !== "\x7f") {
      // Never guess at the contents of a password prompt, REPL, pasted text,
      // alternate screen, shell history or completion menu.
      if (data === "\r" && pending) {
        atPrompt = false;
        return;
      }
      return suspend();
    }
    if (!pending) {
      const line = buf.getLine(buf.baseY + buf.cursorY);
      if (!line || line.translateToString(true, buf.cursorX).trim()) return;
      pending = {
        row: buf.baseY + buf.cursorY,
        start: buf.cursorX,
        text: "",
        furthest: 0,
      };
    }
    if (data === "\x7f") {
      if (!pending.text) return clear();
      pending.text = pending.text.slice(0, -1);
    } else pending.text += data;
    pending.furthest = Math.max(pending.furthest, pending.text.length);
    if (pending.start + pending.furthest >= term.cols) return clear();
    clearTimeout(expires);
    expires = setTimeout(suspend, 2500);
    draw();
  }
  const subscriptions = [
    term.onRender(draw),
    term.onResize(clear),
    term.onScroll(clear),
    term.buffer.onBufferChange(suspend),
    term.parser.registerOscHandler(133, (data) => {
      if (data.split(";")[0] === "B") prompt();
      else suspend();
      return false;
    }),
    term.parser.registerOscHandler(1337, (data) => {
      if (data === "TronPrompt") {
        prompt();
        return true;
      }
      if (data.startsWith("TronBlockStart;")) suspend();
      return false;
    }),
  ];
  return {
    type,
    suspend,
    dispose() {
      suspend();
      subscriptions.forEach((s) => s.dispose());
      layer.remove();
    },
  };
}
