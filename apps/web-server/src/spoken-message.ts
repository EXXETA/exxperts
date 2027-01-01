// What the model is told about a message the person spoke instead of typed
// (voice.ts). One line in front of the message, only on the way to the model,
// like the server's other notes (cut-answer-note.ts): the bubble, the saved
// conversation, learning and the consent text keep the person's own words.
// Pure, so its smoke runs it in plain node.

import type { RoomEffortLevel } from "./persistent-room-effort-settings.js";

export const SPOKEN_CONVERSATION_OPEN = "[SPOKEN CONVERSATION]";
export const SPOKEN_CONVERSATION_CLOSE = "[/SPOKEN CONVERSATION]";

/**
 * It asks for a beginning a voice can read, and for everything else to stand
 * below it as in any chat: a table asked for by voice is still wanted as a
 * table. The page says only the beginning aloud, and works out where that ends
 * by itself (answer-aloud.ts), so an AI that ignores this is no lump of sound.
 * The languages are in it because the recogniser writes any other one down as
 * something in these four, and the AI is the one who notices.
 * A note made before the first word is a silence for whoever waits, so it comes last.
 * The first sentence is short because the voice begins once it is finished, and the AI is asked not to think where nothing
 * has to be worked out: with both, a first sentence stood a quarter sooner, and as many answers were right.
 * And whoever wants to hang up is understood by the AI where the page's own words miss it (goodbye.ts).
 * That it is a call stands at both ends. Told only that the user "is talking with you", a small AI took it for a typed
 * chat and said that voice doesn't work, while it was being heard; the last sentence is the one it goes by, right before
 * the person's words.
 * Nothing about narrating steps: the page says what a step does from the step
 * itself. Per message rather than in the start text, because a typed message in
 * the same conversation is answered in text.
 */
export const SPOKEN_CONVERSATION_HINT = `${SPOKEN_CONVERSATION_OPEN} The user has called you and is talking with you right now: a voice reads out the beginning of your answer, and the whole of it stands in the chat. Begin with one to three short sentences that already answer, as you would say them on the phone. The first has at most eight words and is part of the answer itself, not an opening such as "sure" or "good question", because they wait in silence until it is written. Answer at once, without thinking it over first; only what truly has to be worked out, such as a sum or a date, or needs a tool, may take a moment. Use plain words, no markdown, no list, in the user's language. If that answers it, stop there. Only if the user asked for more than that, such as a table, a list, a plan, a draft, code or details, write it below, after an empty line, complete and well formatted, without repeating the beginning. A tool that only remembers or notes something comes after the answer, never before it, and the answer is not repeated after it. If the user wants to end the call, also where that was misheard, as in "hang up the cord", answer with one short goodbye in the user's language and nothing else: the call then ends by itself. Never claim in any other way that you hang up. The conversation understands and speaks only English, German, French and Spanish. If the user asks to talk in another language, or the message reads like another language that was misheard, say that in one sentence, in the language you were talking in, and don't guess what was meant. This is a voice call and voice works here: never say otherwise. ${SPOKEN_CONVERSATION_CLOSE}`;

/** How hard the model thinks before a spoken answer: a voice that waits ten seconds is no conversation. */
export const SPOKEN_TURN_EFFORT: RoomEffortLevel = "low";

// Named here rather than read from the settings file: that one looks up the data folder as it loads, and this
// file is also loaded where only the words of a message matter.
const QUICK_ENOUGH: readonly RoomEffortLevel[] = ["off", "minimal", SPOKEN_TURN_EFFORT];

export function thinksLongerThanTalk(level: RoomEffortLevel): boolean {
	return !QUICK_ENOUGH.includes(level);
}

type OnPayload = (payload: unknown, ...rest: any[]) => unknown;

/**
 * A spoken turn asks for no summary of the AI's thinking: nobody reads it
 * while they listen, and the answer begins only once it is written. The AI
 * thinks just as much. Called for every turn, so a typed one shows it again.
 */
export function withoutThinkingSummary(agent: { onPayload?: OnPayload }, spoken: boolean): void {
	const now = agent.onPayload as (OnPayload & { typed?: { onPayload?: OnPayload } }) | undefined;
	const typed = now?.typed ?? { onPayload: now };
	if (!spoken) {
		agent.onPayload = typed.onPayload;
		return;
	}
	agent.onPayload = Object.assign(async (payload: unknown, ...rest: unknown[]) => {
		const asked = ((await typed.onPayload?.(payload, ...rest)) ?? payload) as { thinking?: { display?: string } };
		return asked.thinking?.display === "summarized" ? { ...asked, thinking: { ...asked.thinking, display: "omitted" } } : asked;
	}, { typed });
}

/** The person's message as the model gets it, with the line in front when it was spoken. */
export function withSpokenConversationHint(text: string, spoken: boolean): string {
	return spoken ? `${SPOKEN_CONVERSATION_HINT}\n\n${text}` : text;
}

export const NOT_SPOKEN_OPEN = "[NOT SPOKEN]";
export const NOT_SPOKEN_CLOSE = "[/NOT SPOKEN]";

/**
 * In front of the first message after a call that wasn't spoken. The line above stays with every spoken message, as the
 * chat an AI was sent once never changes, so each later request says over and over that the user is on the phone and wants
 * short sentences without markdown.
 */
export const NOT_SPOKEN_HINT = `${NOT_SPOKEN_OPEN} This message was not spoken, and its answer is read, not heard. What stands in front of the spoken messages above, about a call and how to answer in one, holds for those alone: answer this one, and what follows it, as in any written chat. ${NOT_SPOKEN_CLOSE}`;

const saidIn = (content: unknown): string => typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n") : "";

/** Whether the AI last heard that the user is in a call, in the messages it is sent. */
export function callStillStands(messages: ReadonlyArray<{ role?: string; content?: unknown }>): boolean {
	for (const message of [...messages].reverse()) {
		if (message.role !== "user") continue;
		const text = saidIn(message.content);
		if (wasSpoken(text)) return true;
		if (text.includes(`${NOT_SPOKEN_OPEN} `)) return false;
	}
	return false;
}

/** A message that wasn't spoken as the model gets it, with the line in front when `messages`, the chat before it, ends in a call. */
export function withCallOver(text: string, messages: ReadonlyArray<{ role?: string; content?: unknown }>): string {
	return callStillStands(messages) ? `${NOT_SPOKEN_HINT}\n\n${text}` : text;
}

/** A message as the model gets it: with the line of a spoken one, or, the first time after a call, with the one that says it isn't. */
export const withHowItCame = (text: string, spoken: boolean, messages: Parameters<typeof withCallOver>[1]): string => (spoken ? withSpokenConversationHint(text, true) : withCallOver(text, messages));

const CALL_LINES = /^\[(SPOKEN CONVERSATION|NOT SPOKEN)\] .*\[\/\1\]\n\n/m;

/** The chat as whoever writes its summary reads it: what was said, without how to answer in a call, which a summary could keep as the user's wish. */
export function withoutCallHints<T extends { role?: string; content?: unknown }>(messages: readonly T[]): T[] {
	return messages.map((message) => {
		if (message.role !== "user") return message;
		if (typeof message.content === "string") return { ...message, content: message.content.replace(CALL_LINES, "") };
		if (!Array.isArray(message.content)) return message;
		return { ...message, content: message.content.map((part) => (typeof part?.text === "string" ? { ...part, text: part.text.replace(CALL_LINES, "") } : part)) };
	});
}

/** Whether a message, with whatever else the server put in front of it, was spoken. */
export function wasSpoken(wire: string): boolean {
	return wire.includes(`${SPOKEN_CONVERSATION_OPEN} `);
}

/** The message without the line `withSpokenConversationHint` or `withCallOver` put in front of it; any other text comes back as it is. */
export function withoutSpokenConversationHint(text: string): string {
	for (const [open, end] of [[SPOKEN_CONVERSATION_OPEN, SPOKEN_CONVERSATION_CLOSE], [NOT_SPOKEN_OPEN, NOT_SPOKEN_CLOSE]] as const) {
		if (!text.startsWith(`${open} `)) continue;
		const at = text.indexOf(`${end}\n\n`);
		return at < 0 ? text : text.slice(at + end.length + 2);
	}
	return text;
}
