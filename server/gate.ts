export interface Gate {
  /** What somebody who is not known has to show. Null where everybody may come in. */
  needs: "code" | "password" | null;
  password: string;
  /** Whether a device that is in may let in others, and see who is. */
  codes: boolean;
  /** For the log. */
  notes: string[];
}

const isOn = (value = "") => /^(1|true)$/i.test(value.trim());

/** Inside the app only the app decides. A server on its own is told by its environment. */
export function gateFrom(env: NodeJS.ProcessEnv, { inApp, gateway }: { inApp: boolean; gateway: boolean }): Gate {
  if (inApp) return { needs: "code", password: "", codes: true, notes: [] };

  const password = env.TRON_PASSWORD ?? "";
  if (password) {
    const notes = isOn(env.TRON_OPEN) ? ["TRON_OPEN has no effect because TRON_PASSWORD is set."] : [];
    if (password.length < 10) notes.push("TRON_PASSWORD is short. A longer one is harder to guess.");
    return { needs: "password", password, codes: !gateway, notes };
  }
  if (isOn(env.TRON_OPEN)) {
    return { needs: null, password, codes: false, notes: ["Signing in is switched off (TRON_OPEN). Whoever reaches this port can use this computer."] };
  }
  if (gateway) {
    return { needs: null, password, codes: false, notes: ["Whoever reaches this port can use the gateway. TRON_PASSWORD asks for a password first."] };
  }
  return { needs: "code", password, codes: true, notes: [] };
}
