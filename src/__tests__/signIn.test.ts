// @vitest-environment node
import { describe, expect, it } from "vitest";
import { callerOf, Patience } from "../../server/devices";
import { gateFrom } from "../../server/gate";

const alone = { inApp: false, gateway: false };
const gateway = { inApp: false, gateway: true };

describe("who has to sign in", () => {
  it("everybody, unless the server was told otherwise", () => {
    expect(gateFrom({}, alone)).toMatchObject({ needs: "code", codes: true });
    expect(gateFrom({ TRON_PASSWORD: "" }, alone).needs).toBe("code");
    expect(gateFrom({ TRON_OPEN: "0" }, alone).needs).toBe("code");
    expect(gateFrom({ TRON_OPEN: "false" }, alone).needs).toBe("code");
    expect(gateFrom({ TRON_OPEN: "1" }, alone).needs).toBe(null);
    expect(gateFrom({ TRON_PASSWORD: "long enough to keep" }, alone)).toMatchObject({ needs: "password", codes: true, notes: [] });
  });

  it("a password wins over leaving it open", () => {
    const gate = gateFrom({ TRON_PASSWORD: "short", TRON_OPEN: "1" }, alone);
    expect(gate.needs).toBe("password");
    expect(gate.notes).toHaveLength(2);
  });

  it("a gateway is open as before, or has a password and shows nobody the others", () => {
    expect(gateFrom({}, gateway)).toMatchObject({ needs: null, codes: false });
    expect(gateFrom({ TRON_PASSWORD: "long enough to keep" }, gateway)).toMatchObject({ needs: "password", codes: false });
  });

  it("the environment of the app opens nothing", () => {
    for (const more of [{ inApp: true, gateway: false }, { inApp: true, gateway: true }]) {
      expect(gateFrom({ TRON_OPEN: "1", TRON_PASSWORD: "x" }, more)).toMatchObject({ needs: "code", password: "", codes: true });
    }
  });
});

describe("where a request comes from", () => {
  it("believes only a proxy on this computer, and only its own entry", () => {
    expect(callerOf("192.168.1.7", "1.2.3.4")).toBe("192.168.1.7");
    expect(callerOf("::ffff:192.168.1.7", "1.2.3.4")).toBe("192.168.1.7");
    expect(callerOf("127.0.0.1", "6.6.6.6, 1.2.3.4")).toBe("1.2.3.4");
    expect(callerOf("::1", ["6.6.6.6", "1.2.3.4"])).toBe("1.2.3.4");
    expect(callerOf("127.0.0.1", "not an address")).toBe("127.0.0.1");
    expect(callerOf("127.0.0.1")).toBe("127.0.0.1");
    expect(callerOf()).toBe("");
  });

  it("counts a network of IPv6 addresses as one", () => {
    const home = callerOf("2001:db8:1:2:aaaa::1");
    expect(callerOf("2001:db8:1:2::9")).toBe(home);
    expect(callerOf("2001:0db8:0001:0002:ffff:ffff:ffff:ffff")).toBe(home);
    expect(callerOf("2001:db8:1:3::9")).not.toBe(home);
    expect(callerOf("fe80::1%en0")).toBe(callerOf("fe80::2%en0"));
    expect(callerOf("2001:db8::1")).toBe("2001:db8:0:0");
  });
});

describe("waiting after a wrong try", () => {
  it("doubles, has an end, and is forgotten", () => {
    const patience = new Patience();
    let now = 1_000_000;
    const waits = Array.from({ length: 9 }, () => {
      patience.wrong("a", now);
      const wait = patience.wait("a", now);
      now += wait * 1000;
      expect(patience.wait("a", now)).toBe(0);
      return wait;
    });
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60]);
    expect(patience.wait("b", now)).toBe(0);
    now += 16 * 60_000;
    patience.wrong("a", now);
    expect(patience.wait("a", now)).toBe(1);
    patience.right("a");
    expect(patience.wait("a", now)).toBe(0);
  });

  it("applies to everybody when many guess at once", () => {
    const patience = new Patience();
    for (let n = 0; n < 30; n++) patience.wrong(`place ${n}`, 1000 + n);
    expect(patience.wait("somebody else", 2000)).toBe(59);
    expect(patience.wait("somebody else", 61_000)).toBe(0);
    patience.wrong("place 31", 60_500);
    expect(patience.wait("somebody else", 60_500)).toBe(1);
  });
});
