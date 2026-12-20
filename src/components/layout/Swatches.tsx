import type { LineColour } from "../../types";
import { useMachines, type MachineGroup } from "../../contexts/MachineContext";
import { LINE_COLOURS } from "../../utils/machines";

const NAMES: Record<LineColour, string> = {
  green: "Green",
  blue: "Blue",
  pink: "Pink",
  orange: "Orange",
  teal: "Teal",
  sky: "Sky",
  slate: "Slate",
  red: "Red",
};

export function Swatches({ machine }: { machine: Pick<MachineGroup, "key" | "name" | "colour"> }) {
  const { setColour } = useMachines();
  return (
    <div className="swatches" role="radiogroup" aria-label={`Colour of ${machine.name}`}>
      {LINE_COLOURS.map((colour) => (
        <button
          key={colour}
          type="button"
          role="radio"
          className="swatch"
          data-line={colour}
          aria-checked={machine.colour === colour}
          aria-label={NAMES[colour]}
          title={NAMES[colour]}
          onClick={() => setColour(machine.key, colour)}
        />
      ))}
    </div>
  );
}
