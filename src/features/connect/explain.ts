import { explainRefusal, SignInNeeded, whereToFind } from "../../services/signIn";
import { cleanConnectError } from "../../utils/reconnect";
import type { Draft, Need } from "./draft";
import type { Listed } from "./machineList";

export interface Failure {
  text: string;
  /** The field that would fix it. */
  need?: Need;
  /** What the form keeps from now on. */
  changes?: Partial<Draft>;
}

/** Known before anybody tries. Whatever else is missing, the machine says itself. */
export function missingFor({ name, saved, expired }: Listed): Failure | undefined {
  if (expired) return { text: `${name} has to sign in to Tailscale again before you can reach it.` };
  if (saved && "ssh" in saved && saved.ssh.authMethod === "password" && !saved.ssh.savedPassword)
    return { text: `Type the password for ${saved.ssh.username}.`, need: "password" };
}

/** Its name on the page. */
const called = (d: Draft) => d.name.trim() || d.host;
const noKeys = (d: Draft): Failure => ({
  text: `${called(d)} did not accept your SSH keys for ${d.username}. Type the password, or use a key file.`,
  need: "password",
});
const badKey = (d: Draft): Failure => ({ text: `${called(d)} did not accept that key for ${d.username}.`, need: "key" });
const badPassword = (): Failure => ({ text: "The password was not accepted.", need: "password" });

const SSH: [RegExp, (d: Draft, found: string) => Failure][] = [
  [/key is locked: (\S+)/i, (d, key) => ({ text: `${called(d)} wants a key, and yours at ${key} is locked. Type its passphrase.`, need: "passphrase", changes: { useKey: true, keyPath: key } })],
  [/more than a password/i, (d) => ({ text: `${called(d)} asks for a second step after the password, which Tron cannot answer. Sign in with a key instead.`, need: "key", changes: { useKey: true } })],
  [/too many authentication failures/i, (d) => ({ text: `${called(d)} stopped listening after too many attempts. Type the password, or use a key file.`, need: "password" })],
  [/no passphrase given/i, () => ({ text: "That key is locked. Type its passphrase.", need: "passphrase" })],
  [/bad passphrase|bad decrypt|integrity check/i, () => ({ text: "That passphrase does not open the key.", need: "passphrase" })],
  [/cannot parse privatekey|unsupported key format|valid\) private key/i, () => ({ text: "That file is not a private key. Choose the one without .pub at the end.", need: "key" })],
  [/key file not found|cannot read key file|ENOENT|EISDIR|EACCES/i, (d) => ({ text: `Could not read the key file at ${d.keyPath}. Check the path and its permissions.`, need: "key" })],
  [/agent not available|SSH_AUTH_SOCK/i, () => ({ text: "Tron found no SSH keys to try. Type the password, or use a key file.", need: "password" })],
  [/agent has no key|no saved password/i, noKeys],
  [/incorrect password/i, badPassword],
  [/rejected the private key/i, badKey],
  [/authentication (methods )?failed/i, (d) => (d.useKey ? badKey(d) : d.password === "" ? noKeys(d) : badPassword())],
  [/refused/i, (d) => ({ text: `${called(d)} is on, but nothing accepts SSH on port ${d.port}. Turn on remote login there, or check the port.`, need: "port" })],
  [/host not found|ENOTFOUND|getaddrinfo|EAI_AGAIN/i, (d) => ({ text: `No machine found at ${d.host}. Check the spelling, or your VPN.`, need: "host" })],
  [/timed? ?out/i, (d) => ({ text: `${called(d)} did not answer. Check that it is on and that you are on the same network.` })],
  [/unreachable|EHOSTUNREACH|ENETUNREACH/i, (d) => ({ text: `${called(d)} cannot be reached from here. Check your network or VPN.` })],
  [/ECONNRESET|reset by|closed the ssh handshake|connection closed|before the shell/i, (d) => ({ text: `${called(d)} closed the connection. Wait a minute, then try again.` })],
];

const TRON: [RegExp, string][] = [
  [/handshake|identified itself/i, "Something answered there, but it is not Tron. Check the port."],
  [/failed to connect|unreachable|unable to open/i, "Could not reach Tron there. Check the address, and that Tron is open on that computer."],
];

/** Turns what ssh, the network or the other Tron said into plain words and the field to fix. */
export function explain(error: unknown, draft: Draft): Failure {
  if (error instanceof SignInNeeded) {
    const { needs, refusal } = error;
    const text = (refusal && explainRefusal(refusal, needs)) || whereToFind(error);
    return { text, need: "code", changes: { asks: needs, ...(refusal?.why === "gone" && { code: "" }) } };
  }
  const message = cleanConnectError(error instanceof Error ? error.message : String(error));
  if (draft.via === "tron") return { text: TRON.find(([pattern]) => pattern.test(message))?.[1] ?? message };
  for (const [pattern, say] of SSH) {
    const found = pattern.exec(message);
    if (found) return say(draft, found[1]);
  }
  return { text: message };
}
