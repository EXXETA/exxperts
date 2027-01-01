/**
 * A new room as a chat's AI fills it in for the person (room-offer-tool.ts), and as its card reads it (web-ui
 * room-offer.tsx). Free of the server's own modules: the page reads it too.
 */
import { trimHumanText } from "../room-name.js";

export const ROOM_OFFER_TOOL = "suggest_room";
const NAME_MAX = 60;
export const FIRST_JOB_MAX = 4_000;

export interface RoomOffer { name: string; /** What stands in the new room's message box; empty for none. */ job: string }

/** The room a call or a card holds, or in a sentence what is wrong with it. */
export function readRoomOffer(args: unknown): RoomOffer | { problem: string } {
	const { name: givenName, job: givenJob } = (args ?? {}) as { name?: unknown; job?: unknown };
	const name = typeof givenName === "string" ? trimHumanText(givenName) : "", job = typeof givenJob === "string" ? givenJob.trim() : "";
	if (!name) return { problem: "The room needs a name." };
	if (name.length > NAME_MAX) return { problem: `The name is too long: ${NAME_MAX} characters at most.` };
	if (job.length > FIRST_JOB_MAX) return { problem: `The first job is too long: ${FIRST_JOB_MAX} characters at most.` };
	return { name, job };
}
