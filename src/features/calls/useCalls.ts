import { useQuery, useQueryClient } from "@tanstack/react-query";
import { callsState, refuseCalls, wantCalls, type CallsState } from "../../services/calls";
import { keepsDevices } from "../../services/mode";
import { describeBrowser } from "../../services/signIn";
import { isElectronApp } from "../../utils/platform";
import { sayError } from "../../utils/sayError";

const KEY = ["calls"];

/** "this iPhone", "this tablet", "this browser": what a person calls the thing in front of them. */
export function thisDevice() {
  const { name, kind } = describeBrowser(navigator);
  if (/^i(Phone|Pad)$/.test(name)) return `this ${name}`;
  return kind === "phone" || kind === "tablet" ? `this ${kind}` : "this browser";
}

/** Whether this device is called when an agent needs somebody. Undefined where devices are not told apart, and at first. */
export function useCalls() {
  const client = useQueryClient();
  const { data: state } = useQuery({ queryKey: KEY, queryFn: callsState, enabled: !isElectronApp() && keepsDevices(), staleTime: Infinity, retry: false });
  const change = async (how: () => Promise<CallsState>) => {
    const next = await how().catch((error: Error) => {
      window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: `That did not work. ${sayError(error)}` } }));
      return callsState();
    });
    client.setQueryData(KEY, next);
    return next;
  };
  return { state, turnOn: () => change(wantCalls), turnOff: () => change(refuseCalls) };
}
