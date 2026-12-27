import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SSHSession } from "../../shared/sshSession.cjs";
import { startComputer } from "./fixtures/computer";
import { windows } from "./fixtures/shells";

const load = createRequire(import.meta.url);
const { HERE }: typeof import("../../shared/disk.cjs") = load("../../shared/disk.cjs");
const { ServerDisk }: typeof import("../../shared/serverDisk.cjs") = load("../../shared/serverDisk.cjs");
const { Transcripts }: typeof import("../../shared/transcript.cjs") = load("../../shared/transcript.cjs");

let computer: Awaited<ReturnType<typeof startComputer>>;
let session: SSHSession;
let disk: InstanceType<typeof ServerDisk>;
const at = (...parts: string[]) => path.join(computer.home, ...parts);
const write = (name: string, text: string) => {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true });
  fs.writeFileSync(at(name), text);
};
const connect = () => session.connect({ host: "127.0.0.1", port: computer.port, username: "sam", authMethod: "password", password: "x", fingerprint: computer.fingerprint }, 100, 30, { keepAs: `disk-test-${process.pid}` });

describe.skipIf(windows)("the disk of a server", { timeout: 60_000 }, () => {
  beforeEach(async () => {
    computer = await startComputer({ keeps: true });
    session = new SSHSession();
    await connect();
    disk = new ServerDisk(session);
  });
  afterEach(async () => {
    session.kill();
    await computer.stop();
    await vi.waitFor(() => fs.rmSync(computer.home, { recursive: true, force: true }), 5000);
  });

  it("answers like the one here", async () => {
    write("shop/long.txt", "0123456789".repeat(300_000));
    write("shop/été 写真/note.md", "Grüße\n");
    write("shop/src/cart.ts", "1\n");
    fs.symlinkSync("src", at("shop/link"));
    execFileSync("git", ["init", "-q"], { cwd: at("shop") });
    execFileSync("git", ["add", "src"], { cwd: at("shop") });
    expect(await disk.home()).toBe(computer.home);
    const long = at("shop/long.txt");
    const both = async <T>(ask: (disk: import("../../shared/disk.cjs").Disk) => T | Promise<T>) => expect(await ask(disk)).toEqual(await ask(HERE));
    await both((one) => one.sizeOf(long));
    for (const [from, to] of [[0, 10], [5, 2_000_005], [2_999_990, 9_000_000], [7, 7], [9_000_000, 9_000_010]]) await both((one) => one.read(long, from, to));
    await both((one) => one.text(at("shop/été 写真/note.md")));
    const sorted = (list: { name: string }[]) => [...list].sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const folder of ["shop", "shop/été 写真", "none", "shop/long.txt"]) await both(async (one) => sorted(await one.list(at(folder))));
    for (const name of ["shop", "shop/long.txt", "none"]) await both((one) => one.exists(at(name)));
    for (const name of ["shop/src", "shop/link", "none"]) await both((one) => one.foldersOf(at(name)));
    await both(async (one) => (await one.git(["ls-files", "-z"], { cwd: at("shop") })).out.toString());
    for (const pid of [process.pid, 999_999_999]) await both((one) => one.runs(pid));
    await expect(disk.sizeOf(at("none"))).rejects.toThrow();
    await expect(disk.git(["ls-files"], { cwd: at("shop/none") })).rejects.toThrow();
  });

  it("knows the programs of its terminal", async () => {
    session.write("sleep 321\r");
    const { pid } = session.shellThere!;
    await expect.poll(async () => (await disk.programsOn({ pid }))!.find(({ started }) => started === "sleep 321"), { timeout: 10_000 }).toMatchObject({ isInFront: true, parent: pid });
    expect((await disk.programsOn({ pid }))!.find((one) => one.pid === pid)).toMatchObject({ isInFront: false });
  });

  it("is asked again after a break, and nobody waits for ever", async () => {
    write("a.txt", "12345");
    expect(await disk.sizeOf(at("a.txt"))).toBe(5);
    computer.breakNetwork();
    await expect(disk.sizeOf(at("a.txt"))).rejects.toThrow();
    await expect.poll(() => session.connected).toBe(false);
    await expect(disk.sizeOf(at("a.txt"))).rejects.toThrow("There is no connection.");
    computer.mendNetwork();
    await connect();
    expect(await disk.sizeOf(at("a.txt"))).toBe(5);
  });

  it("lets somebody read along with an agent there", async () => {
    const id = randomUUID();
    const says = (type: string, message: object, n: number) => `${JSON.stringify({ parentUuid: null, isSidechain: false, message, type, uuid: `u${n}`, timestamp: new Date(1_800_000_000_000 + n).toISOString() })}\n`;
    const conversation = `.claude/projects/${at("shop").replace(/[^a-zA-Z0-9]/g, "-")}/${id}.jsonl`;
    write(conversation, says("user", { role: "user", content: "Round the total once" }, 1));
    fs.mkdirSync(at(".claude/sessions"), { recursive: true });
    write("claude", `#!/bin/sh\necho '{"sessionId":"${id}","cwd":"'"$PWD"'","kind":"interactive"}' > "$HOME/.claude/sessions/$$.json"\nexec sleep 321\n`);
    fs.chmodSync(at("claude"), 0o755);
    write(".claude/skills/ship/SKILL.md", "---\nname: ship\ndescription: Ship it\n---\n");
    write("shop/src/total.ts", "1\n");
    const transcripts = new Transcripts(() => ({ pid: session.shellThere!.pid, disk }), () => at("shop"));
    expect(await transcripts.said("s")).toBeNull();
    session.write("cd shop && ../claude\r");
    await expect.poll(() => transcripts.said("s"), { timeout: 15_000 }).toMatchObject({ key: id, isNew: true, said: [{ asks: { text: "Round the total once" } }] });
    const { from, to } = (await transcripts.said("s"))!;
    fs.appendFileSync(at(conversation), says("assistant", { role: "assistant", content: [{ type: "text", text: "It rounds once now." }], stop_reason: "end_turn" }, 2));
    expect(await transcripts.said("s", { key: id, from, to })).toMatchObject({ from, said: [{ says: "It rounds once now." }] });
    expect(await transcripts.last("s")).toMatchObject({ text: "It rounds once now.", isOver: true });
    expect((await transcripts.commands("s"))!.map(({ name }) => name)).toContain("/ship");
    expect(await transcripts.files("s", "tot")).toEqual(["src/total.ts"]);
  });
});
