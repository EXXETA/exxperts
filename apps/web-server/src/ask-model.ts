// The model picked in Ask your rooms: kept for it alone, so it never moves the
// Memory model or a room's own. Until one is picked, the model new rooms start
// with answers, where the notes go to no account they didn't go to before: it is
// on the one that answered here last, or on the one all rooms asked chat with.
// Else the model that answered here last does, else one on the provider those
// rooms chat with. Where these are several, the only one connected does once the
// page has shown its name; else the app picks none and the person does
// (whoAnswers). A pick kept but unreadable is no pick, and
// the person picks again, so their notes never go to a model they did not choose.
// Only on the desktop: on a shared server the Memory model always does.
//
// File: <app state>/ask-your-rooms-model.json = { "schemaVersion": 1, "provider": string, "model": string, "effort"?: how hard
// it thinks here, once the person has set it, "answered"?: true where it only answered last and nobody picked it }. The effort stays when another model is picked, as a room's does.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { readAskChat } from "./ask-chat-store.js";
import { isRoomEffortLevel, type RoomEffortLevel } from "./persistent-room-effort-settings.js";
import { resolveAiDefault, type RoomModelCatalog, type RoomModelResolution } from "./room-models.js";
import { ownAiOf } from "./room-own-ai.js";
import { forEachUsageLine, type UsageRow } from "./usage-log.js";

export type AskModel = { provider: string; model: string; effort?: RoomEffortLevel };

/** Where the desktop keeps the chat with all rooms. */
export const askChatFolder = () => productAppStatePath("ask-your-rooms");
const pickFile = () => productAppStatePath("ask-your-rooms-model.json");

/** The model a question names, or null. `justPicked`: by the person, and its save is still on its way. */
export interface AskModelSent { model: AskModel | null; justPicked: boolean }
export const askModelSent = (body: { model?: unknown; modelPicked?: unknown }): AskModelSent => ({ model: askModelFrom(body.model), justPicked: body.modelPicked === true });

/** A model as a request or the file gives it, or null. */
export function askModelFrom(raw: unknown): AskModel | null {
	const { provider, model, effort } = (raw ?? {}) as Record<string, unknown>;
	return typeof provider === "string" && provider && typeof model === "string" && model ? { provider, model, ...(isRoomEffortLevel(effort) ? { effort } : {}) } : null;
}

export type AskModelPick = { is: "none" } | { is: "picked" | "answered"; model: AskModel } | { is: "unreadable" };

/** The pick kept: none made, the model, the one that answered last where none was picked, or a file that can't be read as one. */
export function readAskModelPick(): AskModelPick {
	let text: string;
	try {
		text = fs.readFileSync(pickFile(), "utf-8");
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? { is: "none" } : { is: "unreadable" };
	}
	try {
		const raw = JSON.parse(text) as { answered?: unknown } | null, model = askModelFrom(raw);
		return model ? { is: raw?.answered === true ? "answered" : "picked", model } : { is: "unreadable" };
	} catch {
		return { is: "unreadable" };
	}
}

export function writeAskModelPick({ provider, model, effort }: AskModel, answered = false): void {
	fs.mkdirSync(path.dirname(pickFile()), { recursive: true });
	writeFileAtomic(pickFile(), `${JSON.stringify({ schemaVersion: 1, provider, model, ...(effort ? { effort } : {}), ...(answered ? { answered } : {}) }, null, 2)}\n`);
}

/** So much of the usage log's end is looked through for an answer's model: tens of thousands of calls. */
const LOOK_BACK_BYTES = 16 * 1024 * 1024;

/**
 * No lock. The model that gave the last answer in the kept chat. The chat says whose it was; which model, the usage log's row
 * for it. The log alone never decides: a round table's rooms leave the same rows there, each on its own AI, and the notes of
 * the other rooms never went to those. Without a row, or with a model no longer offered, it is that provider's own
 * suggestion: the notes stay with the same company. One that can't answer otherwise is named all the same, so the page says
 * so and no other takes its place. Null where none answered.
 */
function answeredLast(catalog: RoomModelCatalog): AskModel | null {
	const kept = readAskChat(askChatFolder());
	if (kept.state !== "kept") return null;
	const answer = kept.chat.exchanges.filter((one) => one.state === "answered" && !one.sideBySide && one.provider).at(-1);
	if (answer?.state !== "answered") return null;
	// The first row since the question, as its own answer is.
	const found: AskModel[] = [];
	try {
		forEachUsageLine((line) => {
			if (found.length || !line.includes('"hivemind"')) return;
			try {
				const row = JSON.parse(line) as UsageRow;
				const by = row.kind === "hivemind" && row.provider === answer.provider && row.ts >= answer.askedAt ? askModelFrom(row) : null;
				if (by) found.push(by);
			} catch { /* A damaged line costs that row alone. */ }
		}, LOOK_BACK_BYTES);
	} catch { /* The company is known all the same. */ }
	const model = found[0] ?? null, can = model && catalog.availability(model, "memory");
	if (can && (can.ok || can.reason !== "not-offered")) return model;
	const suggested = catalog.providers.find((provider) => provider.providerId === answer.provider)?.recommended.memory;
	return suggested ? { provider: suggested.provider, model: suggested.model } : model;
}

/** An answer was given here: its model is kept, as a pick where the person had just picked it. Never throws: it is told again by the next answer. */
export function keepAnswered(model: AskModel, justPicked = false): void {
	try {
		const kept = readAskModelPick().is;
		if (kept === "none" || kept === "answered") writeAskModelPick(model, !justPicked);
	} catch { /* As above. */ }
}

/** The model that answered last, kept from here on: clearing the chat never loses it. */
function keptOrLast(catalog: RoomModelCatalog): AskModelPick {
	const kept = readAskModelPick();
	if (kept.is !== "none") return kept;
	const last = answeredLast(catalog);
	if (!last) return kept;
	keepAnswered(last);
	return { is: "answered", model: last };
}

/** The provider connected, where it is the only one. */
function onlyConnected(catalog: RoomModelCatalog): string | null {
	const ready = catalog.providers.filter((provider) => provider.ready && provider.memory.length > 0);
	return ready.length === 1 ? ready[0]!.providerId : null;
}

/** Who answers over some rooms' notes on the desktop: a model by its name (`byItself` where it only goes along with the one for new rooms); nobody until the person picks; or, with every room on one provider, a model of that one. */
export type AskAnswerer = { is: "picked"; model: AskModel; byItself?: true } | { is: "to pick" } | { is: "the rooms' own"; model: RoomModelResolution };

/**
 * No lock. `rooms`: those asked that hold notes. The model sent is the one the page showed as the question went; without a
 * pick, kept or on its way, it is only what the server had shown, maybe before a room moved, so it counts while every room is on its
 * provider, or no other is connected, or that provider answered here last.
 */
export function whoAnswers(rooms: readonly string[], { model: sent, justPicked }: AskModelSent, catalog: RoomModelCatalog): AskAnswerer {
	if (sent && justPicked) return { is: "picked", model: sent };
	const kept = keptOrLast(catalog);
	if (kept.is === "picked") return { is: "picked", model: sent ?? kept.model };
	if (kept.is === "unreadable") return sent ? { is: "picked", model: sent } : { is: "to pick" };
	const own = rooms.flatMap((room) => ownAiOf(room, catalog) ?? []);
	const providers = new Set(own.map((lock) => lock.provider));
	const last = kept.is === "answered" ? kept.model : null;
	if (sent && sent.provider === last?.provider) return { is: "picked", model: sent };
	if (sent && sent.provider === onlyConnected(catalog)) return { is: "picked", model: sent };
	if ((providers.size > 1 && (sent || !last)) || (sent && providers.size === 1 && !providers.has(sent.provider))) return { is: "to pick" };
	if (sent) return { is: "picked", model: sent };
	const newRooms = resolveAiDefault("conversation", catalog).effective;
	const readsThem = newRooms && (newRooms.provider === last?.provider || (providers.size === 1 ? providers.has(newRooms.provider) : own.length === 0 && !last));
	if (readsThem && catalog.availability(newRooms, "memory").ok) return { is: "picked", model: { provider: newRooms.provider, model: newRooms.model }, byItself: true };
	if (last) return { is: "picked", model: last };
	for (const task of ["memory", "conversation"] as const) {
		const byDefault = resolveAiDefault(task, catalog), lock = byDefault.chosen ?? byDefault.effective;
		// The Memory default stands on the provider connected first, which may be none of theirs.
		if (own.length === 0 || (lock && providers.has(lock.provider))) return { is: "the rooms' own", model: byDefault };
	}
	const chosen = own[0]!, can = catalog.availability(chosen, "memory");
	return { is: "the rooms' own", model: { stored: chosen, chosen, effective: can.ok ? chosen : null, source: "room", ...(can.ok ? {} : { reason: can.reason }) } };
}

/**
 * No lock. The model the page shows before a question over these rooms, or null where the person has to pick. The only one
 * connected is shown also where a room chats with another company's: named under the box, it reads the notes once the person asks.
 */
export function askModelShown(rooms: readonly string[], catalog: RoomModelCatalog): AskModel | null {
	const answers = whoAnswers(rooms, { model: null, justPicked: false }, catalog);
	if (answers.is === "picked") return answers.model;
	if (answers.is === "the rooms' own" && answers.model.effective) return answers.model.effective;
	return onlyConnected(catalog) && readAskModelPick().is === "none" ? catalog.firstAvailable("memory") ?? null : null;
}
