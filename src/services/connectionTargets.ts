export type Destination = {
  name: string;
  host: string;
  port?: number;
  username?: string;
  privateKeyPath?: string;
  online?: boolean;
  dns?: string;
};
export function sshTarget(raw: string) {
  let value = raw.trim();
  // Accept a direct address, an SSH URI or a simple copied ssh invocation.
  // Deliberately never evaluate shell syntax or arbitrary command options.
  const command = /^ssh\s+(?:-p\s+(\d+)\s+)?([^\s]+)(?:\s+-p\s+(\d+))?$/.exec(
    value,
  );
  if (command) value = command[2];
  value = value.replace(/^ssh:\/\//i, "").replace(/\/$/, "");
  const target = /^(?:([\w.@-]+)@)?(\[[\da-f:.]+\]|[\w.-]+)(?::(\d+))?$/i.exec(
    value,
  );
  if (!target) return null;
  const [, username, address, rawPort] = target;
  const port = Number(rawPort || command?.[1] || command?.[3] || 22);
  if (
    address.startsWith("-") ||
    port < 1 ||
    port > 65535 ||
    !Number.isInteger(port)
  )
    return null;
  return { host: address.replace(/^\[|\]$/g, ""), port, username };
}
export function tronTarget(host: string) {
  const address = host.includes(":") ? "[" + host + "]" : host;
  return location.protocol === "https:"
    ? "https://" + address
    : "http://" + address + ":3888";
}
