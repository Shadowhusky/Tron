type Ask = (question: string, about?: string, yes?: string) => Promise<boolean>;
let asker: Ask | undefined;

/** The window that can show a question. */
export const setAsker = (ask: Ask) => void (asker = ask);

/** Asks the person. `yes` is the word on the button. */
export const ask: Ask = async (...question) => (asker ? asker(...question) : true);
