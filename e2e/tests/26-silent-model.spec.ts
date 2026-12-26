import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect } from "../fixtures/app";
import { submit } from "../helpers/agent";
import { answers } from "../helpers/answers";
import { isAgentRequest } from "../helpers/model";
import { useServer } from "../helpers/settings";

const REPLY = JSON.stringify({ tool: "final_answer", content: "Here it is." });
const record = (content: string, finish?: string) => `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish ?? null }] })}\n\n`;

/** A model on this computer that is quiet for a while before it answers, or whose first answer breaks off. */
async function startModel(behave: "quiet" | "broken" | "well") {
  let asked = 0;
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      if (request.url?.endsWith("/models")) {
        response.setHeader("content-type", "application/json");
        return response.end(JSON.stringify({ data: [{ id: "slowpoke" }] }));
      }
      response.setHeader("content-type", "text/event-stream");
      if (!isAgentRequest(body)) return response.end(record("Silence", "stop") + "data: [DONE]\n\n");
      asked++;
      const answer = () => response.end(record(REPLY, "stop") + "data: [DONE]\n\n");
      if (behave === "quiet") return void setTimeout(answer, 20_000);
      if (behave === "well" || asked > 1) return answer();
      response.write(record(REPLY.slice(0, 18)));
      setTimeout(() => request.socket.destroy(), 500);
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked: () => asked,
    stop: () => { server.closeAllConnections(); server.close(); },
  };
}

test("a model that is quiet for a while is waited for, and the conversation says so", async ({ page }) => {
  const model = await startModel("quiet");
  try {
    await useServer(page, model.address, "slowpoke");
    const conversation = await submit(page, "what is in this folder");
    await expect(conversation).toContainText("Waiting for slowpoke to start", { timeout: 20_000 });
    await expect(conversation).toContainText("Here it is.", { timeout: 20_000 });
    await expect(conversation).not.toContainText("Waiting for slowpoke");
    expect(model.asked()).toBe(1);
  } finally {
    model.stop();
  }
});

test("a connection that breaks in the middle of an answer is said and asked again", async ({ page }) => {
  const model = await startModel("broken");
  try {
    await useServer(page, model.address, "slowpoke");
    const conversation = await submit(page, "what is in this folder");
    await expect(conversation).toContainText("Here it is.", { timeout: 20_000 });
    await expect(conversation).toContainText("The connection broke, asking again");
    expect(model.asked()).toBe(2);
  } finally {
    model.stop();
  }
});

test("a question goes on without what cannot be read of the terminal", async ({ electronApp, page }) => {
  const model = await startModel("well");
  try {
    await useServer(page, model.address, "slowpoke");
    await answers(electronApp, "terminal.getHistory", "fail");
    await answers(electronApp, "project.files", "never come");
    await expect(await submit(page, "what is in this folder")).toContainText("Here it is.", { timeout: 20_000 });
  } finally {
    model.stop();
  }
});
