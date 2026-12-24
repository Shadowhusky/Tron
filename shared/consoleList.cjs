// Prints the numbers of the programs that share a Windows console with the one given. See programsOn.cjs.
const { loadNativeModule } = require("node-pty/lib/utils");

const { module: native } = loadNativeModule("conpty_console_list");
console.log(JSON.stringify(native.getConsoleProcessList(Number(process.argv[2])).filter((pid) => pid !== process.pid)));
