import channel from "../shared/channel.cjs";

/** Started by the desktop app, which has the keychain and the screen. */
export const inApp = process.env.TRON_DESKTOP === "1" && !!process.send;

const answers: Parameters<typeof channel.connect>[1] = {};
const ask = inApp ? channel.connect(process, answers) : null;

/** What the app may ask this server. */
export const answerApp = (more: typeof answers) => void Object.assign(answers, more);

export const askApp: channel.Asking = (what, data) => ask?.(what, data) ?? Promise.reject(new Error("There is no app"));

/** Says what needs no answer, like what a device typed. */
export const tellApp = (what: string, data?: unknown) => void (inApp && channel.tell(process, what, data));
