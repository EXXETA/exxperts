/**
 * An Ask your rooms chat as the server keeps it (ask-chat-store.ts) and the
 * page shows it, and how much of it goes back to the model with a follow-up:
 * the page's cut and the route's rule, in one place both import. Pure, and
 * browser-safe: no file and no clock is read here.
 *
 * The route keeps today's rule: earlier answers only from the provider that
 * answers now, then the last ASK_HISTORY_MESSAGES messages, each cut to
 * ASK_HISTORY_MESSAGE_CHARS. The page sends the stretch from the
 * ASK_HISTORY_MESSAGES-th last question on, each message cut the same way.
 * Every question is a message the route keeps, so the route's last messages
 * always fall inside that stretch: the model gets what it got when the page
 * sent the whole chat, and a request stays small however long the chat grows.
 */

import type { RoundTable } from "./round-table.js";

/** The rooms a question was asked of: every room the person sees, or these ids. */
export type AskRooms = "all" | string[];

/** Where in an answer's text a room was named as the source: the room's id, and how many characters stand before it. */
export interface AskMark { at: number; room: string }

/** `sideBySide`: each room answers by itself (round-table.ts); its answer is the comparison, and `table` has it all. */
export type ExchangeBase = { id: string; question: string; askedAt: number; sideBySide?: true };
export type AskExchange =
	| (ExchangeBase & { state: "asking" })
	| (ExchangeBase & { state: "answered"; answer: string; sources: string[]; provider: string; note?: string; table?: RoundTable; /** Where the answer names a room it took something from. */ marks?: AskMark[]; /** Stopped before it named the room its last words are from: every room whose notes were read for it. No page shows them. */ mayBeOf?: string[] })
	| (ExchangeBase & { state: "failed"; message: string })
	/** Still asking long after any answer could have come: the server that ran it stopped. */
	| (ExchangeBase & { state: "cut" });

/** Under a question that was stopped: alone where nothing was written yet, else as the last words of the answer's note. */
export const ASK_STOPPED = "Stopped.";
export const askWasStopped = (e: AskExchange): boolean => e.state === "answered" && e.note?.endsWith(ASK_STOPPED) === true;

export type AskChat = { chatId: string; version: number; rooms: AskRooms; exchanges: AskExchange[] };

export const ASK_HISTORY_MESSAGES = 6;
export const ASK_HISTORY_MESSAGE_CHARS = 1500;
/** The most a question can hold: the box takes no more, and the server keeps no more. */
export const ASK_QUESTION_CHARS = 2000;

/** How long a model has for its answer: longer where it is set to think hard. */
export const askAnswerMs = (effort: string | undefined): number => (effort && ["high", "xhigh", "max"].includes(effort) ? 180_000 : 60_000);

/** One message of the chat as the page sends it: a question, or an answer with the provider that gave it. */
export type AskHistoryMessage = { role: "user" | "assistant"; content: string; provider?: string };

/** The page's cut: from the ASK_HISTORY_MESSAGES-th last question on, each message cut. */
export function askHistoryToSend(messages: readonly AskHistoryMessage[]): AskHistoryMessage[] {
	let questions = 0;
	let from = 0;
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i]!.role !== "user") continue;
		questions++;
		from = i;
		if (questions === ASK_HISTORY_MESSAGES) break;
	}
	return messages.slice(from).map((m) => ({ ...m, content: m.content.slice(0, ASK_HISTORY_MESSAGE_CHARS) }));
}

/** The route's rule, on the history a request sent: what the model is given, oldest first. */
export function askHistoryForModel(raw: unknown, provider: string): Array<{ role: "Assistant" | "You"; content: string }> {
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((m): m is { role: string; content: string; provider?: unknown } => !!m && typeof (m as { content?: unknown }).content === "string")
		.filter((m) => m.role !== "assistant" || m.provider === provider)
		.slice(-ASK_HISTORY_MESSAGES)
		.map((m) => ({ role: m.role === "assistant" ? "Assistant" : "You", content: String(m.content).slice(0, ASK_HISTORY_MESSAGE_CHARS) }));
}
