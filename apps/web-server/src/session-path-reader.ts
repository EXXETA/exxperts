// The whole conversation, in the order it was had.
//
// The runtime's own view of a session (buildSessionContext) is what the MODEL
// is sent: after a compaction it opens with the compaction's summary and drops
// every message before the kept ones. That is right for the next turn and
// wrong for the two readers that have to see what was actually said: Remember,
// which turns the conversation into memory, and the search index, which makes
// a memorized conversation findable. Reading the model's view, both lost the
// words before a compaction for good, since the summary is a working note for
// the next turn, not the conversation.
//
// This reader walks the session path from its first entry to its leaf and
// returns every message on it, pre-compaction ones included. A compaction
// entry is skipped: its summary is a restatement of messages that are
// themselves on the path. A branch summary is kept: it describes a branch
// that is NOT on the path, so it is the only trace of that work here.
// Model and thinking-level changes, labels and extension bookkeeping carry no
// words and are skipped, as they are in the runtime's view.
//
// An entry the marks beside the session file name (sent with Learning off, or
// forgotten: room-segments.ts) is skipped too, so neither reader passes those
// words on; only a learn may ask for her messages on the typed list, Learning-off
// marks or not, and reads them as she typed them. A marks file that is there and
// can't be read throws.

import type { SessionEntry } from "@exxeta/exxperts-runtime";
import { entriesAfter, readMarkedEntries, readOffTurn } from "./room-segments.js";
import { readMarks } from "./room-segment-marks.js";

/** The subset of the session manager this reader needs, so a caller can hand it any opened session. */
export interface SessionPathSource {
	getBranch(fromId?: string): SessionEntry[];
	/** The session file, whose marks the reader honours; a session with none has no marks. */
	getSessionFile?(): string | undefined;
}

/**
 * The messages on the session path, root first, in the same shapes the
 * runtime's own view builds (a branch summary as a `branchSummary` message, an
 * extension message as a `custom` message), so a caller that maps the
 * runtime's messages maps these the same way. Given `endsAt`, the path stops
 * at that entry, as a closed segment's stretch does (its kept tail is read
 * from the next segment); an id not on the path reads all of it.
 */
export function readSessionPathMessages(session: SessionPathSource, options: { endsAt?: string; withMarked?: boolean } = {}): unknown[] {
	return readSessionPathEntries(session, options).map((entry) => entry.message);
}

/**
 * The same messages, each with the id of the session entry it was read from: the stable id a part of the conversation is
 * named by. `withMarked` reads the marked entries too: the marks keep words out of learning and search, not out of what
 * the model was given, which is what a forget's read-first check asks (persistent-room-forget-tool.ts). `typed`: her
 * messages a learn reads only as she typed them (room-learned-mark.ts), read too where only their turn's Learning-off
 * marks keep them out, never once forgotten: the learn's reader (memory-learn.ts) takes her typed words alone from them.
 */
export function readSessionPathEntries(session: SessionPathSource, options: { endsAt?: string; withMarked?: boolean; typed?: ReadonlySet<string> } = {}): { entryId: string; message: unknown }[] {
	const messages: { entryId: string; message: unknown }[] = [];
	const file = session.getSessionFile?.();
	const branch = session.getBranch();
	// A turn sent while Memory was off whose marks a stop or a kill never wrote is kept out all the same.
	const offTurn = file && !options.withMarked ? readOffTurn(file) : null;
	const marked = options.withMarked ? new Set<string>() : new Set([...(file ? readMarkedEntries(file) : []), ...(offTurn ? entriesAfter(branch, offTurn) : [])]);
	const forgotten = options.typed?.size && file && !options.withMarked ? readMarks(file).forgotten : new Set<string>();
	const readAsTyped = (entry: SessionEntry) => !!options.typed?.has(entry.id) && !forgotten.has(entry.id) && entry.type === "message" && entry.message.role === "user";
	const end = options.endsAt === undefined ? -1 : branch.findIndex((entry) => entry.id === options.endsAt);
	const push = (entryId: string, message: unknown) => messages.push({ entryId, message });
	for (const entry of end < 0 ? branch : branch.slice(0, end + 1)) {
		if (marked.has(entry.id) && !readAsTyped(entry)) continue;
		if (entry.type === "message") {
			push(entry.id, entry.message);
		} else if (entry.type === "custom_message") {
			push(entry.id, {
				role: "custom",
				customType: entry.customType,
				content: entry.content,
				display: entry.display,
				details: entry.details,
				timestamp: new Date(entry.timestamp).getTime(),
			});
		} else if (entry.type === "branch_summary" && entry.summary) {
			push(entry.id, { role: "branchSummary", summary: entry.summary, fromId: entry.fromId, timestamp: new Date(entry.timestamp).getTime() });
		}
	}
	return messages;
}
