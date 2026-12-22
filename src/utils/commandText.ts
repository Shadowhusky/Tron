const PATH = /^(?:~|\.{1,2})?[/\\]|^[a-z]:[/\\]/i;
const WINDOWS_PATH = /^(?:[a-z]:|~|\.{1,2})?\\/i;
/** Whoever writes these knows what they do. */
const SYNTAX = /["`|&;$(){}<>*?\n]|\s#/;

/** Phones and Macs put curly quotes and long dashes in the place of typed ones. A text with straight quotes means them. */
const straight = (line: string) =>
  /["'\n]/.test(line) ? line : line.replace(/“([^“”]*)”/g, '"$1"').replace(/‘([^‘’]*)’/g, "'$1'").replace(/(^|\s)—(?=[a-z])/gi, "$1--");

/** A line as the shell has to get it. `cd` takes one folder, so everything behind it is one, spaces included. */
export function asCommand(line: string): string {
  const plain = straight(line);
  const [, cd, folder] = /^(\s*(?:cd|pushd)\s+)(\S.*?)\s*$/.exec(plain) ?? [];
  if (!folder || !PATH.test(folder) || !/[\s']/.test(folder) || SYNTAX.test(folder)) return plain;
  // A space that has a backslash is taken care of.
  if (folder.includes("\\") && !WINDOWS_PATH.test(folder)) return plain;
  if (/^'.*'$/.test(folder)) return plain;
  // In quotes ~ is only a letter.
  const home = /^~[/\\]/.exec(folder)?.[0] ?? "";
  return `${cd}${home}"${folder.slice(home.length)}"`;
}
