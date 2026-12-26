import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { SavedMachine } from "../../shared/lentMachines.cjs";

const load = createRequire(import.meta.url);
const { changesIn, lendMachine, withChanges, withSecrets }: typeof import("../../shared/lentMachines.cjs") = load("../../shared/lentMachines.cjs");

const pi: SavedMachine = { id: "pi", name: "Pi", host: "pi.local", port: 22, username: "sam", savedPassword: "raspberry" };
const box: SavedMachine = { id: "box", name: "Box", host: "10.0.0.7", port: 2222, username: "sam", privateKeyPath: "~/.ssh/box", savedPassphrase: "open sesame" };
const saved = [pi, box];
const told = saved.map((machine) => lendMachine(machine));
const connecting = ({ savedPassword: password, savedPassphrase: passphrase, ...machine }: SavedMachine) => ({ ...machine, password, passphrase });

describe("the machines of the app on a device", () => {
  it("are all there, and none of them brings a secret", () => {
    expect(told.map(({ name, host, username }) => [name, host, username])).toEqual([["Pi", "pi.local", "sam"], ["Box", "10.0.0.7", "sam"]]);
    expect(told[0].savedPassword).toBeTruthy();
    expect(told[1].savedPassphrase).toBeTruthy();
    expect(told[1]).not.toHaveProperty("savedPassword");
    expect(JSON.stringify(told)).not.toMatch(/raspberry|sesame/);
    expect(lendMachine(pi, "pink")).toMatchObject({ name: "Pi", colour: "pink" });
  });

  it("are connected with what is saved in the app, and with what somebody has typed instead", () => {
    expect(withSecrets(connecting(told[0]), saved).password).toBe("raspberry");
    expect(withSecrets(connecting(told[1]), saved).passphrase).toBe("open sesame");
    expect(withSecrets({ ...connecting(told[0]), password: "typed" }, saved).password).toBe("typed");
    expect(withSecrets({ ...connecting(told[0]), password: undefined }, saved).password).toBeUndefined();
  });

  it("do not give a secret to another address, user or key", () => {
    for (const change of [{ host: "evil.example" }, { port: 2200 }, { username: "root" }]) expect(withSecrets({ ...connecting(told[0]), ...change }, saved).password).toBeUndefined();
    expect(withSecrets({ ...connecting(told[0]), host: "PI.local" }, saved).password).toBe("raspberry");
    expect(withSecrets({ ...connecting(told[1]), privateKeyPath: "/tmp/other" }, saved).passphrase).toBeUndefined();
    expect(withSecrets({ ...connecting(told[0]), id: "box" }, saved).password).toBeUndefined();
    expect(withSecrets({ ...connecting(told[0]), id: "gone" }, saved).password).toBeUndefined();
  });

  it("change in the app what somebody has changed on the device, and nothing else", () => {
    const list = [...saved, { id: "new", host: "new.example", username: "sam" }];
    const renamed = changesIn(told, told.map((machine) => (machine.id === "pi" ? { ...machine, name: "Berry" } : machine)));
    expect(renamed).toEqual({ save: [{ ...told[0], name: "Berry" }], remove: [] });
    // One that was saved at the computer in the meantime stays.
    expect(withChanges(list, renamed)).toEqual([{ ...pi, name: "Berry" }, box, list[2]]);
    // The colour stays where colours are kept.
    expect(withChanges(list, { save: [{ ...lendMachine(pi, "pink"), name: "Berry" }] })[0]).toEqual({ ...pi, name: "Berry" });
    const removed = changesIn(told, [told[1]]);
    expect(removed).toEqual({ save: [], remove: ["pi"] });
    expect(withChanges(list, removed)).toEqual([box, list[2]]);
    expect(changesIn(told, [...told])).toEqual({ save: [], remove: [] });
  });

  it("lose a saved secret when they move, and get a new one that was typed", () => {
    expect(withChanges(saved, { save: [{ ...told[0], host: "other.local" }] })[0]).toEqual({ ...pi, host: "other.local", savedPassword: undefined });
    expect(withChanges(saved, { save: [{ ...told[0], savedPassword: "blackberry" }] })[0].savedPassword).toBe("blackberry");
    expect(withChanges(saved, { save: [{ ...told[0], savedPassword: undefined }] })[0].savedPassword).toBeUndefined();
    expect(withChanges(saved, { save: [{ id: "added", host: "a", username: "b" }] })).toEqual([...saved, { id: "added", host: "a", username: "b" }]);
  });

  it("take in what a device has saved before, once and without its doubles", () => {
    const before = [{ id: "x", host: "Pi.local", port: 22, username: "sam", savedPassword: "old" }, { id: "y", host: "nas", username: "sam", savedPassword: "nas" }];
    expect(withChanges(saved, { adopt: before })).toEqual([...saved, before[1]]);
  });
});
