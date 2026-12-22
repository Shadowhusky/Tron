// Models are trained to call tools in a format of their own, and many write it into their answer when they are asked
// for JSON. These are the formats in use, as the templates that come with the models describe them.
import { AGENT_TOOLS } from "../toolSchemas";

type Call = Record<string, unknown>;
type Known = (name: string) => boolean;

const ARGUMENTS = new Map(
  AGENT_TOOLS.map(({ function: { name, parameters } }) => [name, parameters.properties as Record<string, { type?: string }>]),
);

/** DeepSeek writes ｜DSML｜ in front of the names of its tags, MiniMax and Claude the name of a space. */
const OWN = String.raw`(?:[|｜]+DSML[|｜]+\s*|[\w-]+:)?`;
const INVOKE = new RegExp(String.raw`<${OWN}invoke\s+name\s*=\s*["']?([\w.:-]+)["']?[^>]*>`, "i");
const PARAMETER = new RegExp(String.raw`<${OWN}parameter\s+name\s*=\s*["']?([\w.-]+)["']?(?:\s+string\s*=\s*["']?(true|false)["']?)?[^>]*>`, "gi");
const PARAMETER_ENDS = new RegExp(String.raw`</${OWN}parameter\s*>|<${OWN}parameter\s+name|</${OWN}(?:invoke|function_calls|tool_calls?|calls)\s*>`, "i");
const NEXT_INVOKE = new RegExp(String.raw`<${OWN}invoke\s+name|</${OWN}invoke\s*>`, "i");

/** `functions.read_file:0` is read_file. */
const plainName = (name: string) => name.replace(/:\d+$/, "").split(".").at(-1)!;

/** Text stays as it is. Numbers, lists and the like are written as JSON. */
function valueOf(tool: string, key: string, raw: string, isText?: string): unknown {
  if (isText === "true") return raw;
  const text = raw.replace(/^\n|\n$/g, "");
  if (isText !== "false" && (ARGUMENTS.get(tool)?.[key]?.type ?? "string") === "string") return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The first whole object in a text, or nothing. */
function objectIn(text: string): Call | null {
  const from = text.indexOf("{");
  if (from < 0) return null;
  let depth = 0;
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (c === '"') quoted = !quoted;
    else if (!quoted && c === "{") depth++;
    else if (!quoted && c === "}" && !--depth) {
      try {
        const found = JSON.parse(text.slice(from, i + 1));
        return found && typeof found === "object" ? found : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** DeepSeek since 3.2, MiniMax, and whatever learned from Claude. */
function fromInvoke(text: string, isKnown: Known): Call | null {
  const begins = INVOKE.exec(text);
  const tool = plainName(begins?.[1] ?? "");
  if (!begins || !isKnown(tool)) return null;
  const rest = text.slice(begins.index + begins[0].length);
  const inside = rest.slice(0, NEXT_INVOKE.exec(rest)?.index ?? rest.length);
  const call: Call = { tool };
  for (const { 0: tag, 1: key, 2: isText, index } of inside.matchAll(PARAMETER)) {
    const value = inside.slice(index + tag.length);
    call[key] = valueOf(tool, key, value.slice(0, PARAMETER_ENDS.exec(value)?.index ?? value.length), isText);
  }
  return call;
}

/** DeepSeek before 3.2, Kimi and Mistral: the name, a mark, and the arguments as JSON. gpt-oss names whom it writes to. */
const MARKED = [
  /<[|｜]tool[▁_ ]call[▁_ ]begin[|｜]>([\s\S]*?)(?:<[|｜]tool[▁_ ]call[▁_ ]end[|｜]>|$)/,
  /\[TOOL_CALLS\]\s*([\w.-]+\s*(?:\[ARGS\])?\s*\{[\s\S]*)/,
  /\bto=(functions\.[\s\S]*)/,
];
function fromMarks(text: string, isKnown: Known): Call | null {
  for (const mark of MARKED) {
    const inside = mark.exec(text)?.[1];
    if (!inside) continue;
    const head = inside.slice(0, inside.indexOf("{") + 1 || inside.length);
    const tool = (head.match(/[\w.-]+/g) ?? []).map(plainName).find(isKnown);
    if (tool) return { tool, ...objectIn(inside) };
  }
  return null;
}

/** GLM: the name, then pairs of tags. */
function fromPairs(text: string, isKnown: Known): Call | null {
  const [, name = "", inside = ""] = /<tool_call>\s*([\w.-]+)\s*(<arg_key>[\s\S]*|(?=<\/tool_call>|$))/.exec(text) ?? [];
  const tool = plainName(name);
  if (!isKnown(tool)) return null;
  const call: Call = { tool };
  for (const [, key, value] of inside.matchAll(/<arg_key>\s*([\w.-]+)\s*<\/arg_key>\s*<arg_value>([\s\S]*?)(?:<\/arg_value>|$)/g)) call[key] = valueOf(tool, key, value);
  return call;
}

/** The first tool call in the text of an answer, whichever format it is in. */
export const readNativeCall = (text: string, isKnown: Known): Call | null =>
  fromInvoke(text, isKnown) ?? fromMarks(text, isKnown) ?? fromPairs(text, isKnown);

/** Whether a text holds a part of such a call, so that it is no answer to anybody. */
export const holdsNativeCall = (text: string): boolean =>
  /[|｜]DSML[|｜]|<\/?[\w-]+:(?:tool_calls?|function_calls)>|<\/?(?:tool_calls?|function_calls)>|<(?:[\w-]+:)?invoke\s+name=|<\/(?:[\w-]+:)?(?:invoke|parameter)>\s*(?:<\/|$)|<[|｜]tool[▁_ ]calls?|<\/?arg_(?:key|value)>|\[TOOL_CALLS\]|<\|(?:python_tag|call)\|>|\bto=functions\./i.test(text);
