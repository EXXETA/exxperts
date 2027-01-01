/**
 * Whether the person's last message plainly asks for a new room, so that the room makes it at once (room-offer-tool.ts).
 * Judged by code, not by the AI, which a mail or a page may have misled. Any other wording gets the card with Create.
 */
import { SCHEDULED_PROMPT_MARK } from "../memory-off-marks.js";
import { conversationReadBesidesThePerson } from "../persistent-room-forget-tool.js";
import { MEMORY_RECALL_TOOL_NAME } from "../persistent-room-memory-recall-tool.js";
import { lastOwnWords } from "../room-web-reader.js";
import type { Chat } from "./task-offer-tool.js";

const LONGEST = 500;
const OPENING = /^(?:(?:ok|okay|yes|hey|hi|hello|please|now|and|so|also|then|great|thanks|uh|um|ja|gut|super|danke|bitte|hallo|und|dann|jetzt)[\s,!:.]+)*/iu;
/** A sentence that starts by asking for a room, in English or German. */
const ASKS = [
	/^(?:(?:can|could|would|will) you (?:please |also |just |\p{L}+ly )?|let['’]?s |i(?: want| would like| need|['’]d like) (?:you )?to )?(?:make|create|open|start|set up|add|build|give|turn|have|get)\b.*\b(?:an?|another|new|own|separate)\s(?:[\p{L}-]+\s){0,2}room\b/iu,
	/^(?:i (?:want|need|would like)|i['’]d like|(?:can|could|may) (?:i|we) (?:have|get)|(?:this|that|it) (?:needs|should (?:be|get|have))) (?:an?|another|my own|its own)\s(?:[\p{L}-]+\s){0,2}room\b/iu,
	/^(?:an? )?(?:new|separate) room (?:for|called|named|about)\b/iu,
	/^(?:(?:kannst|könntest|würdest) du|lass uns|ich (?:will|möchte|brauche|hätte)|(?:mach|erstell|leg|öffne|eröffne|richte|bau|starte|gib)\p{L}*)\s.*\b(?:neue[nr]?|eigene[nr]?|weitere[nr]?|extra|einen|nen)\s(?:[\p{L}-]+\s){0,2}raum\b/iu,
	/^(?:ein )?neuer raum (?:für|namens|zu|zum|zur)(?!\p{L})/iu,
];
/** Asked for later, on a condition, or not at all. */
const HELD_BACK = /(?<!\p{L})(?:not|never|don['’]?t|if|when|once|unless|until|later|nicht|kein\p{L}*|wenn|falls|sobald|später)(?!\p{L})/iu;

export function asksForRoom(words: string): boolean {
	if (words.length > LONGEST || words.trim().includes("\n") || HELD_BACK.test(words)) return false;
	return words.split(/(?<=[.!?;])\s+/u).some((sentence) => { const said = sentence.trim().replace(OPENING, ""); return ASKS.some((asks) => asks.test(said)); });
}

/**
 * The wish is the person's own, and since they wrote it the room read nothing but its notes: no mail, page or file, none
 * that came with the message, no words of others in it, and no search of the AI's company. Whatever can't be told counts
 * as read. A scheduled task's words are nobody's wish of now.
 */
export function wishStands(chat: Chat, callId: string): boolean {
	const asked = chat.map(({ message }) => message?.role).lastIndexOf("user"), since = chat.slice(asked);
	if (asked < 0 || (chat[asked - 1]?.type === "custom" && chat[asked - 1]?.customType === SCHEDULED_PROMPT_MARK) || since.some(({ type }) => type === "compaction")) return false;
	const wish = since[0]!.message!.content;
	if (Array.isArray(wish) && wish.some((part: { type?: string }) => part?.type !== "text")) return false;
	const calls = since.flatMap(({ message }) => (message?.role === "assistant" && Array.isArray(message.content) ? message.content : [])).filter((part: { type?: string; name?: string }) => part?.type === "toolCall" && part.name !== MEMORY_RECALL_TOOL_NAME) as Array<{ id?: string }>;
	if (calls.length !== 1 || calls[0]!.id !== callId) return false;
	// The calls are judged above; what else was read stands in the other messages.
	const others = since.flatMap((entry) => (entry.type === "custom_message" ? [{ ...entry, role: "custom" }] : entry.message && entry.message.role !== "toolResult" ? [entry.message] : []));
	return !conversationReadBesidesThePerson(others) && asksForRoom(lastOwnWords(chat));
}
