import fs from "fs";
import os from "os";
import path from "path";
import secrets from "../shared/secrets.cjs";
import stores from "../shared/stores.cjs";
import { askApp, inApp } from "./desktop.js";

export const dataDir = path.join(os.homedir(), ".tron");
try {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.chmodSync(dataDir, 0o700);
} catch {
  // Somebody else's folder, for example a volume in a container.
}

const unwrap = async (wrapped: string) => Buffer.from(await askApp<string>("unwrap", wrapped), "base64");

async function openKeychain() {
  const own = inApp ? await askApp<{ wrapped: string; key: string } | null>("keychain").catch(() => null) : null;
  return new secrets.Vault(own && { wrapped: own.wrapped, key: Buffer.from(own.key, "base64") }, unwrap);
}

let opening: Promise<secrets.Vault> | undefined;
/** The keychain of the app that started this server. A server on its own has none. */
const keychain = () => (opening ??= openKeychain());

/** How keys are kept on this computer, and whether some are there that did not open. */
export async function keychainState() {
  const { seals, locked } = await keychain();
  return { seals, locked };
}

/** Files that had to be set aside since the start. */
export const brokenFiles: string[] = [];

/** Without the message of the error, which can quote what is in the file. */
export const onBroken = (kept: string, error: unknown) => {
  brokenFiles.push(kept);
  console.error(`[Tron Web] Set aside ${path.basename(kept)} (${(error as NodeJS.ErrnoException).code ?? "not JSON"})`);
};
const options = {
  keychain,
  onBroken,
  onError: (error: unknown) => console.error("[Tron Web] A file could not be saved:", (error as Error).message),
};

export const keptFile = <T>(...names: string[]) => new stores.KeptFile<T>(path.join(dataDir, ...names), options);
export const sessionsFile = (...names: string[]) => new stores.SessionsFile(path.join(dataDir, ...names), options);
