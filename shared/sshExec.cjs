// Runs a command through an SSH connection, where nobody sees it.
// Used by the Electron main process and by the web host.

/** `input` is what the command reads. Without an exit code it was killed or the connection broke, which is no success. */
function execOver(client, command, timeout = 30_000, input) {
  return new Promise((resolve, reject) => {
    const said = { stdout: "", stderr: "" };
    let channel;
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      channel?.destroy();
      reject(Object.assign(new Error("SSH exec timed out"), said));
    }, timeout);
    const fail = (error) => {
      clearTimeout(timer);
      reject(error);
    };
    try {
      client.exec(command, (error, opened) => {
        if (error) return fail(error);
        if (late) return opened.destroy();
        channel = opened;
        // A letter can arrive in two halves.
        channel.setEncoding("utf-8").on("data", (text) => (said.stdout += text));
        channel.stderr.setEncoding("utf-8").on("data", (text) => (said.stderr += text));
        channel.on("error", () => {});
        channel.on("close", (code) => {
          clearTimeout(timer);
          resolve({ ...said, exitCode: code ?? 255 });
        });
        if (input !== undefined) channel.end(input);
      });
    } catch (error) {
      fail(error);
    }
  });
}

module.exports = { execOver };
