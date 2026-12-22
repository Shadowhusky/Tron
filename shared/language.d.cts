export function languageOf(region: string, known: (language: string) => boolean): string;
/** `region` is what the app knows already; a server asks the system. */
export function setLanguage(region?: string): void;
