import { describe, expect, it } from "vitest";
import { readPaste, words } from "../features/settings/toolPaste";

const one = (text: string) => {
  const pasted = readPaste(text);
  expect(pasted?.servers).toHaveLength(1);
  return { ...pasted!.servers[0], says: pasted!.says };
};

describe("adding a tool from what its page says", () => {
  it("reads commands and names them after the package", () => {
    expect(one("npx -y @modelcontextprotocol/server-postgres postgresql://localhost/shop")).toEqual({
      name: "postgres",
      entry: { command: "npx", args: ["-y", "@modelcontextprotocol/server-postgres", "postgresql://localhost/shop"] },
      says: "Runs a program on this computer and calls it “postgres”.",
    });
    expect(one("uvx weather-mcp --units metric").name).toBe("weather");
    expect(one("npx @playwright/mcp@latest").name).toBe("playwright");
    expect(one("npx -y @upstash/context7-mcp").name).toBe("context7");
    expect(one("docker run -i --rm -e GITHUB_PERSONAL_ACCESS_TOKEN ghcr.io/github/github-mcp-server").name).toBe("github");
    expect(one("uv run --with mcp server.py").name).toBe("uv");
    expect(one("node /home/ann/weather-server/build/index.js").name).toBe("weather");
    expect(one("$ GITHUB_TOKEN=abc github-mcp-server stdio")).toMatchObject({ name: "github", entry: { command: "github-mcp-server", args: ["stdio"], env: { GITHUB_TOKEN: "abc" } } });
  });

  it("reads what Claude Code and Codex are told to add", () => {
    expect(one("claude mcp add --transport http linear https://mcp.linear.app/mcp")).toMatchObject({ name: "linear", entry: { type: "http", url: "https://mcp.linear.app/mcp" } });
    expect(one('claude mcp add -t sse -H "X-Api-Key: abc123" asana https://mcp.asana.com/sse')).toMatchObject({ entry: { type: "sse", headers: { "X-Api-Key": "abc123" } } });
    const airtable = one("claude mcp add airtable --env AIRTABLE_API_KEY=YOUR_KEY -- npx -y airtable-mcp-server");
    expect(airtable).toMatchObject({ name: "airtable", entry: { command: "npx", args: ["-y", "airtable-mcp-server"], env: { AIRTABLE_API_KEY: "YOUR_KEY" } } });
    expect(airtable.says).toBe("Runs a program on this computer and calls it “airtable”. Put your own value in place of YOUR_KEY first.");
    expect(one(`claude mcp add-json weather '{"type":"stdio","command":"uvx","args":["weather"]}'`)).toMatchObject({ name: "weather", entry: { command: "uvx" } });
    expect(one("codex mcp add context7 -- npx -y @upstash/context7-mcp")).toMatchObject({ name: "context7", entry: { command: "npx" } });
  });

  it("reads addresses", () => {
    expect(one("https://mcp.linear.app/sse")).toEqual({
      name: "linear",
      entry: { type: "sse", url: "https://mcp.linear.app/sse" },
      says: "Connects to mcp.linear.app and calls it “linear”.",
    });
    expect(one("https://api.githubcopilot.com/mcp/").name).toBe("githubcopilot");
  });

  it("reads the JSON of every program, also only the part inside the braces", () => {
    expect(readPaste('{"mcpServers":{"playwright":{"command":"npx","args":["@playwright/mcp@latest"]},"figma":{"serverUrl":"https://mcp.figma.com/mcp"}}}')).toEqual({
      servers: [
        { name: "playwright", entry: { command: "npx", args: ["@playwright/mcp@latest"] } },
        { name: "figma", entry: { url: "https://mcp.figma.com/mcp" } },
      ],
      says: "Adds “playwright” and “figma”.",
    });
    expect(one('"github": { "command": "docker", "args": ["run", "-i", "ghcr.io/github/github-mcp-server"] }').name).toBe("github");
    expect(one('{"servers": {"fetch": {"type": "stdio", "command": "uvx", "args": ["mcp-server-fetch"]}}}').name).toBe("fetch");
    expect(one('{"mcp": {"servers": {"fetch": {"command": "uvx", "args": ["mcp-server-fetch"]}}}}').name).toBe("fetch");
    expect(one('{"command":"npx","args":["-y","@playwright/mcp@latest"]}').name).toBe("playwright");
  });

  it("takes nothing it cannot start", () => {
    expect(readPaste("")).toBeNull();
    expect(readPaste('npx "unclosed')).toBeNull();
    expect(readPaste('{"theme": "dark"}')).toBeNull();
    expect(readPaste("ftp://files.example.com")).toBeNull();
    expect(one('"/Applications/Some Server/bin/server" --stdio').entry).toEqual({ command: "/Applications/Some Server/bin/server", args: ["--stdio"] });
  });

  it("splits words like a shell", () => {
    expect(words(`a "b c" 'd e' f\\ g "h \\"i\\"" \\\nj`)).toEqual(["a", "b c", "d e", "f g", 'h "i"', "j"]);
  });
});
