/**
 * The chat's way to a new room. Where the person's own message plainly asks for one, it is made at once and stands under
 * the answer as a line that opens it; anywhere else its AI only fills it in, and the person makes it with one press on the
 * card (web-ui room-offer.tsx). Both go the way of "Copy this room" with nothing ticked (room-from-room.ts).
 */
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { Type } from "typebox";
import { lastOwnWords } from "../room-web-reader.js";
import { readRoomOffer, ROOM_OFFER_TOOL, type RoomOffer } from "./room-offer.js";
import { wishStands } from "./room-wish.js";
import { type Chat, notGiven } from "./task-offer-tool.js";

/** Makes the room now, as a press on its card would: the name it has, or why it wasn't made. */
export type MakeRoom = (offer: RoomOffer, callId: string) => Promise<{ name: string } | "name taken" | "not made">;

const same = (one: RoomOffer, other: RoomOffer): boolean => one.name.toLowerCase() === other.name.toLowerCase() || (one.job !== "" && one.job === other.job);

/** The card from before the person's last message that this one takes the place of: the same room, by its name or its first job. */
function replacedBy(offer: RoomOffer, chat: Chat): string | undefined {
	const before = chat.slice(0, chat.map(({ message }) => message?.role).lastIndexOf("user"));
	const drawn = new Set(before.flatMap(({ message }) => { const { role, toolCallId, isError } = (message ?? {}) as { role?: string; toolCallId?: string; isError?: boolean }; return role === "toolResult" && isError !== true && toolCallId ? [toolCallId] : []; }));
	const calls = before.flatMap(({ message }) => (message?.role === "assistant" && Array.isArray(message.content) ? message.content : [])) as Array<{ type?: string; id: string; name?: string; arguments?: unknown }>;
	return calls.filter((call) => {
		if (call?.type !== "toolCall" || call.name !== ROOM_OFFER_TOOL || !drawn.has(call.id)) return false;
		const was = readRoomOffer(call.arguments);
		return !("problem" in was) && same(was, offer);
	}).at(-1)?.id;
}

export function createRoomOfferTool(make: MakeRoom | null): ToolDefinition<any, any> {
	return {
		name: ROOM_OFFER_TOOL,
		label: "suggest a new room",
		description: "A new room for the person, only when they ask for one. Ask first only if they give neither a name nor what it's for.",
		promptSnippet: "Make a new room the person asked for",
		parameters: Type.Object({
			name: Type.String({ description: "One to four words" }),
			job: Type.Optional(Type.String({ description: "Its first message, as the person would write it, with all it needs from here: it doesn't see this chat. Leave out if they named no work" })),
		}),
		execute: async (id: string, given: unknown, _signal: unknown, _onUpdate: unknown, ctx: { sessionManager?: { getBranch?(): Chat } } | undefined) => {
			const chat = ctx?.sessionManager?.getBranch?.() ?? [];
			// Thrown, so the chat draws no card for it.
			if (!lastOwnWords(chat).trim()) throw new Error("Nobody asked for a room just now, so none was filled in.");
			const offer = readRoomOffer(given);
			if ("problem" in offer) throw new Error(offer.problem);
			// The first job is sent as the person's own words, which free the sites they name: those this room may open are not the new one's.
			const strange = notGiven(offer.job, chat, []);
			if (strange.length > 0) throw new Error(`The person never wrote ${strange.join(", ")}, and the new room would take it as theirs. Leave it out, or ask them to write it.`);
			const made = make && wishStands(chat, id) ? await make(offer, id) : "not made";
			if (made === "name taken") throw new Error(`There is a room called “${offer.name}” already, so none was made. Tell the person, and ask whether it should have another name.`);
			const along = `${offer.job ? "Its first job waits in its message box, for them to send. " : ""}None of this room's notes or files go along; if they want them there too, tell them of “Copy this room” in this room's settings.`;
			if (made !== "not made") return { content: [{ type: "text" as const, text: `The room “${made.name}” is made, and the person sees a line that opens it. ${along} Say so in one short sentence, without its first job.` }], details: { made: true } };
			const replaces = replacedBy(offer, chat);
			return { content: [{ type: "text" as const, text: `No room is made yet: the person sees a card with Create, and the room exists once they press it. ${along} Say in one short sentence that the new room is filled in and that Create makes it. Never say that you made it, and don't repeat the card.` }], details: replaces ? { replaces } : {} };
		},
	};
}
