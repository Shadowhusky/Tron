import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A server on this computer that speaks the OpenAI language. `answer` is given what was asked
 * and returns the words, or nothing to leave the request open until the app gives up.
 */
export async function startModel(models: string[], answer: (asked: string) => string | undefined = () => "OK") {
  const server = http.createServer((request, response) => {
    let asked = "";
    request.on("data", (part) => { asked += part; });
    request.on("end", () => {
      if (request.url?.endsWith("/models")) {
        response.setHeader("content-type", "application/json");
        return response.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
      }
      const content = answer(asked);
      if (content === undefined) return;
      response.setHeader("content-type", "text/event-stream");
      response.end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => { server.closeAllConnections(); server.close(); },
  };
}

/** Requests of the agent carry its tools, so they are longer than the ones that name a session. */
export const isAgentRequest = (asked: string) => asked.length > 2500;
