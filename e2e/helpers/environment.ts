const ON_MAC = process.platform === "darwin";
/** What a program gets that was started from the Dock or by the system. */
const FROM_DOCK = ["USER", "LOGNAME", "SHELL", "TMPDIR", "SSH_AUTH_SOCK", "__CF_USER_TEXT_ENCODING"];
/** What a Tron adds for the programs in it, or somebody has set for theirs. */
const OF_TRON = ["TRON_PASSWORD", "TRON_OPEN", "TRON_MODE", "TRON_SSH_ONLY", "TRON_ORIGINS", "TRON_DESKTOP", "ELECTRON_RUN_AS_NODE", "ZDOTDIR", "TRON_PANE", "TRON_DOOR", "TRON_BIN"];

/**
 * The environment for a Tron under test. What only a shell has, like its PATH and its language, would hide that
 * Tron has to do without it when somebody opens it.
 */
export const plainEnvironment = (): Record<string, string> => ({
  ...(Object.fromEntries(Object.entries(process.env).filter(([name]) => (ON_MAC ? FROM_DOCK.includes(name) : !OF_TRON.includes(name)))) as Record<string, string>),
  ...(ON_MAC && { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }),
});
