import { PAGE_ASK_MINE } from "../../../web-server/src/room-browser/send-words";
import { CANCELLED, confirmApprovalLabels } from "../card-answers";
import type { ChatItem, RoomScreen } from "../types";
import { t } from "../words";

type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;

/**
 * The chat composer's textarea, the first inside a composer box (in-room-chat.tsx): while a switch to another room
 * passes, that is the next room's frame's box, which holds the keys then. The keyboard-approval flow needs it twice: to refuse
 * stealing focus from someone mid-typing, and to hand focus back after a
 * card resolves.
 */
export function composerTextarea(): HTMLTextAreaElement | null {
	return document.querySelector<HTMLTextAreaElement>(".composer-box textarea");
}

function kbWriteType(title: string): string {
	const lower = title.toLowerCase();
	if (lower.includes("append")) return "append";
	if (lower.includes("replace")) return "replace";
	if (lower.includes("create")) return "create";
	if (lower.includes("raw") || lower.includes("capture")) return "capture";
	if (lower.includes("index")) return "index-generate";
	return "write";
}

export function approvalMetadata(title: string, detail?: string): string[] {
	if (!detail) return [];
	const lines = detail.replace(/\r\n/g, "\n").split("\n");
	const marker = /^(Generated HTML preview|Content preview|Content|Append):\s*(.*)$/i;
	const isArtifactWrite = lines.some((line) => /^Path:\s*\//i.test(line.trim())) && lines.some((line) => /^Overwrite:\s*.+$/i.test(line.trim()));
	const isKbWrite = /knowledge-base/i.test(title) || lines.some((line) => /^Knowledge base:\s*.+$/i.test(line.trim()));
	const meta = isArtifactWrite
		? /^(Path|Overwrite|Slides):\s*.+$/i
		: isKbWrite
			? /^(Knowledge base|Folder|File|Path):\s*.+$/i
			: /^(Destination|Folder|Path|File|Overwrite|Vault|Reason|Title|Slides):\s*.+$/i;
	const out: string[] = [];
	for (const line of lines) {
		const trimmed = line.trim();
		if (marker.test(trimmed)) break;
		if (meta.test(trimmed)) out.push(trimmed);
	}
	if (isKbWrite) out.push(`Write type: ${kbWriteType(title)}`);
	return out.slice(0, isArtifactWrite ? 3 : 8);
}

/** What the keys answer on a card the composer speaks for: each is the value and the words saved with it. */
export function keyboardAnswers(item: ApprovalItem): { enter: [unknown, string]; escape: [unknown, string] } {
	const labels = confirmApprovalLabels(item);
	return { enter: [true, labels.approve], escape: [false, labels.decline] };
}

/** Whether a card still asks: nobody answered it, Stop did not close it, and it did not end with nobody there. */
export function approvalAsking(item: ApprovalItem): boolean {
	return !item.done && !item.stopped && !item.unanswered;
}

/** Whether this page answers a card that still asks: one waiting for another person is theirs to answer. */
export function answersHere(item: ApprovalItem): boolean {
	return approvalAsking(item) && item.waitingFor === undefined;
}

/** A frame's `waitingFor`, read where it enters: the person whose answer asked, or the room's owner and editors for a schedule's run. */
export function readWaitingFor(value: unknown): NonNullable<ApprovalItem["waitingFor"]> | undefined {
	if (typeof value === "object" && value !== null && (value as { editors?: unknown }).editors === true) return { editors: true };
	return readAsker(value);
}

/** The same wait once this page's answer was refused: a person's then says only they can answer; the owner and editors' says so already. */
export function refusedWait(waiting: NonNullable<ApprovalItem["waitingFor"]>): NonNullable<ApprovalItem["waitingFor"]> {
	return "name" in waiting ? { ...waiting, refused: true } : waiting;
}

/** A frame's `askedBy` or `waitingFor`, read where it enters: the person whose answer asked, by name or null. */
export function readAsker(value: unknown): { name: string | null } | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const name = (value as { name?: unknown }).name;
	return { name: typeof name === "string" && name !== "" ? name : null };
}

/**
 * The items as the room shows them: a card whose question was not asked on
 * this connection has ended (the server declines every open question when the
 * page leaves), so it shows its question only, with no buttons; the step it
 * asked for says what happened.
 */
export function withUnansweredApprovals(items: ChatItem[], live: ReadonlySet<string>): ChatItem[] {
	if (!items.some((item) => item.kind === "approval" && approvalAsking(item) && !live.has(item.requestId))) return items;
	return items.map((item) => (item.kind === "approval" && approvalAsking(item) && !live.has(item.requestId) ? { ...item, unanswered: true } : item));
}

/**
 * The items as a device that can only view shows them: each card still asking
 * here waits for the person elsewhere, drawn with no answers. The server counts
 * nothing such a device sends, so the card keeps waiting.
 */
export function withViewOnlyApprovals(items: ChatItem[]): ChatItem[] {
	return items.map((item) => (item.kind === "approval" && answersHere(item) ? { ...item, waitingFor: { viewOnly: true as const } } : item));
}

/** Where the room is now, for a screen another one took it from. */
export const atScreen = (screen: RoomScreen): string => (screen === "window" ? t("in another window") : screen === "phone" ? t("on your phone") : t("on your computer"));

/**
 * A saved conversation as a page reads it that isn't the one answering in it: once the answer is saved, no question of it
 * still asks. The answering page's own save says how each was answered, and follows about a second later.
 */
export function withoutEndedAsks(items: ChatItem[]): ChatItem[] {
	const asked = items.map((item) => item.kind).lastIndexOf("user");
	if (!items.some((item, at) => at > asked && item.kind === "assistant" && item.landed === true)) return items;
	return items.filter((item, at) => at < asked || item.kind !== "approval" || !answersHere(item));
}

/** The items on a screen another one took the room from: a card still asking is asked there now. */
export function withApprovalsAt(items: ChatItem[], screen: RoomScreen): ChatItem[] {
	return items.map((item) => (item.kind === "approval" && answersHere(item) ? { ...item, waitingFor: { screen } } : item));
}

/** A card's answer that said no: "No", "Decline", "Cancel". */
export function declinedAnswer(done: string | undefined): boolean {
	// Who takes the page to fill something in has allowed nothing yet.
	return typeof done === "string" && (/^(no\b|cancel|decline)/i.test(done) || done === PAGE_ASK_MINE);
}

/** The answer a card takes when the person's message declines it: the words its Deny or Cancel would save. */
export function declinedAnswerOf(item: ApprovalItem): string {
	if (item.uiKind === "confirm") return confirmApprovalLabels(item).decline;
	if (item.uiKind === "input") return CANCELLED;
	return (item.options ?? []).find((choice) => declinedAnswer(choice)) ?? "Declined"; // not shown
}

