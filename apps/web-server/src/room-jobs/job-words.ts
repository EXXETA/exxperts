/**
 * Whose words a job is told. The web reader opens an address without asking when the person wrote it themselves, and in
 * a job's own conversation every user message would read as theirs. A chat's model writes most of a job's instructions,
 * perhaps after a page misled it, so only words the person typed go in as theirs; everything else is marked as the app's
 * own. What the person gave the chat stays given: those addresses and sites travel with the job, by the chat's own rule.
 */
import type { AlsoAllowedSite } from "../room-box/also-allowed.js";
import { judgeWebAddress } from "../room-web-reader.js";
import { addressesIn } from "../web-names.js";

export interface JobWords {
	text: string;
	/** Typed by the person, every word of it. */
	typed?: true;
}

/** The addresses and sites the person had given the chat when it started or told the job. */
export interface GivenPages { addresses: string[]; sites: AlsoAllowedSite[] }

export const typed = (text: string): JobWords => ({ text, typed: true });

/** Several words told at once: the person's only when all of them are, so a mix asks more and never less. */
export function together(words: readonly JobWords[]): JobWords {
	const text = words.map((each) => each.text).join("\n\n");
	return words.length > 0 && words.every((each) => each.typed) ? typed(text) : { text };
}

/** Which of the addresses in the chat's instructions the person gave it: written in their messages, found by its search, or on a site they named just now. */
export function givenPages(text: string, chat: Parameters<typeof judgeWebAddress>[1]): GivenPages {
	const given: GivenPages = { addresses: [], sites: [] };
	for (const written of addressesIn(text)) {
		// The whole run and the run without what a sentence puts after it: an address may end in either.
		for (const address of new Set([written, written.replace(/[.,;:!?)\]}*_'"]+$/, "")])) {
			let verdict: ReturnType<typeof judgeWebAddress>;
			try {
				verdict = judgeWebAddress(address, chat, [], "last");
			} catch {
				continue;
			}
			if (verdict.kind !== "free") continue;
			if (verdict.by === "address") given.addresses.push(address);
			else given.sites.push({ host: verdict.host, port: verdict.port });
		}
	}
	return given;
}

export const withGiven = (before: GivenPages | undefined, more: GivenPages): GivenPages => ({ addresses: [...new Set([...(before?.addresses ?? []), ...more.addresses])], sites: [...(before?.sites ?? []), ...more.sites] });
