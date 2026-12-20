import { describe, expect, it } from "vitest";
import { parseTarget } from "../features/connect/target";

const ssh = (text: string) => {
  const target = parseTarget(text);
  return target.kind === "ssh" ? target.address : target;
};
const reason = (text: string) => {
  const target = parseTarget(text);
  return target.kind === "invalid" ? target.reason : target.kind;
};

describe("the connect address field", () => {
  it("reads addresses with and without a user and a port", () => {
    expect(ssh("dev@build")).toEqual({ host: "build", username: "dev" });
    expect(ssh(" dev@build.example.com:2222 ")).toEqual({ host: "build.example.com", port: 2222, username: "dev" });
    expect(ssh("ssh://dev@[::1]:2022/")).toEqual({ host: "::1", port: 2022, username: "dev" });
    expect(ssh("fd7a:115c:a1e0::2")).toEqual({ host: "fd7a:115c:a1e0::2" });
    expect(ssh("sam@corp.example@box")).toEqual({ host: "box", username: "sam@corp.example" });
  });

  it("knows a bare word may be a name from the list", () => {
    expect(parseTarget("staging")).toMatchObject({ kind: "ssh", word: true });
    expect(parseTarget("ssh staging")).toMatchObject({ kind: "ssh", word: true });
    expect(parseTarget("staging.local")).toMatchObject({ kind: "ssh", word: false });
    expect(parseTarget("build box")).toEqual({ kind: "words" });
  });

  it("reads a pasted command the way ssh does", () => {
    expect(ssh("ssh -p 2200 dev@build")).toEqual({ host: "build", port: 2200, username: "dev" });
    expect(ssh("$ ssh dev@build -p2200 -vvv")).toEqual({ host: "build", port: 2200, username: "dev" });
    expect(ssh('ssh -i "~/.ssh/lab key.pem" -l ubuntu 10.0.0.4')).toEqual({
      host: "10.0.0.4", username: "ubuntu", privateKeyPath: "~/.ssh/lab key.pem",
    });
    expect(ssh("ssh -i $HOME/.ssh/lab -o Port=2200 -o User=dev -oHostName=10.0.0.4 build")).toEqual({
      host: "10.0.0.4", port: 2200, username: "dev", privateKeyPath: "~/.ssh/lab",
    });
  });

  it("says what it left out instead of dropping it silently", () => {
    expect(parseTarget("ssh -A -o StrictHostKeyChecking=no dev@build uptime")).toMatchObject({
      address: { host: "build", username: "dev" },
      note: "Left out: -A, StrictHostKeyChecking, the command after the address.",
    });
    expect(parseTarget("ssh -NL 8080:localhost:3000 dev@build")).toMatchObject({
      note: "Left out: -N, -L 8080:localhost:3000. You can forward ports once connected.",
    });
  });

  it("refuses what would connect somewhere else or carry a password", () => {
    for (const jump of ["ssh -J jump dev@build", "ssh -o ProxyJump=jump build"]) expect(reason(jump)).toMatch(/jump host/);
    expect(reason('ssh -o "ProxyCommand=nc %h %p" build')).toMatch(/proxy commands/);
    expect(reason("ssh -F other.conf build")).toMatch(/only reads/);
    expect(reason("dev:secret@build")).toMatch(/password/);
    expect(reason("ssh://dev:secret@build")).toMatch(/password/);
    expect(reason("https://dev:secret@tron.example.com")).toMatch(/password/);
    expect(reason("git@github.com:org/repo.git")).toMatch(/port number/);
    expect(reason("build:99999")).toMatch(/65535/);
    expect(reason("ssh -p 0 build")).toMatch(/65535/);
    expect(reason("ftp://build")).toMatch(/http/);
    for (const odd of ["ssh build;reboot", "-oProxyCommand=x", "a/b", "x|y"]) expect(reason(odd)).not.toBe("ssh");
  });

  it("waits quietly while something is being typed", () => {
    for (const text of ["", "  ", "dev@", "ssh", "ssh -p", "ssh -i", "http://", "dev@[fd7a:115c"])
      expect(parseTarget(text)).toEqual({ kind: "none" });
    expect(ssh("dev@build:")).toEqual({ host: "build", username: "dev" });
  });

  it("reads links to another Tron and uses only the address", () => {
    expect(parseTarget("192.168.0.7:3888")).toEqual({ kind: "tron", url: "http://192.168.0.7:3888" });
    expect(parseTarget("https://tron.example.com/")).toEqual({ kind: "tron", url: "https://tron.example.com" });
    expect(parseTarget("wss://tron.example.com/ws")).toEqual({ kind: "tron", url: "https://tron.example.com" });
    const shared = parseTarget("http://10.0.0.4:3888/?token=abc123");
    expect(shared).toMatchObject({ kind: "tron", url: "http://10.0.0.4:3888" });
    expect(JSON.stringify(shared)).not.toContain("abc123");
    expect(ssh("dev@build:3888")).toEqual({ host: "build", port: 3888, username: "dev" });
  });
});
