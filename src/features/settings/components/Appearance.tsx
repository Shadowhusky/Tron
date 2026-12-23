import { SliderRow } from "../../../components/ui/SliderRow";
import { SwitchRow } from "../../../components/ui/Switch";
import { useConfig } from "../../../contexts/ConfigContext";
import { formatHotkey } from "../../../hooks/useHotkey";
import { useSidebarDocks } from "../../../hooks/useSidebarDocks";
import { placeOf, SIZES } from "../../../hooks/useSize";
import { isElectronApp, isTouchDevice } from "../../../utils/platform";
import { Looks } from "./Looks";

export function Appearance() {
  const { config, hotkeys, updateConfig } = useConfig();
  const docks = useSidebarDocks();
  const call = formatHotkey(hotkeys.goToBox) || "the button at its top right";
  return (
    <>
      <Looks />
      <p className="look-note">In Colour, the window takes the colour of the machine you are on.</p>
      <section className="settings-group">
        {isElectronApp() && (
          <SliderRow
            label="Size"
            note={`Of the text and everything else. ${formatHotkey(hotkeys.bigger)} and ${formatHotkey(hotkeys.smaller)} change it from anywhere.`}
            min={0}
            max={SIZES.length - 1}
            value={placeOf(config.size ?? 1)}
            format={(i) => `${Math.round(SIZES[i] * 100)}%`}
            testId="size-slider"
            resetLabel="Back to the normal size"
            onReset={config.size ? () => updateConfig({ size: undefined }) : undefined}
            onCommit={(i) => updateConfig({ size: SIZES[i] === 1 ? undefined : SIZES[i] })}
          />
        )}
        {docks && (
          <SwitchRow
            label="Show the sidebar"
            note={`${formatHotkey(hotkeys.toggleSidebar)} hides it from anywhere, and brings it back.`}
            on={!config.hideSidebar}
            testId="toggle-sidebar"
            onChange={() => window.dispatchEvent(new Event("tron:toggleSidebar"))}
          />
        )}
        <SwitchRow
          label="Show the box you type in"
          note={`Without it you type straight into the terminal, and ${call} brings it when you need it.`}
          on={!config.hidePanelInput}
          testId="toggle-input"
          onChange={(on) => updateConfig({ hidePanelInput: !on })}
        />
        {!config.hidePanelInput && !isTouchDevice() && (
          <SwitchRow
            label="Make room for other programs"
            note={`Claude Code, vim and others have a place to type of their own. The box steps aside while they run, and ${call} brings it back.`}
            on={!config.boxStays}
            testId="toggle-room"
            onChange={(on) => updateConfig({ boxStays: !on })}
          />
        )}
      </section>
    </>
  );
}
