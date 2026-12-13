// The numbers a one-chat room shortens by: the mark, the net, the kept tail,
// and whether the room gives the runtime its tail, for one model and one start
// text. Every number is in the app's estimated tokens (token-estimate.ts); a
// window is turned into them by the model's factor, as the app's fit checks do.
//
// The mark is 40% of what the window leaves after the start text, between a
// floor for small models and a cap the bench sets, and never so high that the
// net (twice the mark) leaves less than a margin under the runtime's limit. On
// the smallest windows, where that leaves less than the floor, the room keeps
// about half the room left and shortens that margin before the runtime's limit.

import { estimateTokens as estimateMessageTokens } from "@exxeta/exxperts-runtime";
import { estimateTokens, modelTokenFactor } from "./token-estimate.js";

type ChatMessage = Parameters<typeof estimateMessageTokens>[0];

export const MARK_SHARE = 0.4;
export const MARK_FLOOR = 8_000;
export const MARK_CAP = 60_000; // until the bench sets it; the one home: no other file holds a cap
export const RUNTIME_RESERVE = 16_384; // the runtime's default reserve
export const RUNTIME_KEPT_TAIL = 20_000; // the runtime's default kept tail (compaction.ts DEFAULT_COMPACTION_SETTINGS)
export const SMALLEST_MARGIN = 1_000; // set from the trial's case b
/** The owner's open question: does the net take a cut holding anything not learned, Memory off included? false is what he said yes to. Every caller reads this one constant. */
export const NET_CUTS_UNLEARNED = false;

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
 * Pure. What a room's system prompt may hold on one model, its tools counted, so
 * the chat keeps its room under the runtime's own limit: notes in view are cut
 * to `notesLimit`, down to none, so the chat keeps MARK_FLOOR and the start text
 * stays within `budget` (the start check's, checkpointPromptTokenBudget), so a
 * cut start text is never refused; past `chatMinLimit` even a shortening has no
 * room. The boot builder, its start check, a shortening's close and a new
 * conversation's model pick all read this one fit.
 */
export function startTextFit(model: { provider: string; model: string; contextWindow: number }, tools: number, budget: number): { notesLimit: number; chatMinLimit: number } {
	const runtimeLimit = runtimeLimitOf(model);
	return { notesLimit: Math.min(runtimeLimit - MARK_FLOOR - tools, budget), chatMinLimit: runtimeLimit - CHAT_MIN - tools };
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

/** At or past the net, and the cut learned, or netCutsUnlearned. Pure. */
export function shortensAtNet(view: number, numbers: RoomNumbers, cutLearned: boolean, netCutsUnlearned: boolean = NET_CUTS_UNLEARNED): boolean {
	return view >= numbers.net && (cutLearned || netCutsUnlearned);
}
