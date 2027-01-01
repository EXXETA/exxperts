import { readPersistentRoomScheduleStore } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { readMailWaits } from "./everyday-apps/mail-waits.js";
import { readFolderWaits } from "./folder-waits/folder-waits.js";
import { offerCardId } from "./offer-card-id.js";
import type { OfferFate } from "./room-last-message.js";

/** The room's scheduled tasks. */
export const scheduledTasks = (roomId: string) => readPersistentRoomScheduleStore(roomId).jobs;

/**
 * What became of the task a room's answer filled in for the person. Found as its card finds it: by the card's own step, or
 * a scheduled one by its name and words (task-offer.tsx, mail-wait-card.tsx, folder-wait-card.tsx in the web app). One created and deleted since
 * waits for nobody.
 */
export const offerFate: OfferFate = (roomId, { step, name, instructions, mail }) => {
	if (mail) {
		// mail-wait-card.tsx, folder-wait-card.tsx: a wait's id may be longer than a task's.
		const card = `offer-${step.replace(/[^A-Za-z0-9_-]/g, "").slice(-60)}`;
		return [...readMailWaits(roomId), ...readFolderWaits(roomId)].some((wait) => wait.requestId === card) ? "created" : "waits";
	}
	const card = offerCardId(step);
	const { jobs, creates } = readPersistentRoomScheduleStore(roomId);
	if (jobs.some((job) => job.requestId === card || (job.name === name && job.prompt === instructions))) return "created";
	return creates?.some((one) => one.requestId === card) ? "gone" : "waits";
};
