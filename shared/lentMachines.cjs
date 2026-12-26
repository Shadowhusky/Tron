// Devices that are signed in see the machines that are saved in the app. They never get a password or a passphrase: a
// mark stands in its place, as with the keys of models, and the app puts the secret in when it connects.
const { isDeepStrictEqual } = require("node:util");
const { MARK } = require("./lent.cjs");

const isMark = (value) => typeof value === "string" && value.startsWith(MARK);
const isSame = (one, other) => one.host.toLowerCase() === other.host.toLowerCase() && (one.port ?? 22) === (other.port ?? 22) && one.username === other.username;
/** A password belongs to somebody at one address, and a passphrase to one key. */
const FITS = {
  savedPassword: isSame,
  savedPassphrase: (one, other) => one.privateKeyPath === other.privateKeyPath,
};
/** What a connection calls them. */
const ASKED = { password: "savedPassword", passphrase: "savedPassphrase" };

/** What devices hear of a machine, with the colour that it has in the app. */
const lendMachine = (machine, colour) => ({ ...machine, colour, ...Object.fromEntries(Object.keys(FITS).filter((name) => machine[name]).map((name) => [name, MARK + machine.id])) });

/** The secret that a mark stands for, as long as it goes where it belongs. */
const secretFor = (name, machine, saved) => (saved && FITS[name](saved, machine) ? saved[name] : undefined);

/** A machine that a device wants to connect to, with the secrets that are saved here in the place of their marks. */
function withSecrets(asked, saved) {
  const known = saved.find(({ id }) => id === asked.id);
  const found = Object.entries(ASKED).filter(([name]) => isMark(asked[name])).map(([name, its]) => [name, secretFor(its, asked, known)]);
  return { ...asked, ...Object.fromEntries(found) };
}

/** What somebody has done to the list that they were told, whatever else has changed in it since. */
function changesIn(told, written) {
  const before = new Map(told.map((machine) => [machine.id, machine]));
  const now = new Set(written.map(({ id }) => id));
  const plain = (machine) => JSON.parse(JSON.stringify(machine ?? null));
  return { save: written.filter((machine) => !isDeepStrictEqual(plain(machine), plain(before.get(machine.id)))), remove: told.map(({ id }) => id).filter((id) => !now.has(id)) };
}

/** The list with these changes in it. `adopt` has machines of another list, which come in unless they are there. */
function withChanges(saved, { save = [], remove = [], adopt = [] }) {
  const changed = save.map(({ colour: _lent, ...machine }) => {
    const known = saved.find(({ id }) => id === machine.id);
    const secrets = Object.keys(FITS).filter((name) => isMark(machine[name])).map((name) => [name, secretFor(name, machine, known)]);
    return { ...known, ...machine, ...Object.fromEntries(secrets) };
  });
  const byId = new Map(changed.map((machine) => [machine.id, machine]));
  const kept = saved.filter(({ id }) => !remove.includes(id)).map((machine) => byId.get(machine.id) ?? machine);
  const added = changed.filter(({ id }) => !saved.some((machine) => machine.id === id));
  const all = [...kept, ...added];
  return [...all, ...adopt.filter((machine) => !all.some((one) => one.id === machine.id || isSame(one, machine)))];
}

module.exports = { changesIn, lendMachine, withChanges, withSecrets };
