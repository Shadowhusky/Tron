import { useState } from "react";
import { Search } from "lucide-react";
import Modal from "../../../components/ui/Modal";
import { TextField } from "../../../components/ui/TextField";
import { DEFAULT_HOTKEYS } from "../../../constants/hotkeys";
import { useConfig } from "../../../contexts/ConfigContext";
import { arrowFocus } from "../../../utils/arrowFocus";
import { matchesQuery, SHORTCUT_GROUPS } from "../shortcuts";
import { ShortcutRow } from "./ShortcutRow";

export function Shortcuts() {
  const { hotkeys, resetHotkeys } = useConfig();
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState(false);

  const groups = SHORTCUT_GROUPS.map(({ name, shortcuts }) => ({
    name,
    shortcuts: shortcuts.filter((s) => matchesQuery(s, hotkeys[s.id], query)),
  })).filter((g) => g.shortcuts.length);
  const changed = SHORTCUT_GROUPS.flatMap((g) => g.shortcuts).filter((s) => hotkeys[s.id] !== DEFAULT_HOTKEYS[s.id]).length;

  return (
    <div onKeyDown={(e) => arrowFocus(e, ".shortcut")}>
      <div className="shortcut-tools">
        <TextField
          label="Find an action or its keys"
          icon={Search}
          placeholder="Find an action or its keys"
          data-testid="hotkey-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query) return;
            e.preventDefault();
            setQuery("");
          }}
        />
        <button type="button" className="button" data-testid="reset-hotkeys" disabled={!changed} onClick={() => setAsking(true)}>
          Reset all
        </button>
      </div>

      {groups.map(({ name, shortcuts }) => (
        <section key={name} className="settings-group">
          <h2>{name}</h2>
          <div className="shortcuts">
            {shortcuts.map((shortcut) => (
              <ShortcutRow key={shortcut.id} shortcut={shortcut} />
            ))}
          </div>
        </section>
      ))}
      {!groups.length && <p className="settings-empty">Nothing matches “{query.trim()}”.</p>}

      <Modal
        show={asking}
        onClose={() => setAsking(false)}
        title="Reset all shortcuts?"
        description={`${changed === 1 ? "The one you changed gets" : `The ${changed} you changed get`} back the keys Tron came with.`}
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setAsking(false) },
          {
            label: "Reset",
            type: "primary",
            testId: "confirm-reset-hotkeys",
            onClick: () => {
              setAsking(false);
              resetHotkeys();
            },
          },
        ]}
      />
    </div>
  );
}
