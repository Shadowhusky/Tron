// A shell at the other end of an SSH connection that goes on when the connection is gone. The keeper there is a small
// Python program, see keeper.py. Everything to and from it is a frame: a letter, the length, and that many bytes.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { forAnyShell } = require("./shellIntegration.cjs");
const { TERMINAL } = require("./startShell.cjs");

const KEEPER = fs.readFileSync(path.join(__dirname, "keeper.py"), "utf8");
/** What a startup file prints comes before this. */
const BEGIN = Buffer.from("\0TRON-KEEPS\0");
const PATIENCE_MS = 8_000;
/** What was printed before is drawn in one piece, when it comes soon enough. */
const REPLAY_MS = 2_000;
const HOURS = 24;
const HEAD = 5;

/** Reads as many bytes as its first word says, unpacks and runs them. */
const LOADER = `import os,sys,zlib;r=lambda n:b"" if n<1 else(lambda d:d+r(n-len(d))if d else os._exit(9))(os.read(0,n));exec(compile(zlib.decompress(r(int(sys.argv[1]))),"tron","exec"))`;
/** Without its developer tools a Mac has a python3 that only opens a window to install them. Red Hat hides its own. */
const START = [
  "for p in python3 /usr/libexec/platform-python /opt/homebrew/bin/python3 /usr/local/bin/python3",
  `do [ "$p$(uname)" = python3Darwin ] && { xcode-select -p || continue; } >/dev/null 2>&1`,
  `command -v "$p" >/dev/null 2>&1 && exec "$p" -ISc "$0" "$1" "$2"`,
  "done",
].join("; ");

function frame(kind, body) {
  const data = Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
  const head = Buffer.alloc(HEAD);
  head.write(kind, "latin1");
  head.writeUInt32BE(data.length, 1);
  return Buffer.concat([head, data]);
}

/** Calls `hear(kind, body)` for every frame that is complete. */
function reader(hear) {
  let rest = Buffer.alloc(0);
  let begun = false;
  return (data) => {
    rest = rest.length ? Buffer.concat([rest, data]) : data;
    if (!begun) {
      const at = rest.indexOf(BEGIN);
      if (at < 0) return;
      begun = true;
      rest = rest.subarray(at + BEGIN.length);
    }
    while (rest.length >= HEAD) {
      const end = HEAD + rest.readUInt32BE(1);
      if (rest.length < end) return;
      const kind = String.fromCharCode(rest[0]);
      const body = rest.subarray(HEAD, end);
      rest = rest.subarray(end);
      hear(kind, kind === "o" || kind === "s" ? body : JSON.parse(body.toString()));
    }
  };
}

/**
 * `pid` is the number of the shell there, and `tells` whether it prints Tron's marks around its commands.
 *
 * Opens the shell that goes by the name `id` there, or starts it, in the folder `cwd`. `seen` is how many bytes of its output are known here.
 * Settles with null where no shell can be kept, for example without Python. Otherwise with the shell: `isNew`, and
 * `goesOn` when it continues right behind `seen`. Without that its last output comes, from the byte `from` on, for a
 * terminal of `cols` and `rows`, and before it what still holds there.
 */
function openKept(client, { id, seen = null, cwd = null, cols, rows }, patience = PATIENCE_MS) {
  // It becomes the name of a file there.
  if (!/^[\w-]{1,64}$/.test(id)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const wanted = JSON.stringify({ id, at: seen, cwd, cols, rows, hours: HOURS, env: { TERM: "xterm-256color", ...TERMINAL }, shells: forAnyShell() });
    const program = zlib.deflateSync(`import json\nWANTED = json.loads(${JSON.stringify(wanted)})\n${KEEPER}`);
    const command = `sh -c '${START}' '${LOADER}' ${program.length} "tron keeps ${id}"`;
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
      }));
      channel.on("error", () => {}).on("close", () => (shell ? tell("end", code) : fail()));
      channel.stderr.resume();
      channel.write(program);
    };
    client.once("close", fail);
    try {
      client.exec(command, open);
    } catch {
      fail();
    }
  });
}

module.exports = { openKept };
