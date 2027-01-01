/**
 * What the person's rooms sent and changed in one of their everyday apps, newest first, for the connector's page. Nothing is
 * kept for it: it is read from the rooms' chats and from the mails and changes of tasks the person said yes to. So what
 * they deleted, cleared or forgot there is gone here as well.
 */
import { listRoomJobs } from "../room-jobs/jobs-store.js";
import { asItWent, type EverydayStep, readEverydayStep, UNSURE } from "./call-shown.js";
import { kindOfTool } from "./everyday-tools.js";
import { eachAppChange, type StepItem } from "./chat-steps.js";

/** One thing done. `unsure`: the service didn't say whether it went through. */
export interface RoomDid {
	id: string;
	room: { id: string; name: string };
	at: number;
	step: EverydayStep;
	/** What organise_mail did. */
	action?: string;
	/** The scheduled task that prepared it. */
	task?: string;
	unsure?: true;
}

export interface RoomsDid {
	did: RoomDid[];
	/** There is more than this, or not every chat was read in time. */
	more: boolean;
}

const MOST = 200;
const TIME_MS = 2_500;

function actionOf(step: EverydayStep, args: unknown): string | undefined {
	if (step.tool !== "organise_mail") return undefined;
	try {
		const outer = args as Record<string, unknown> | null;
		const given = typeof outer?.args === "string" ? JSON.parse(outer.args) : outer?.args ?? outer;
		return typeof given?.action === "string" ? given.action : undefined;
	} catch {
		return undefined;
	}
}

function fromStep(room: RoomDid["room"], connector: string, item: StepItem, at: number): RoomDid | null {
	if (item.details?.connectorId !== connector) return null;
	const step = readEverydayStep(item.details.everyday);
	if (!step?.parts) return null;
	const unsure = item.status === "error" && typeof item.result === "string" && UNSURE.test(item.result);
	if (item.status !== "done" && !unsure) return null;
	const action = actionOf(step, item.args);
	return { id: String(item.id), room, at: step.at ?? at, step: asItWent(step, item.result), ...(action ? { action } : {}), ...(unsure ? { unsure } : {}) };
}

/** What tasks had kept for the person's yes, once it was carried out. */
function fromTasks(room: RoomDid["room"], app: EverydayStep["app"], connector: string): RoomDid[] {
	return listRoomJobs(room.id).flatMap((job): RoomDid[] => {
		const { held } = job;
		if (!held?.card.parts || held.call.server !== connector || job.state !== "done" || !job.endedAt) return [];
		const step: EverydayStep = { app: kindOfTool(app, held.call.tool)!, tool: held.call.tool, parts: held.card.parts, ...(held.changed ? { changed: true } : {}), at: job.endedAt };
		const action = actionOf(step, held.call.args);
		return [{ id: job.id, room, at: job.endedAt, step: asItWent(step, job.result), task: job.name, ...(action ? { action } : {}) }];
	});
}

/** `rooms`: those this request may see, the last used first. */
export async function roomsDid(rooms: ReadonlyArray<{ id: string; name: string; threadId?: string }>, app: EverydayStep["app"], connector: string): Promise<RoomsDid> {
	const until = Date.now() + TIME_MS;
	const late = () => Date.now() > until;
	const did: RoomDid[] = [];
	let more = false;
	for (const { id, name, threadId } of rooms) {
		if (late()) {
			more = true;
			break;
		}
		const room = { id, name };
		// A file that can't be read shows nothing; the room says what is wrong as it opens.
		try { did.push(...fromTasks(room, app, connector)); } catch { /* as above */ }
		let taken = 0;
		try {
			if (threadId && !eachAppChange(id, threadId, late, (item, at) => {
				const one = fromStep(room, connector, item, at);
				if (one) did.push(one);
				taken += one ? 1 : 0;
				return taken <= MOST;
			})) more = true;
		} catch { /* as above */ }
		// The server answers others between two rooms.
		await new Promise((resolve) => setImmediate(resolve));
	}
	did.sort((a, b) => b.at - a.at);
	return { did: did.slice(0, MOST), more: more || did.length > MOST };
}
