/**
 * What the Files panel's folder routes answer (room-folder-files.ts), for the
 * server and the page alike: no import here, so the page reads it as it is.
 */

/** The most entries one level shows: the ls tool's own highest limit. */
export const FOLDER_LEVEL_LIMIT = 2000;

/** The room's own folder, as the panel names it. */
export type RoomFolderPlace =
	| { state: "open"; name: string; path: string; /** The one the app keeps for the room, until a person chooses another. */ own?: true; /** The room changes no files, whichever folder it works in. */ readsOnly?: true; waits?: true }
	| { state: "none" }
	| { state: "moved"; name: string; path: string }
	| { state: "refused" };

/** A file a step made or changed, by its path from the room's folder. */
export interface MadeFile {
	path: string;
	created: boolean;
	/** The version kept of this change, and the lines it added and took away; none where nothing was kept. */
	change?: { version: string; lines?: ChangedLines };
}

export interface ChangedLines {
	added: number;
	removed: number;
}

/** What became of a file. `moved` is another name or another folder. */
export type FileDid = "new" | "changed" | "moved" | "deleted";

/** A file a step touched, by its path as MadeFile has it. `from`: where a moved one was. */
export interface StepFile {
	path: string;
	did: FileDid;
	from?: string;
	/** A folder went, with this many files: they come back together. */
	files?: number;
	/** A moved one that was changed too. */
	changed?: true;
	lines?: ChangedLines;
}

/** All the files a step touched, in its result's details: `id` names what the server keeps for the way back (room-file-steps.ts). */
export interface FileStep {
	id: string;
	files: StepFile[];
	/** How many more there were than are named. */
	more?: number;
	/** Bytes of what was deleted and stays on the disk for now, where that is much. */
	kept?: number;
}

/**
 * How a file of an answer stands now. `done`: as the room left it. `undone`: as it was before. `later`: changed again
 * since. `gone`: not there any more. `taken`: another file has the name of one that was deleted or moved. `same`: it ended as it began.
 */
export type FileStands = "done" | "undone" | "later" | "gone" | "taken" | "same";

/** A file of an answer in the list of all its changes. */
export interface FileChanged extends StepFile {
	/** Its path as the folder routes take it. */
	real: string;
	stands: FileStands;
	/** What stands there now, which a yes to losing it names. */
	now?: string;
	/** Who changed it since: the room in a later answer, or somebody else. */
	since?: "room" | "other";
	/** Its undo keeps what was changed since: the two lie in different places. */
	keeps?: true;
	/** One press takes the change back, or brings it again. */
	undo?: true;
	redo?: true;
	/** Why it can't be taken back: too large to keep, not kept any more, or not seen before the command changed it. */
	lost?: "large" | "past" | "unseen";
	/** What changed can be shown by its words. */
	compares?: true;
	bytes?: number;
}

export interface FilesChanged {
	files: FileChanged[];
	/** How many more there were than are kept track of. */
	more: number;
	/** Some of it is older than what is kept. */
	past?: true;
}

/** What came of an undo: the files as they stand now, and by their real path the words for those it left as they are. */
export interface FilesUndone extends FilesChanged {
	left: { real: string; why: "later" | "failed"; words: string }[];
	/** Files that came back beside another that has their name now. */
	beside: { real: string; name: string }[];
}

/** The words of a file before and after an answer's change. */
export interface ChangeWords {
	before: string[] | null;
	after: string[] | null;
}

/** A kept version of a file the room changed. `by`: who left it so: the room, the person, or the person going back to an earlier one. */
export interface KeptVersion {
	id: string;
	/** When the file was saved so. */
	at: number;
	/** When it was put aside here, or found to be the one before a change again: its 30 days count from then. Missing on one from before this was noted. */
	keptAt?: number;
	bytes: number;
	by: "room" | "person" | "back";
	/** The person let their own words go for this one, which stood in the file already (`by` is "back"): who had left it so, and when. */
	stayed?: { by: "room" | "person" | "back"; at: number };
	/** One go at the file beside the chat, whose saves are one version. */
	editing?: string;
	/** A command left it so by giving this name to a file that has another one too. */
	joined?: true;
}

/** The versions of one file, oldest first; the last is how the file is now. */
export interface KeptVersions {
	versions: KeptVersion[];
	/** The kind's versions are shown by their words: what changed can be told line by line. */
	compares: boolean;
}

/** A version's words, one line each, as its kind is read; null when it has none to show. */
export interface VersionWords {
	lines: string[] | null;
}

/** The longest text a person changes beside the chat: past it the page would be slow at every letter. */
export const TEXT_EDITED_MAX_CHARS = 400_000;

/** A text for the person to change, and the version it is. */
export interface EditText {
	version: string;
	text: string;
	/** The paths it had before, where the room's own folder had another name. */
	was?: string[];
}

/** A person's text once it is saved. */
export interface EditSaved {
	version: string;
	at: number;
	bytes: number;
	/** Said only where the file is too large, or the disk too full, to keep what stood there before. */
	kept?: false;
}

/** A file deleted from the room's folders in the last 30 days. */
export interface DeletedFile {
	token: string;
	name: string;
	/** The folder it was in, by its path. */
	folder: string;
	at: number;
	bytes: number;
	/** A folder, with this many files that went. */
	files?: number;
}

/** What a click on a file or folder asks for: open the file in its program, or show it where it is. */
export type FolderFileAction = "open" | "show";

export interface OtherFolder {
	name: string;
	path: string;
	access: "read" | "write";
	own?: true;
}

export interface FolderRow extends OtherFolder {
	holds?: true;
	gone?: true;
	given?: true;
	ends?: true;
}

export interface RoomFolderPlaces {
	room: RoomFolderPlace;
	/** The other folders the room can use now: none while the folder it works in doesn't open. */
	alsoAllowed: OtherFolder[];
	/** Where a file is shown: macOS or Windows; elsewhere the folders list, and nothing opens or shows. */
	system: "mac" | "windows" | null;
}

export interface FoldersShown extends RoomFolderPlaces {
	alsoAllowed: FolderRow[];
	above: number;
	everywhere?: true;
}

export interface FolderEntry {
	name: string;
	path: string;
	kind: "folder" | "file";
	/** How a file opens: in Word, in Excel, in PowerPoint, or in its program; null when it is only shown, as a kind that runs is. */
	opens: "word" | "excel" | "powerpoint" | "open" | null;
	/** A file's size and when it last changed, for its second line; neither where they couldn't be read. */
	bytes?: number;
	changedMs?: number;
}

export interface FolderLevel {
	entries: FolderEntry[];
	/** Entries the room's tools leave out too: secrets and the app's own data. */
	hidden: number;
	/** The person may rename and delete the files here: where the room may change them too. */
	changes: boolean;
	/** More entries than FOLDER_LEVEL_LIMIT: the rest is in Finder or Explorer. */
	more: boolean;
}

/** A file another program has open, by its place below the folder looked in or by its name alone. `program` is left out where it can't be told. */
export interface OpenFile { file: string; program?: string }
