import type { ChatItem, PersistentAgentId, PersistentRoomWorkspaceDefaultResponse } from "./types";

// What a room is missing by way of a folder: it never had one ("no-folder"), its saved one is gone from this computer, or
// it has one no room may use. The last two stop work the person set up, so their line stays above the message box until
// another folder is chosen. A room that never had one says nothing until a task needs one (taskNeedsFolder). One that works
// in the folder the app made for it ("own-folder") lacks nothing: an empty one offers a folder of the person's. Nor does one
// that works in a folder of theirs ("works").
type WorkspaceHint = { roomId: PersistentAgentId; kind: "no-folder" } | { roomId: PersistentAgentId; kind: "folder-gone"; folderName: string } | { roomId: PersistentAgentId; kind: "folder-refused" } | { roomId: PersistentAgentId; kind: "own-folder" } | { roomId: PersistentAgentId; kind: "works"; folderName: string; path: string };
function workspaceHintOf(roomId: PersistentAgentId, response: PersistentRoomWorkspaceDefaultResponse): WorkspaceHint | null {
	const root = response.policy?.roots[0];
	// The answer's only warnings are a saved folder that is missing.
	if (root && (response.warnings?.length ?? 0) > 0) return { roomId, kind: "folder-gone", folderName: root.displayLabel || root.basename };
	if (root && response.folderRefused) return { roomId, kind: "folder-refused" };
	if (root?.source === "own") return { roomId, kind: "own-folder" };
	if (root) return { roomId, kind: "works", folderName: root.displayLabel || root.basename, path: root.path ?? "" };
	return response.policy !== null ? null : { roomId, kind: "no-folder" };
}

/** Something a person would have to see to: no folder, or one that is gone or refused. */
const lacksFolder = (hint: WorkspaceHint | null | undefined): boolean => !!hint && hint.kind !== "own-folder" && hint.kind !== "works";

/** The room's tools that work in a folder of this computer or run commands there. */
const FOLDER_TOOLS: ReadonlySet<string> = new Set(["ask_for_folder", "ask_for_commands", "ls", "find", "grep", "read", "write", "edit", "bash"]);
/** A place on a computer in the person's own words: a path, or a folder, the desktop or the downloads by name. */
const NAMES_A_PLACE = /(?:^|\s)(?:~\/|\/(?:Users|home|Volumes)\/|[A-Za-z]:\\)|\b(?:my|this|that|the|a|our) (?:\w+ )?(?:folder|desktop|downloads|documents)\b/i;
/** The room says itself that it has no folder: its instructions tell it to say so when it is asked for one. */
const SAYS_NO_FOLDER = /\b(?:choose|pick|set|connect) (?:a|the) folder\b|\bno folder\b|\b(?:don't|do not) have (?:a|any) folder\b/i;

/**
 * Whether the last thing asked needed a folder the room doesn't have: a step of its answer went for one and got none, or
 * the person named a place on their computer and the answer says there is no folder. Not after a folder question the
 * person answered in the chat: they have said what they want.
 */
function taskNeedsFolder(items: readonly ChatItem[]): boolean {
	let asked = items.length - 1;
	while (asked >= 0 && items[asked]!.kind !== "user") asked--;
	if (asked < 0) return false;
	const question = items[asked]!, answer = items.slice(asked + 1);
	if (answer.some((item) => item.kind === "approval" && item.uiKind === "folder")) return false;
	if (answer.some((item) => item.kind === "tool" && FOLDER_TOOLS.has(item.name) && (item.status === "error" || item.status === "done"))) return true;
	const said = answer.filter((item) => item.kind === "assistant");
	const words = said.map((item) => (item.kind === "assistant" ? item.text : "")).join("\n");
	if (said.some((item) => item.kind === "assistant" && item.streaming) || !words.trim()) return false;
	return SAYS_NO_FOLDER.test(words) || (question.kind === "user" && NAMES_A_PLACE.test(question.text) && /\b(?:can't|cannot|can not|couldn't|unable)\b/i.test(words));
}

/** The line for a room whose saved folder is gone from its computer: above the composer and in the Files panel. On another device nothing can be chosen, and "this computer" would be that device. */
const folderGoneLine = (folderName: string, atTheComputer = true): string => (atTheComputer ? `${folderName} was not found on this computer. Until you choose it again, or another folder, the room can’t open or save files.` : `${folderName} was not found.`);

/** The line in the chat after a task that needed one. */
const NEEDS_FOLDER_LINE = "This needs a folder on your computer. The room sees only the one you choose.";

export { folderGoneLine, lacksFolder, NEEDS_FOLDER_LINE, taskNeedsFolder, workspaceHintOf };
export type { WorkspaceHint };
