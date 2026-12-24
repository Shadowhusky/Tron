import { useState } from "react";
import Modal from "../../components/ui/Modal";
import { SwitchRow } from "../../components/ui/Switch";
import { isFromApp } from "../../services/mode";
import type { CallsState } from "../../services/calls";
import { hereName } from "../settings/providers";
import { thisDevice, useCalls } from "./useCalls";

const NOTES: Record<Exclude<CallsState, "never">, () => string> = {
  on: () => `And when it or a long command has finished. Not while you are at ${hereName()} or look at Tron.`,
  off: () => "And when it or a long command has finished. Also while Tron is closed here.",
  blocked: () => `Notifications from Tron are blocked on ${thisDevice()}. Allow them in its settings, then open Tron again.`,
  home: () => `On ${thisDevice()} only apps on the Home Screen can do that.`,
  https: () => "That works only at an address with HTTPS.",
};

/** Whether this device is called. Where it cannot be yet, a press says what is missing. */
export function CallsRow() {
  const { state, turnOn, turnOff } = useCalls();
  const [explains, setExplains] = useState(false);
  if (!state || state === "never") return null;
  const press = () => {
    if (state === "on") void turnOff();
    else if (state === "home") window.dispatchEvent(new CustomEvent("tron:homeScreen"));
    else if (state === "https") setExplains(true);
    else void turnOn();
  };
  const close = () => setExplains(false);
  return (
    <>
      <SwitchRow label={`Notify ${thisDevice()} when an agent needs you`} note={NOTES[state]()} on={state === "on"} disabled={state === "blocked"} testId="toggle-calls" onChange={press} />
      <Modal
        show={explains}
        onClose={close}
        title="First an address with HTTPS"
        description={
          isFromApp()
            ? `Browsers show notifications only from such an address. Open the settings of Tron on ${hereName()}, then Remote access, and turn on HTTPS over Tailscale. Then add ${thisDevice()} there again.`
            : `Browsers show notifications only from such an address. Start Tron on ${hereName()} with TRON_HTTPS=tailscale, or put it behind a server with HTTPS. Then open Tron at that address.`
        }
        maxWidth="max-w-[440px]"
        buttons={[{ label: "Done", type: "primary", onClick: close }]}
      />
    </>
  );
}
