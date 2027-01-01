// "Notes by": which AI takes the notes, for the rooms on each connected AI and for one room (memory-learn-small-model.ts).
// A pick on another AI than the chat's sends what is said there to that one too, so it is taken only with the person's
// word that they saw this (`alsoTo`, the provider it then goes to); nothing here picks one by itself.

import type { FastifyReply, FastifyRequest } from "fastify";

import { askNotesModelAgain, measuredForNotes, notesByForAllRooms, notesByOf, pickForAllRooms, pickOfRoom, setPickForAllRooms, setPickForRoom, smallModelBeside, smallModelSuggested, testedForNotes, tooWeakForNotes, windowOf, LEARN_MIN_WINDOW, type NotesBy, type NotesPick } from "./memory-learn-small-model.js";
import { NOTES_BY_ELSEWHERE, type NotesByView, type NotesModel } from "./memory-learn-status-answer.js";
import { persistentAgentModelLocksEqual, type PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { getPersistentAgentRuntimeState, hasNoModelYet } from "./persistent-agent-store.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { catalogModelNames, createRoomModelCatalog, parseModelLock, resolveRoomModel, type RoomModelCatalog } from "./room-models.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "./room-status.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

const refuse = (statusCode: number, error: string, code?: string) => Object.assign(new Error(error), { statusCode, code });

function namer(catalog: RoomModelCatalog): (lock: PersistentAgentModelLock) => NotesModel {
	const names = catalogModelNames(catalog);
	return (lock) => ({ provider: lock.provider, model: lock.model, name: names.model(lock), on: names.provider(lock.provider), ...(testedForNotes(lock) ? { tested: true as const } : {}), ...(tooWeakForNotes(lock) ? { weak: true as const } : {}) });
}

function viewOf(chat: PersistentAgentModelLock, stands: NotesBy, pick: NotesPick | null, catalog: RoomModelCatalog): NotesByView {
	const name = namer(catalog);
	const measured = measuredForNotes(chat.provider);
	const small = measured ? smallModelBeside(chat, catalog) : null;
	const suggested = measured ? null : smallModelSuggested(chat.provider, catalog.providers.find((provider) => provider.providerId === chat.provider)?.conversation ?? [], catalog);
	return {
		beside: chat.provider,
		on: catalogModelNames(catalog).provider(chat.provider),
		pick: pick === null || pick === "chat" ? pick : name(pick),
		now: stands.lock && name(stands.lock),
		...(stands.gone ? { gone: name(stands.gone) } : {}),
		...(small ? { byDefault: name(small) } : {}),
		...(suggested && !persistentAgentModelLocksEqual(suggested, chat) ? { suggested: name(suggested) } : {}),
	};
}

/** No lock. One row for each AI that rooms can chat with now. */
export function notesByRows(catalog = createRoomModelCatalog()): NotesByView[] {
	return catalog.providers.filter((provider) => provider.ready && provider.conversation.length > 0).map((provider) => {
		// The rooms on it chat with any of its models, so none is named as the chat's.
		const chat = { provider: provider.providerId, model: "" };
		return viewOf(chat, notesByForAllRooms(chat, catalog), pickForAllRooms(chat.provider), catalog);
	});
}

function chatOf(agentId: string, catalog: RoomModelCatalog): PersistentAgentModelLock | null {
	const conversationId = getPersistentAgentRuntimeState(agentId).activeThreadId;
	const model = conversationId ? getPersistentAgentThread(agentId, conversationId)?.model : undefined;
	// A room without a chat yet is asked about the model its first one will run on.
	return model && !hasNoModelYet(model) ? { provider: model.provider, model: model.model } : resolveRoomModel(agentId, "conversation", catalog).effective;
}

/** No lock. Null: the room has no model to chat with yet. */
export function notesByRoom(agentId: string, catalog = createRoomModelCatalog()): NotesByView | null {
	const chat = chatOf(agentId, catalog);
	if (!chat) return null;
	const stands = notesByOf(agentId, chat, catalog);
	const follows = notesByForAllRooms(chat, catalog).lock;
	const name = namer(catalog);
	return { ...viewOf(chat, stands, pickOfRoom(agentId, chat, catalog), catalog), room: { chat: name(chat).name, ...(tooWeakForNotes(chat) ? { weak: true as const } : {}), follows: follows && name(follows) } };
}

/** What a request picked, checked: null takes the pick back. */
function pickFrom(body: unknown, beside: string, catalog: RoomModelCatalog): NotesPick | null {
	const { pick, alsoTo } = (body ?? {}) as { pick?: unknown; alsoTo?: unknown };
	if (pick === null || pick === "chat") return pick;
	let lock: PersistentAgentModelLock;
	try {
		lock = parseModelLock(pick);
	} catch {
		throw refuse(400, "pick must be null, \"chat\" or a model");
	}
	const name = namer(catalog)(lock);
	const can = catalog.availability(lock, "conversation");
	if (!can.ok) throw refuse(409, can.reason === "signed-out" ? `${name.on} isn't connected. Connect it first, or choose another AI.` : `${name.name} isn't offered any more. Choose another AI.`);
	if (!(windowOf(lock, catalog) >= LEARN_MIN_WINDOW)) throw refuse(409, `${name.name} can't read enough at once to take notes. Choose another AI.`);
	if (lock.provider !== beside && alsoTo !== lock.provider) throw refuse(409, `What is said in the chat would then go to ${name.on} too.`, NOTES_BY_ELSEWHERE);
	askNotesModelAgain(lock);
	return lock;
}

const refused = (reply: FastifyReply, error: unknown) => {
	const { statusCode, code, message } = error as Error & { statusCode?: number; code?: string };
	return reply.code(statusCode ?? 500).send({ error: message, ...(statusCode && code ? { code } : {}) });
};

app.get("/api/notes-by", async (_req, reply) => (isSharedServer() ? reply.code(404).send({ error: "Not found" }) : { rows: notesByRows() }));

app.put("/api/notes-by", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	try {
		const catalog = createRoomModelCatalog();
		const beside = (req.body as { beside?: unknown } | null)?.beside;
		if (typeof beside !== "string" || !catalog.providers.some((provider) => provider.providerId === beside && provider.ready)) throw refuse(409, "This AI isn't connected any more.");
		const pick = pickFrom(req.body, beside, catalog);
		// The model the app takes by itself is kept as no pick, so a newer one that proves as good may follow it.
		const byItself = measuredForNotes(beside) ? smallModelBeside({ provider: beside, model: "" }, catalog) : null;
		setPickForAllRooms(beside, pick && pick !== "chat" && byItself && persistentAgentModelLocksEqual(pick, byItself) ? null : pick);
		return { rows: notesByRows(catalog) };
	} catch (error) {
		return refused(reply, error);
	}
});

type RoomRequest = FastifyRequest<{ Params: { id: string } }>;
async function forRoom(req: RoomRequest, reply: FastifyReply, act: (id: string) => NotesByView | null): Promise<unknown> {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	let id: string;
	try {
		id = getUsablePersistentAgentStatusForNormalUse(req.params.id.trim()).id;
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
	try {
		return { notesBy: act(id) };
	} catch (error) {
		return refused(reply, error);
	}
}

app.get<{ Params: { id: string } }>("/api/persistent-agents/:id/memory/learn-model", (req, reply) => forRoom(req, reply, (id) => notesByRoom(id)));

app.put<{ Params: { id: string } }>("/api/persistent-agents/:id/memory/learn-model", (req, reply) =>
	forRoom(req, reply, (id) => {
		const catalog = createRoomModelCatalog();
		const chat = chatOf(id, catalog);
		if (!chat) throw refuse(409, "This room has no AI yet. Choose its model first.");
		// Its chat may have moved to another AI since the page asked, and with it what the pick means.
		const beside = (req.body as { beside?: unknown } | null)?.beside;
		if (beside !== undefined && beside !== chat.provider) throw refuse(409, "This room's chat runs on another AI now. Look again, then choose.");
		setPickForRoom(id, pickFrom(req.body, chat.provider, catalog), chat.provider);
		return notesByRoom(id, catalog);
	}),
);
