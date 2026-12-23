// Devices that are signed in use the models of the app. They hear which there are and never see a key: a mark stands in
// its place, and the web server puts the key in on the way to the provider that it belongs to.
const { isDeepStrictEqual } = require("node:util");

const MARK = "lent:";

/** Where the keys of providers go. A server of somebody's own has its address in the settings. */
const HOMES = {
  openai: "https://api.openai.com",
  anthropic: "https://api.anthropic.com",
  gemini: "https://generativelanguage.googleapis.com",
  deepseek: "https://api.deepseek.com",
  kimi: "https://api.moonshot.ai",
  qwen: "https://dashscope-intl.aliyuncs.com",
  glm: "https://open.bigmodel.cn",
  minimax: "https://api.minimax.io",
};
const homeOf = (id, { baseUrl }) => HOMES[id] ?? (URL.canParse(baseUrl) ? new URL(baseUrl).origin : null);

const marked = (id, saved) => (saved.apiKey ? { ...saved, apiKey: MARK + id } : saved);
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
const isSame = (one, other) => isDeepStrictEqual(plain(one), plain(other));

/** What devices hear of the settings of the app: the model in use, and what is set up for every provider. */
function lentModels(settings) {
  const { ai, providerConfigs = {} } = settings ?? {};
  const inUse = ai?.model ? marked(ai.provider, ai) : undefined;
  const all = { ...providerConfigs };
  if (inUse) all[ai.provider] ??= { model: ai.model, baseUrl: ai.baseUrl, cliMode: ai.cliMode, apiKey: ai.apiKey };
  return { ai: inUse, providerConfigs: Object.fromEntries(Object.entries(all).map(([id, saved]) => [id, { ...marked(id, saved), lent: true }])) };
}

/** The provider whose key a text wants, like a header or the end of an address. */
const wantedIn = (text) => new RegExp(`\\b${MARK}([\\w-]+)`).exec(text ?? "")?.[1];

/** The key of a provider, but only for the place that it belongs to. */
function keyFor(settings, id, origin) {
  const { ai, providerConfigs = {} } = settings ?? {};
  const known = [providerConfigs[id], ai?.provider === id ? ai : undefined];
  return known.find((saved) => saved?.apiKey && homeOf(id, saved) === origin)?.apiKey ?? null;
}

/** The app has a key there no longer. */
const isGone = (saved, lent) => !!saved?.apiKey?.startsWith(MARK) && !lent.providerConfigs[saved.apiKey.slice(MARK.length)]?.apiKey;

/** The settings of a device with the models of this computer in them. What somebody chose on the device wins. */
function withLent(own, lent) {
  if (!lent.ai && !Object.keys(lent.providerConfigs).length) return own;
  const chosen = Object.entries(own?.providerConfigs ?? {}).filter(([, saved]) => !isGone(saved, lent));
  const ai = own?.ai?.model && !isGone(own.ai, lent) ? own.ai : (lent.ai ?? own?.ai);
  // Who has set Tron up on the computer has not got to do it again.
  return { ...(own ?? { configured: true, tutorialCompleted: true }), ...(ai && { ai }), providerConfigs: { ...lent.providerConfigs, ...Object.fromEntries(chosen) } };
}

/** What a device keeps of its settings. It follows the computer in what is not its own. */
function withoutLent({ ai, providerConfigs, ...rest }, lent) {
  const own = Object.entries(providerConfigs ?? {}).filter(([id, saved]) => !isSame(saved, lent.providerConfigs[id]));
  return { ...rest, ...(ai && !isSame(ai, lent.ai) && { ai }), ...(providerConfigs && { providerConfigs: Object.fromEntries(own) }) };
}

module.exports = { HOMES, MARK, keyFor, lentModels, wantedIn, withLent, withoutLent };
