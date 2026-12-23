import { afterEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../features/connect/draft";
import { explain, missingFor } from "../features/connect/explain";
import { listMachines, type Sources } from "../features/connect/machineList";
import { noteFor } from "../features/connect/note";
import { parseTarget } from "../features/connect/target";

const none: Sources = { tailscale: [], openssh: [], ssh: [], tron: [] };
const saved = (more: object) =>
  listMachines({ ...none, ssh: [{ id: "a", name: "attic-pi", host: "10.0.0.7", port: 22, username: "sam", ...more } as Sources["ssh"][number]] }).saved[0];
const network = (more = {}) => listMachines({ ...none, tailscale: [{ name: "studio-mini", host: "100.84.12.8", online: true, ...more }] }).tailscale[0];

afterEach(() => vi.unstubAllGlobals());

describe("what a press on Connect finds missing", () => {
  it("asks at once for a password that is known to be missing", () => {
    expect(missingFor(saved({ authMethod: "password" }))).toEqual({ text: "Type the password for sam.", need: "password" });
    expect(missingFor(saved({ authMethod: "password", savedPassword: "kept" }))).toBeUndefined();
  });

  it("tries everything else first", () => {
    expect(missingFor(network())).toBeUndefined();
    expect(missingFor(saved({ authMethod: "agent" }))).toBeUndefined();
    expect(missingFor(saved({ authMethod: "key", privateKeyPath: "~/.ssh/id_ed25519" }))).toBeUndefined();
  });

  it("says when nobody can reach the machine", () => {
    expect(missingFor(network({ expired: true }))?.text).toBe("studio-mini has to sign in to Tailscale again before you can reach it.");
  });

  it("calls a machine by its name on the page and points at the field", () => {
    vi.stubGlobal("location", { protocol: "http:" });
    const draft = draftOf(network(), "sam");
    expect(explain(new Error("All configured authentication methods failed"), draft)).toEqual({
      text: "studio-mini did not accept your SSH keys for sam. Type the password, or use a key file.",
      need: "password",
    });
    expect(explain(new Error("connect ECONNREFUSED 100.84.12.8:22"), draft)).toMatchObject({ need: "port" });
  });
});

describe("the line under the address", () => {
  it("says what to type after Enter in the empty field, and nothing before", () => {
    expect(noteFor(parseTarget(""), { refused: false, nothing: false })).toEqual({ text: "", failed: false });
    expect(noteFor(parseTarget(""), { refused: true, nothing: false })).toEqual({ text: "Type an address, like user@host.", failed: true });
  });
});
