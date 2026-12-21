import { useQuery } from "@tanstack/react-query";
import { IPC } from "../constants/ipc";

interface Keychain {
  /** Keys and passwords are encrypted. Otherwise only the rights of the file protect them. */
  seals: boolean;
  /** Some were saved but do not open. */
  locked: boolean;
}

/** How the computer that runs Tron keeps keys and passwords. Undefined until it has said so. */
export const useKeychain = () =>
  useQuery({
    queryKey: ["keychain"],
    queryFn: () => window.electron.ipcRenderer.invoke(IPC.STORAGE_KEYCHAIN) as Promise<Keychain>,
    staleTime: Infinity,
    retry: false,
  }).data;

export const NO_KEYCHAIN = "Tron has no keychain here, so it is kept in a file that only you can read.";
