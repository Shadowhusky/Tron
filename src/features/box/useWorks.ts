import { useEffect, useState } from "react";
import { readActivity } from "../../services/agentActivity";

const LOOK_MS = 500;

/** Whether the agent in a terminal works, for a box that stands below its conversation. */
export function useWorks(sessionId: string, isOn: boolean) {
  const [works, setWorks] = useState(false);
  useEffect(() => {
    if (!isOn) return;
    const look = () => setWorks(readActivity(sessionId).works);
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [sessionId, isOn]);
  return isOn && works;
}
