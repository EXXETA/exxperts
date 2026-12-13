// The id a page sends with a write, so the write sent again after a lost answer finds its first one. A file of its
// own that imports nothing: room-from-room.ts reads it, and must not reach the memory routes' imports to do so.

/** The page's id for a write, or none when it isn't one a page sends. */
export function requestIdOf(raw: unknown): string | undefined {
	const id = typeof raw === "string" ? raw.trim() : "";
	return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : undefined;
}
