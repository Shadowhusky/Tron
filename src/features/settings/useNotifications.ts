import { useState } from "react";
import { useConfig } from "../../contexts/ConfigContext";

/** Browsers give notifications only after a click. The desktop app has them from the start. */
export function useNotifications() {
  const { config, updateConfig } = useConfig();
  const [permission, setPermission] = useState(() => (typeof Notification === "undefined" ? "missing" : Notification.permission));

  const turn = async (on: boolean) => {
    if (on && permission !== "granted") {
      const answer = await Notification.requestPermission();
      setPermission(answer);
      if (answer !== "granted") return;
    }
    updateConfig({ desktopNotifications: on });
  };

  return {
    on: permission === "granted" && config.desktopNotifications !== false,
    missing: permission === "missing",
    blocked: permission === "denied",
    turn,
  };
}
