/**
 * Files that changed after the room last read them, named for the assistant
 * before the next message. Each file tool's result keeps the file's size and
 * time in its details, so the conversation itself remembers what was read,
 * through a restart too; at the next message they are compared with the file
 * as it is now. No file is watched or read for this.
 */
import { ATTACHED_WORDS_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { roomFilesAreTheFolder } from "./room-files-folder.js";

/** What a file's contents are known by here: a copy with an old time still differs in size, and an edit of the same size in time. */
export interface FileVersion {
	bytes: number;
	mtimeMs: number;
}

/** A file tool's result with the version of each file it gave or changed in its details, by the file's name there. */
export function withFileVersions<T extends { details: Record<string, unknown> | undefined }>(result: T, versions: Iterable<readonly [string, FileVersion | null]>): T {
	const known = [...versions].filter((each): each is readonly [string, FileVersion] => each[1] !== null);
	return known.length > 0 ? { ...result, details: { ...result.details, versions: Object.fromEntries(known) } } : result;
}

/** How each place says what a file is now, null for one it can't open. The folder leaves out what it didn't look at, and is null itself while it can't be looked at. */
export interface FileVersionsNow {
	attached(name: string): FileVersion | null;
	inFolder(paths: readonly string[]): Promise<ReadonlyMap<string, FileVersion | null> | null>;
}

const ATTACHED_TOOLS = new Set(["read_file", "search_file"]);
const FILE_TOOLS = new Set(["read", "write", "edit", ...ATTACHED_TOOLS]);
// The files a message looks at, the last read first.
const FILES_COMPARED = 50;

interface ReadFile {
	name: string;
	folder: boolean;
	version: FileVersion;
}

/** The files the conversation holds a version of, each as last read or written, the latest first. */
function filesRead(branch: readonly unknown[]): ReadFile[] {
	const files = new Map<string, ReadFile>();
	for (let at = branch.length - 1; at >= 0 && files.size < FILES_COMPARED; at -= 1) {
		const entry = branch[at] as { type?: unknown; customType?: unknown; details?: Record<string, unknown>; message?: { role?: unknown; toolName?: unknown; details?: Record<string, unknown> } };
		// Words the app gave with the message a file came with (attached-words.ts) are read_file's by another way.
		const given = entry.type === "custom_message" && entry.customType === ATTACHED_WORDS_CUSTOM_TYPE;
		const message = entry.message;
		if (!given && (message?.role !== "toolResult" || !FILE_TOOLS.has(String(message.toolName)))) continue;
		// Where the room's files are its folder, both readers read the same file.
		const folder = !given && !ATTACHED_TOOLS.has(String(message?.toolName)) && !roomFilesAreTheFolder();
		const details = (given ? entry : message)?.details;
		// search_file looks through the room's folder too, and names what it found there apart.
		for (const [versions, below] of [[details?.versions, folder], [details?.folderVersions, true]] as const) {
			for (const [name, version] of Object.entries((versions ?? {}) as Record<string, Partial<FileVersion>>)) {
				if (typeof version?.bytes !== "number" || typeof version.mtimeMs !== "number") continue;
				const key = `${below}:${name}`;
				if (!files.has(key)) files.set(key, { name, folder: below, version: { bytes: version.bytes, mtimeMs: version.mtimeMs } });
			}
		}
	}
	return [...files.values()].slice(0, FILES_COMPARED);
}

/** The room state's lines for the files that changed, or "" when none did. `branch` is the conversation's own entries. */
export async function changedSinceReadSection(branch: readonly unknown[], now: FileVersionsNow): Promise<string> {
	const read = filesRead(branch);
	const paths = read.filter((file) => file.folder).map((file) => file.name);
	const folder = paths.length > 0 ? await now.inFolder(paths) : new Map<string, FileVersion | null>();
	const lines = folder ? [] : ["- every file you read in the room's folder (a command is using it, so they could not be compared)"];
	lines.push(...read.flatMap(({ name, folder: inFolder, version }) => {
		const current = inFolder ? folder?.get(name) : now.attached(name);
		const tool = inFolder ? "read" : "read_file";
		if (current === null) return [`- ${JSON.stringify(name)} (${tool} couldn't open it now)`];
		if (!current || (current.bytes === version.bytes && current.mtimeMs === version.mtimeMs)) return [];
		// The size and time make a second change a new line, so the assistant is told again.
		return [`- ${JSON.stringify(name)} (read it again with ${tool}; now ${current.bytes} bytes, saved ${new Date(current.mtimeMs).toISOString()})`];
	}));
	if (lines.length === 0) return "";
	return `

## Files to read again

What this conversation holds of these files is out of date, or could not be compared. Read a file again before you answer from it, and say so where it can't be opened:
${lines.join("\n")}`;
}
