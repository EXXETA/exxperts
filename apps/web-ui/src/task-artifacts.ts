// The files the old specialists made: their addresses and names. Specialists are gone, what they made still opens.

/** The task's folder in every store-relative path: `tasks/<taskId>/…`. */
const TASK_FOLDER_PREFIX = "tasks";

/**
 * Derive the safe-by-construction artifact route URL from a store-relative path
 * (V3's `/api/artifacts/:taskId/*`). `relativePath` is store-relative like
 * `tasks/<taskId>/sub/a.svg`; the route wants the path WITHIN the task folder,
 * so the leading `tasks/<taskId>/` is stripped:
 *
 *   taskArtifactUrl("tsk-x", "tasks/tsk-x/sub/a.svg") === "/api/artifacts/tsk-x/sub/a.svg"
 *
 * Returns null for anything that is not under this task's folder (a malformed or
 * cross-task path) so the card renders NOTHING rather than a broken/unsafe URL.
 * Dot-leading segments (e.g. server-internal `.thumbs`) are refused too — the
 * V3 route rejects them, and the card must never even attempt them.
 */
export function taskArtifactUrl(taskId: string, relativePath: string): string | null {
	if (!taskId || !relativePath) return null;
	// Shelf-canonical rows (files core slice) carry `files/<name>` paths but
	// keep the same task-scoped route: the server resolves the name from the
	// owning room's shelf, authorized by this task's ledger record.
	if (relativePath.startsWith("files/")) {
		const name = relativePath.slice("files/".length);
		if (!name || name.includes("/") || name === "." || name === ".." || name.startsWith(".")) return null;
		// Shelf names may carry spaces ("report (2).html") — encode the segment.
		return `/api/artifacts/${taskId}/${encodeURIComponent(name)}`;
	}
	const prefix = `${TASK_FOLDER_PREFIX}/${taskId}/`;
	if (!relativePath.startsWith(prefix)) return null;
	const within = relativePath.slice(prefix.length);
	if (!within) return null;
	const segments = within.split("/");
	if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || segment.startsWith("."))) return null;
	return `/api/artifacts/${taskId}/${within}`;
}

/** The basename shown on a chip/thumbnail — the last path segment, never the store path. */
export function artifactBasename(relativePath: string): string {
	const segments = relativePath.split("/").filter(Boolean);
	return segments.length ? segments[segments.length - 1] : relativePath;
}

/** True when the extension is an SVG — the one artifact the card renders inline via <img>. */
export function isSvgArtifact(extension: string): boolean {
	return extension.replace(/^\./, "").toLowerCase() === "svg";
}
