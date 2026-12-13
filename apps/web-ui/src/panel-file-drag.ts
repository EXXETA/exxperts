/**
 * The app's own drag type for a file of the panel: a chat file by its name, a
 * folder file by its path. Nothing else rides a drag, so dropped outside the
 * window it carries no file or address of the app's, and the window's own drop
 * never takes it for a file from the computer. One home, plain TypeScript, so
 * the page's smoke reads the same type the page sets.
 */
export const PANEL_FILE_DRAG = "application/x-exxperts-panel-file";
export type PanelFileDrag = { kind: "chat"; name: string } | { kind: "folder"; path: string };

/** What a drop of that type carries, or null: another page can drag the type with anything in it. */
export function readPanelFileDrag(text: string): PanelFileDrag | null {
	let carried: unknown;
	try {
		carried = JSON.parse(text);
	} catch {
		return null;
	}
	const { kind, name, path } = (carried ?? {}) as Record<string, unknown>;
	if (kind === "chat" && typeof name === "string") return { kind, name };
	if (kind === "folder" && typeof path === "string") return { kind, path };
	return null;
}
