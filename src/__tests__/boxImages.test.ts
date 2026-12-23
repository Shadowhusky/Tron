import { afterEach, describe, expect, it, vi } from "vitest";
import { aiService, refusesPictures, seesByName } from "../services/ai";
import { isPicture, sizeToSend } from "../features/box/pictures";
import { meansText } from "../utils/droppedFiles";
import { longPaste } from "../features/box/pasted";
import { whoSees } from "../features/box/whoSees";
import { readRequest, recentImages } from "../features/agent/threadModel";
import type { AIConfig, AIModel, AgentStep } from "../types";

describe("whether a model takes pictures", () => {
  it("is known of models by name, and open where nobody can say", () => {
    const seen = (provider: string, ...models: string[]) => models.map((model) => seesByName(provider, model));
    expect(seen("deepseek", "deepseek-v4-flash", "deepseek-v4-pro")).toEqual([true, false]);
    expect(seen("kimi", "kimi-k2.5", "moonshot-v1-8k")).toEqual([true, false]);
    expect(seen("claude-code", "default")).toEqual([true]);
    expect(seen("codex-cli", "default")).toEqual([true]);
    expect(seen("openai-compat", "gpt-5.6-luna", "claude-opus-5-5", "my-own-model")).toEqual([true, true, undefined]);
  });

  describe("asks a server on somebody's own computer", () => {
    const cfg = (model: string): AIConfig => ({ provider: "lmstudio", model, baseUrl: "http://localhost:1234" });
    const serve = (models: object[] | null) => {
      vi.stubGlobal("window", {});
      vi.stubGlobal("fetch", async () => {
        if (!models) throw new TypeError("fetch failed");
        return new Response(JSON.stringify({ models }));
      });
    };
    afterEach(() => vi.unstubAllGlobals());

    it("and believes it, whatever the name says", async () => {
      serve([{ key: "qwen3.8-27b", capabilities: { vision: false } }, { key: "tiny", capabilities: { vision: true } }]);
      expect((await aiService.abilitiesOf(cfg("qwen3.8-27b"))).sees).toBe(false);
      expect((await aiService.abilitiesOf(cfg("tiny"))).sees).toBe(true);
    });

    it("and never takes a server that is off for a model that cannot see", async () => {
      serve(null);
      expect((await aiService.abilitiesOf(cfg("some-model"))).sees).toBeUndefined();
      expect((await aiService.abilitiesOf(cfg("qwen3.8-27b"))).sees).toBe(true);
    });
  });

  it.each([
    "HTTP 400 Failed to deserialize the JSON body into the target type: messages[1]: unknown variant `image_url`, expected `text`",
    "HTTP 400 Invalid content type. image_url is only supported by certain models.",
    "HTTP 500 image input is not supported - hint: if this is unexpected, you may need to provide the mmproj",
    "HTTP 400 this model is missing data required for image input",
    "HTTP 400 Model does not support images. Please use a model that does.",
    "HTTP 400 Vision add-on is not loaded, but images were provided for processing",
    "HTTP 404 No endpoints found that support image input",
    "HTTP 400 At most 0 image(s) may be provided in one request.",
    "HTTP 400 messages[1].content must be a string",
    "HTTP 400 This model is not multimodal and does not support vision",
  ])("is learned from a refusal: %s", (complaint) => expect(refusesPictures(complaint)).toBe(true));

  it.each([
    "HTTP 400 messages.0.content.1.image.source.base64: image exceeds 5 MB maximum: 6291456 bytes > 5242880 bytes",
    "HTTP 400 Could not process image",
    "HTTP 401 invalid x-api-key",
    "HTTP 400 The image format is not supported",
    "HTTP 429 rate limit reached",
  ])("is not doubted for another reason: %s", (complaint) => expect(refusesPictures(complaint)).toBe(false));
});

describe("another model that can see", () => {
  const model = (provider: string, name: string, capabilities?: string[]) => ({ provider, name, capabilities }) as AIModel;
  const all = [
    model("claude-code", "default", ["vision"]),
    model("openai", "gpt-5.6-luna"),
    model("lmstudio", "qwen3.8-27b", []),
    model("kimi", "kimi-k2.5"),
    model("kimi", "moonshot-v1-8k"),
    model("deepseek", "deepseek-v4-pro"),
    model("deepseek", "deepseek-v4-flash"),
  ];
  it("is one of the same provider if there is one, then the chosen or the starred one", () => {
    expect(whoSees(all, "deepseek")?.name).toBe("deepseek-v4-flash");
    expect(whoSees(all, "lmstudio", { kimi: { model: "kimi-k2.5" } })?.name).toBe("kimi-k2.5");
    expect(whoSees(all, "lmstudio", {}, ["kimi-k2.5"])?.name).toBe("kimi-k2.5");
    expect(whoSees(all, "lmstudio")?.name).toBe("gpt-5.6-luna");
  });
  it("is never another agent, or one that says it cannot", () => {
    expect(whoSees(all.filter(({ provider }) => /claude|lmstudio/.test(provider)), "lmstudio")).toBeUndefined();
  });
});

describe("what a paste means", () => {
  it("is the text, where a program copies a picture of it as well", () => {
    expect(meansText("Name\tTotal\nTea\t4", [{ name: "image.png" }])).toBe(true);
    expect(meansText("", [{ name: "image.png" }])).toBe(false);
  });
  it("is the file, when the text only names it", () => {
    expect(meansText("Screenshot 1.png", [{ name: "Screenshot 1.png" }])).toBe(false);
    expect(meansText("/Users/sam/a.png\r\n/Users/sam/b.png", [{ name: "a.png" }, { name: "b.png" }])).toBe(false);
    expect(meansText("https://example.com/cat.png", [{ name: "image.png" }])).toBe(false);
  });
  it("is something to send along when it is long", () => {
    expect(longPaste("npm run build")).toBeNull();
    expect(longPaste("line\n".repeat(212))).toMatchObject({ label: "Pasted text, 212 lines" });
    expect(longPaste("x".repeat(100_000))?.text).toMatch(/\[40,000 more characters left out\]$/);
  });
});

describe("a picture that is sent", () => {
  it("is no larger than models look at, and keeps its proportions", () => {
    expect(sizeToSend(5120, 2880)).toEqual({ width: 2048, height: 1152 });
    expect(sizeToSend(800, 600)).toEqual({ width: 800, height: 600 });
    expect(sizeToSend(20_000, 3)).toEqual({ width: 2048, height: 1 });
  });
  it("is told from other files, also without a type", () => {
    expect([{ type: "image/heic", name: "a" }, { type: "", name: "IMG_1.HEIC" }, { type: "", name: "notes.md" }, { type: "application/pdf", name: "a.pdf" }].map(isPicture)).toEqual([true, true, false, false]);
  });
});

describe("a request in the conversation", () => {
  const picture = { base64: "AAAA", mediaType: "image/png", name: "a.png" };
  const asked = (output: string, payload?: object): AgentStep => ({ step: "separator", output, payload });
  it("holds what came with it, also in the form of older versions", () => {
    expect(readRequest(asked("Fix it", { mode: "ask", images: [picture] }))).toEqual({ prompt: "Fix it", along: { mode: "ask", images: [picture], attachment: undefined } });
    expect(readRequest(asked(`Fix it\n---images---\n${JSON.stringify([picture])}`))).toMatchObject({ prompt: "Fix it", along: { images: [picture] } });
    expect(readRequest(asked("Fix it\n---images---\n[{\"base"))).toMatchObject({ prompt: "Fix it", along: { images: [] } });
  });
  it("still means the pictures of one of the last requests, and no older ones", () => {
    const old = [asked("What is this?", { images: [picture] }), { step: "done", output: "A button." }];
    expect(recentImages([...old, asked("Make it red"), asked("And larger")])).toEqual([picture]);
    expect(recentImages([...old, asked("a"), asked("b"), asked("c")])).toEqual([]);
  });
});
