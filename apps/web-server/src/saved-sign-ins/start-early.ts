// Asks the computer's key store for the key to the saved sign-ins while the
// rest of the server still loads: on Windows that takes a program up to two
// seconds. index.ts waits for it before anything reads a sign-in.
import { isSharedServer, serverHooks } from "../server-hooks.js";
import { openSavedSignIns } from "./start.js";

/** Whether this server locks its sign-ins this way: a shared server has its own (stored-values.ts). */
export const locksSavedSignIns = !isSharedServer() && !serverHooks().storedValues;
export const savedSignInsOpened: Promise<void> = locksSavedSignIns ? openSavedSignIns() : Promise.resolve();
