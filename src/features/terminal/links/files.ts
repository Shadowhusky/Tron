import { placeIn, type Place } from "./place";
import { before, goOn, readFrom, rewrite, type Piece, type Row, type Spot, type Stretch } from "./rows";
import { CUT, KNOWN, startsIn } from "./starts";

/** How far a text leads on the disk, see shared/leads.cjs. */
export interface Lead {
  folder: string;
  used: number;
  names: { name: string; isDirectory: boolean }[];
  shut?: boolean;
}

/** The computer that the files are on. */
export interface Disk {
  follow(folders: string[], asks: { folder: number; text: string }[]): Promise<(Lead | null)[]>;
  /** Files of the project around a folder that have one of these names, from its top on. `later` there may be more of them. */
  named(folder: string, names: string[]): Promise<{ top: string; files: string[]; later?: boolean }>;
}

export interface Around {
  /** Where paths in this output may start from, the likeliest first. */
  folders: string[];
  /** It comes from a command that lists files, so every word may be one. */
  lists?: boolean;
  windows?: boolean;
}

export interface FileLink extends Stretch, Partial<Place> {
  path: string;
  isDirectory: boolean;
  /** Nobody could look whether it is there. */
  unsure?: boolean;
  /** Other files that fit as well. */
  others?: string[];
}

/** A program breaks a long path into so many rows at most. */
const ROWS = 8;
const MOST_CHOICES = 8;
const LETTER = /[\p{L}\p{N}_-]/u;
const LATIN = /[A-Za-z0-9]/;

/** The start of a text that is this name, as far as it reaches. The disk may write its accents or its case in another way. */
function lengthOf(name: string, text: string): number {
  if (text.startsWith(name)) return name.length;
  const plain = (some: string) => some.normalize("NFC").toLowerCase();
  const wanted = plain(name);
  for (let end = Math.max(1, name.length >> 1); end <= Math.min(text.length, name.length * 3); end++) if (plain(text.slice(0, end)) === wanted) return end;
  return -1;
}

/** Whether a name can end here. "foo" does not end in "foobar" or in "foo.ts". */
function endsAt(text: string, at: number): boolean {
  const next = text[at] ?? "";
  if (next === "." || next === "~") return !LETTER.test(text[at + 1] ?? "") && text[at + 1] !== ".";
  return !LETTER.test(next) || (LATIN.test(text[at - 1]) && !LATIN.test(next) && !/[_-]/.test(next));
}

interface Ask {
  piece: Piece;
  /** Where in the piece the text begins that is looked for in the folder. */
  skip: number;
  folder: string;
}

const join = (folder: string, name: string) => `${folder}${/[\\/]$/.test(folder) ? "" : /\\/.test(folder) ? "\\" : "/"}${name}`;

/** Where a text may be looked for, in the order of how likely that is. */
function placesFor(piece: Piece, { folders, windows }: Around): Ask[] {
  const { text } = piece;
  const inside = (folder: string, skip: number): Ask => ({ piece, folder, skip });
  const file = /^file:\/\/(?:localhost)?(?=\/)/i.exec(text);
  const from = file?.[0].length ?? 0;
  const drive = windows && /^\/?([A-Za-z]:[\\/])/.exec(text.slice(from));
  if (drive) return [inside(drive[1], from + drive[0].length)];
  const home = /^(?:~|\$HOME|\$\{HOME\})[\\/]+/.exec(text);
  if (home) return [inside("~", home[0].length)];
  const top = /^\/+(?:\.\/)*/.exec(text.slice(from));
  if (top) return windows ? [] : [inside("/", from + top[0].length)];
  // git writes a/ and b/ before the names of the old and the new file.
  const git = /^[abciow]\//.test(text) ? 2 : 0;
  return [...folders.map((folder) => inside(folder, 0)), ...(git ? folders.map((folder) => inside(folder, git)) : [])];
}

/** The ways to read a text: as it stands, and as what it stands for. */
function readings(piece: Piece, windows = false): Piece[] {
  const all = [piece];
  if (/^file:/i.test(piece.text) && /%[0-9a-f]{2}/i.test(piece.text)) {
    try {
      return [rewrite(piece, /(?:%[0-9a-f]{2})+/gi, ([code]) => decodeURIComponent(code))];
    } catch {
      return all;
    }
  }
  // git writes letters like é as the numbers of their bytes, and a shell a \ before a space.
  if (/\\[0-3][0-7]{2}/.test(piece.text)) all.push(rewrite(piece, /(?:\\[0-3][0-7]{2})+/g, ([bytes]) => new TextDecoder().decode(Uint8Array.from(bytes.match(/[0-7]{3}/g)!, (byte) => parseInt(byte, 8)))));
  else if (!windows && /\\[^\w/]/.test(piece.text)) all.push(rewrite(piece, /\\([^\w/])/g, ([, letter]) => letter));
  if (/\{[^{}]* => [^{}]*\}/.test(piece.text)) all.push(rewrite(piece, /\{[^{}]* => ([^{}]*)\}/g, ([, name]) => name), rewrite(piece, /\{[^{}]* => \}\//g, () => ""));
  return all;
}

const HAS_ENDING = /\.[\p{L}\p{N}_-]*[\p{L}_][\p{L}\p{N}_-]*$/u;
const looksLikeFile = (path: string) => /[\\/]/.test(path) || HAS_ENDING.test(path) || KNOWN.test(path);

function link(piece: Piece, end: number, path: string, isDirectory: boolean, more: Partial<FileLink> = {}): FileLink {
  const { place, length } = isDirectory ? { place: undefined, length: 0 } : placeIn(piece.text.slice(end));
  return { spots: piece.spots.slice(0, end + length), path, isDirectory, ...place, ...more };
}

const first = ({ spots }: Stretch) => spots[0];
const last = ({ spots }: Stretch) => spots.at(-1)!;
const isLonger = (one: Stretch, other: Stretch | undefined) => !other || before(last(one), last(other)) > 0;

/** What a lead says about a text: the file or folder it names, and how the next row may go on with it. */
function judge({ piece, skip }: Ask, lead: Lead | null, lists: boolean): { link?: FileLink; joins?: ("" | " ")[] } {
  if (!lead) return {};
  const { text } = piece;
  const start = skip + lead.used;
  const rest = text.slice(start);
  if (lead.shut) {
    const end = start + (/^[^\s"'`<>|:]*[^\s"'`<>|:.,;)\]}]/.exec(rest)?.[0].length ?? 0);
    return { link: end > start ? link(piece, end, join(lead.folder, text.slice(start, end)), false, { unsure: true }) : undefined };
  }
  const isPart = lead.names.some(({ name }) => name.length > rest.length && lengthOf(name.slice(0, rest.length), rest) === rest.length);
  for (const { name, isDirectory } of lead.names) {
    const length = lengthOf(name, rest);
    const end = start + length;
    if (length <= 0 || !endsAt(text, end)) continue;
    // The rest of the path can stand in the next row, or its place in the file.
    const joins: ("" | " ")[] = isPart ? ["", " "] : end === text.length ? [""] : [];
    return { link: lists || looksLikeFile(text.slice(0, end)) ? link(piece, end, join(lead.folder, name), isDirectory) : undefined, joins };
  }
  if (lead.used && !/^[\p{L}\p{N}_.…-]/u.test(rest)) return { link: link(piece, start, lead.folder, true), joins: rest ? undefined : [""] };
  // A name whose end was cut off. When several begin like it, somebody has to choose.
  const [cut, stub] = /^(.{2,}?)(?:…|\.{3})/.exec(rest) ?? [];
  const meant = stub ? lead.names.filter(({ name }) => lengthOf(name.slice(0, stub.length), stub) === stub.length) : [];
  if (cut && meant.length && meant.length <= MOST_CHOICES) {
    const [first, ...others] = meant.map(({ name, isDirectory }) => ({ path: join(lead.folder, name), isDirectory }));
    return { link: link(piece, start + cut.length, first.path, first.isDirectory, others.length ? { others: others.map(({ path }) => path) } : {}) };
  }
  return isPart || !rest ? { joins: ["", " "] } : {};
}

/** Follows every text on the disk, and into the next row where its name may go on there. */
async function followAll(rows: Row[], starts: Piece[], around: Around, disk: Disk): Promise<Map<Piece, FileLink>> {
  const found = new Map<Piece, FileLink>();
  const origin = new Map<Piece, Piece>();
  let asks = starts.flatMap((start) => {
    const all = readings(start, around.windows);
    all.forEach((piece) => origin.set(piece, start));
    return all.flatMap((piece) => placesFor(piece, around));
  });
  for (let row = 1; asks.length && row <= ROWS; row++) {
    const folders = [...new Set(asks.map(({ folder }) => folder))];
    const leads = await disk.follow(folders, asks.map(({ piece, skip, folder }) => ({ folder: folders.indexOf(folder), text: piece.text.slice(skip) })));
    const next: Ask[] = [];
    asks.forEach((ask, i) => {
      const { link, joins = [] } = judge(ask, leads[i], !!around.lists);
      const start = origin.get(ask.piece)!;
      if (link && isLonger(link, found.get(start))) found.set(start, link);
      for (const space of joins) {
        const piece = goOn(rows, ask.piece, space);
        if (!piece) break;
        origin.set(piece, start);
        next.push({ ...ask, piece });
      }
    });
    asks = next;
  }
  return found;
}

interface Wanted {
  piece: Piece;
  /** The parts of the path from the last one up. */
  parts: string[];
  /** What stood before the part that was cut out. */
  head: string;
  cut: boolean;
  end: number;
}

/** What a text says about a file that is somewhere in the project: its name and the folders before it. */
function wantedIn(piece: Piece): Wanted[] {
  const words = piece.text.match(/^\S+(?: \S+){0,3}/)?.[0].split(" ") ?? [];
  return words.flatMap((_, i) => {
    const name = /^[^"'`“”‘’<>|│┃║*?:]*/.exec(words.slice(0, i + 1).join(" "))![0].replace(/(?:[\s.,;!)\]}]|\(\d+(?:,\s?\d+)?\).*)+$/, "");
    const dots = /(?:…|\.{3})(?!.*(?:…|\.{3}))/.exec(name);
    const tail = dots ? name.slice(dots.index + dots[0].length) : name;
    const parts = tail.split(/[\\/]+/).filter((part) => part && part !== "." && part !== "..").reverse();
    // Nobody has looked whether its first part begins here, so that cannot have a space.
    if (!parts.length || !HAS_ENDING.test(parts[0]) || /\s/.test(parts.length > 1 ? parts.at(-1)! : "") || (dots && !/[\\/]/.test(tail))) return [];
    return [{ piece, parts, head: dots ? name.slice(0, dots.index) : "", cut: !!dots, end: name.length }];
  });
}

/** How many folders of a file are the ones that are wanted, counted from its name up. Zero when it is another one. */
function fits(file: string, { parts, cut, head }: Wanted): number {
  const names = file.split(/[\\/]/).reverse();
  let same = 0;
  while (same < parts.length && names[same] === parts[same]) same++;
  // Dots can stand for the first letters of a name.
  const partly = cut && same === parts.length - 1 && !!names[same]?.endsWith(parts[same]);
  const all = same === parts.length || partly;
  // What stands before the dots begins with the whole name of a folder.
  const starts = head.replace(/^~[\\/]/, "").replace(/^\.[\\/]/, "").split(/[\\/]/).join("/").replace(/^(?!\/)/, "/");
  if (cut) return all && `/${file.split(/[\\/]/).join("/")}`.includes(starts) ? parts.length : 0;
  // In a container or on a server the same files lie in another folder. Those of a package are not the project's.
  return all || (same >= 2 && !parts.slice(same).some((part) => /\s|^(?:node_modules|site-packages|registry)$/.test(part))) ? same : 0;
}

/** Looks through the project for the texts that lead nowhere: cut at the front, or printed where the folders have other names. */
async function findByName(pieces: Piece[], { folders }: Around, disk: Disk): Promise<Map<Piece, FileLink>> {
  const found = new Map<Piece, FileLink>();
  const wanted = pieces.flatMap(wantedIn);
  if (!wanted.length || !folders.length) return found;
  const { top, files } = await disk.named(folders[0], [...new Set(wanted.map(({ parts }) => parts[0]))]);
  const here = folders[0].slice(join(top, "").length);
  const far = (file: string) => (file.startsWith(here) ? 0 : 1000) + file.split(/[\\/]/).length;
  for (const one of wanted) {
    const matches = files.map((file) => ({ file, same: fits(join(top, file), one) })).filter(({ same }) => same > 0);
    const best = Math.max(...matches.map(({ same }) => same));
    const [first, ...others] = matches.filter(({ same }) => same === best).map(({ file }) => file).sort((a, b) => far(a) - far(b) || (a < b ? -1 : 1));
    if (!first || others.length >= MOST_CHOICES) continue;
    const it = link(one.piece, one.end, join(top, first), false, others.length ? { others: others.map((file) => join(top, file)) } : {});
    if (isLonger(it, found.get(one.piece))) found.set(one.piece, it);
  }
  return found;
}


/** Numbers in front of lines, below the name of their file: `rg` and `eslint` write that. */
const NUMBERED = /^\s{0,8}(\d{1,6})(?::(\d{1,5}))?(?=[:-]|\s+(?:error|warning|info)\b)/;
const HEADING_ROWS = 80;

async function findHeading(rows: Row[], row: number, around: Around, disk: Disk): Promise<FileLink | null> {
  const found = NUMBERED.exec(rows[row].text);
  if (!found) return null;
  for (let at = row - 1; at >= Math.max(0, row - HEADING_ROWS); at--) {
    const { text } = rows[at];
    if (!text.trim() || NUMBERED.test(text) || /^\s*(?:--|⋮)\s*$/.test(text) || rows[at - 1]?.wraps) continue;
    const from = text.search(/\S/);
    const piece = readFrom(rows, { row: at, at: from });
    const file = (await followAll(rows, [piece], around, disk)).get(piece);
    if (!file || file.isDirectory || file.spots.length < piece.spots.length) return null;
    const start = found[0].search(/\d/);
    const spots = Array.from({ length: found[0].length - start }, (_, i) => ({ row, at: start + i }));
    return { spots, path: file.path, isDirectory: false, line: Number(found[1]), ...(found[2] && { col: Number(found[2]) }) };
  }
  return null;
}

/** The files and folders that a row names, also where only a part of a name is in this row. `taken` belongs to something else. */
export async function findFiles(rows: Row[], row: number, around: Around, disk: Disk, taken: (spot: Spot) => boolean = () => false): Promise<FileLink[]> {
  let top = row;
  while (top > 0 && rows[top - 1].wraps) top--;
  const here = Array.from({ length: row - top + 1 }, (_, i) => startsIn(rows, top + i, around.lists)).flat();
  // From the rows above only what may go on in this one.
  const above = Array.from({ length: Math.min(top, ROWS - 1) }, (_, i) => top - 1 - i).flatMap((at) => startsIn(rows, at).filter((spot) => !/\s{3}/.test(readFrom(rows, spot).text)));
  const starts = [...above, ...here].filter((spot) => !taken(spot)).map((spot) => readFrom(rows, spot));

  const direct = await followAll(rows, starts.filter(({ text }) => !CUT.test(text)), around, disk);
  const rest = await findByName(starts.filter((start) => !direct.has(start) && start.row >= row), around, disk).catch(() => new Map<Piece, FileLink>());
  const heading = await findHeading(rows, row, around, disk);
  const found = [...direct.values(), ...rest.values(), ...(heading ? [heading] : [])].filter((link) => first(link).row <= row && last(link).row >= row);

  // The longest one is meant where several begin or end in the same place.
  const kept: FileLink[] = [];
  for (const link of found.sort((a, b) => b.spots.length - a.spots.length)) if (!kept.some((one) => before(first(link), last(one)) <= 0 && before(first(one), last(link)) <= 0)) kept.push(link);
  return kept.sort((a, b) => before(first(a), first(b)));
}
