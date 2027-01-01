/**
 * The words an answered card reads as, built from how it was answered: the
 * buttons' own words, and the words a card the server closed takes, live or
 * when a conversation is loaded. No component code, so the conversation's
 * loading reads it too.
 */
import { approvalPreviewFromItem } from "./approval-preview";
import { ALLOW_FOR_ROOM_PICK, ONLY_THIS_TIME, WORK_HERE, ALLOW_THIS_TIME_PICK, CARD_DECLINE, GIVE_COMPUTER, NOT_NOW, SITE_ALLOW_ONCE, SITE_ALLOW_ROOM, TURN_ON_ANYWAY, TURN_ON_COMMANDS } from "../../web-server/src/room-box/card-text";
import { CONNECTOR_CHOICE_WORDS } from "../../web-server/src/room-approval-titles";
import { PAGE_ASK_MINE } from "../../web-server/src/room-browser/send-words";
import { FORM_SEND } from "../../web-server/src/connector-form-ask";
import type { ChatItem } from "./types";

type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;

// What an input card's buttons save.
export const CANCELLED = "Cancelled"; // not shown
export const SUBMITTED = "Submitted"; // not shown
export const EMPTY_ANSWER = "(empty)";

/**
 * A delegate approval carries an app-facts section and a model-written brief,
 * separated by a ─── fence line the server composes. Rendering the boundary as
 * real chrome (divider + label chip + quoted block) is stronger anti-spoofing
 * than the text fence: a brief can imitate fact lines, but not app chrome.
 */
export function splitFencedBrief(text?: string): { facts: string; label: string; brief: string } | null {
	if (!text) return null;
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	const fenceAt = lines.findIndex((line) => /^─{3}.*─{3}$/.test(line.trim()));
	if (fenceAt < 0) return null;
	const label = lines[fenceAt].trim().replace(/^─+\s*/, "").replace(/\s*─+$/, "");
	return {
		facts: lines.slice(0, fenceAt).join("\n").trim(),
		label,
		brief: lines.slice(fenceAt + 1).join("\n").trim(),
	};
}

/**
 * The words a yes/no card resolves with: a fenced card (a command, a
 * delegate brief) says Approve/Decline, a plain one Yes/No. The composer's
 * Enter and Escape resolve through the same words, so the folded line reads
 * the same whichever way the answer came. English, as they are kept: the page says them where it shows them.
 */
export function confirmApprovalLabels(item: ApprovalItem): { approve: string; decline: string } {
	const fenced = !item.done && !approvalPreviewFromItem(item) ? (splitFencedBrief(item.message) ?? splitFencedBrief(item.detail)) : null;
	return fenced ? { approve: "Approve", decline: "Decline" } : { approve: "Yes", decline: "No" }; // not shown
}

/**
 * The words a confirm, select or input card's answer saves, from the value it was answered with (for typed words,
 * whether there were any), as its buttons save them; nothing for any other card.
 */
export function valueAnswerOf(item: ApprovalItem, value: unknown): string | undefined {
	if (item.uiKind === "confirm") {
		const labels = confirmApprovalLabels({ ...item, done: undefined });
		return value === true ? labels.approve : value === false ? labels.decline : CANCELLED;
	}
	if (item.uiKind === "select") return typeof value === "string" ? value : CANCELLED;
	if (item.uiKind === "input") return value === undefined || value === null ? CANCELLED : value === "" || value === false ? EMPTY_ANSWER : SUBMITTED;
	return undefined;
}

/** The answer a card reads as once the server took it, from what the server says it took: the same words its buttons give. */
export function answeredLabel(ask: ApprovalItem, taken: unknown): string {
	if (taken === "mine" && ask.page) return PAGE_ASK_MINE;
	if (ask.uiKind === "connector") return taken === "room" ? ask.page ? SITE_ALLOW_ROOM : CONNECTOR_CHOICE_WORDS.allow : taken === "once" ? SITE_ALLOW_ONCE : CARD_DECLINE;
	if (ask.uiKind === "form") return taken === "sent" ? FORM_SEND : CARD_DECLINE;
	if (ask.uiKind === "site") return taken === "room" ? SITE_ALLOW_ROOM : taken === "once" ? SITE_ALLOW_ONCE : CARD_DECLINE;
	if (ask.uiKind === "commands" && taken === true) return ask.anyway ? TURN_ON_ANYWAY : TURN_ON_COMMANDS;
	if (ask.uiKind === "computer" && taken === true) return GIVE_COMPUTER;
	return NOT_NOW;
}

/**
 * The words a card that closed as answered or chosen reads as, from how the server says it closed (its closing
 * frame, or the `closed` it keeps on a shared server's card): the same words its buttons give.
 */
export function closedCardLabel(ask: ApprovalItem, closing: { reason?: unknown; taken?: unknown; lasts?: unknown; value?: unknown }): string {
	if (closing.reason === "chosen") return ask.work ? (closing.lasts === "answer" ? ONLY_THIS_TIME : WORK_HERE) : closing.lasts === "answer" ? ALLOW_THIS_TIME_PICK : ALLOW_FOR_ROOM_PICK;
	return valueAnswerOf(ask, closing.value) ?? answeredLabel(ask, closing.taken);
}

/** The moment a question stopped asking, kept from the first time it did: the server says an answer again after a lost connection. */
export const answeredNow = (ask: { done?: string; answeredAt?: number }): { answeredAt?: number } => (ask.done || ask.answeredAt !== undefined ? {} : { answeredAt: Date.now() });
