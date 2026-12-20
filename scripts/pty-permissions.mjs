// macOS prebuilds in node-pty 1.1.0 may unpack without the execute bit.
// The native module needs this helper to start a shell in both web and Electron.
import { chmodSync, existsSync, statSync } from "node:fs";

if (process.platform === "darwin") {
  const helper = new URL(
    `../node_modules/node-pty/prebuilds/darwin-${process.arch}/spawn-helper`,
    import.meta.url,
  );
  if (existsSync(helper)) chmodSync(helper, statSync(helper).mode | 0o111);
}
