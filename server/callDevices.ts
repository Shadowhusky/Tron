// When to call a device, and which: nobody is called about something they can see, or while they sit at the computer.
import { Attention, type Session } from "./attention.js";
import { Calls } from "./calls.js";
import { partsOf } from "./pages.js";

/** Whoever pressed something this long ago is still there. */
const HERE = 60_000;

interface House {
  file: ConstructorParameters<typeof Calls>[0];
  host: string;
  /** The page a session of this server belongs to. The app's belong to nobody, and every device can open them. */
  ownerOf: (session: string) => string | undefined;
  /** Whether somebody uses the computer itself. */
  isSomebodyHere: () => Promise<boolean>;
}
type Agent = { working: boolean; needsYou: boolean; title: string } | null;

export function callDevices({ file, host, ownerOf, isSomebodyHere }: House) {
  const calls = new Calls(file);
  /** Pages that somebody can see, with when they were touched last. */
  const seen = new Map<string, number>();
  const mayKnow = (session: string, device: string) => {
    const owner = ownerOf(session);
    return !owner || partsOf(owner)[0] === device;
  };

  const attention = new Attention(async (event) => {
    const wanting = (await calls.wanting()).filter((device) => mayKnow(event.id, device));
    if (!wanting.length) return true;
    const looking = new Set([...seen.keys()].map((client) => partsOf(client)[0]));
    const devices = wanting.filter((device) => !looking.has(device));
    const touches = [...seen.values()].some((at) => Date.now() - at < HERE);
    if (!devices.length || touches || (await isSomebodyHere())) return false;
    await Promise.all(devices.map((device) => {
      const waiting = attention.waiting().filter((session) => mayKnow(session, device)).length;
      return calls.call(device, event, { host, waiting });
    }));
    return true;
  });

  return {
    /** What a page asks for its device. */
    channels: {
      "calls.key": () => calls.key(),
      "calls.want": async (about: unknown, device: string) => {
        await calls.want(device, about);
        if ((about as { isNew?: boolean }).isNew) void calls.welcome(device, host);
      },
      "calls.forget": (_: unknown, device: string) => calls.forget(device),
      "calls.wanted": async (_: unknown, device: string) => (await calls.wanting()).includes(device),
    } as Record<string, (about: unknown, device: string) => Promise<unknown>>,
    /** Somebody can see this page, and has just touched it or not. */
    page(client: string, { visible, touched }: { visible?: boolean; touched?: boolean } = {}) {
      if (!visible) seen.delete(client);
      else seen.set(client, touched ? Date.now() : (seen.get(client) ?? 0));
    },
    away: (client: string) => void seen.delete(client),
    forget: (device: string) => calls.forget(device),
    /** Every terminal that is open in the app. */
    heardApp: (sessions: Session[]) => attention.hearAll(sessions, (id) => !ownerOf(id)),
    /** One of this server. */
    heard(id: string, agent: Agent) {
      if (agent) attention.hear({ id, name: agent.title || "An agent", working: agent.working, needsYou: agent.needsYou });
      else attention.ended(id);
    },
    closed: (id: string) => attention.forget(id),
  };
}
