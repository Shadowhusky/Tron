// Runs a small Python program at the other end of an SSH connection, from memory: nothing of it is written to a disk there.
// Everything to and from it is a frame: a letter, the length, and that many bytes.
const zlib = require("node:zlib");

/** What a startup file prints comes before this. */
const BEGIN = Buffer.from("\0TRON-KEEPS\0");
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

/** Calls `hear(kind, body)` for every frame that is complete. The bodies of `raw` kinds are bytes. */
function reader(hear, raw) {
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
      hear(kind, raw.includes(kind) ? body : JSON.parse(body.toString()));
    }
  };
}

/** `open(error, channel)` hears once it has begun, or that nothing can be run there. `name` is what its process is called. */
function startProgram(client, source, name, open) {
  const program = zlib.deflateSync(source);
  client.exec(`sh -c '${START}' '${LOADER}' ${program.length} "${name}"`, (error, channel) => {
    if (!error) channel.write(program);
    open(error, channel);
  });
}

module.exports = { frame, reader, startProgram };
