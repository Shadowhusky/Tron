// A shell at the other end of an SSH connection that goes on when the connection is gone. The keeper there is a small
// Python program, see keeper.py.
const fs = require("node:fs");
const path = require("node:path");
const { forAnyShell } = require("./shellIntegration.cjs");
const { TOKEN } = require("./resumeReports.cjs");
const { frame, reader, startProgram } = require("./sshProgram.cjs");
const { TERMINAL } = require("./startShell.cjs");

const KEEPER = fs.readFileSync(path.join(__dirname, "keeper.py"), "utf8");
const PATIENCE_MS = 8_000;
/** What was printed before is drawn in one piece, when it comes soon enough. */
const REPLAY_MS = 2_000;
const HOURS = 24;

/**
 * `pid` is the number of the shell there, and `tells` whether it prints Tron's marks around its commands.
 *
 * Opens the shell that goes by the name `id` there, or starts it, in the folder `cwd`. `seen` is how many bytes of its output are known here.
 * With its `token` the programs in it can say how they come back, see farAgents.cjs.
 * Settles with null where no shell can be kept, for example without Python. Otherwise with the shell: `isNew`, and
 * `goesOn` when it continues right behind `seen`. Without that its last output comes, from the byte `from` on, for a
 * terminal of `cols` and `rows`, and before it what still holds there.
 */
function openKept(client, { id, seen = null, cwd = null, token, cols, rows }, patience = PATIENCE_MS) {
  // It becomes the name of a file there.
  if (!/^[\w-]{1,64}$/.test(id)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const wanted = JSON.stringify({ id, at: seen, cwd, cols, rows, hours: HOURS, env: { TERM: "xterm-256color", ...TERMINAL, ...(token && { [TOKEN]: token }) }, shells: forAnyShell() });
    const program = `import json\nWANTED = json.loads(${JSON.stringify(wanted)})\n${KEEPER}`;
    let channel = null;
    let shell = null;
    /** What comes before anybody listens. */
    const early = [];
    let tell = (...what) => void early.push(what);
    const fail = () => {
      clearTimeout(late);
      client.off("close", fail);
      if (!shell) channel?.destroy();
      resolve(null);
    };
    const late = setTimeout(fail, patience);
    const open = (error, opened) => {
      if (error) return fail();
      channel = opened;
      let isNew = false;
      let missing = 0;
      let code = null;
      const send = (kind, body) => channel.writable && channel.write(frame(kind, body));
      channel.on("data", reader((kind, body) => {
        if (kind === "n") isNew = body.new;
        else if (kind === "s") tell("state", body);
        else if (kind === "o") {
          tell("bytes", body);
          if (shell && (missing -= body.length) <= 0) resolve(shell);
        }
        else if (kind === "x") code = body.code;
        else if (kind === "h") {
          clearTimeout(late);
          client.off("close", fail);
          shell = {
            pid: body.pid,
            tells: body.tells,
            isNew,
            goesOn: body.goesOn && !isNew,
            from: body.from,
            cols: body.cols,
            rows: body.rows,
            /** `hear("bytes", output)`, "state" for what is no part of it, and `hear("end", code)`, null when the shell goes on without us. */
            listen(hear) {
              tell = hear;
              for (const what of early.splice(0)) hear(...what);
            },
            write: (text) => send("d", text),
            resize: (cols, rows) => send("r", { cols, rows }),
            pause: () => channel.pause(),
            resume: () => channel.resume(),
            /** The shell ends too. Without that it goes on. */
            end: () => send("k", null),
          };
          missing = shell.isNew || shell.goesOn ? 0 : body.to - body.from;
          if (missing) setTimeout(resolve, REPLAY_MS, shell);
          else resolve(shell);
        }
      }, "os"));
      channel.on("error", () => {}).on("close", () => (shell ? tell("end", code) : fail()));
      channel.stderr.resume();
    };
    client.once("close", fail);
    try {
      startProgram(client, program, `tron keeps ${id}`, open);
    } catch {
      fail();
    }
  });
}

module.exports = { openKept };
