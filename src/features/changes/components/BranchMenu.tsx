import { useRef, useState } from "react";
import { FolderGit2, Trash2, Undo2 } from "lucide-react";
import type changes from "../../../../shared/changes.cjs";
import { Menu, MenuItem, MenuNote, MenuRule } from "../../../components/ui/Menu";
import Modal from "../../../components/ui/Modal";
import { ChecksList } from "../../checks/ChecksList";
import { ChecksSign } from "../../checks/ChecksSign";
import { stateOf, useChecksHere } from "../../checks/useChecks";
import { ask } from "../ask";
import { useCopies } from "../copies";
import { useSummary } from "../look";
import { sayAmount, sayFiles } from "../madeText";

/** Menu padding and item padding: the icons line up with the branch. */
const ICONS_UNDER = -14;

const amountOf = ({ files, added = 0, removed = 0 }: changes.Copy) => (files ? sayAmount({ added, removed }) || sayFiles(files) : undefined);

/** The branch in the head. It opens the copies of the folder, or what can be done with the copy it is in. */
export function BranchMenu({ sessionId, branch: told }: { sessionId: string; branch: string }) {
  const summary = useSummary(sessionId);
  const copies = useCopies(sessionId);
  const [open, setOpen] = useState(false);
  const [known, setKnown] = useState<{ top: string; copies: changes.Copy[] } | null>(null);
  const looking = useRef(false);
  const [asking, setAsking] = useState<{ text: string; go: () => void } | null>(null);
  const pushed = useChecksHere(sessionId);
  const branch = told || summary?.branch;
  if (!branch) return null;
  const copy = summary?.copy && { top: summary.top, ...summary.copy };
  const list = (known?.top === summary?.top && known?.copies) || [];

  const look = () => {
    if (copy || !summary || looking.current) return;
    looking.current = true;
    const { top } = summary;
    void ask(sessionId, "copies")
      .then((found) => setKnown({ top, copies: found }), () => setKnown(null))
      .finally(() => (looking.current = false));
  };
  const throwAway = async () => {
    if (!copy) return;
    const go = () => void copies.throwAway(copy);
    const lost = await copies.loss(copy.top).catch(() => "What is only in this copy cannot be read, so it may hold work that is nowhere else.");
    if (lost) setAsking({ text: lost, go });
    else go();
  };

  return (
    <>
      <Menu
        label={`Branch ${branch}`}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) look();
        }}
        alignOffset={ICONS_UNDER}
        trigger={
          <button type="button" className="pane-branch" data-testid="pane-branch" title={pushed ? `Branch ${branch}\n${pushed.says}` : `Branch ${branch}`} onPointerEnter={look}>
            <bdi>{branch}</bdi>
            {pushed && <ChecksSign state={stateOf(pushed)} />}
          </button>
        }
      >
        <div className="copy-menu">
          <ChecksList sessionId={sessionId} open={open} />
          {copy ? (
            <>
              <MenuItem icon={Undo2} testId="bring-back" onSelect={() => void copies.bringBack(copy.origin)}>Bring the changes back</MenuItem>
              <MenuItem icon={FolderGit2} onSelect={() => void copies.goTo(copy.origin)}>Go to the original</MenuItem>
              <MenuRule />
              <MenuItem icon={Trash2} danger testId="throw-away" onSelect={() => void throwAway()}>Throw this copy away</MenuItem>
            </>
          ) : (
            <>
              <MenuItem icon={FolderGit2} testId="make-copy" onSelect={() => void copies.make()}>Work in a copy</MenuItem>
              <MenuNote>A second folder on its own branch. An agent can work there while you go on here.</MenuNote>
              {list.length > 0 && <MenuRule />}
              {list.map((one) => (
                <MenuItem key={one.path} icon={FolderGit2} hint={amountOf(one)} onSelect={() => void copies.goTo(one.path, one.name)}>
                  {one.name}
                </MenuItem>
              ))}
            </>
          )}
        </div>
      </Menu>
      <Modal
        show={!!asking}
        onClose={() => setAsking(null)}
        title="Throw this copy away?"
        description={asking?.text}
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setAsking(null) },
          {
            label: "Throw away",
            type: "danger",
            testId: "confirm-throw-away",
            onClick: () => {
              asking?.go();
              setAsking(null);
            },
          },
        ]}
      />
    </>
  );
}
