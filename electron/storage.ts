import { app, BrowserWindow, safeStorage } from "electron";
import { randomBytes } from "crypto";
import path from "path";
import files from "../shared/files.cjs";
import secrets from "../shared/secrets.cjs";
import stores from "../shared/stores.cjs";
import { noteTrouble } from "./trouble";

/** Some keychains never answer. Tron has to start without them. */
const PATIENCE = 30_000;

const unwrap = async (wrapped: string) =>
  Buffer.from((await safeStorage.decryptStringAsync(Buffer.from(wrapped, "base64"))).result, "base64");

let own: { key: Buffer; wrapped: string } | null = null;

async function openKeychain() {
  await app.whenReady();
  try {
    // Without a password store Chromium falls back to a key that everybody knows.
    const open = process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text";
    if (!open && (await safeStorage.isAsyncEncryptionAvailable())) {
      const key = randomBytes(32);
      const wrapped = (await safeStorage.encryptStringAsync(key.toString("base64"))).toString("base64");
      if (key.equals(await unwrap(wrapped))) return new secrets.Vault((own = { key, wrapped }), unwrap);
    }
  } catch (error) {
    noteTrouble("The keychain did not open", error);
  }
  return new secrets.Vault(null, unwrap);
}

let opening: Promise<secrets.Vault> | undefined;

/** Asked for the first time when there is a key or a password to keep. */
export function keychain() {
  opening ??= Promise.race([
    openKeychain(),
    new Promise<secrets.Vault>((resolve) => {
      const silent = () => Promise.reject(new Error("The keychain did not answer"));
      setTimeout(() => resolve(new secrets.Vault(null, silent)), PATIENCE).unref();
    }),
  ]);
  return opening;
}

/** How keys are kept on this computer, and whether some are there that did not open. */
export async function keychainState() {
  const { seals, locked } = await keychain();
  return { seals, locked };
}

/** For the web server, which has no keychain of its own. */
export const lendKeychain = {
  keychain: async () => ((await keychain()).seals && own ? { wrapped: own.wrapped, key: own.key.toString("base64") } : null),
  unwrap: async (wrapped: string) => (await unwrap(wrapped)).toString("base64"),
};

/** Files that had to be set aside since the start. */
export const brokenFiles: string[] = [];

const options = {
  keychain,
  // Not its message, which can quote what is in the file.
  onBroken: (kept: string, error: unknown) => {
    brokenFiles.push(kept);
    noteTrouble(`Set aside ${path.basename(kept)} (${(error as NodeJS.ErrnoException).code ?? "not JSON"})`);
  },
  onError: (error: unknown) => noteTrouble("A file could not be saved", error),
};

files.onTrouble((why) => BrowserWindow.getAllWindows().forEach((win) => win.webContents.send("storage.trouble", why)));

export const keptFile = <T>(file: string) => new stores.KeptFile<T>(file, options);
export const sessionsFile = (file: string) => new stores.SessionsFile(file, options);
