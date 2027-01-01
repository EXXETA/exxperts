/** Browser-safe. */
import { isMailWaitRun } from "../everyday-apps/mail-wait-offer.js";
import { isFolderWaitRun } from "./folder-wait-offer.js";

/** One run of a room that waits for a mail or a file: set by the app, so no list of the person's tasks shows it. */
export const isWaitRun = (job: { type: string; prompt: string }): boolean => isMailWaitRun(job) || isFolderWaitRun(job);
