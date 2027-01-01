// The settings a one-chat room's session reads: today's two settings files,
// with the room's kept tail for the whole conversation where the room gives it.
//
// The runtime keeps its newest 20K when it shortens. On a window whose chat
// room is not much bigger than that, it finds nothing to cut, cuts again with
// nothing cut, then refuses the room's own shortening. So there the session's
// compaction settings read the room's tail, for the model the session is on
// now: a model switch reads the new model's at once, and a pick that shortens
// the chat before its switch reads the picked model's while it does.
//
// Nothing here writes: every other setting reads and saves through today's file
// storage, so a thinking change still reaches the file the app reads it back
// from, and the tail never does, since it is answered at each read and never
// held in the settings themselves. A save or a reload keeps it for the same
// reason.

import { SettingsManager } from "@exxeta/exxperts-runtime";
import { roomNumbers, startTextTokens, type RoomNumbers } from "./room-shortening-numbers.js";

/** What the numbers read of a bound session: its model, its system prompt and its tools as sent. */
export interface NumberedSession {
	model?: { provider: string; id: string; contextWindow?: number } | null;
	systemPrompt: string;
	state: { tools: ReadonlyArray<{ name: string; description?: string; parameters?: unknown }> };
}

/** The room's numbers for the model a bound session is on now; null without a model or a window. */
export function numbersOfSession(session: NumberedSession): RoomNumbers | null {
	const model = session.model;
	if (!model || !(Number(model.contextWindow) > 0)) return null;
	return roomNumbers({ provider: model.provider, model: model.id, contextWindow: Number(model.contextWindow) }, startTextTokens(session.systemPrompt, session.state.tools));
}

/** The kept tail the room gives this session now; null where the runtime's own stays. */
export function roomTailOf(session: NumberedSession): number | null {
	const numbers = numbersOfSession(session);
	return numbers?.roomGivesTail && numbers.keptTail > 0 ? numbers.keptTail : null;
}

/** The kept tail a session's shortening uses while `withKeptTail` runs. */
const keptTails = new WeakMap<object, number>();

/** Runs a shortening that keeps this much of the chat's end instead of the room's tail; without a number, as ever. */
export async function withKeptTail<T>(session: { settingsManager: object }, keepRecentTokens: number | undefined, run: () => Promise<T>): Promise<T> {
	if (keepRecentTokens === undefined) return run();
	const { settingsManager } = session;
	keptTails.set(settingsManager, keepRecentTokens);
	try {
		return await run();
	} finally {
		keptTails.delete(settingsManager);
	}
}

/** A model a pick aims a shortening at: its window, not the bound model's. */
export type AimedModel = { provider: string; id: string; contextWindow: number };
/** A pick's aim: the picked model, the start text it would start with, and the kept tail where the pick names one. */
export type AimedAt = { model: AimedModel; systemPrompt: string; keepRecentTokens?: number };

/**
 * A settings manager of one session's own, for a one-chat room only: the two
 * settings files as today, with the room's tail. `attach` names the session
 * once it exists; until then the files' own tail stands. `aimAt` reads the tail
 * for another model's window while a pick shortens the chat for it, or the
 * `keepRecentTokens` it names, and null goes back to the bound model's. `aimedAt` is the model aimed at meanwhile.
 */
export function roomSessionSettings(cwd: string, agentDir: string): { settingsManager: SettingsManager; attach(session: NumberedSession): void; aimAt(aim: AimedAt | null): void; aimedAt(): AimedModel | null } {
	const settingsManager = SettingsManager.create(cwd, agentDir);
	let session: NumberedSession | null = null;
	let aimed: AimedAt | null = null;
	const filesSettings = settingsManager.getCompactionSettings.bind(settingsManager);
	settingsManager.getCompactionSettings = () => {
		const settings = filesSettings();
		// The bound session's own fields, read through it: a copy of it would lose what its class reads on demand.
		const tail = keptTails.get(settingsManager) ?? aimed?.keepRecentTokens ?? (session ? roomTailOf(aimed ? { model: aimed.model, systemPrompt: aimed.systemPrompt, state: session.state } : session) : null);
		return tail === null ? settings : { ...settings, keepRecentTokens: tail };
	};
	return { settingsManager, attach: (bound) => { session = bound; }, aimAt: (aim) => { aimed = aim; }, aimedAt: () => aimed?.model ?? null };
}
