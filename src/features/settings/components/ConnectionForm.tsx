import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TextField } from "../../../components/ui/TextField";
import { NO_KEYCHAIN, useKeychain } from "../../../hooks/useKeychain";
import { checkProvider } from "../../../services/ai/providerCheck";
import { firstModel, localAddresses, normalizeProvider, providerIssue } from "../../../services/ai/providerSetup";
import { PROVIDER_NAMES } from "../../../services/ai/providerNames";
import type { AIConfig, AIProvider } from "../../../types";
import { isTouchDevice } from "../../../utils/platform";
import { hereName, KEY_PAGES, kindOf } from "../providers";
import { checkKey } from "../useStanding";
import type { Connection } from "../useModelConfig";

/** What was typed but not saved yet, so looking at another page does not lose it. */
const unsaved = new Map<AIProvider, { address: string; key: string }>();

interface ConnectionFormProps {
  draft: AIConfig;
  /** The key is the computer's, and this device only uses it. */
  lent?: boolean;
  onSave: (connection: Connection) => void;
  /** Only there when something is saved already and the form can be left without saving. */
  onCancel?: () => void;
}

/** Where a provider answers and the key it wants. A key the provider refuses is not saved. */
export function ConnectionForm({ draft, lent, onSave, onCancel }: ConnectionFormProps) {
  const { provider } = draft;
  const kind = kindOf(provider);
  const name = PROVIDER_NAMES[provider];
  const client = useQueryClient();
  const keychain = useKeychain();
  const kept = unsaved.get(provider);
  const [address, setAddress] = useState(kept?.address ?? draft.baseUrl ?? "");
  const [key, setKey] = useState(kept?.key ?? "");
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field: "address" | "key" } | null>(null);
  const [silent, setSilent] = useState(false);
  const [checking, setChecking] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const attempt = useRef<AbortController | null>(null);
  const focus = (field = "") => {
    if (!isTouchDevice()) form.current?.querySelector<HTMLElement>(`${field} input`)?.focus({ preventScroll: true });
  };
  const fail = (text: string, field: "address" | "key") => {
    setProblem({ text, field });
    focus(`.connection-${field}`);
  };
  const opened = useEffectEvent(() => {
    if (onCancel) focus();
  });
  useEffect(() => {
    opened();
    return () => attempt.current?.abort();
  }, []);

  const type = (next: { address?: string; key?: string }) => {
    const now = { address, key, ...next };
    unsaved.set(provider, now);
    setAddress(now.address);
    setKey(now.key);
    setProblem(null);
    setSilent(false);
  };

  // A key belongs to the address it was saved for.
  const sameAddress = normalizeProvider({ ...draft, baseUrl: address }).baseUrl === draft.baseUrl;
  const keptKey = kind !== "cloud" && sameAddress ? draft.apiKey : undefined;

  const submit = async (typedKey = key) => {
    const apiKey = typedKey.trim() || keptKey;
    const next = normalizeProvider({ ...draft, baseUrl: address, apiKey });
    const issue = providerIssue(next, true);
    if (issue) return fail(issue, kind === "cloud" ? "key" : "address");

    attempt.current?.abort();
    const { signal } = (attempt.current = new AbortController());
    setProblem(null);
    setChecking(true);
    const check = await checkProvider(next, signal).catch(() => null);
    if (signal.aborted) return;
    setChecking(false);
    if (check?.state === "refused") {
      return fail(next.apiKey ? "That key was refused. Check it and paste it again." : "This server asks for a key.", "key");
    }
    if (check) client.setQueryData(checkKey(next), check);
    const models = check?.state === "ready" ? check.models : [];
    const keep = draft.model && (!models.length || models.includes(draft.model));
    unsaved.delete(provider);
    setSilent(check?.state !== "ready" && check?.state !== "unlisted");
    onSave({ baseUrl: next.baseUrl, apiKey: next.apiKey, model: keep ? draft.model : firstModel(provider, models) });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void submit();
    } else if (e.key === "Escape" && onCancel) {
      e.preventDefault();
      cancel();
    }
  };
  const cancel = () => {
    unsaved.delete(provider);
    attempt.current?.abort();
    onCancel?.();
  };

  const keyPage = KEY_PAGES[provider];
  const unsealed = keychain?.seals === false && (keyPage || key || keptKey) ? NO_KEYCHAIN : "";
  const note =
    silent ? "Saved, but nothing answers there yet."
    : lent && draft.apiKey && sameAddress && !key ? `This device uses the key on ${hereName()}, without seeing it.`
    : draft.apiKey && !sameAddress && !key ? "The saved key stays with the old address."
    : "";
  return (
    <div ref={form} className="connection" onKeyDown={onKeyDown}>
      <div className="connection-fields">
        {kind !== "cloud" && (
          <TextField
            label={`Address of ${name}`}
            type="url"
            inputMode="url"
            className="connection-address"
            data-testid="base-url-input"
            placeholder={localAddresses[provider] ?? "https://api.example.com/v1"}
            aria-invalid={problem?.field === "address" || undefined}
            value={address}
            onChange={(e) => type({ address: e.target.value })}
          />
        )}
        <TextField
          label={`Key for ${name}`}
          type={shown ? "text" : "password"}
          className="connection-key"
          data-testid="api-key-input"
          data-1p-ignore
          data-lpignore="true"
          placeholder={kind === "cloud" ? "Paste your key" : keptKey ? "Key saved" : "Key, if it needs one"}
          aria-invalid={problem?.field === "key" || undefined}
          value={key}
          onChange={(e) => type({ key: e.target.value })}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text").trim();
            if (kind !== "cloud" || pasted.length < 16 || /\s/.test(pasted)) return;
            e.preventDefault();
            type({ key: pasted });
            void submit(pasted);
          }}
        >
          {key && (
            <button type="button" onClick={() => setShown(!shown)}>
              {shown ? "Hide" : "Show"}
            </button>
          )}
        </TextField>
        <button type="button" className="button connection-save" data-testid="base-url-confirm" disabled={checking} onClick={() => void submit()}>
          {checking ? <i className="spinner" aria-label="Checking" /> : "Save"}
        </button>
        {onCancel && (
          <button type="button" className="button" data-kind="ghost" data-testid="provider-reset" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
      <p className="provider-note" role="status" data-failed={!!problem || undefined}>
        {problem?.text || note || (keyPage ? (
          <>
            Tron sends it only to {name}. {unsealed}{" "}
            <a className="text-link" href={keyPage} target="_blank" rel="noreferrer">
              Get a key
            </a>
          </>
        ) : `The key goes only to this address. ${unsealed}`)}
      </p>
    </div>
  );
}
