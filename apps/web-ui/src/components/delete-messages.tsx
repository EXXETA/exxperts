// Deleting a message for good: one she typed, with its answer. The server works out what goes (web-server
// forget-messages.ts); what the room already learned from it stays in Memory.

import { createContext } from "react";
import { fetchJson } from "../api";
import { confirmChoice } from "./confirm-dialog";
import { SUMMARY_GOES_LINE } from "../delete-messages-words";

/** Deletes a message of the person's own with its answer, named with the conversation that holds it; null where nobody can. */
export const DeleteFromHere = createContext<((id: string, holder: string | undefined) => void) | null>(null);

/** The earlier conversation read in place that holds the messages drawn inside it; none for this conversation's own. */
export const DeleteHolder = createContext<string | undefined>(undefined);

/** `holder`: the conversation that holds the message, as an earlier conversation read in place may hold the same id as this one. */
type DeleteWhat = { item: string; holder: string };

/** What went, by the conversation that held it: an earlier conversation read in place may hold the same ids as this one. */
export type DeletedItems = Readonly<Record<string, readonly string[]>>;

type Room = { agentId: string; conversationId: string };
/** The room open now, which may no longer be the one a question was asked in. */
export type OpenRoom = () => Room | null;

/** The question, as the person reads it. */
const QUESTION = "Delete this message and its answer?";
const STAYS_IN_MEMORY = "Anything this room already learned from them stays in Memory.";
/** After a delete that went from the chat while a file the system won't let go of yet still holds a copy. */
export const COPY_LEFT = "Deleted. A copy is still in a file, and it is removed as soon as it can be.";

/** What went, and whether a copy of it is still in a file the server removes later. */
export type DeleteDone = { removed: DeletedItems; copyLeft: boolean };

function ask<Answer>(room: Room, body: DeleteWhat & ({ room: string | undefined } | { preview: true })): Promise<Answer> {
	return fetchJson<Answer>(`/api/persistent-agents/${encodeURIComponent(room.agentId)}/threads/${encodeURIComponent(room.conversationId)}/forget-messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

/**
 * Asks once, after the server says this message can go: a refusal is shown before any question. What went, or
 * nothing, also when the person has moved on to another room or conversation meanwhile.
 */
export async function deleteExchange(room: Room, openRoom: OpenRoom, id: string, holder: string): Promise<DeleteDone> {
	const none = { removed: {}, copyLeft: false };
	const asked = await ask<{ summaryGoes?: boolean }>(room, { item: id, holder, preview: true });
	const open = openRoom();
	if (open?.agentId !== room.agentId || open.conversationId !== room.conversationId) return none;
	// A summary of the earlier chat that covers it goes too: the question says the assistant may lose that thread.
	const body = asked?.summaryGoes === true ? `${STAYS_IN_MEMORY} ${SUMMARY_GOES_LINE}` : STAYS_IN_MEMORY;
	if ((await confirmChoice({ title: QUESTION, body, confirmLabel: "Delete", danger: true })) === "cancel") return none;
	// Names the room open as the person confirms: the server takes nothing when that isn't the room asked about.
	const answer = await ask<{ removedFrom: DeletedItems; copyLeft?: boolean }>(room, { item: id, holder, room: openRoom()?.agentId });
	// One the server never had leaves the page too.
	return { removed: { ...answer.removedFrom, [holder]: [id, ...(answer.removedFrom[holder] ?? [])] }, copyLeft: answer.copyLeft === true };
}
