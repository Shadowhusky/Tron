import os from "node:os";
import { createRequire } from "node:module";
import mcp from "../../shared/mcp.cjs";
import { keptFile } from "../storage.js";

const { version } = createRequire(import.meta.url)("../../package.json");
let tools: InstanceType<typeof mcp.Tools> | undefined;

export function handleMcp(channel: string, data: unknown, changed: () => void) {
  tools ??= new mcp.Tools({ home: os.homedir(), version, kept: keptFile("mcp.json"), keys: keptFile("mcp-keys.json"), known: keptFile("mcp-tools.json"), changed });
  return tools.handle(channel, data);
}

export const stopTools = () => tools?.stopAll();
