import { confirmApprovalLabels } from "../card-answers";
import { answersHere } from "../components/Approval";
import type { ChatItem } from "../types";
import { CARD_DECLINE, NOT_NOW } from "../../../web-server/src/room-box/card-text";
import type { RoomAsk } from "./spoken-lines";

/** The room's waiting question as a conversation says it, and the no its own button would send. */

type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;

function hostOf(address: string): string {
	try { return new URL(address).hostname.replace(/^www\./, ""); } catch { return ""; }
}

/** What a no sends, as the question's own Not now, Decline or No does; null for one that is a choice or a text. */
function noTo(item: ApprovalItem): [value: unknown, label: string] | null {
	switch (item.uiKind) {
		case "confirm": return [false, confirmApprovalLabels(item).decline];
		case "site": case "connector": case "form": return ["decline", CARD_DECLINE];
		case "run": case "outside": return [false, CARD_DECLINE];
		case "folder": case "commands": case "computer": return [false, NOT_NOW];
		default: return null;
	}
}

/** What a long job's card asks for, read as the same question of the chat's. */
export function jobWants(card: Record<string, unknown> & { id: string }): Pick<RoomAsk, "wants" | "sites" | "name" | "title"> {
	const words = (value: unknown) => (typeof value === "string" && value ? value : undefined);
	return wantsOf({ kind: "approval", id: card.id, requestId: card.id, uiKind: card.kind, title: words(card.title) ?? "", address: words(card.address), detail: words(card.detail), connector: words(card.connector) ?? "" } as ApprovalItem);
}

function wantsOf(item: ApprovalItem): Pick<RoomAsk, "wants" | "sites" | "name" | "title"> {
	switch (item.uiKind) {
		case "site": {
			// A web search (search-asks.ts) reaches for no site: its question is said as it stands.
			if (item.detail !== undefined) return { wants: "other", title: item.title };
			if (item.address !== undefined) return { wants: "open", sites: [...new Set(item.address.split("\n").map(hostOf).filter(Boolean))] };
			const host = /reach (\S+)\.$/.exec(item.title)?.[1];
			return { wants: "reach", sites: host ? [host] : [] };
		}
		case "run": case "outside": return { wants: "command" };
		case "folder": return { wants: "folder" };
		case "commands": return { wants: "commands" };
		case "computer": return { wants: "computer" };
		case "connector": return item.page ? { wants: "other", title: item.title } : { wants: "connector", name: item.connector };
		case "form": return { wants: "form", name: item.connector };
		default: return { wants: "other", title: item.title };
	}
}

/** What stands in the chat under the last message: the newest part of its answer, whether a failure line says why there is no whole one, and whether something was done for it. */
export function answerShown(items: readonly ChatItem[]): { text: string; failed: boolean; did: boolean } {
	const shown = { text: "", failed: false, did: false };
	for (let at = items.length - 1; at >= 0 && items[at].kind !== "user"; at--) {
		const item = items[at];
		if (item.kind === "system" && item.level === "error" && !item.passing && !item.forOthers) shown.failed = true;
		if (item.kind === "tool") shown.did = true;
		if (item.kind === "assistant") shown.text ||= item.text;
	}
	return shown;
}

export function roomAskOf(items: readonly ChatItem[], live: ReadonlySet<string>, resolve: (requestId: string, value: unknown, label: string) => void): RoomAsk | null {
	if (live.size === 0) return null;
	const item = items.find((one): one is ApprovalItem => one.kind === "approval" && live.has(one.requestId) && answersHere(one));
	if (!item) return null;
	const no = noTo(item);
	return { id: item.requestId, ...wantsOf(item), no: no && (() => resolve(item.requestId, ...no)) };
}
