// Questions between the app and the web server it starts, asked by either side.

/** `channel` is the child in the app and `process` in the server. `answers` holds a function for each question. */
function connect(channel, answers) {
  const open = new Map();
  let asked = 0;

  const send = (message, failed) => {
    try {
      channel.send(message, (error) => error && failed(error));
    } catch (error) {
      failed(error);
    }
  };

  channel.on("message", async (message) => {
    if (message?.type === "answer") {
      const { resolve, reject } = open.get(message.id) ?? {};
      open.delete(message.id);
      if (message.error === undefined) resolve?.(message.data);
      else reject?.(new Error(message.error));
    } else if (message?.type === "ask") {
      const answer = { type: "answer", id: message.id };
      try {
        answer.data = await answers[message.what](message.data);
      } catch (error) {
        answer.error = String(error?.message ?? error);
      }
      send(answer, () => {});
    }
  });

  channel.on("disconnect", () => {
    for (const { reject } of open.values()) reject(new Error("The other side has gone"));
    open.clear();
  });

  return (what, data) =>
    new Promise((resolve, reject) => {
      const id = ++asked;
      open.set(id, { resolve, reject });
      send({ type: "ask", id, what, data }, (error) => {
        open.delete(id);
        reject(error);
      });
    });
}

module.exports = { connect };
