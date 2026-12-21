import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import Modal from "../../../components/ui/Modal";
import { IPC } from "../../../constants/ipc";
import { useLayout } from "../../../contexts/LayoutContext";
import { getRecentCompletedBlocks } from "../../../services/blocks";
import { isSshOnly } from "../../../services/mode";
import { addTool, listTools, onToolsChanged, removeTool, retryTool, signInTool, signOutTool, switchTool, type ToolServer } from "../../../services/mcp";
import { getFocusedSession } from "../../../services/panelFocus";
import { openUrlExternally } from "../../../services/portForwards";
import { LOCAL_MACHINE, machineKey } from "../../../utils/machines";
import { isElectronApp } from "../../../utils/platform";
import { forwardOpensLocally } from "../../../utils/portForward";
import { hereName } from "../providers";
import { readPaste } from "../toolPaste";

const FROM: [ToolServer["from"], string][] = [
  ["claude", "From Claude Code"],
  ["codex", "From Codex"],
  ["cursor", "From Cursor"],
  ["project", "From this project"],
  ["own", "Added here"],
];

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function noteOf({ state, tools, asks }: ToolServer): string {
  if (state === "starting") return "Starting";
  if (state === "signin") return "Needs a sign-in";
  if (state === "waiting") return "Waiting for the browser";
  if (state === "failed") return tools ? "It stopped" : "Did not start";
  if (state === "off") return asks?.again ? "Its command changed" : "";
  return tools ? (tools.length ? plural(tools.length, "tool") : "No tools") : "";
}

/** A project's servers come from the folder of the terminal last used, when it is on this computer. */
function useProjectFolder() {
  const { sessions } = useLayout();
  const id = getFocusedSession();
  const session = id ? sessions.get(id) : undefined;
  const local = !!session && machineKey(session) === LOCAL_MACHINE;
  const started = session?.cwd;
  const [folder, setFolder] = useState<string>();
  useEffect(() => {
    if (!id || !local) return;
    let gone = false;
    const ask = async () => {
      const now: string | undefined = await window.electron?.ipcRenderer?.invoke(IPC.TERMINAL_GET_CWD, id).catch(() => undefined);
      if (!gone) setFolder(now || getRecentCompletedBlocks(id, 1)[0]?.cwd || started);
    };
    void ask();
    return () => {
      gone = true;
    };
  }, [id, local, started]);
  return local ? folder : undefined;
}

/** A sign-in comes back to the computer that runs Tron, so the browser has to be there too. */
const signsInHere = () =>
  isElectronApp() || forwardOpensLocally({ isElectron: false, locationHostname: window.location.hostname, sessionRemote: false });

interface RowProps {
  server: ToolServer;
  address?: string;
  onSwitch: () => void;
  onRetry: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onRemove: () => void;
}

function ToolRow({ server, address, onSwitch, onRetry, onSignIn, onSignOut, onRemove }: RowProps) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const brief = useRef<HTMLElement>(null);
  const { name, runs, state, problem, lines, tools } = server;
  const busy = state === "starting" || state === "waiting";
  return (
    <li data-testid={`tool-${name}`}>
      <div className="tool">
        <span className="tool-state" data-state={state === "failed" ? "failed" : undefined}>
          {busy && <i className="spinner" aria-hidden />}
        </span>
        <button
          type="button"
          className="tool-open"
          aria-expanded={open}
          onClick={() => {
            setCut(!!brief.current && brief.current.scrollWidth > brief.current.clientWidth);
            setOpen(!open);
          }}
        >
          <span className="machine-name">
            <b>{name}</b>
            <small ref={brief} className="font-mono">
              {runs}
            </small>
          </span>
          <small>{noteOf(server)}</small>
        </button>
        <button type="button" className="switch-button" role="switch" aria-checked={server.on} aria-label={name} onClick={onSwitch}>
          <span className="switch" />
        </button>
      </div>
      {open && (
        <div className="tool-more">
          {cut && <p className="tool-runs font-mono">{runs}</p>}
          {problem && <p className="tool-problem">{problem}</p>}
          {lines && <pre className="tool-lines">{lines}</pre>}
          {!!tools?.length && (
            <ul className="tool-list">
              {tools.map((tool) => (
                <li key={tool.name}>
                  <code>{tool.name}</code>
                  <span>{tool.line}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="tool-actions">
            {state === "failed" && <button type="button" className="text-button" onClick={onRetry}>Try again</button>}
            {(state === "signin" || state === "waiting") && <button type="button" className="text-button" onClick={onSignIn}>Sign in</button>}
            {state === "waiting" && address && (
              <a className="text-button" href={address} target="_blank" rel="noopener noreferrer">Open the sign-in page</a>
            )}
            {server.signedIn && <button type="button" className="text-button" onClick={onSignOut}>Sign out</button>}
            {server.from === "own" && <button type="button" className="text-button" onClick={onRemove}>Remove</button>}
          </div>
        </div>
      )}
    </li>
  );
}

/** Settings › Tools: the servers people have for other programs, each off until it is switched on. */
export function Tools() {
  const cwd = useProjectFolder();
  const [found, setFound] = useState<{ servers: ToolServer[]; unread: string[] } | null>(null);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState<ToolServer | null>(null);
  const [removing, setRemoving] = useState<ToolServer | null>(null);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [addresses, setAddresses] = useState<Record<string, string>>({});
  const [round, setRound] = useState(0);
  const asked = useRef(0);
  const refresh = () => setRound((n) => n + 1);

  useEffect(() => {
    if (isSshOnly()) return;
    const load = async () => {
      const mine = ++asked.current;
      try {
        const listed = await listTools(cwd);
        if (mine !== asked.current) return;
        if (listed.error) setProblem(listed.error);
        else setFound(listed);
      } catch {
        if (mine === asked.current) setProblem("Tron could not read the tools.");
      }
    };
    void load();
    return onToolsChanged(() => void load());
  }, [cwd, round]);

  const signIn = (id: string, address?: string) => {
    if (!address) return;
    setAddresses((all) => ({ ...all, [id]: address }));
    if (signsInHere()) openUrlExternally(address);
    else setProblem(`Sign in from a browser on ${hereName()}. The sign-in comes back to that computer.`);
  };

  const answer = (id: string, result: { error?: string; address?: string }) => {
    if (result.error) setProblem(result.error);
    else setProblem("");
    signIn(id, result.address);
    refresh();
  };

  const turn = async (server: ToolServer, on: boolean, agreed?: string) => {
    setFound((all) => all && { ...all, servers: all.servers.map((one) => (one.id === server.id ? { ...one, on, state: on ? "starting" : "off" } : one)) });
    const result = await switchTool(server.id, on, cwd, agreed).catch(() => ({ error: "Tron could not reach the tools." }) as { error: string; asks?: undefined });
    if (result.asks) {
      setAsking({ ...server, asks: result.asks });
      refresh();
      return;
    }
    answer(server.id, result);
  };

  const pasted = readPaste(text);
  const add = async () => {
    if (!pasted) return;
    setAdding(false);
    setText("");
    for (const { name, entry } of pasted.servers) {
      const result = await addTool(name, entry).catch(() => ({ error: "Tron could not reach the tools." }) as { error: string; id?: undefined });
      answer(result.id ?? name, result);
    }
  };

  // A command in a README often goes over several lines. An input keeps one.
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const given = event.clipboardData.getData("text");
    if (!given.includes("\n")) return;
    event.preventDefault();
    const field = event.currentTarget;
    const joined = given.replace(/\\\r?\n\s*/g, " ").replace(/\s*\r?\n\s*/g, " ").trim();
    setText(field.value.slice(0, field.selectionStart ?? 0) + joined + field.value.slice(field.selectionEnd ?? field.value.length));
  };

  if (isSshOnly()) return <p className="settings-empty">This Tron only reaches other machines over SSH, so it runs no tools.</p>;

  const servers = found?.servers ?? [];
  const project = servers.find((server) => server.from === "project")?.project;
  return (
    <>
      {found && !servers.length && (
        <p className="settings-empty">Nothing yet. Tools you have set up for Claude Code, Codex or Cursor show up here by themselves.</p>
      )}
      {FROM.map(([from, title]) => {
        const group = servers.filter((server) => server.from === from);
        if (!group.length) return null;
        return (
          <section key={from} className="settings-group">
            <h2>
              {title} {from === "project" && project && <small>{project}</small>}
            </h2>
            <ul>
              {group.map((server) => (
                <ToolRow
                  key={server.id}
                  server={server}
                  address={addresses[server.id]}
                  onSwitch={() => void turn(server, !server.on)}
                  onRetry={() => void retryTool(server.id, cwd).then((result) => answer(server.id, result))}
                  onSignIn={() => void signInTool(server.id, cwd).then((result) => answer(server.id, result))}
                  onSignOut={() => void signOutTool(server.id, cwd).then((result) => answer(server.id, result))}
                  onRemove={() => setRemoving(server)}
                />
              ))}
            </ul>
          </section>
        );
      })}
      {[...(found?.unread ?? []).map((file) => `Could not read ${file}.`), problem].filter(Boolean).map((line) => (
        <p key={line} className="settings-problem" role="alert">
          <i className="problem" aria-hidden />
          {line}
        </p>
      ))}
      <button type="button" className="button tool-add" data-testid="add-tool" onClick={() => setAdding(true)}>
        Add a tool
      </button>
      {!!servers.length && (
        <p className="settings-foot">
          Tron reads what you set up for other programs and never changes it. Nothing starts before you switch it on. Tools run on {hereName()}, also in a
          session on another machine.
        </p>
      )}
      <Modal
        show={!!asking}
        onClose={() => setAsking(null)}
        title={`Start ${asking?.name}?`}
        description={
          asking?.asks?.again
            ? "Its command changed since you said yes. This is what would run now."
            : asking?.program
              ? "This project wants to run a program on your computer. Tron asks again when the command changes."
              : "This project wants Tron to connect to this address. Tron asks again when it changes."
        }
        maxWidth="max-w-[480px]"
        testId="tool-ask"
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setAsking(null) },
          {
            label: "Start",
            type: "primary",
            testId: "tool-start",
            onClick: () => {
              if (!asking?.asks) return;
              setAsking(null);
              void turn(asking, true, asking.asks.print);
            },
          },
        ]}
      >
        <pre className="decision-code tool-command">{asking?.asks?.exact}</pre>
      </Modal>
      <Modal
        show={adding}
        onClose={() => setAdding(false)}
        title="Add a tool"
        description="Paste what its page tells you to use: a command, an address or a piece of JSON."
        maxWidth="max-w-[480px]"
        testId="tool-add"
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setAdding(false) },
          { label: "Add", type: "primary", testId: "tool-add-confirm", disabled: !pasted, onClick: () => void add() },
        ]}
      >
        <label className="field tool-field">
          <input
            className="font-mono"
            aria-label="A command, an address or JSON"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={text}
            autoFocus
            data-testid="tool-paste"
            onChange={(event) => setText(event.target.value)}
            onPaste={paste}
            onKeyDown={(event) => {
              if (event.key === "Enter" && pasted) void add();
            }}
          />
        </label>
        <p className="settings-foot tool-says">{text.trim() ? (pasted?.says ?? "Tron cannot start this. Paste a command, an address or JSON.") : " "}</p>
      </Modal>
      <Modal
        show={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name}?`}
        description="You can add it again at any time."
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setRemoving(null) },
          {
            label: "Remove",
            type: "danger",
            onClick: () => {
              if (removing) void removeTool(removing.id).then((result) => answer(removing.id, result));
              setRemoving(null);
            },
          },
        ]}
      />
    </>
  );
}
