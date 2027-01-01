/**
 * The files that are open for writing. A file changes only when the person saves it, and the room reads it as it is on the
 * disk: the message box says which one has changes the room can't see (components/file-edit/unsaved-line.tsx), and a save
 * that was asked for is done before a message goes. Nothing closes over changes without asking.
 */

/** How a file stands, as its saver has it (components/file-edit/file-saver.ts). */
export type OpenState = "saved" | "unsaved" | "writing" | "late" | "refused" | "asks";

export interface OpenFile {
	/** `<room>:<path>`. */
	key: string;
	name: string;
	state(): OpenState;
	/** Something was changed that no save has yet. */
	unsaved(): boolean;
	/** A save the person asked for is on its way. */
	saving(): boolean;
	save(): Promise<unknown>;
	/** What isn't in the file is kept in the browser. */
	keep(): unknown;
	/** Asks what to do with the changes. False: the person stays. */
	mayLeave(): Promise<boolean>;
}

const open = new Set<OpenFile>();
const listeners = new Set<() => void>();

/** What the page shows of them: the same list as long as nothing changed. */
export type OpenFileNow = { key: string; name: string; state: OpenState; unsaved: boolean };
let told: readonly OpenFileNow[] = [];
export const openFiles = (): readonly OpenFileNow[] => told;
export function onOpenFiles(listener: () => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}
/** An editor's state is another one: whoever shows it looks again. */
export function openFilesChanged(): void {
	const now = [...open].map((file) => ({ key: file.key, name: file.name, state: file.state(), unsaved: file.unsaved() }));
	if (JSON.stringify(now) === JSON.stringify(told)) return;
	told = now;
	for (const listener of listeners) listener();
}

/** The editor says that it is there; what comes back takes it away. */
export function openForWriting(file: OpenFile): () => void {
	open.add(file);
	openFilesChanged();
	return () => {
		open.delete(file);
		openFilesChanged();
	};
}

export const saveOpenFile = (key: string): void => { for (const file of open) if (file.key === key) void file.save(); };

/** Asks about every file that may have unsaved changes, one after the other. False: the person stays. Null where none has any. */
export function leaveFiles(): Promise<boolean> | null {
	const files = [...open].filter((each) => each.unsaved());
	if (files.length === 0) return null;
	return (async () => {
		for (const file of files) if (!(await file.mayLeave())) return false;
		return true;
	})();
}

let passes = false, asking = false;
/** True where a file may have unsaved changes: the person is asked, and `does` runs once they may go. */
export function asksFirst(does: () => void): boolean {
	if (passes) return false;
	// Pressed again before the question stands: the first press counts.
	if (asking) return true;
	const left = leaveFiles();
	if (!left) return false;
	asking = true;
	void (async () => {
		const may = await left;
		asking = false;
		if (!may) return;
		passes = true;
		try { does(); } finally { passes = false; }
	})().finally(() => { asking = false; });
	return true;
}

export const whenAsked = (does: () => void): void => { if (!asksFirst(does)) does(); };

/** The message goes after that all the same: an app that hangs holds nobody up. */
const WAITS_MS = 5_000;

/** Null where no save is on its way. */
export function filesSaved(ms: number = WAITS_MS): Promise<void> | null {
	const waiting = [...open].filter((file) => file.saving());
	if (waiting.length === 0) return null;
	return new Promise((resolve) => {
		const late = setTimeout(resolve, ms);
		void Promise.allSettled(waiting.map((file) => file.save())).then(() => { clearTimeout(late); resolve(); });
	});
}

/** Until nothing of them stands only on the page: a save on its way is done, the rest is in the browser. Null where none is open. */
export const filesKept = (): Promise<unknown> | null => (open.size === 0 ? null : Promise.allSettled([filesSaved(), ...[...open].map(async (file) => file.keep())]));

/** The desktop app quits or closes a window (apps/desktop/src/open-files.ts) and waits for that. */
if (typeof window !== "undefined") (window as unknown as { exxpertsFilesSaved?: () => Promise<unknown> | null }).exxpertsFilesSaved = filesKept;

/** What a person says to the room, with an answer running or not. */
const MESSAGE = /^\{"type":"(?:prompt|steer|line_edit)"/;

/** A room's connection whose messages wait for a save on its way, and all that is said after one of them for it: a Stop never comes before what it stops. */
export function filesFirst(socket: WebSocket): WebSocket {
	const send = socket.send.bind(socket);
	let behind: Parameters<WebSocket["send"]>[0][] | null = null;
	socket.send = (data) => {
		if (behind) { behind.push(data); return; }
		const saving = typeof data === "string" && MESSAGE.test(data) ? filesSaved() : null;
		if (!saving) return send(data);
		behind = [data];
		void saving.then(() => {
			const all = behind!;
			behind = null;
			// Closed meanwhile, it is as with any message no answer came to.
			if (socket.readyState === WebSocket.OPEN) for (const each of all) send(each);
		});
	};
	return socket;
}
