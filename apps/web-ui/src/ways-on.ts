// What gets a person on when the room's AI didn't answer, as buttons beside the line that says why: the message sent by itself
// once the limit ends, the credit page, or another AI they have. One of them is the main one. Where none fits, the line keeps
// the buttons it had. A shared server's lines have their own (its admin is the way on).

import { clockWhen } from "./clock";
import { type FailureCause, type QuotaWay } from "./turn-failure-line";
import { AFTER_THE_LIMIT_MS } from "../../web-server/src/run-after-limit";
import type { GoesOnce } from "./goes-on";
import { otherAiCosts, otherAiLabel, type OtherAi } from "./other-ai";

export interface WayOn { readonly label: string; readonly onPress?: () => void; readonly href?: string }
export interface WaysOn {
	readonly main?: WayOn;
	readonly other?: WayOn;
	/** Takes back what the main one did. */
	readonly undo?: WayOn;
	/** Said under the buttons. */
	readonly note?: string;
	/** The cause, where this screen knows more than the failure said. */
	readonly cause?: string;
	readonly rest?: string;
}

/** Where a company's credit is added, for the ones whose page is known. */
const CREDIT_PAGES: Readonly<Record<string, string>> = {
	"anthropic-api-key": "https://console.anthropic.com/settings/billing",
	openai: "https://platform.openai.com/settings/organization/billing",
	openrouter: "https://openrouter.ai/settings/credits",
};

/** The time a message goes out by itself after a limit: a minute after it ends. */
export const goesOutAt = (resetsAt: string): number => Date.parse(resetsAt) + AFTER_THE_LIMIT_MS;
const whenWords = (at: number) => clockWhen(new Date(at).toISOString());

/** What a message that goes by itself says under it. */
export function goesOutCaption(once: GoesOnce, signsIn: boolean): string | undefined {
	if (once.on === "hour") return once.at > Date.now() ? `Goes out ${whenWords(once.at)} if exxperts is open` : "Goes out now";
	if (once.on === "sign-in") return signsIn ? "Goes out once you've signed in" : "Goes out once the key is in";
	return once.on === "internet" ? "Goes out once you're back online" : undefined;
}

export interface WaysOnFacts {
	readonly cause: FailureCause | undefined;
	readonly quotaWay?: QuotaWay;
	readonly provider?: string;
	readonly other?: OtherAi;
	/** The message that failed is held below, so it can go by itself; what it already waits for. */
	readonly message: boolean;
	readonly waits?: GoesOnce;
	/** This computer has no internet; on a phone nothing is known of the computer's. */
	readonly offline: boolean;
	/** A paired phone: it closes its pages, so nothing waits on it for hours. */
	readonly remote: boolean;
	readonly goesOnce: (once: GoesOnce) => void;
	readonly stays: () => void;
	readonly use: (other: OtherAi) => void;
}

export function waysOn({ cause, quotaWay, provider, other, message, waits, offline, remote, goesOnce, stays, use }: WaysOnFacts): WaysOn | undefined {
	const elsewhere: WayOn | undefined = other && { label: otherAiLabel(other), onPress: () => use(other) };
	const note = other && otherAiCosts(other);
	const taken: WayOn | undefined = waits && waits.on !== "model" ? { label: "Don't send it by itself", onPress: stays } : undefined;
	if (cause === "connection" && offline) {
		// Another AI over the internet is as far away.
		return { cause: "This computer is offline.", rest: "", ...(taken ? { undo: taken } : message ? { main: { label: "Send once I'm online", onPress: () => goesOnce({ on: "internet" }) } } : {}) };
	}
	if (cause === "quota") {
		const resetsAt = quotaWay?.kind === "sign-in" ? quotaWay.resetsAt : undefined;
		const ahead = resetsAt !== undefined && Date.parse(resetsAt) > Date.now();
		if (taken) return { undo: taken, other: elsewhere, note };
		if (ahead && message && !remote) {
			const at = goesOutAt(resetsAt);
			return { main: { label: `Send ${whenWords(at)}`, onPress: () => goesOnce({ on: "hour", at }) }, other: elsewhere, note };
		}
		const page = quotaWay?.kind === "claude-key" || quotaWay?.kind === "key" ? CREDIT_PAGES[provider ?? ""] : undefined;
		const credit: WayOn | undefined = page ? { label: "Add credit", href: page } : undefined;
		return elsewhere ?? credit ? { main: elsewhere ?? credit, ...(elsewhere && credit ? { other: credit } : {}), note } : undefined;
	}
	if (!elsewhere) return undefined;
	// Busy or away for a moment: the message's own Try again comes first.
	return cause === "still-busy" || cause === "silent" || cause === "connection" || cause === "local-connection" ? { other: elsewhere, note } : { main: elsewhere, note };
}

/** The line's words without the ways on that are buttons now. */
export const withoutWaysOn = (words: string, ways: WaysOn): string => words
	.replace(/(?:: try again then)?, or choose another model\./g, ".")
	.replace(/(^|\s)Choose (?:another model|one of its current models)\./g, "$1")
	.replace(ways.main?.href || ways.other?.href ? /Check (?:the|your) (?:plan or )?balance (?:at|with) \S+(?:\s[^\s.]+)*\.(?=\s|$)/g : /$^/g, "")
	.replace(/\s{2,}/g, " ").trim();
