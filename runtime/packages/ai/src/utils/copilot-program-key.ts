/**
 * Stands where a key would when GitHub's own Copilot program answers, on the
 * person's Copilot plan. It opens nothing: it says where the program and its
 * sign-in are kept, so that each call finds the right one.
 */
const MARK = "copilot-program:";

export const asCopilotProgramKey = (folder: string): string => `${MARK}${folder}`;

/** The folder, or undefined for any other key. */
export const copilotProgramFolder = (key: string | undefined): string | undefined => (key?.startsWith(MARK) ? key.slice(MARK.length) : undefined);
