import type { CommandAsk } from "../../../shared/tronCommand.cjs";
import { classifyCommand } from "../../utils/dangerousCommand";
import { visible, type Approval } from "../box/approval";

/** What an agent asks of Tron, in words. Without a name in `who` the reader has typed it. */
export function describeAsk(ask: CommandAsk, who: string): Approval {
  const title = (does: string) => (who ? `Let ${who} ${does}?` : `${does[0].toUpperCase()}${does.slice(1)}?`);
  if (ask.what === "open" || ask.what === "type") {
    const text = ask.what === "open" ? ask.command : ask.text;
    const risk = classifyCommand(text);
    const danger = risk?.level === "danger";
    return {
      title: title(ask.what === "open" ? "run this in a terminal of its own" : `type this into “${visible(ask.name)}”`),
      code: visible(text), danger, lasting: !danger, reason: risk?.reason, yes: ask.what === "open" ? "Run" : "Allow",
    };
  }
  if (ask.what === "press") return { title: title(`press ${ask.keys.map(visible).join(", ")} in “${visible(ask.name)}”`), danger: false, lasting: true, yes: "Allow" };
  return { title: title("open this page"), code: "url" in ask ? visible(ask.url) : undefined, danger: false, lasting: false, yes: "Allow" };
}
