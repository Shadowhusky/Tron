// A small server with tools (MCP) over HTTP, with a sign-in in the browser when it is started with --sign-in.
import { randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { DemoInMemoryAuthProvider } from "@modelcontextprotocol/sdk/examples/server/demoInMemoryOAuthProvider.js";

const [port, ...flags] = process.argv.slice(2);
const base = `http://127.0.0.1:${port}`;
const app = express();
const sessions = new Map();
let pass = (_request, _response, next) => next();
if (flags.includes("--sign-in")) {
  const provider = new DemoInMemoryAuthProvider();
  app.use(mcpAuthRouter({ provider, issuerUrl: new URL(base), resourceServerUrl: new URL(`${base}/mcp`), scopesSupported: ["mcp:tools"] }));
  pass = requireBearerAuth({ verifier: provider, resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL(`${base}/mcp`)) });
}
if (flags.includes("--key")) pass = (request, response, next) => (request.headers["x-api-key"] === "k3y-for-tests-1" ? next() : response.status(401).end());

app.post("/mcp", express.json(), pass, async (request, response) => {
  const asked = request.headers["mcp-session-id"];
  let transport = sessions.get(asked);
  if (!transport) {
    if (asked) return response.status(404).json({ jsonrpc: "2.0", error: { code: -32001, message: "Session not found" }, id: null });
    transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, onsessioninitialized: (id) => sessions.set(id, transport) });
    const server = new McpServer({ name: "test-address", version: "1" });
    server.registerTool("echo", { description: "Says back what it gets.", inputSchema: { text: z.string() } }, ({ text }) => ({ content: [{ type: "text", text }] }));
    await server.connect(transport);
  }
  await transport.handleRequest(request, response, request.body);
});
app.get("/mcp", pass, (_request, response) => response.status(405).end());
app.post("/forget", (_request, response) => {
  sessions.clear();
  response.end();
});
app.listen(Number(port), "127.0.0.1", () => console.log("ready"));
