// The numbers a one-chat room shortens by: the mark, the net, the kept tail,
// and whether the room gives the runtime its tail, for one model and one start
// text. Every number is in the app's estimated tokens (token-estimate.ts), but the
// cap on the net holds in the provider's own count too (chatMeasured); a
// window is turned into them by the model's factor, as the app's fit checks do.
//
// The mark is 40% of what the window leaves after the start text, between a
// floor for small models and a cap the bench sets, and never so high that the
// net (twice the mark) leaves less than a margin under the runtime's limit. On
// the smallest windows, where that leaves less than the floor, the room keeps
// about half the room left and shortens that margin before the runtime's limit.

import { calculateContextTokens, estimateTokens as estimateMessageTokens, type SessionEntry } from "@exxeta/exxperts-runtime";
import { estimateTokens, modelTokenFactor } from "./token-estimate.js";

type ChatMessage = Parameters<typeof estimateMessageTokens>[0];

export const MARK_SHARE = 0.4;
export const MARK_FLOOR = 8_000;
export const MARK_CAP = 60_000; // until the bench sets it; the one home: no other file holds a cap
export const RUNTIME_RESERVE = 16_384; // the runtime's default reserve
export const RUNTIME_KEPT_TAIL = 20_000; // the runtime's default kept tail (compaction.ts DEFAULT_COMPACTION_SETTINGS)
export const SMALLEST_MARGIN = 1_000; // set from the trial's case b
/** Whether the net takes a cut holding what is still to be learned. false: it waits for the learn. What no learn will ever take isn't waited for (room-shortening.ts nothingLeftToLearn). Every caller reads this one constant. */
export const NET_CUTS_UNLEARNED = false;
/** Whether the net summarises the older part of a chat with Memory off, whose every message would otherwise read the whole chat until the model is full. false leaves such a chat whole until then. */
export const NET_CUTS_MEMORY_OFF = true;

export interface RoomNumbers {
	window: number; // contextWindow / modelTokenFactor(model)
	startText: number;
	runtimeLimit: number; // (contextWindow - RUNTIME_RESERVE) / modelTokenFactor(model)
	chatRoom: number; // runtimeLimit - startText
	smallest: boolean; // min(MARK_CAP, max(MARK_FLOOR, MARK_SHARE * (window - startText)), (chatRoom - SMALLEST_MARGIN) / 2) < MARK_FLOOR
	mark: number; // that value; on the smallest windows chatRoom - keptTail
	net: number; // 2 * mark; on the smallest windows chatRoom - SMALLEST_MARGIN
	keptTail: number; // floor(mark / 3); on the smallest windows floor(chatRoom / 2)
	roomGivesTail: boolean; // smallest, or chatRoom < 2 * RUNTIME_KEPT_TAIL, or RUNTIME_KEPT_TAIL > net / 2
}

/**
 * The smallest chat a shortening still works in: a summary at the runtime's cap
 * (compaction.ts generateSummary: 0.8 of its reserve) and SMALLEST_MARGIN for
 * her next message and its answer.
 */
export const CHAT_MIN = Math.floor(0.8 * RUNTIME_RESERVE) + SMALLEST_MARGIN;

const runtimeLimitOf = (model: { provider: string; model: string; contextWindow: number }) => Math.floor((model.contextWindow - RUNTIME_RESERVE) / modelTokenFactor(model));

/**
 * The notes a start text holds even where the chat then has less than MARK_FLOOR: this many tokens, but never more than
 * a quarter of what the window leaves the chat with no note in it. A window up to about 35,000 tokens has less than that
 * floor to begin with, and a room there once showed none of its two notes and said it knew nothing.
 */
const NOTES_ALWAYS = 1_000;
export const notesAlways = (chatWithoutNotes: number): number => Math.max(0, Math.min(NOTES_ALWAYS, Math.floor(chatWithoutNotes / 4)));

/**
 * Pure. What a room's system prompt may hold on one model, its tools counted, so
 * the chat keeps its room under the runtime's own limit: notes in view are cut
 * to `notesLimit`, down to `notesAlways`, so the chat keeps MARK_FLOOR and the start text
 * stays within `budget` (the start check's, checkpointPromptTokenBudget), so a
 * cut start text is never refused; past `chatMinLimit` even a shortening has no
 * room, and at `promptLimit` the chat has none. The boot builder, its start check, a shortening's close and a new
 * conversation's model pick all read this one fit.
 */
export function startTextFit(model: { provider: string; model: string; contextWindow: number }, tools: number, budget: number): { notesLimit: number; chatMinLimit: number; promptLimit: number } {
	const runtimeLimit = runtimeLimitOf(model);
	return { notesLimit: Math.min(runtimeLimit - MARK_FLOOR - tools, budget), chatMinLimit: runtimeLimit - CHAT_MIN - tools, promptLimit: Math.min(runtimeLimit - tools, budget) };
}

/** Pure. The numbers for one model and one start text. */
export function roomNumbers(model: { provider: string; model: string; contextWindow: number }, startText: number): RoomNumbers {
	const factor = modelTokenFactor(model);
	const window = Math.floor(model.contextWindow / factor);
	const runtimeLimit = runtimeLimitOf(model);
	const chatRoom = runtimeLimit - startText;
	const share = Math.min(MARK_CAP, Math.max(MARK_FLOOR, Math.floor(MARK_SHARE * (window - startText))), Math.floor((chatRoom - SMALLEST_MARGIN) / 2));
	const smallest = share < MARK_FLOOR;
	const keptTail = smallest ? Math.floor(chatRoom / 2) : Math.floor(share / 3);
	const mark = smallest ? chatRoom - keptTail : share;
	const net = smallest ? chatRoom - SMALLEST_MARGIN : 2 * share;
	const roomGivesTail = smallest || chatRoom < 2 * RUNTIME_KEPT_TAIL || RUNTIME_KEPT_TAIL > net / 2;
	return { window, startText, runtimeLimit, chatRoom, smallest, mark, net, keptTail, roomGivesTail };
}

/**
 * The start text, as the model counts it before any chat: the system prompt as
 * the session sends it plus the tool definitions as sent, the same count as
 * ai-models.ts's uncountedPromptTokens. With no bound session, the
 * conversation's stored start text and a number for the tools. Pure.
 */
export function startTextTokens(systemPrompt: string, tools: number | ReadonlyArray<{ name: string; description?: string; parameters?: unknown }>): number {
	const toolTokens = typeof tools === "number" ? tools : estimateTokens(JSON.stringify(tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }))));
	return estimateTokens(systemPrompt) + toolTokens;
}

/**
 * What the chat model reads beyond the start text: the runtime's own estimate
 * summed over the session's messages, a kept summary included. Every item
 * counts in full, never learning's 4,000-character cut. Pure.
 */
export function chatInView(messages: readonly ChatMessage[]): number {
	let total = 0;
	for (const message of messages) total += estimateMessageTokens(message);
	return total;
}

/** The most the provider's count is taken for, as a multiple of the estimate: one that reports far more counts something else. */
const MEASURED_AT_MOST = 2;

/** What the model read and wrote with the path's last answer, by the provider's count; null where none came since the chat was last shortened. Pure. */
export function lastAnswerRead(branch: readonly SessionEntry[]): number | null {
	for (let index = branch.length - 1; index >= 0; index -= 1) {
		const entry = branch[index]!;
		if (entry.type === "compaction") return null;
		if (entry.type !== "message" || entry.message.role !== "assistant" || entry.message.stopReason === "aborted" || entry.message.stopReason === "error") continue;
		const read = entry.message.usage ? calculateContextTokens(entry.message.usage) : 0;
		// An answer carried over from a closed part reads no usage: what it measured was the chat before.
		return read > 0 ? read : null;
	}
	return null;
}

/** The chat in view by the provider's count, from its count of the last answer (`read`), the start text included; never less than the estimate. Pure. */
export function chatMeasured(view: number, startText: number, read: number | null): number {
	if (!read || startText + view <= 0) return view;
	return Math.floor(view * Math.min(MEASURED_AT_MOST, Math.max(1, read / (startText + view))));
}

/**
 * At or past the net: by the estimate, or, where the provider's own count is higher (`measured`), at the net's cap. A
 * chat pays for what the provider counts, which on Claude is up to twice the estimate. Pure.
 */
export function atNet(view: number, numbers: RoomNumbers, measured: number = view): boolean {
	return view >= numbers.net || measured >= 2 * MARK_CAP;
}

/** At or past the net, and the cut learned, or netCutsUnlearned. Pure. */
export function shortensAtNet(view: number, numbers: RoomNumbers, cutLearned: boolean, netCutsUnlearned: boolean = NET_CUTS_UNLEARNED, measured: number = view): boolean {
	return atNet(view, numbers, measured) && (cutLearned || netCutsUnlearned);
}
