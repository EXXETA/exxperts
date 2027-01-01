/**
 * The two-writers notice: the one sentence for a file that changed while an old
 * specialist revised it, so the revision landed beside the file instead of over
 * it. Specialists are gone; a row of the task ledger that nobody was told about
 * still carries it, on the away notice. No node imports: the page reads this
 * file.
 */

export interface ReviseConflictNotice {
	/** The canonical shelf file that was NOT overwritten. */
	name: string;
	/** The collision name the revision landed under instead, when it landed at all. */
	savedAs?: string;
}

/** One conflict, one sentence: what changed, what was refused, where the work went. */
export function reviseConflictSentence(conflict: ReviseConflictNotice): string {
	const name = String(conflict?.name ?? "").trim() || "The file";
	const savedAs = String(conflict?.savedAs ?? "").trim();
	return savedAs
		? `“${name}” changed while the specialist worked, so it was not overwritten: the revision is in Files as “${savedAs}”.`
		: `“${name}” changed while the specialist worked, so it was not overwritten.`;
}

/**
 * Tolerant read for wire/stored data (a frame field, a ledger row): drops junk
 * rather than throwing, because a malformed record must never cost the user
 * the notice for the well-formed ones beside it.
 */
export function readReviseConflicts(raw: unknown): ReviseConflictNotice[] {
	if (!Array.isArray(raw)) return [];
	const out: ReviseConflictNotice[] = [];
	for (const entry of raw) {
		const name = String((entry as { name?: unknown })?.name ?? "").trim();
		if (!name) continue;
		const savedAs = String((entry as { savedAs?: unknown })?.savedAs ?? "").trim();
		out.push(savedAs ? { name, savedAs } : { name });
	}
	return out;
}
