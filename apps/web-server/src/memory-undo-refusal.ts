// The refusal of an Undo on a note changed since. One sentence for the server's answer and for the page: the page
// names the later change at the moment History shows for it, on the viewer's clock, from the answer's details.

export const MEMORY_UNDO_CHANGED_SINCE_SENTENCE = "This note has changed since, so it can't be put back.";

/**
 * What the refusal's details carry: when the later change was saved, and whether it deleted the note's archived words.
 * The note itself may still be among the notes, so the sentence names only the archived words.
 */
export interface MemoryUndoLaterChange {
	laterAt: string;
	laterDeletedForGood?: true;
}

/** The refusal for one note changed since its row, naming the later change by its moment ("13 Sep, 14:02"). */
export function changedAgainSentence(moment: string, deletedForGood: boolean): string {
	if (!moment) return MEMORY_UNDO_CHANGED_SINCE_SENTENCE;
	return deletedForGood ? `This note's archived words were deleted on ${moment}, so Undo can't bring them back.` : `This note changed again on ${moment}. Undo that change first.`;
}

/** The refusal of an Undo on a note a Forget or the archive's Delete erased, naming when ("13 Sep, 14:02"): its words are gone from every row. */
export function forgottenNoteSentence(moment: string): string {
	return moment ? `This note was deleted on ${moment}, so Undo can't bring it back.` : "This note was deleted, so Undo can't bring it back.";
}

/** The later change an answer's details name, read leniently: null when they name none. */
export function laterChangeOf(details: unknown): MemoryUndoLaterChange | null {
	const laterAt = (details as { laterAt?: unknown } | null)?.laterAt;
	if (typeof laterAt !== "string" || !Number.isFinite(Date.parse(laterAt))) return null;
	return (details as { laterDeletedForGood?: unknown }).laterDeletedForGood === true ? { laterAt, laterDeletedForGood: true } : { laterAt };
}
