import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { TronMark } from "../../components/layout/TronMark";
import { useAppHeight } from "../../hooks/useAppHeight";
import { useCountdown } from "../../hooks/useCountdown";
import { CODE_LENGTH, explainRefusal, type Refusal } from "../../services/signIn";
import { signIn, theDoor, watchDoor, type Door } from "../../services/ws-bridge";
import { isTouchDevice } from "../../utils/platform";
import { keepFocus, ReturnSign } from "../box/Key";
import { useCodeInput } from "./useCodeInput";

function Lead({ door }: { door: Door }) {
  if (door.needs === "password") return <p>This server asks for its password.</p>;
  if (door.app) return <p>Open Settings on that computer, then Remote access, and press Add a device. It shows a code to type here.</p>;
  return (
    <p>
      On that computer, run <code>npm run pair</code>. It shows a code to type here. A device that is signed in already can make one too, in
      its settings.
    </p>
  );
}

/** The front door of a computer whose Tron only lets in devices it knows. */
export function SignInPage() {
  const now = useSyncExternalStore(watchDoor, theDoor);
  const [door, setDoor] = useState(now!);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<Refusal>();
  const [missing, setMissing] = useState(false);
  if (now && now !== door) {
    setDoor(now);
    if (now.refusal && now.refusal !== door.refusal) {
      setProblem(now.refusal);
      if (now.refusal.why === "gone") setText("");
    }
  }
  const seconds = useCountdown(problem?.why === "slow" ? problem.until : 0);
  const isCode = door.needs === "code";
  const refused = problem && (problem.why !== "slow" || seconds) ? explainRefusal({ ...problem, wait: seconds }, door.needs) : "";
  const said = missing ? (isCode ? "Type the code first." : "Type the password first.") : refused;

  useAppHeight();
  useEffect(() => document.getElementById("tron-loader")?.remove(), []);

  const type = (typed: string) => {
    setText(typed);
    setProblem(undefined);
    setMissing(false);
    if (isCode && typed.length === CODE_LENGTH && typed !== text) signIn(typed);
  };
  const code = useCodeInput(text, type);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (door.trying) return;
    if (text) return signIn(text);
    setMissing(true);
    e.currentTarget.querySelector("input")?.focus();
  };

  return (
    <main className="door" data-line="green">
      <div className="door-text">
        <TronMark />
        <h1>Sign in to {door.host || "Tron"}</h1>
        <Lead door={door} />
      </div>
      <form className="box" onSubmit={submit}>
        <div className="box-inner">
          {said && (
            <p className="box-note" role="alert">
              <span>
                <i className="problem" aria-hidden />
                {said}
              </span>
            </p>
          )}
          <div className="box-fields">
            <div className="composer">
              {isCode ? (
                <input {...code} aria-label="Code" enterKeyHint="go" autoFocus={!isTouchDevice()} readOnly={door.trying} data-testid="sign-in-code" />
              ) : (
                <input
                  type="password"
                  aria-label="Password"
                  enterKeyHint="go"
                  autoComplete="current-password"
                  autoFocus={!isTouchDevice()}
                  readOnly={door.trying}
                  value={text}
                  onChange={(e) => type(e.target.value)}
                  data-testid="sign-in-password"
                />
              )}
              {!text && (
                <div className="composer-hint" aria-hidden>
                  <span>{isCode ? (problem?.why === "gone" ? "New code" : "Code") : "Password"}</span>
                </div>
              )}
            </div>
            <span className="key" data-strong={(!!text && !said) || undefined} data-quiet={!text || undefined}>
              <button type="submit" className="key-main" data-testid="sign-in" onPointerDown={keepFocus}>
                <span>Sign in</span>
                {door.trying ? <i className="spinner" aria-label="Signing in" /> : <ReturnSign />}
              </button>
            </span>
          </div>
        </div>
      </form>
    </main>
  );
}
