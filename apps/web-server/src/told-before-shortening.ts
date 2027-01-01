/**
 * What a chat had read before it was shortened. Shortening sets the older part aside and starts a new session file with a
 * summary (room-segment-close.ts), so a file read there is in no entry any more, while the summary may name what it said:
 * without this, a chat would stop asking about a private word as soon as it is long (carried-words.ts).
 *
 * The newest parts alone: what an older one said has gone through several summaries, and reading years of chat would hold
 * up an answer. A part that can't be read counts as one that held something private.
 */
import fs from "node:fs";

import { type Earlier, earlierOf } from "./carried-words.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { adoptedIdIn, ownClosedSegmentFiles, readClosedSegment } from "./room-segments.js";
import { sessionPathOf } from "./room-segment-close.js";

const PARTS_READ = 4;
const KEPT = 60;
/** By session file, until it changes: a message deleted or forgotten there is taken out of the file. */
const PARTS = new Map<string, { size: number; mtimeMs: number; earlier: Earlier }>();

export function toldBeforeShortening(roomId: string, conversationId: string, skillFolders: readonly string[]): Earlier[] {
	const instance = createPersistentAgentInstance(roomId);
	return ownClosedSegmentFiles(instance.rootDir, conversationId).filter((part) => adoptedIdIn(part) === null).slice(-PARTS_READ).map((part) => {
		const segment = readClosedSegment(part);
		if (!segment) return { own: "", sources: [], readPrivate: true };
		const file = instance.resolveRootRelativePath(segment.session.sessionFileRelPath, "closed part's session file");
		const { size, mtimeMs } = fs.statSync(file);
		const known = PARTS.get(file);
		if (known?.size === size && known.mtimeMs === mtimeMs) return known.earlier;
		const entries = sessionPathOf(file), last = entries.findIndex((entry) => entry.id === segment.session.stretchEndsAt);
		const earlier = earlierOf((last < 0 ? entries : entries.slice(0, last + 1)) as Parameters<typeof earlierOf>[0], skillFolders);
		PARTS.delete(file);
		PARTS.set(file, { size, mtimeMs, earlier });
		if (PARTS.size > KEPT) PARTS.delete(PARTS.keys().next().value!);
		return earlier;
	});
}
