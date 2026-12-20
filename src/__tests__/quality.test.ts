import { describe, it, expect, vi } from "vitest";
import { aiService } from "../services/ai";
import {
  modelLines,
  readAnthropic,
  ProviderFailure,
  retryDelay,
  pause,
  parseRecord,
} from "../services/ai/agent/transport";
import {
  ToolCallAssembler,
  invalidToolFields,
} from "../services/ai/toolSchemas";
import {
  normalizeEndpoint,
  providerIssue,
  providerDraft,
  providerError,
} from "../services/ai/providerSetup";

const parse = (
  aiService as unknown as {
    parseOpenAIStream: (r: Response) => Promise<{ content: string }>;
  }
).parseOpenAIStream.bind(aiService);
const fragmented = (text: string) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const b of new TextEncoder().encode(text))
          controller.enqueue(new Uint8Array([b]));
        controller.close();
      },
    }),
  );
const data = (obj: unknown) => "data:" + JSON.stringify(obj) + "\r\n";
const tool = data({
  choices: [
    {
      delta: {
        tool_calls: [
          {
            index: 0,
            function: {
              name: "execute_command",
              arguments: '{"command":"pwd"}',
            },
          },
        ],
      },
    },
  ],
});

describe("Provider stream integrity", () => {
  it("decodes every UTF-8 split and a final unterminated SSE line", async () => {
    const result = await parse(
      fragmented(
        data({ choices: [{ delta: { content: "大🌷" } }] }) + "data:[DONE]",
      ),
    );
    expect(result.content).toBe("大🌷");
  });
  it("never dispatches a tool from an interrupted stream", async () => {
    await expect(parse(fragmented(tool))).rejects.toThrow(/interrupted/);
  });
  it.each(["length", "content_filter", "error"])(
    "rejects a %s finish even when a complete tool arrived",
    async (finish_reason) => {
      await expect(
        parse(
          fragmented(
            tool + data({ choices: [{ finish_reason }] }) + "data:[DONE]",
          ),
        ),
      ).rejects.toThrow(/interrupted/);
    },
  );
  it("requires the Anthropic stop event and rejects token-limited tool text", async () => {
    const delta = data({ type: "content_block_delta", delta: { text: "Hi" } });
    await expect(readAnthropic(fragmented(delta), () => {})).rejects.toThrow(
      /interrupted/,
    );
    await expect(
      readAnthropic(
        fragmented(
          delta +
            data({ delta: { stop_reason: "max_tokens" } }) +
            data({ type: "message_stop" }),
        ),
        () => {},
      ),
    ).rejects.toThrow(/interrupted/);
    expect(
      await readAnthropic(
        fragmented(delta + data({ type: "message_stop" })),
        () => {},
      ),
    ).toBe("Hi");
  });
  it("cancels the reader after an idle deadline", async () => {
    const cancel = vi.fn();
    const lines = modelLines(new Response(new ReadableStream({ cancel })), 10);
    await expect(lines.next()).rejects.toThrow(/stopped sending/);
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("rejects malformed JSON and incomplete tool arguments", () => {
    expect(() => parseRecord('{"id":')).toThrow(/Malformed/);
    const calls = new ToolCallAssembler();
    calls.push({
      function: { name: "write_file", arguments: '{"content":"xyz' },
    });
    expect(() => calls.complete()).toThrow();
  });
  it("rejects parallel or undeclared calls", () => {
    const calls = new ToolCallAssembler();
    calls.push({ function: { name: "unknown", arguments: "{}" } });
    expect(() => calls.complete()).toThrow(/Unknown/);
    calls.push({
      index: 1,
      function: { name: "execute_command", arguments: "{}" },
    });
    expect(() => calls.complete()).toThrow(/one tool/);
  });
  it("validates model argument types against the native declarations", () => {
    expect(invalidToolFields({ tool: "execute_command", command: {} })).toEqual(
      ["command"],
    );
    expect(invalidToolFields({ tool: "read_terminal", lines: 0.3 })).toEqual([
      "lines",
    ]);
    expect(invalidToolFields({ tool: "read_terminal", lines: 3 })).toEqual([]);
  });
  it("respects retry-after and caps the retry count", async () => {
    const e = await ProviderFailure.from(
      new Response("Busy", { status: 429, headers: { "retry-after": "2" } }),
    );
    expect(retryDelay(e, 1, 0)).toBe(2000);
    expect(retryDelay(e, 3)).toBeNull();
    expect(retryDelay(new ProviderFailure("bad", 401), 1)).toBeNull();
    expect(retryDelay(new ProviderFailure("later", 503, 60000), 1)).toBeNull();
  });
  it("cancels an in-flight retry immediately", async () => {
    const controller = new AbortController();
    const pending = pause(20_000, controller.signal);
    controller.abort(new Error("Stopped"));
    await expect(pending).rejects.toThrow("Stopped");
  });
});
describe("Provider setup", () => {
  it("accepts pasted inference endpoints without doubling API paths", () => {
    expect(
      normalizeEndpoint(
        "openai-compat",
        " localhost:1000/v1/chat/completions/ ",
      ),
    ).toBe("http://localhost:1000/v1");
    expect(
      normalizeEndpoint("anthropic-compat", "example.org/v1/messages"),
    ).toBe("https://example.org");
    expect(normalizeEndpoint("lmstudio", "127.0.0.1:1234/api/v1/models")).toBe(
      "http://127.0.0.1:1234",
    );
    expect(normalizeEndpoint("ollama", "localhost:11434/api/chat")).toBe(
      "http://localhost:11434",
    );
  });
  it("keeps credentials isolated when changing provider", () => {
    const next = providerDraft(
      {
        ...aiService.getConfig(),
        provider: "openai",
        apiKey: "a",
        baseUrl: "http://old",
      },
      "anthropic",
      {},
    );
    expect(next.apiKey).toBeUndefined();
    expect(next.baseUrl).toBeUndefined();
    expect(providerIssue(next)).toMatch(/API key/);
  });
  it("rejects embedded secrets and invalid protocols", () => {
    for (const baseUrl of [
      "https://foo:pass@example.com",
      "file:///tmp/test",
      "https://a.test/?key=q",
    ]) {
      expect(
        providerIssue({
          ...aiService.getConfig(),
          provider: "openai-compat",
          baseUrl,
        }),
      ).toMatch(/HTTP/);
    }
    expect(providerError(new Error("Bad key abc123"), "abc123")).not.toContain(
      "abc123",
    );
  });
});

import { remoteAddress } from "../services/remoteAddress";
describe("Remote server addresses", () => {
  it("accepts a LAN host, secure URL or WebSocket endpoint", () => {
    expect(remoteAddress("192.168.0.7:3888")).toBe("http://192.168.0.7:3888");
    expect(remoteAddress("https://tron.example.com/")).toBe(
      "https://tron.example.com",
    );
    expect(remoteAddress("wss://tron.example.com/ws")).toBe(
      "https://tron.example.com",
    );
  });
  it("does not silently strip credentials or connect to a different path", () => {
    for (const input of [
      "https://",
      "ftp://host",
      "http://user:pw@host",
      "http://host/projects",
      "http://host/?token=test",
    ])
      expect(remoteAddress(input)).toBe("");
  });
});
