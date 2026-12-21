"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.completionCommand = completionCommand;
const inShell = (text) => `'${text.replace(/'/g, "'\\''")}'`;
/** What the shell knows that starts with the last word of `prefix`. The word is only ever data, never run. */
function completionCommand(prefix, windows = false) {
    const words = prefix.trim().split(/\s+/);
    const word = words[words.length - 1];
    const first = words.length === 1;
    if (windows) {
        const quoted = `'${word.replace(/"/g, "").replace(/'/g, "''")}*'`;
        return `powershell -NoProfile -Command "${first ? "Get-Command" : "Get-ChildItem"} ${quoted} -ErrorAction SilentlyContinue | Select-Object -First 30 -ExpandProperty Name"`;
    }
    return `bash -c 'compgen ${first ? "-abck" : "-df"} -- "$1" 2>/dev/null | sort -u | head -30' bash ${inShell(word)}`;
}
//# sourceMappingURL=completions.js.map