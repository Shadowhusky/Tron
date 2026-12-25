const letters = (text = "") => text.replace(/\s+/g, "");

/** The same text, however it is wrapped. */
export const sameWords = (a?: string, b?: string) => letters(a) === letters(b);
