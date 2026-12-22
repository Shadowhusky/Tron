// A small server with tools (MCP) that runs as a program. Its first argument says what it does wrong.
import { spawn } from "node:child_process";
import readline from "node:readline";

const mode = process.argv[2] ?? "good";
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const text = (id, said) => send({ id, result: { content: [{ type: "text", text: said }] } });
const tools = [
  { name: "echo", description: "Says back what it gets. Nothing else.", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  { name: "env", description: "Tells what a variable holds.", inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
  { name: "wait", description: "Answers after a while, and says how it goes.", inputSchema: { type: "object", properties: { ms: { type: "number" } } } },
  { name: "crash", description: "Ends the program.", inputSchema: { type: "object" } },
  { name: "big", description: "Answers with more than anyone wants.", inputSchema: { type: "object" } },
  { name: "bad name!", description: "Has a name nobody can call." },
];

function flood() {
  const line = `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", data: "x".repeat(1000) } })}\n`;
  const go = () => {
    while (process.stdout.write(line));
    process.stdout.once("drain", go);
  };
  go();
}

// A program it starts itself, with the same word in its command as its own.
if (mode === "family") spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", process.argv[3]], { stdio: "ignore" });
if (mode === "nonsense") process.stdout.write("Hello. This is not the protocol.\n");
if (mode === "noise") console.error("starting\nsk-test-000000000000000000000000123456 is my key");
if (mode === "early") {
  console.error("Error: Cannot find module './server.js'");
  process.exit(1);
}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const { id, method, params = {} } = message;
  if (mode === "hang") return;
  if (method === "initialize") {
    if (mode === "nonsense") return send({ id, result: { what: "ever" } });
    return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "test", version: "1" } } });
  }
  if (method === "tools/list") {
    if (mode === "flood") setTimeout(flood, 50);
    return send({ id, result: { tools } });
  }
  if (method === "tools/call") {
    const { name, arguments: args = {}, _meta } = params;
    if (name === "echo") return text(id, args.text);
    if (name === "env") return text(id, process.env[args.name] ?? "(not set)");
    if (name === "wait") {
      const steps = Math.ceil((args.ms ?? 1000) / 500);
      for (let n = 1; n < steps; n++) setTimeout(() => send({ method: "notifications/progress", params: { progressToken: _meta?.progressToken, progress: n } }), n * 500);
      return setTimeout(() => text(id, "done"), args.ms ?? 1000);
    }
    if (name === "crash") process.exit(3);
    if (name === "big") return text(id, "x".repeat(11 * 1024 * 1024));
    return send({ id, error: { code: -32602, message: `There is no tool ${name}` } });
  }
  if (id !== undefined && method) send({ id, error: { code: -32601, message: "Method not found" } });
});
