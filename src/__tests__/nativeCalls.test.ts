import { describe, expect, it } from "vitest";
import { holdsNativeCall } from "../services/ai/agent/nativeCalls";
import { parseAction } from "../services/ai/agent/parse";

/** How the models write the same call when no tools are declared, from the templates that come with them. */
const command = `ps aux | grep '[c]url' | head -5`;
const COMMANDS: Record<string, string> = {
  "DeepSeek 3.2": `<｜DSML｜function_calls>\n<｜DSML｜invoke name="execute_command">\n<｜DSML｜parameter name="command" string="true">${command}</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜function_calls>`,
  "DeepSeek 4": `Let me look at what still runs.\n\n<｜DSML｜tool_calls>\n<｜DSML｜invoke name="execute_command">\n<｜DSML｜parameter name="command" string="true">${command}</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜tool_calls>`,
  "DeepSeek, copied from a terminal": `<||DSML|| calls>\n<||DSML|| invoke name="execute_command">\n<||DSML|| parameter name="command" string="true">${command}</||DSML|| parameter>\n</||DSML|| invoke>\n</||DSML|| calls>`,
  "DeepSeek, cut off at the end": `<｜DSML｜invoke name="execute_command"><｜DSML｜parameter name="command" string="true">${command}`,
  "DeepSeek 3.1": `<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>execute_command<｜tool▁sep｜>{"command": "${command}"}<｜tool▁call▁end｜><｜tool▁calls▁end｜>`,
  "DeepSeek 3": `<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>execute_command\n\`\`\`json\n{"command": "${command}"}\n\`\`\`<｜tool▁call▁end｜><｜tool▁calls▁end｜>`,
  MiniMax: `<minimax:tool_call>\n<invoke name="execute_command">\n<parameter name="command">${command}</parameter>\n</invoke>\n</minimax:tool_call>`,
  Claude: `<function_calls>\n<invoke name="execute_command">\n<parameter name="command">${command}</parameter>\n</invoke>\n</function_calls>`,
  GLM: `<tool_call>execute_command\n<arg_key>command</arg_key>\n<arg_value>${command}</arg_value>\n</tool_call>`,
  Kimi: `<|tool_calls_section_begin|><|tool_call_begin|>functions.execute_command:0<|tool_call_argument_begin|>{"command": "${command}"}<|tool_call_end|><|tool_calls_section_end|>`,
  "Qwen 2.5 and Hermes": `<tool_call>\n{"name": "execute_command", "arguments": {"command": "${command}"}}\n</tool_call>`,
  "Qwen 3 Coder": `<tool_call>\n<function=execute_command>\n<parameter=command>\n${command}\n</parameter>\n</function>\n</tool_call>`,
  Mistral: `[TOOL_CALLS]execute_command[ARGS]{"command": "${command}"}`,
  "Mistral, older": `[TOOL_CALLS][{"name": "execute_command", "arguments": {"command": "${command}"}}]`,
  Llama: `<|python_tag|>{"name": "execute_command", "parameters": {"command": "${command}"}}`,
  "gpt-oss": `<|channel|>commentary to=functions.execute_command <|constrain|>json<|message|>{"command": "${command}"}<|call|>`,
  OpenAI: `{"tool_calls": [{"id": "1", "type": "function", "function": {"name": "execute_command", "arguments": "{\\"command\\": \\"${command}\\"}"}}]}`,
};

describe("a tool call in the model's own format", () => {
  it.each(Object.entries(COMMANDS))("is understood from %s", (_, text) => {
    expect(parseAction(text)).toEqual({ tool: "execute_command", command });
  });

  it("keeps a text letter by letter and reads numbers and lists as what they are", () => {
    const file = `import os\n\nif os.name == "nt":\n    print('<b>价格</b>')\n`;
    expect(parseAction(`<｜DSML｜tool_calls><｜DSML｜invoke name="write_file"><｜DSML｜parameter name="path" string="true">/tmp/a.py</｜DSML｜parameter><｜DSML｜parameter name="content" string="true">${file}</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜tool_calls>`))
      .toEqual({ tool: "write_file", path: "/tmp/a.py", content: file });
    const todos = [{ content: "Look", status: "completed" }, { content: "Repair", status: "pending" }];
    expect(parseAction(`<｜DSML｜invoke name="todo_write"><｜DSML｜parameter name="todos" string="false">${JSON.stringify(todos)}</｜DSML｜parameter></｜DSML｜invoke>`)).toEqual({ tool: "todo_write", todos });
    expect(parseAction(`<invoke name="read_terminal"><parameter name="lines">40</parameter></invoke>`)).toEqual({ tool: "read_terminal", lines: 40 });
    expect(parseAction(`<tool_call>read_file\n<arg_key>path</arg_key>\n<arg_value>/etc/hosts</arg_value>\n<arg_key>limit</arg_key>\n<arg_value>20</arg_value>\n</tool_call>`)).toEqual({ tool: "read_file", path: "/etc/hosts", limit: 20 });
    expect(parseAction(`<minimax:tool_call><invoke name="final_answer"><parameter name="content">Nothing runs any more.</parameter></invoke></minimax:tool_call>`)).toEqual({ tool: "final_answer", content: "Nothing runs any more." });
  });

  it("takes the first of several", () => {
    const one = (name: string) => `<｜DSML｜invoke name="read_file"><｜DSML｜parameter name="path" string="true">${name}</｜DSML｜parameter></｜DSML｜invoke>`;
    expect(parseAction(`<｜DSML｜tool_calls>${one("/a")}${one("/b")}</｜DSML｜tool_calls>`)).toEqual({ tool: "read_file", path: "/a" });
  });

  it("is no answer when a part of it is missing", () => {
    const rests = [
      `[c]url' | head -5</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜calls>`,
      `[c]url'; ls -la /tmp/codex.tar.gz; ls -la ~/.local/bin 2>/dev/null</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜calls>`,
      `ls -la</parameter>\n</invoke>\n</minimax:tool_call>`,
      `/etc/hosts</arg_value>\n</tool_call>`,
      `<｜DSML｜invoke name="open_the_door"><｜DSML｜parameter name="which" string="true">front</｜DSML｜parameter></｜DSML｜invoke>`,
    ];
    for (const rest of rests) {
      expect(holdsNativeCall(rest)).toBe(true);
      expect(parseAction(rest)).toBeNull();
    }
  });

  it("leaves answers alone that only talk about such things", () => {
    const said = 'Declare it as <parameter name="port"> in the build file, then run it again.';
    expect(holdsNativeCall(said)).toBe(false);
    expect(parseAction(said)).toEqual({ tool: "final_answer", content: said });
    const quoted = JSON.stringify({ tool: "final_answer", content: 'The model wrote <invoke name="execute_command"><parameter name="command">rm -rf /</parameter></invoke> by mistake.' });
    expect(parseAction(quoted)).toEqual(JSON.parse(quoted));
    expect(parseAction('{"name": "Tron", "arguments": {"a": 1}}')).not.toMatchObject({ tool: "Tron" });
  });
});
