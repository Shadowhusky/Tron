import type changes from "../../../shared/changes.cjs";

type Why = changes.LeftAlone["why"];

export const sayFiles = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

/** "+12 −3", without a side that is empty. */
export const sayAmount = ({ added, removed }: { added: number; removed: number }) => [added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(" ");

/** Names without their folder, unless two would look the same. */
export function sayNames(paths: string[]): string {
  const base = (path: string) => path.replace(/\/$/, "").split("/").at(-1)!;
  const names = paths.map((path) => (paths.filter((other) => base(other) === base(path)).length > 1 ? path.replace(/\/$/, "") : base(path)));
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0];
}

const stays = (many: boolean) => (many ? "so they stay as they are" : "so it stays as it is");
const was = (many: boolean) => (many ? "were" : "was");

const REASONS: Record<Why, (names: string, many: boolean, since: string) => string> = {
  edited: (names, many, since) => `${names} ${was(many)} edited ${since}, ${stays(many)}.`,
  shared: (names, many) => `${names} ${was(many)} changed by something else at the same time. Undo leaves ${many ? "them" : "it"} alone.`,
  repository: (names, many) => `${names} ${many ? "are repositories of their" : "is a repository of its"} own. Undo does not reach ${many ? "them" : "it"}.`,
  large: (names, many) => `${names} ${many ? "are" : "is"} too large for Undo.`,
  unknown: (names, many) => `What was in ${names} before is not known, ${stays(many)}.`,
  failed: (names) => `${names} could not be written.`,
  changed: (names, many) => `${names} ${was(many)} changed in both places.`,
};

/** One sentence for every reason why files were left as they are. */
export function sayLeft(left: changes.LeftAlone[], since = "after this request"): string {
  return Object.entries(REASONS)
    .map(([why, say]) => {
      const names = left.filter((file) => file.why === why).map(({ name }) => name);
      return names.length ? say(sayNames(names), names.length > 1, since) : "";
    })
    .filter(Boolean)
    .join(" ");
}

/** What stands below the line of a request. */
export function sayNote(made: changes.Made, turned?: "undo" | "redo"): string {
  const nothing = made.files === 0;
  const left = turned || nothing ? sayLeft(made.left, turned === "redo" ? "since" : undefined) : "";
  return [made.cut && "Tron was closed before this request ended, so its last step may be missing here.", left].filter(Boolean).join(" ");
}
