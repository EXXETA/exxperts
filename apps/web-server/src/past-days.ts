/**
 * What has its days and then goes, in the rooms nobody opens or changes any more: deleted files and earlier versions
 * (room-file-versions.ts), and what PDFs with a password say (unlocked-pdfs.ts). What a command that was cut off took away
 * (command-held-left.ts) goes among the deleted files. In a room at work each save, or its list of
 * files, sees to it; in one that rests nothing would. A first look comes a while
 * after the start, so no start waits for it, then one a day, a room at a time with a pause between.
 */
import { takeLeft } from "./command-held-left.js";
import { forgetDocumentWords } from "./kept-document-words.js";
import { listPersistentAgents } from "./persistent-agents.js";
import { persistentRoomReadingCacheDirPath } from "./persistent-room-shelf.js";
import { persistentAgentRootPath } from "./persistent-room-workspace-policy.js";
import { clearPastDays } from "./room-file-versions.js";
import { isSharedServer } from "./server-hooks.js";
import { sweepUnlockedPdfs } from "./unlocked-pdfs.js";

const FIRST_MS = 3 * 60_000;
const EVERY_MS = 24 * 60 * 60_000;
const BETWEEN_ROOMS_MS = 200;

export async function clearPastDaysEverywhere(goesOn: () => boolean, pause = BETWEEN_ROOMS_MS): Promise<void> {
	for (const { id } of listPersistentAgents("every room")) {
		if (!goesOn()) return;
		try {
			sweepUnlockedPdfs(persistentRoomReadingCacheDirPath(id));
			// What a search read of those files goes with them: a room at rest searches no more, and its next search reads the others again.
			if (await clearPastDays(id)) forgetDocumentWords(persistentAgentRootPath(id));
			// Found soon after a start, so that what the person changes themselves later isn't taken for what the cut-off command did.
			await takeLeft(id);
		} catch (error) {
			// What can't be read or taken away stays, and is looked at again the next day.
			console.warn(`[past days] ${id}: ${(error as NodeJS.ErrnoException)?.code ?? "error"}`);
		}
		await new Promise((resolve) => setTimeout(resolve, pause));
	}
}

export function startClearingPastDays(): { stop(): void } {
	if (isSharedServer()) return { stop: () => {} };
	let stopped = false, timer: ReturnType<typeof setTimeout> | undefined;
	const after = (ms: number): void => {
		timer = setTimeout(() => void clearPastDaysEverywhere(() => !stopped).catch((error: unknown) => console.warn(`[past days] ${error instanceof Error ? error.name : "error"}`)).finally(() => { if (!stopped) after(EVERY_MS); }), ms);
		timer.unref();
	};
	after(FIRST_MS);
	return { stop: () => { stopped = true; clearTimeout(timer); } };
}
