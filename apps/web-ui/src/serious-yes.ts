import { SAYS_IT_PAYS } from "../../web-server/src/room-browser/send-words";
import { sentIn } from "./browser-words";
import { approvalAsking, declinedAnswer } from "./components/Approval";
import type { ChatItem } from "./types";
import { t } from "./words";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;
type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;

const isSerious = (kind: unknown): kind is "money" | "delete" | "publish" => kind === "money" || kind === "delete" || kind === "publish";
const thing = (kind: "money" | "delete" | "publish", pays: boolean): string => (kind === "money" ? (pays ? t("paying") : "paying or booking") : kind === "delete" ? "deleting something" : "publishing something");

/** The button the question named, and the total where only the page said it: "“Order now”, Total CHF 148". */
function pressedFor(ask: ApprovalItem): string {
	const button = /“.+?”/.exec(ask.title)?.[0] ?? "";
	const lines = (ask.page?.shows ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
	const total = SAYS_IT_PAYS.test(button) && /\d/.test(button) ? "" : lines.filter((line) => /\btotal\b/i.test(line)).at(-1) ?? (lines.length === 1 ? lines[0]! : "");
	return [button, ask.page?.kind === "money" ? total.slice(0, 80) : ""].filter(Boolean).join(", ");
}

/**
 * What the person said yes to in a step that paid, deleted or published in the room's browser, as the folded line names
 * it beside a no: "paying on shop.example: “Pay CHF 148”". From its question; where the page no longer holds that one,
 * from what the browser noted of the step. Empty for every other step.
 */
export function seriousYes(item: ToolItem, ask: ApprovalItem | undefined): string[] {
	const page = ask?.page;
	if (ask && page && isSerious(page.kind)) {
		if (approvalAsking(ask) || !ask.done || ask.stopped || ask.unanswered || declinedAnswer(ask.done)) return [];
		const pressed = pressedFor(ask);
		const did = { thing: thing(page.kind, SAYS_IT_PAYS.test(pressed)), site: ask.connector ?? t("this site") };
		return [pressed ? t("{thing} on {site}: {pressed}", { ...did, pressed }) : t("{thing} on {site}", did)];
	}
	return item.name === "browser" ? [...new Set(sentIn(item.details).flatMap(({ kind, decision, to }) => (decision === "allowed" && isSerious(kind) ? [t("{thing} on {site}", { thing: thing(kind, false), site: to })] : [])))] : [];
}

/** `who` as for a no (work-look.ts, notAllowedWords). */
export const allowedWords = (who: string | null, thing: string): string => (!who ? t("Allowed: {thing}", { thing }) : who === "you" ? t("You allowed {thing}", { thing }) : t("{name} allowed {thing}", { name: `${who.charAt(0).toUpperCase()}${who.slice(1)}`, thing }));
