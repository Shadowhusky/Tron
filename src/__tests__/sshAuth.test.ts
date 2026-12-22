import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Server, utils, type AuthContext } from "ssh2";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agentInConfig, tryToSignIn } from "../../shared/sshAuth.cjs";

// A machine of our own that takes only the ways in a test gives it.

const home = fs.mkdtempSync(path.join(os.tmpdir(), "tron-ssh-auth-"));
const file = (name: string) => path.join(home, ".ssh", name);
const mine = utils.generateKeyPairSync("ed25519");
const other = utils.generateKeyPairSync("ed25519");
const locked = utils.generateKeyPairSync("ed25519", { passphrase: "open sesame", cipher: "aes256-ctr", rounds: 16 });

let server: Server;
let tried: string[] = [];
let decide: (ctx: AuthContext) => void;

const isKey = (ctx: AuthContext, { public: text }: { public: string }) => {
  const key = utils.parseKey(text);
  return ctx.method === "publickey" && !(key instanceof Error) && key.getPublicSSH().equals(ctx.key.data);
};
/** Takes one key, and says before that only keys will do. */
const takesKey = (pair: { public: string }) => (ctx: AuthContext) => (isKey(ctx, pair) ? ctx.accept() : ctx.reject(["publickey"]));

beforeAll(async () => {
  vi.spyOn(os, "homedir").mockReturnValue(home);
  server = new Server({ hostKeys: [utils.generateKeyPairSync("ed25519").private] }, (client) => {
    client.on("error", () => {});
    client.on("authentication", (ctx) => {
      if (tried.at(-1) !== ctx.method) tried.push(ctx.method);
      decide(ctx);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterAll(() => {
  server.close();
  vi.restoreAllMocks();
  fs.rmSync(home, { recursive: true, force: true });
});
beforeEach(() => {
  tried = [];
  fs.rmSync(path.join(home, ".ssh"), { recursive: true, force: true });
  fs.mkdirSync(path.join(home, ".ssh"));
  // Never the agent of whoever runs the tests.
  fs.writeFileSync(file("config"), "Host *\n  IdentityAgent none\n");
});
afterEach(() => void vi.unstubAllEnvs());

const signIn = (how: Partial<Parameters<typeof tryToSignIn>[0]>) =>
  tryToSignIn({ authMethod: "agent", host: "127.0.0.1", port: (server.address() as AddressInfo).port, username: "sam", ...how }, { options: { hostVerifier: () => true }, error: () => null });

describe("signing in with one's own keys", () => {
  it("uses the usual key files, as ssh does", async () => {
    fs.writeFileSync(file("id_ed25519"), other.private);
    fs.writeFileSync(file("id_rsa"), mine.private);
    decide = takesKey(mine);
    expect(await signIn({})).toEqual({ success: true });
    expect(tried).toEqual(["none", "publickey"]);
  });

  it("goes on to them when the agent does not answer", async () => {
    fs.writeFileSync(file("config"), `Host 10.0.0.1 !127.0.0.1\n  IdentityAgent /wrong\nHost 127.*\n  IdentityAgent "~/no agent here"\n`);
    fs.writeFileSync(file("id_ed25519"), mine.private);
    decide = takesKey(mine);
    expect(await signIn({})).toEqual({ success: true });
  });

  it("names the key that needs its passphrase, and opens it with that", async () => {
    fs.writeFileSync(file("id_ed25519"), locked.private);
    decide = takesKey(locked);
    expect(await signIn({})).toEqual({ success: false, error: "SSH key is locked: ~/.ssh/id_ed25519" });
    expect(await signIn({ authMethod: "key", privateKeyPath: "~/.ssh/id_ed25519", passphrase: "open sesame" })).toEqual({ success: true });
  });

  it("asks a machine also without any key, since one with Tailscale SSH needs none", async () => {
    decide = (ctx) => ctx.accept();
    expect(await signIn({})).toEqual({ success: true });
    decide = takesKey(mine);
    expect((await signIn({})).error).toMatch("SSH agent not available");
  });
});

describe("signing in with a password", () => {
  const asks = (question: string, right: string) => (ctx: AuthContext) => {
    if (ctx.method !== "keyboard-interactive") return ctx.reject(["keyboard-interactive"]);
    ctx.prompt([{ prompt: question, echo: false }], ([answer]) => (answer === right ? ctx.accept() : ctx.reject()));
  };

  it("answers a machine that takes it only as an answer to a question", async () => {
    decide = asks("(sam@box) Password: ", "secret");
    expect(await signIn({ authMethod: "password", password: "secret" })).toEqual({ success: true });
    expect(tried).toEqual(["none", "keyboard-interactive"]);
    expect((await signIn({ authMethod: "password", password: "wrong" })).error).toMatch(/authentication methods failed/);
  });

  it("does not answer a question for something else with it", async () => {
    decide = asks("Verification code: ", "123456");
    expect(await signIn({ authMethod: "password", password: "secret" })).toEqual({ success: false, error: "The machine asks for more than a password" });
  });

  it("uses the plain way where there is one", async () => {
    decide = (ctx) => (ctx.method === "password" && ctx.password === "secret" ? ctx.accept() : ctx.reject(["password", "keyboard-interactive"]));
    expect(await signIn({ authMethod: "password", password: "secret" })).toEqual({ success: true });
    expect(tried).toEqual(["none", "password"]);
  });
});

it("finds the agent that the config names for a machine", () => {
  const config = 'Host work\n  IdentityAgent ~/work.sock\nMatch host x\n  IdentityAgent /never\nHost *\n  IdentityAgent "~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock"\n';
  expect(agentInConfig(config, "work")).toBe("~/work.sock");
  expect(agentInConfig(config, "box")).toBe("~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock");
  expect(agentInConfig("Host other\n  User me\n", "box")).toBeNull();
});
