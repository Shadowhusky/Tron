/**
 * Native function-calling declarations for the agent's tools.
 *
 * Tron's agent protocol is "one JSON object per turn" in the message text.
 * Tool-trained models served by LM Studio (Harmony/gpt-oss-style) answer
 * with a NATIVE tool call instead; without declared tools LM Studio's parser
 * rejects it (500 "does not match the expected peg-native format") and the
 * whole reply is lost. Declaring the same tools lets the server parse the
 * call and stream `tool_calls` deltas, which `ToolCallAssembler` folds back
 * into the exact `{"tool":…}` JSON the rest of the loop already understands —
 * so nothing downstream (parser, guards, history) changes.
 */

type JsonSchema = Record<string, unknown>;

export type OpenAITool = {
  type: "function";
  function: { name: string; description: string; parameters: JsonSchema };
};

const str = (description: string): JsonSchema => ({ type: "string", description });

const tool = (
  name: string,
  description: string,
  properties: Record<string, JsonSchema>,
  required: string[] = Object.keys(properties),
): OpenAITool => ({
  type: "function",
  function: {
    name,
    description,
    parameters: { type: "object", properties, required },
  },
});

const OTHER_TERMINAL: JsonSchema = { type: "integer", description: "The number of another terminal, once you have been told of one" };

/** Every agent tool, with the SAME parameter names the JSON protocol uses. */
export const AGENT_TOOLS: OpenAITool[] = [
  tool("execute_command", "Run ONE non-interactive shell command and get its output.", {
    command: str("The shell command"),
  }),
  tool("run_in_terminal", "Run a long-lived or interactive command in the terminal (dev servers, REPLs, TUIs).", {
    command: str("The shell command"),
  }),
  tool("send_text", "Send raw keystrokes to the terminal (e.g. \\r, \\x03, arrow keys).", {
    text: str("Keystrokes to send"),
    description: str("What the keystrokes do"),
    terminal: OTHER_TERMINAL,
  }, ["text"]),
  tool("read_terminal", "Read the last N lines of terminal output.", {
    lines: { type: "integer", description: "How many lines (default 50)" },
    terminal: OTHER_TERMINAL,
  }, []),
  tool("write_file", "Write a whole file (parent directories are created).", {
    path: str("Absolute path"),
    content: str("Full file content"),
  }),
  tool("read_file", "Read a text file, or a part of a long one.", {
    path: str("Absolute path"),
    offset: { type: "integer", description: "First line to read, from 1. Negative counts from the end" },
    limit: { type: "integer", description: "How many lines" },
  }, ["path"]),
  tool("edit_file", "Replace an exact text span in a file. It has to be unique in there.", {
    path: str("Absolute path"),
    search: str("Exact text to find"),
    replace: str("Replacement text"),
    replace_all: { type: "boolean", description: "Change every place it is found in" },
  }, ["path", "search", "replace"]),
  tool("list_dir", "List a directory.", { path: str("Absolute path") }),
  tool("search_dir", "Search file contents under a directory.", {
    path: str("Absolute path"),
    query: str("Text to search for, not a pattern"),
  }),
  tool("web_search", "Search the web.", { query: str("Search query") }),
  tool("web_fetch", "Fetch a web page as plain text.", { url: str("Page URL") }),
  tool("todo_write", "Publish or update the task checklist (re-emit the full list).", {
    todos: {
      type: "array",
      items: {
        type: "object",
        properties: {
          content: str("Step description"),
          status: { type: "string", enum: ["pending", "in_progress", "completed"] },
        },
        required: ["content", "status"],
      },
    },
  }),
  tool("remember", "Store a short note for later in this session.", { content: str("The note") }),
  tool("read_skill", "Expand a listed skill's full guidance.", { name: str("Skill name") }),
  tool("describe_tool", "What a tool of another program does and the arguments it takes.", { name: str("<server>.<tool>") }),
  tool("use_tool", "Use a tool of another program. The user is asked first.", {
    name: str("<server>.<tool>"),
    arguments: { type: "object", description: "The arguments its description names" },
  }, ["name"]),
  tool(
    "read_history",
    "Recall earlier turns of THIS conversation in full. Use when a short follow-up ('continue', 'do it again', 'more') refers to something older than the context you were given, or when you need the exact wording of a previous request.",
    { query: str("Optional keywords to filter to matching turns. Omit for the most recent turns.") },
    [],
  ),
  tool("get_recent_blocks", "Get the last N command/output blocks from the terminal.", {
    n: { type: "integer", description: "How many blocks" },
  }, []),
  tool("ask_question", "Ask the user a question and wait for the answer.", {
    question: str("The question"),
  }),
  tool("final_answer", "Finish the task with a summary of what was done.", {
    content: str("Summary for the user"),
  }),
];

export const AGENT_TOOL_NAMES: string[] = AGENT_TOOLS.map((t) => t.function.name);

/** Declared only when there are tools of other programs to use. */
export const OTHER_PROGRAMS_TOOLS = new Set(["describe_tool", "use_tool"]);

/**
 * Accumulates streamed `tool_calls` deltas and renders them as the agent's
 * `{"tool":NAME,...args}` JSON. `push()` returns the text to stream to the UI
 * for that delta (a JSON prefix on the first fragment, then the raw argument
 * fragments minus their opening brace) so progress is visible while a long
 * payload (e.g. a whole file) is still being generated. `text()` returns the
 * final, well-formed JSON — one object per call, newline-separated.
 */
export class ToolCallAssembler {
  private calls: Array<{ name: string; args: string; opened: boolean }> = [];

  get size(): number {
    return this.calls.length;
  }

  push(delta: { index?: number; function?: { name?: string; arguments?: string } }): string {
    const i = delta.index ?? 0;
    if (!Number.isInteger(i) || i < 0 || i >= 32) throw new Error("Invalid tool call index");
    while (this.calls.length <= i) this.calls.push({ name: "", args: "", opened: false });
    const call = this.calls[i];
    let out = "";
    if (delta.function?.name) {
      const first = !call.name;
      call.name += delta.function.name;
      if (first) out += `${i > 0 ? "\n" : ""}{"tool":${JSON.stringify(call.name)},`;
    }
    if (delta.function?.arguments) {
      call.args += delta.function.arguments;
      let frag = delta.function.arguments;
      if (!call.opened) {
        const brace = frag.indexOf("{");
        if (brace >= 0) {
          frag = frag.slice(brace + 1);
          call.opened = true;
        }
      }
      out += frag;
    }
    return out;
  }

  /** The agent processes exactly one action per step. Never attempt to repair
   * a truncated payload into a command or a partial file write. */
  complete(): string {
    if (this.calls.length !== 1) throw new Error("Expected one tool call per step");
    const [call] = this.calls;
    if (!AGENT_TOOL_NAMES.includes(call.name)) throw new Error("Unknown tool call");
    const input = JSON.parse(call.args || "{}");
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid tool arguments");
    return this.text();
  }

  text(): string {
    return this.calls
      .filter((c) => c.name)
      .map((c) => {
        let args: Record<string, unknown> = {};
        try {
          const parsed = c.args.trim() ? JSON.parse(c.args) : {};
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
        } catch {
          // Truncated/invalid arguments — keep the raw text so the loop's
          // tolerant parser (and its retry path) sees what the model sent.
          return `{"tool":${JSON.stringify(c.name)},${c.args.replace(/^\s*\{/, "")}`;
        }
        // Some models echo "tool" inside the arguments — the declared name wins.
        const rest = { ...args };
        delete rest.tool;
        return JSON.stringify({ tool: c.name, ...rest });
      })
      .join("\n");
  }
}

/**
 * Required argument names per tool, derived from the schemas above so there is
 * one source of truth.
 *
 * Weak models routinely emit a tool call with the arguments missing entirely —
 * `{"tool":"execute_command"}` with no `command`. Before this map existed those
 * calls reached the handlers, where `action.command.split(...)` threw
 * "Cannot read properties of undefined (reading 'split')". That TypeError
 * escaped runAgent and ended the whole run after a single successful step
 * (log ddb57d1bbd, qwen3.8 on LM Studio).
 */
export const REQUIRED_TOOL_ARGS: Record<string, string[]> = Object.fromEntries(
  AGENT_TOOLS.map((t) => [
    t.function.name,
    (t.function.parameters.required as string[] | undefined) ?? [],
  ]),
);

/** Names of required arguments that are missing or blank on an action. */
export function missingToolArgs(action: Record<string, unknown>): string[] {
  const required = REQUIRED_TOOL_ARGS[String(action.tool)];
  if (!Array.isArray(required)) return [];
  return required.filter((key) => {
    const v = action[key];
    if (v === undefined || v === null) return true;
    if (typeof v === "string") return v.trim() === "";
    if (Array.isArray(v)) return v.length === 0;
    return false;
  });
}

// The same guard applies to native function calls and text-only JSON models.
export function invalidToolFields(action: Record<string, unknown>) {
  const schema = AGENT_TOOLS.find(t => t.function.name === action.tool)?.function.parameters;
  if (!schema) return [];
  const properties = schema.properties as Record<string, JsonSchema>;
  return Object.keys(properties).filter(key => {
    const value = action[key];
    if (value === undefined) return false;
    switch (properties[key].type) {
      case "integer": return !Number.isSafeInteger(value);
      case "array": return !Array.isArray(value);
      case "string": return typeof value !== "string";
      default: return false;
    }
  });
}
