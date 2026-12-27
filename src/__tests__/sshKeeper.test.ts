import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { SSHSession, type Ending } from "../../shared/sshSession.cjs";
import { realPort, startComputer } from "./fixtures/computer";
import { windows } from "./fixtures/shells";

type Computer = Awaited<ReturnType<typeof startComputer>>;
let computer: Computer;
afterEach(async () => {
  await computer.stop();
  // A shell writes its history there when it ends.
  await vi.waitFor(() => fs.rmSync(computer.home, { recursive: true, force: true }), 5000);
});

// eslint-disable-next-line no-control-regex
const MARKS = /\x1b\]1337;[^\x07]*\x07/g;

let count = 0;
const newName = () => `ssh-test-${process.pid}-${++count}`;
/** Opens the shell with this name there, and listens like the app. */
async function connect(name: string | undefined, session = new SSHSession(), size = [100, 30], cwd?: string) {
  const { port, fingerprint } = computer;
  const shell = await session.connect({ host: "127.0.0.1", port, username: "sam", authMethod: "password", password: "x", fingerprint, cwd }, size[0], size[1], { keepAs: name });
  return Object.assign(listenTo(session), shell);
}
function listenTo(session: SSHSession) {
  const here = { session, said: "", ends: [] as Ending[] };
  session.onData((text) => (here.said += text));
  session.onExit((ending) => here.ends.push(ending));
  /** Without the marks of the shell. */
  const text = () => here.said.replace(MARKS, "");
  return Object.assign(here, {
    text,
    /** Types a line and waits for something that it prints. */
    async run(line: string, shows: string | RegExp) {
      session.write(`${line}\r`);
      await expect.poll(text, { timeout: 15_000 }).toMatch(shows);
    },
  });
}

describe.skipIf(windows)("a shell that outlives its connection", { timeout: 60_000 }, () => {
  it("ends with its session, also when many are closed at once", async () => {
    computer = await startComputer({ keeps: true });
    const all = await Promise.all(Array.from({ length: 12 }, () => connect(newName())));
    await expect.poll(computer.leftThere, { timeout: 10_000 }).toHaveLength(12);
    for (const { session } of all) session.kill();
    await expect.poll(computer.leftThere, { timeout: 10_000 }).toEqual([]);
  });

  it("begins in the folder that it is told, or at home where that is not there", async () => {
    computer = await startComputer({ keeps: true });
    const first = await connect(newName());
    await first.run("mkdir -p 'my work/a'; echo made-$((40+2))", "made-42");
    const second = await connect(newName(), undefined, undefined, `${computer.home}/my work/a`);
    await second.run('echo "in ${PWD##*/}"', /^in a$/m);
    const third = await connect(newName(), undefined, undefined, "/nowhere/at/all");
    await third.run('[ "$PWD" -ef ~ ] && echo "at home-$((40+2))"', "at home-42");
  });

  it("goes on where it was, to the letter, and nothing that was printed meanwhile is missing", async () => {
    computer = await startComputer({ keeps: true });
    const here = await connect(newName());
    expect([here.isNew, here.goesOn]).toEqual([true, false]);
    await here.run("mkdir 'my work'; cd 'my work'; echo $TERM $TERM_PROGRAM $SSH_TTY; stty size", /^xterm-256color Tron \/dev\/\S+\s+30 100/m);
    here.session.write("for i in 1 2 3 4 5 6; do echo '价 é' $i; sleep 0.4; done\r");
    await expect.poll(() => here.said, { timeout: 15_000 }).toMatch(/价 é 2/);
    computer.breakNetwork();
    await expect.poll(() => here.ends).toEqual([{ exitCode: 0, lost: true, goesOn: true }]);
    expect([here.session.connected, here.session.isAway]).toEqual([false, true]);
    // What is typed now goes nowhere, rather than into something else later.
    here.session.write("rm -rf important\r");
    await expect(connect(undefined, here.session)).rejects.toThrow();
    expect(here.session.isAway).toBe(true);

    computer.mendNetwork();
    const { port, fingerprint } = computer;
    const again = await here.session.connect({ host: "127.0.0.1", port, username: "sam", authMethod: "password", password: "x", fingerprint }, 80, 24, { keepAs: computer.leftThere()[0] });
    expect(again).toEqual({ isNew: false, goesOn: true });
    await expect.poll(() => here.said, { timeout: 15_000 }).toMatch(/价 é 6/);
    expect(here.text().match(/^价 é \d/gm)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `价 é ${n}`));
    expect(here.said.match(/TronBlockStart/g)).toHaveLength(2);
    expect(here.said).not.toContain("important");
    await here.run("stty size", /^30 100\s+\S*my work \$ $/m);
    expect(here.session.shellThere).toEqual({ pid: expect.any(Number), tells: true });
    const [, pid, folder] = /TronBlockEnd;(\d+);3;0;([^;\x07]*)\x07/.exec(here.said)!; // eslint-disable-line no-control-regex
    expect([+pid, decodeURIComponent(folder)]).toEqual([here.session.shellThere!.pid, path.join(computer.home, "my work")]);
    expect(await here.session.getCwd()).toBe(path.join(computer.home, "my work"));
    here.session.kill();
    await expect.poll(computer.leftThere).toEqual([]);
  });

  it("loses no letter, however often and whenever the connection breaks", async () => {
    computer = await startComputer({ keeps: true });
    const { port, fingerprint } = computer;
    const here = await connect(newName());
    here.session.write("i=0; while [ $i -lt 20000 ]; do i=$((i+1)); echo \"$i é价🙂\"; done; echo all-$((1+1))\r");
    for (let cut = 0; cut < 8 && !here.said.includes("all-2"); cut++) {
      await new Promise((done) => setTimeout(done, 30 + cut * 25));
      computer.breakNetwork();
      await expect.poll(() => here.session.connected, { interval: 5 }).toBe(false);
      computer.mendNetwork();
      const { goesOn } = await here.session.connect({ host: "127.0.0.1", port, username: "sam", authMethod: "password", password: "x", fingerprint }, 80, 24, { keepAs: computer.leftThere()[0] });
      expect(goesOn).toBe(true);
    }
    await expect.poll(() => here.said.includes("all-2"), { timeout: 30_000 }).toBe(true);
    const lines = here.text().match(/^\d+ é价🙂\r?$/gm)!.map((line) => Number.parseInt(line));
    expect(lines).toEqual(Array.from({ length: 20_000 }, (_, i) => i + 1));
    here.session.kill();
  });

  it("shows another Tron what it showed last, with all that programs have switched on before", async () => {
    computer = await startComputer({ keeps: true });
    const name = newName();
    const first = await connect(name);
    // It takes the whole screen and the mouse, and prints much more than is sent again.
    fs.writeFileSync(path.join(computer.home, "program.py"), String.raw`import sys
sys.stdout.write("\x1b]0;my program\x07\x1b[?1049h\x1b[?1000;1006h\x1b[?25l\x1b=")
for i in range(40000): sys.stdout.write("line %d\n" % i)
sys.stdout.write("\x1b[?1000l\x1b[Hthe end"); sys.stdout.flush(); sys.stdin.readline()
`);
    await first.run("python3 program.py", "the end");
    first.session.leave();
    const then = await connect(name, new SSHSession(), [80, 24]);
    expect([then.isNew, then.goesOn]).toEqual([false, false]);
    // The size that the output was printed for, until somebody says another one.
    expect([then.session.cols, then.session.rows]).toEqual([100, 30]);
    const before = then.said.slice(0, then.said.indexOf("line "));
    for (const on of ["\x1b[?1049h", "\x1b[?1000h", "\x1b[?1006h", "\x1b[?25l", "\x1b=", "\x1b]0;my program\x07"]) expect(before).toContain(on);
    expect(then.said).toContain("line 39999\r\n\x1b[?1000l\x1b[Hthe end");
    expect(then.said.length).toBeLessThan(300_000);
    await then.run("", / \$ $/);
    await then.run("exit 5", /exit 5[^]*exit/);
    await expect.poll(() => then.ends).toEqual([{ exitCode: 5, lost: false, goesOn: false }]);
    expect(computer.leftThere()).toEqual([]);
  });

  it("says how it ended while nobody was there, and begins anew after that", async () => {
    computer = await startComputer({ keeps: true });
    const name = newName();
    const here = await connect(name);
    here.session.write("sleep 0.5; exit 3\r");
    await new Promise((done) => setTimeout(done, 200));
    here.session.leave();
    await new Promise((done) => setTimeout(done, 800));
    const then = await connect(name);
    expect(then.said).toContain("exit 3");
    await expect.poll(() => then.ends).toMatchObject([{ exitCode: 3, lost: false }]);

    // Whoever listens later hears of it too.
    const session = new SSHSession();
    const { port, fingerprint } = computer;
    await session.connect({ host: "127.0.0.1", port, username: "sam", authMethod: "password", password: "x", fingerprint }, 80, 24, { keepAs: name });
    session.write("exit 4\r");
    await expect.poll(() => session.connected, { timeout: 15_000 }).toBe(false);
    const late = listenTo(session);
    expect(late.said).toContain("exit 4");
    await expect.poll(() => late.ends).toMatchObject([{ exitCode: 4, lost: false }]);
  });

  it.skipIf(realPort)("is a usual one where that is not possible, or nobody wants it", async () => {
    for (const options of [{}, { hangsUp: true }]) {
      computer = await startComputer({ ...options, onShell: (terminal) => void terminal.write("hello\r\n$ ") });
      for (const name of [newName(), undefined, "../../etc/passwd"]) {
        const here = await connect(name);
        await expect.poll(() => here.said).toBe("hello\r\n$ ");
        expect(here.isNew).toBe(true);
        here.session.kill();
      }
      const here = await connect(newName());
      computer.breakNetwork();
      await expect.poll(() => here.ends).toEqual([{ exitCode: 0, lost: true, goesOn: false }]);
      expect(here.session.isAway).toBe(false);
      await computer.stop();
    }
  });
});
