import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";

const load = createRequire(import.meta.url);
const { ServerDisk }: typeof import("../../../shared/serverDisk.cjs") = load("../../../shared/serverDisk.cjs");

type Session = ConstructorParameters<typeof ServerDisk>[0];

/** The disk of a server that is this computer, with a home folder of its own. Its little program really runs. */
export function farDisk(home: string) {
  const running = new Set<ChildProcess>();
  const sshClient = {
    exec(command: string, open: (error: undefined, channel: unknown) => void) {
      const child = spawn("sh", ["-c", command], { env: { PATH: process.env.PATH, HOME: home } });
      running.add(child.on("close", () => running.delete(child)));
      child.stdin.on("error", () => {});
      open(undefined, Object.assign(child.stdout, { stderr: child.stderr, write: (data: Buffer) => child.stdin.write(data), close: () => child.stdin.end() }));
    },
  };
  const disk = new ServerDisk({ connected: true, sshClient, shellThere: { pid: process.pid } } as unknown as Session);
  return { disk, close: () => running.forEach((child) => child.kill()) };
}
