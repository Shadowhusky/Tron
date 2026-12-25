import http from "node:http";
import type { AddressInfo } from "node:net";

export interface Answer {
  /** What the model thinks before it says something, sent bit by bit. */
  think?: string;
  say?: string;
  /** The server does not take the request. */
  refuse?: string;
}

type Said = string | Answer | undefined;

/** So much of a thought comes at once, and so often. */
const [LETTERS, PAUSE] = [12, 25];

/**
 * A server on this computer that speaks the OpenAI language. `answer` is given what was asked
 * and returns the words, or nothing to leave the request open until the app gives up.
 */
export async function startModel(models: string[], answer: (asked: string, headers: http.IncomingHttpHeaders) => Said | Promise<Said> = () => "OK", port = 0) {
  const server = http.createServer((request, response) => {
    let asked = "";
    request.on("data", (part) => { asked += part; });
    request.on("end", async () => {
      if (request.url?.endsWith("/models")) {
        response.setHeader("content-type", "application/json");
        return response.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
      }
      const given = await answer(asked, request.headers);
      if (given === undefined) return;
      const { think = "", say, refuse } = typeof given === "string" ? { say: given } : given;
      if (refuse) {
        response.writeHead(400, { "content-type": "application/json" });
        return response.end(JSON.stringify({ error: { message: refuse } }));
      }
      response.setHeader("content-type", "text/event-stream");
      const send = (choice: object) => response.write(`data: ${JSON.stringify({ choices: [choice] })}\n\n`);
      for (let at = 0; at < think.length && !response.destroyed; at += LETTERS) {
        send({ delta: { reasoning_content: think.slice(at, at + LETTERS) } });
        await new Promise((r) => setTimeout(r, PAUSE));
      }
      send({ delta: { content: say }, finish_reason: "stop" });
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((ready) => server.listen(port, "127.0.0.1", ready));
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => { server.closeAllConnections(); server.close(); },
  };
}

/** Requests of the agent carry its tools, so they are longer than the ones that name a session. */
export const isAgentRequest = (asked: string) => asked.length > 2500;
