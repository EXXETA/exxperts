/**
 * Tells every question about a mail that still waits when another mail went out: the person may have answered the same
 * people by now. Nothing is kept here: what matters to a waiting mail is kept with it, and goes with it.
 */
import type { ShownPart } from "./call-shown.js";
import { sentMailOf, type WrittenSince } from "./mail-on-card.js";
import { NOT_REACHED } from "./mail-settings.mjs";

const listeners = new Set<(sent: WrittenSince) => void>();

export function onMailSent(listener: (sent: WrittenSince) => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}

/** `parts`: the sent mail as its card showed it. `meta`: what our mail program noted with its answer. */
export function tellMailSent(parts: readonly ShownPart[] | undefined, meta?: unknown): void {
	if (!parts) return;
	const missed = (meta as Record<string, unknown> | undefined)?.[NOT_REACHED];
	const sent = sentMailOf(parts, Date.now(), Array.isArray(missed) ? missed.map(String) : []);
	for (const listener of [...listeners]) {
		try {
			listener(sent);
		} catch (error) {
			// The mail is out. A question that can't be told only lacks its note.
			console.warn(`[mail] a waiting question wasn't told of a sent mail: ${error instanceof Error ? error.name : "Error"}`);
		}
	}
}
