import { type DragEvent, type MouseEvent as ReactMouseEvent, type MutableRefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type DeletedFile, FOLDER_LEVEL_LIMIT, type FolderEntry, type FolderFileAction, type FolderLevel, type FoldersShown } from "../../../web-server/src/room-folder-shapes";
import { CHOOSE_FOLDER, NO_FOLDER_LINE, ROOM_FOLDER, ROOM_FOLDER_REFUSED_LINE } from "../../../web-server/src/room-box/card-text";
import { apiFetch, ApiRequestError, fetchJson } from "../api";
import { usePageMark } from "../page-marks";
import { whenForgotten } from "./kept-state";
import { keptDrops } from "../room-kept";
import { PANEL_FILE_DRAG, type PanelFileDrag } from "../panel-file-drag";
import { folderGoneLine } from "../workspace-nudge";
import { saveAs } from "../word-download";
import { CutName, FileLine } from "./file-line";
import { folderFileUrl, folderUrl, LOCAL_ACTION } from "../folder-urls";
import { deleteFolderFile, listDeletedFiles, onFolderFilesChanged, putBackFolderFile, removeDeletedFile, renameFolderFile } from "../folder-changes";
import { RenameField } from "./file-acts";
import { FileSign, FolderSign } from "./file-peek";
import { EmptyPlace } from "./empty-place";
import { BackArrowIcon, BringBackIcon, ChevronDownIcon, DownloadIcon, FolderIcon, OpenInProgramIcon, RenameIcon, TrashIcon } from "./icons";
import { inOrder, useFilesOrder } from "../files-order";
import { FilesOrderButton } from "./files-order-button";
import { RoomFolderLine } from "./room-folder-line";
import { plural, said, t } from "../words";
import { numberLocale } from "../person-locale";

/**
 * The room's folder and its Also allowed folders in the Files panel, at the
 * computer only: one folder at a time, walked into and out of, a file shown in
 * the side panel on a click, opened in its program, a file or a folder shown in
 * Finder or Explorer from its ⋯ or a right-click, and a file dragged into the
 * message box by its path. Rename and Delete, where the room may change files
 * too, are the person's own (folder-changes.ts). The server's side is
 * room-folder-files.ts.
 */

export const FROM_THE_CHAT = "From the chat";
const NO_FILES_LINE = "Files you add and files this room makes show up here.";
export const FOLDER_HIDDEN_LINE = "Secret files and the app's own data are hidden here.";
const FILE_UNCHANGED_LINE = "That didn't work. The file is as it was.";
const FOLDER_EMPTY_LINE = "This folder is empty.";
/** Under the chat's files, where "empty" would read as if what was just saved were gone. */
const NO_OTHER_FILES_LINE = "No other files here yet.";
const FOLDER_UNREAD_LINE = "This folder can't be shown right now.";
const PLACES_UNREAD_LINE = "The room's folders can't be shown right now.";
const moreLine = (finder: string): string => `Only the newest ${FOLDER_LEVEL_LIMIT.toLocaleString(numberLocale())} are shown. Show the folder in ${finder} to see the rest.`;
export const FILE_NOT_OPENED_LINE = "That file couldn't be opened.";
export const notOpenedLine = (action: FolderFileAction, finder: string): string => (action === "open" ? FILE_NOT_OPENED_LINE : `That couldn't be shown in ${finder}.`);
/** What Open says on a file's menu and the viewer's footer, by the program it opens in. */
export const OPEN_WORDS: Record<NonNullable<FolderEntry["opens"]>, string> = { open: "Open", word: "Open in Word", excel: "Open in Excel", powerpoint: "Open in PowerPoint" };

export { folderFileUrl, folderUrl, LOCAL_ACTION };
export const folderPlaceUrl = (roomId: string, file: string) => `${folderUrl(roomId)}/place?path=${encodeURIComponent(file)}`;
export const folderViewUrl = (roomId: string, file: string) => `${folderUrl(roomId)}/view?path=${encodeURIComponent(file)}`;

export async function takeAction(roomId: string, file: string, action: FolderFileAction): Promise<void> {
	await fetchJson<{ ok: true }>(`${folderUrl(roomId)}/open`, { method: "POST", headers: { "Content-Type": "application/json", ...LOCAL_ACTION }, body: JSON.stringify({ path: file, action }) });
}
export const NOT_DOWNLOADED_LINE = "That file couldn't be downloaded.";
/** A copy to the person's downloads, where the app can show nothing in Finder or Explorer (Linux). */
export async function downloadFolderFile(roomId: string, file: string): Promise<void> {
	const answer = await apiFetch(folderFileUrl(roomId, file), { headers: LOCAL_ACTION });
	if (!answer.ok) throw new Error(`The file couldn't be read (${answer.status})`);
	saveAs(await answer.blob(), file.split(/[\\/]/).pop()!);
}

/** A fresh copy of a chat file opened in its program, on the person's click at the computer. */
export async function openChatFileInProgram(roomId: string, name: string): Promise<void> {
	await fetchJson<{ ok: true }>(`/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}/open`, { method: "POST", headers: { "X-Exxperts-Local-Action": "open-file" } });
}

/** A file of the room's folders on show in the side panel: where it is, and how it opens and shows on this computer. */
export interface FolderFileShown {
	roomId: string;
	path: string;
	name: string;
	opens: FolderEntry["opens"];
	system: FoldersShown["system"];
	bytes?: number;
	changedMs?: number;
	/** The person may rename and delete it here. */
	changes?: boolean;
	/** Opens on what the room last changed in it. False: on the file, which stays where it is open already. */
	showChanges?: boolean;
}

const shownFile = (roomId: string, entry: FolderEntry, system: FoldersShown["system"], changes: boolean): FolderFileShown => ({ roomId, path: entry.path, name: entry.name, opens: entry.opens, system, ...(entry.bytes === undefined ? {} : { bytes: entry.bytes, changedMs: entry.changedMs }), changes });

/** The files an answer made, as the panel lists them, by the paths asked for; one that is gone or doesn't open from here is left out. "unknown": its folder couldn't be read just now, so nobody can say. */
export async function findFolderFiles(roomId: string, files: readonly string[]): Promise<ReadonlyMap<string, FolderFileShown | "unknown">> {
	const cut = (file: string) => Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1;
	const folders = [...new Set(files.map((file) => file.slice(0, cut(file)) || "."))];
	const [places, ...levels] = await Promise.all([
		fetchJson<FoldersShown>(folderUrl(roomId), { headers: LOCAL_ACTION }),
		...folders.map((folder) => fetchJson<FolderLevel>(folderUrl(roomId, folder), { headers: LOCAL_ACTION }).catch((error: unknown) => (error instanceof ApiRequestError && error.status < 500 ? null : "unknown" as const))),
	]);
	const found = new Map<string, FolderFileShown | "unknown">();
	for (const file of files) {
		const level = levels[folders.indexOf(file.slice(0, cut(file)) || ".")];
		if (level === "unknown") { found.set(file, level); continue; }
		const entry = level?.entries.find((each) => each.kind === "file" && each.name.normalize() === file.slice(cut(file)).normalize());
		if (level && entry) found.set(file, shownFile(roomId, entry, places.system, level.changes));
	}
	// Made while the room worked elsewhere, and left there: its name alone still means that place, the last one first.
	for (const { path } of places.alsoAllowed.filter((each) => !each.gone).reverse()) {
		const left = files.filter((file) => !found.has(file) && !/^(?:[\\/]|[A-Za-z]:)/.test(file));
		if (left.length === 0) break;
		const there = await findFolderFiles(roomId, left.map((file) => `${path}/${file}`));
		for (const file of left) { const it = there.get(`${path}/${file}`); if (it) found.set(file, it); }
	}
	return found;
}

/** A file an answer made, as the panel lists it; `file` is its path from the room's folder, or a whole one. */
export async function findFolderFile(roomId: string, file: string): Promise<FolderFileShown> {
	const found = (await findFolderFiles(roomId, [file])).get(file);
	if (!found || found === "unknown") throw new Error(FILE_NOT_OPENED_LINE);
	return found;
}

/** Starts a drag of a panel file carrying only the app's own type (panel-file-drag.ts). */
export function startPanelFileDrag(event: DragEvent, file: PanelFileDrag): void {
	event.dataTransfer.clearData();
	event.dataTransfer.setData(PANEL_FILE_DRAG, JSON.stringify(file));
	event.dataTransfer.effectAllowed = "copy";
}

interface Inside { path: string; name: string; /** The folder the room worked in then. */ works: string | null; /** How far the list it was entered from was scrolled. */ from: number }
/** The folders walked into in each room's Files, the last one on show, for as long as the page stands: back in the room, the person is where they were. */
const walked = new Map<string, readonly Inside[]>();
/** Every folder on the way to the one on show, the room's own first. */
const onTheWay = (places: FoldersShown | "failed", inside: readonly Inside[]): string[] =>
	(places === "failed" || places.room.state !== "open" ? [] : [places.room.path, ...inside.map((each) => each.path)]);

type LevelState = { state: "reading" } | { state: "read"; level: FolderLevel } | { state: "failed" };

/**
 * What the folders showed for a room, kept by the panel's owner: the panel
 * unmounts while a file takes its place, and back from the file it shows the
 * same folder at once, so the list keeps its scroll.
 */
export interface FilesAsShown {
	roomId: string;
	places: FoldersShown | "failed";
	levels?: ReadonlyMap<string, LevelState>;
}

/** What the folders of the rooms a person goes between showed last: back in a room they stand there while they are read again, however long a cloud folder takes. */
const FOLDERS_KEPT = 10;
const foldersKept = new Map<string, FilesAsShown>();
whenForgotten(() => foldersKept.clear());
type ShownRef = MutableRefObject<FilesAsShown | null>;
export function keepShown(shown: ShownRef, now: FilesAsShown): void {
	shown.current = now;
	foldersKept.delete(now.roomId);
	if (now.places !== "failed") foldersKept.set(now.roomId, now);
	if (foldersKept.size > FOLDERS_KEPT) foldersKept.delete(foldersKept.keys().next().value!);
}
/** What they showed for this room, here or as it was left; null before the first read. */
export function shownFor(shown: ShownRef, roomId: string): FilesAsShown | null {
	if (shown.current?.roomId !== roomId && foldersKept.has(roomId)) shown.current = foldersKept.get(roomId)!;
	return shown.current?.roomId === roomId ? shown.current : null;
}

/** The folder a room works in, by its path. */
export const worksThere = (places: FoldersShown | "failed"): string | null => (places !== "failed" && places.room.state === "open" ? places.room.path : null);

/** The room's folders, with what is in the one on show and in those on the way to it. */
export async function readFolderPlaces(roomId: string): Promise<FilesAsShown> {
	const places = await fetchJson<FoldersShown>(folderUrl(roomId), { headers: LOCAL_ACTION });
	const levels = new Map<string, LevelState>();
	const inThem = Promise.all(onTheWay(places, walked.get(roomId) ?? []).map((folder) => fetchJson<FolderLevel>(folderUrl(roomId, folder), { headers: LOCAL_ACTION }).then((level) => { levels.set(folder, { state: "read", level }); }).catch(() => { /* read again, and said, as the folders show */ })));
	// One on a drive that is slow to answer keeps nothing else waiting.
	await Promise.race([inThem, new Promise((resolve) => setTimeout(resolve, 500))]);
	return { roomId, places, levels };
}

export const foldersRead = (roomId: string): boolean => foldersKept.has(roomId);
/** Read before the room opens, as its panel will open on its Files: kept for it alone, since the room still open shows its own. */
export async function readFoldersAhead(roomId: string): Promise<void> {
	if (foldersKept.has(roomId)) return;
	const from = keptDrops(), read = await readFolderPlaces(roomId);
	if (keptDrops() === from && !foldersKept.has(roomId)) keepShown({ current: null }, read);
}

/** The places the room reads files from, read again whenever `version` changes or the panel shows again; null until the first answer. */
export function useFolderPlaces(roomId: string | null, version: string, shown: ShownRef): FoldersShown | "failed" | null {
	const [places, setPlaces] = useState<{ roomId: string; read: FoldersShown | "failed" } | null>(null), before = roomId ? shownFor(shown, roomId)?.places ?? null : null;
	useEffect(() => {
		if (!roomId) return;
		let gone = false;
		const keep = (read: FoldersShown | "failed") => {
			if (gone) return;
			setPlaces({ roomId, read });
			keepShown(shown, { roomId, places: read, ...(shown.current?.roomId === roomId && shown.current.levels ? { levels: shown.current.levels } : {}) });
		};
		// The first time with what is in it, so that the list comes whole.
		(shown.current?.roomId === roomId ? fetchJson<FoldersShown>(folderUrl(roomId), { headers: LOCAL_ACTION }) : readFolderPlaces(roomId).then((read) => {
			if (!gone && shown.current?.roomId !== roomId) keepShown(shown, read);
			return read.places;
		}))
			.then(keep)
			// A failed read keeps what was shown for this room, or says so when nothing was.
			.catch(() => { if (shown.current?.roomId !== roomId) keep("failed"); });
		return () => { gone = true; };
	}, [roomId, version, shown]);
	return roomId && places?.roomId === roomId ? places.read : before;
}

/** What the panel shows for the room's folder when it has none that opens, with the way on. */
export interface FolderWays {
	onChooseFolder: () => void;
	/** The no-folder button's window is open, or why its last pick failed. */
	choosing: boolean;
	chooseFailed: string | null;
	/** The room went to another folder, or one left its list. */
	onChanged: () => void;
	/** A file of the folders was deleted: the notice with its way back. */
	onDeleted?: (roomId: string, name: string, token: string) => void;
}

interface Props {
	roomId: string;
	places: FoldersShown | "failed";
	/** Counts the answers ended in this room: each open folder is read again when it changes, as the answer may have made, moved or removed a file. */
	answersEnded: number;
	/** Files of the chat stand above the folders. */
	besideFiles: boolean;
	/** Counts the times files were added with the panel's button or dropped on it: they come to the chat's files, so the top list shows again. */
	added: number;
	ways: FolderWays;
	shown: ShownRef;
	/** A file's click: it shows in the side panel. */
	onOpenFile: (file: FolderFileShown) => void;
}

/** The folder the room works in. A press on a folder in it shows what is in that one instead, with the way back over it. */
export function FolderPlaces({ roomId, places, answersEnded, besideFiles, added, ways, shown, onOpenFile }: Props) {
	const [levels, setLevels] = useState<ReadonlyMap<string, LevelState>>(() => (shown.current?.roomId === roomId && shown.current.levels) || new Map());
	const by = useFilesOrder();
	const [entered, setEntered] = useState<readonly Inside[]>(() => walked.get(roomId) ?? []);
	// What the room made before a folder was chosen for it.
	const ownLeft = places === "failed" ? undefined : places.alsoAllowed.find((each) => each.own && each.holds);
	const reads = (folder: string) => { const known = levels.get(folder); return known?.state === "read" ? known.level : null; };
	// One that went meanwhile, deleted, renamed or no longer allowed, leads back to where it stood; another folder for the room, to that one.
	const gone = entered.findIndex(({ path, works }, at) => {
		if (places === "failed" || places.room.state !== "open") return false;
		if (works !== places.room.path) return true;
		if (at === 0 && path === ownLeft?.path) return false;
		const around = reads(at === 0 ? places.room.path : entered[at - 1]!.path);
		return around !== null && !around.more && !around.entries.some((entry) => entry.path === path);
	});
	const inside = gone < 0 ? entered : entered.slice(0, gone);
	const way = onTheWay(places, inside);
	const list = useRef<HTMLDivElement | null>(null);
	/** Where the list and the keyboard go once the folder stands there. */
	const goesTo = useRef<{ scroll: number; row?: string } | null>(null);
	const walk = (next: readonly Inside[], to: { scroll: number; row?: string }) => {
		goesTo.current = to;
		walked.set(roomId, next);
		setMenu(null);
		setRenaming(null);
		setEntered(next);
	};
	const enter = (path: string, name: string) => walk([...inside, { path, name, works: worksThere(places), from: list.current?.closest(".att-grid")?.scrollTop ?? 0 }], { scroll: 0 });
	const back = () => { const left = inside.at(-1)!; walk(inside.slice(0, -1), { scroll: left.from, row: left.path }); };
	const addedBefore = useRef(added);
	useEffect(() => {
		if (added === addedBefore.current) return;
		addedBefore.current = added;
		walk([], { scroll: 0 });
	}, [added]);
	useLayoutEffect(() => {
		const to = goesTo.current, grid = list.current?.closest(".att-grid");
		if (!to || !grid) return;
		goesTo.current = null;
		(to.row ? [...grid.querySelectorAll<HTMLElement>(".ff-folder")].find((row) => row.dataset.folder === to.row) : grid.querySelector<HTMLElement>(".ff-back"))?.focus({ preventScroll: true });
		grid.scrollTop = to.scroll;
	}, [entered]);
	const [menuFor, setMenu] = useState<string | null>(null);
	const [renaming, setRenaming] = useState<string | null>(null);
	const markRef = usePageMark("place");
	const [notOpened, setNotOpened] = useState<{ path: string; line: string } | null>(null);
	const menuButtons = useRef(new Map<string, HTMLButtonElement>());
	/** The keyboard goes back to ⋯, or to the row where a right click opened the menu and ⋯ isn't drawn. */
	const backFromMenu = (path: string) => {
		const more = menuButtons.current.get(path);
		if (more && getComputedStyle(more).visibility === "hidden") more.closest(".ff-file")?.querySelector<HTMLElement>(".ff-row")?.focus();
		else more?.focus();
	};
	const asked = useRef(new Set<string>());
	const finder = places !== "failed" && places.system === "windows" ? "Explorer" : "Finder";
	const shows = places !== "failed" && places.system !== null;

	// A level read before stays shown while it is read again, and when that read fails.
	const read = (folder: string) => {
		asked.current.add(folder);
		const unlessRead = (next: LevelState) => (now: ReadonlyMap<string, LevelState>) => (now.get(folder)?.state === "read" ? now : new Map(now).set(folder, next));
		setLevels(unlessRead({ state: "reading" }));
		fetchJson<FolderLevel>(folderUrl(roomId, folder), { headers: LOCAL_ACTION })
			.then((level) => setLevels((now) => new Map(now).set(folder, { state: "read", level })))
			.catch(() => setLevels(unlessRead({ state: "failed" })));
	};
	// A folder is read each time it is entered, or the room works in it again, and each time the panel shows again.
	useEffect(() => {
		for (const folder of asked.current) if (!way.includes(folder)) asked.current.delete(folder);
		for (const folder of way) if (!asked.current.has(folder)) read(folder);
	});
	// One that went is forgotten with what was in it: another by its name isn't walked into by itself.
	useEffect(() => {
		if (gone < 0) return;
		const went = entered.slice(gone).map(({ path }) => path);
		setLevels((now) => new Map([...now].filter(([path]) => !went.includes(path))));
		walked.set(roomId, inside);
		setEntered(inside);
	}, [gone]);
	// And all on the way to it once more when an answer ends.
	const answersEndedBefore = useRef(answersEnded);
	useEffect(() => {
		if (answersEnded === answersEndedBefore.current) return;
		answersEndedBefore.current = answersEnded;
		for (const folder of way) read(folder);
	}, [answersEnded]);
	// And when the page changed a file here, from a row or from the open file, or the person comes back from another program.
	const readAgain = useRef(() => {});
	readAgain.current = () => { for (const folder of way) read(folder); };
	useEffect(() => onFolderFilesChanged((changed) => { if (changed === roomId) readAgain.current(); }), [roomId]);
	useEffect(() => {
		const back = () => readAgain.current();
		window.addEventListener("focus", back);
		return () => window.removeEventListener("focus", back);
	}, []);
	useEffect(() => {
		if (shown.current?.roomId === roomId) keepShown(shown, { ...shown.current, levels });
	}, [shown, roomId, levels]);

	useEffect(() => {
		if (!menuFor) return;
		const close = (refocus: boolean) => {
			if (refocus) backFromMenu(menuFor);
			setMenu(null);
		};
		const onPointerDown = (event: PointerEvent) => {
			if (!(event.target instanceof Element) || !event.target.closest(".ff-menu, .ff-more")) close(false);
		};
		// Before the room's own Escape, which would close the whole panel: one Escape, one layer.
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			close(true);
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown, true);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown, true);
		};
	}, [menuFor]);

	const download = (path: string) => {
		if (menuFor === path) backFromMenu(path);
		setMenu(null);
		setNotOpened(null);
		downloadFolderFile(roomId, path).catch(() => setNotOpened({ path, line: NOT_DOWNLOADED_LINE }));
	};
	const act = (path: string, action: FolderFileAction) => {
		// A choice from the menu leaves the keyboard on its ⋯, as Escape does.
		if (menuFor === path) backFromMenu(path);
		setMenu(null);
		setNotOpened(null);
		takeAction(roomId, path, action).catch(() => setNotOpened({ path, line: notOpenedLine(action, finder) }));
	};

	const rename = (path: string, newName: string) => {
		setNotOpened(null);
		renameFolderFile(roomId, path, newName).catch((error: unknown) => setNotOpened({ path, line: error instanceof Error && error.message ? error.message : FILE_UNCHANGED_LINE }));
	};
	const remove = (path: string, name: string) => {
		if (menuFor === path) setMenu(null);
		setNotOpened(null);
		deleteFolderFile(roomId, path).then(({ token }) => ways.onDeleted?.(roomId, name, token)).catch(() => setNotOpened({ path, line: FILE_UNCHANGED_LINE }));
	};

	if (places === "failed") return <p className="att-section-empty" role="alert">{PLACES_UNREAD_LINE}</p>;
	if (places.room.state !== "open") {
		const room = places.room;
		return (
			<div ref={markRef} className="ff-line" role="note">
				<span>{ways.chooseFailed ? <span role="alert">{ways.chooseFailed}</span> : room.state === "none" ? said(NO_FOLDER_LINE) : room.state === "moved" ? folderGoneLine(room.name) : said(ROOM_FOLDER_REFUSED_LINE)}</span>
				<button type="button" className="rs-btn rs-btn-sm" disabled={ways.choosing} onClick={ways.onChooseFolder}>{said(CHOOSE_FOLDER)}</button>
			</div>
		);
	}

	const room = places.room;
	const levelOf = (folder: string) => {
		const known = levels.get(folder);
		if (!known || known.state === "reading") return null;
		if (known.state === "failed") return <p className="ff-note" role="alert">{FOLDER_UNREAD_LINE}</p>;
		const { level } = known;
		return (
			<ul className="ff-level">
				{level.entries.length === 0 && level.hidden === 0 && <li className="ff-note">{besideFiles && inside.length === 0 ? NO_OTHER_FILES_LINE : FOLDER_EMPTY_LINE}</li>}
				{inOrder(level.entries, by).map((entry) => (
					<li key={entry.path}>
						{entry.kind === "folder" ? folderRow(entry.path, entry.name, entry.changedMs) : fileRow(entry, level.changes)}
						{notOpened?.path === entry.path && <p className="ff-note" role="alert">{notOpened.line}</p>}
					</li>
				))}
				{level.hidden > 0 && <li className="ff-note">{FOLDER_HIDDEN_LINE}</li>}
				{level.more && (
					<li className="ff-note">
						{moreLine(finder)}{" "}
						{shows && <button type="button" className="rs-btn rs-btn-sm" onClick={() => act(folder, "show")}>{`Show in ${finder}`}</button>}
						{notOpened?.path === folder && <span role="alert"> {notOpened.line}</span>}
					</li>
				)}
			</ul>
		);
	};

	/** ⋯ on a row. A file's: Open when it opens in a program, and Show in Finder or Explorer, or a download where the computer can't show it. A folder's: only its place on the computer. */
	const more = (path: string, name: string, opens?: FolderEntry["opens"], changes = false, file = false) => {
		if (!shows && !file) return null;
		const menuOpen = menuFor === path;
		return (
			<span className="ff-more-holder">
				<button
					type="button"
					className="rs-btn rs-btn-icon rs-btn-sm ff-more"
					ref={(button) => { if (button) menuButtons.current.set(path, button); else menuButtons.current.delete(path); }}
					aria-label={`More for ${name}`}
					aria-haspopup="menu"
					aria-expanded={menuOpen}
					onClick={() => setMenu(menuOpen ? null : path)}
				>
					<span aria-hidden="true">⋯</span>
				</button>
				{menuOpen && (
					<div className="ff-menu" role="menu">
						{opens && <button type="button" role="menuitem" autoFocus onClick={() => act(path, "open")}><OpenInProgramIcon size={16} /><span>{OPEN_WORDS[opens]}</span></button>}
						{shows ? <button type="button" role="menuitem" autoFocus={!opens} onClick={() => act(path, "show")}><FolderIcon /><span>{`Show in ${finder}`}</span></button> : <button type="button" role="menuitem" autoFocus onClick={() => download(path)}><DownloadIcon size={16} /><span>Download</span></button>}
						{changes && <button type="button" role="menuitem" onClick={() => { setMenu(null); setRenaming(path); }}><RenameIcon /><span>Rename</span></button>}
						{changes && <button type="button" role="menuitem" className="danger" onClick={() => remove(path, name)}><TrashIcon /><span>Delete</span></button>}
					</div>
				)}
			</span>
		);
	};
	// A right-click on a row opens all of its menu.
	const menuOnRightClick = (path: string, always = false) => (event: ReactMouseEvent) => {
		if (!shows && !always) return;
		event.preventDefault();
		setMenu(path);
	};

	const fileRow = (entry: FolderEntry, changes: boolean) => {
		const thumb = <FileSign name={entry.name} source={{ name: entry.name, url: folderFileUrl(roomId, entry.path), headers: LOCAL_ACTION, save: `${entry.changedMs}#${entry.bytes}` }} />;
		if (renaming === entry.path) {
			return (
				<div className="ff-file">
					<div className="ff-row">{thumb}<span className="ff-words"><RenameField name={entry.name} onName={(name) => rename(entry.path, name)} onLeave={() => setRenaming(null)} /></span></div>
				</div>
			);
		}
		return (
			<div className="ff-file" onContextMenu={menuOnRightClick(entry.path, true)}>
				<button
					type="button"
					className="ff-row"
					data-opens-file={entry.path}
					title={`Open ${entry.name}`}
					draggable
					onDragStart={(event) => startPanelFileDrag(event, { kind: "folder", path: entry.path, room: roomId })}
					onClick={() => onOpenFile(shownFile(roomId, entry, places.system, changes))}
				>
					{thumb}
					<span className="ff-words"><CutName className="ff-name" name={entry.name} /><FileLine short bytes={entry.bytes} at={entry.changedMs} timed /></span>
				</button>
				{more(entry.path, entry.name, entry.opens, changes, true)}
			</div>
		);
	};

	const folderRow = (folder: string, name: string, changedMs?: number) => (
		<div className="ff-file" onContextMenu={menuOnRightClick(folder)}>
			<button type="button" className="ff-row ff-folder" data-folder={folder} onClick={() => enter(folder, name)}>
				<FolderSign />
				<span className="ff-words"><span className="ff-name">{name}</span>{changedMs !== undefined && <FileLine short at={changedMs} timed />}</span>
			</button>
			{more(folder, name)}
		</div>
	);

	const here = inside.at(-1), top = reads(places.room.path);
	if (here) return (
		<div className="ff-places ff-inside" ref={list}>
			<section className="ff-group" aria-label={here.name}>
				<div className="ff-file ff-title" onContextMenu={menuOnRightClick(here.path)}>
					<button type="button" className="ff-back" aria-label={t("Back from {name}", { name: here.name })} title={inside.length > 1 ? inside.map((each) => each.name).join(" / ") : undefined} onClick={back}>
						<BackArrowIcon size={16} />{inside.length > 1 && <span className="ff-path">{`${inside.at(-2)!.name} / `}</span>}<span className="ff-name">{here.name}</span>
					</button>
					{more(here.path, here.name)}
					{reads(here.path)?.entries[1] ? <FilesOrderButton /> : null}
				</div>
				{notOpened?.path === here.path && <p className="ff-note" role="alert">{notOpened.line}</p>}
				{levelOf(here.path)}
			</section>
		</div>
	);
	const nothing = !besideFiles && top !== null && top.entries.length === 0 && top.hidden === 0;
	return (
		<div className="ff-places" ref={list}>
			<section className="ff-group" aria-label={said(ROOM_FOLDER)}>
				<div className="ff-head"><RoomFolderLine room={room} others={places.alsoAllowed} />{top?.entries[1] ? <FilesOrderButton /> : null}</div>
				{notOpened?.path === room.path && <p className="ff-note" role="alert">{notOpened.line}</p>}
				{nothing ? <EmptyPlace icon={<FolderIcon size={22} />} title="No files yet" line={NO_FILES_LINE} /> : levelOf(room.path)}
			</section>
			{ownLeft && <section className="ff-group">{folderRow(ownLeft.path, said(ROOM_FOLDER))}</section>}
			<DeletedFiles roomId={roomId} again={answersEnded} />
		</div>
	);
}

/** From here a deleted file says what it still takes on the disk: the way to have that back is right beside it. */
const LARGE_BYTES = 10 * 1024 * 1024;

/** What was deleted from the folders in the last 30 days, folded under one line: back where it was with one press, or gone now. */
function DeletedFiles({ roomId, again }: { roomId: string; again: number }) {
	const [files, setFiles] = useState<DeletedFile[]>([]);
	const [open, setOpen] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	useEffect(() => {
		let gone = false;
		const look = () => { listDeletedFiles(roomId).then((read) => { if (!gone) setFiles(read); }).catch(() => {}); };
		look();
		const off = onFolderFilesChanged((changed) => { if (changed === roomId) look(); });
		return () => { gone = true; off(); };
	}, [roomId, again]);
	if (files.length === 0) return null;
	const take = (token: string, how: (roomId: string, token: string) => Promise<unknown>) => { setFailed(null); how(roomId, token).catch(() => setFailed(token)); };
	return (
		<div className="ff-deleted">
			<button type="button" className="ff-deleted-head" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
				<span className="ff-chevron" aria-hidden="true"><ChevronDownIcon size={12} /></span>{plural(files.length, "{n} deleted file|{n} deleted files")}<span className="ff-deleted-kept">kept for 30 days</span>
			</button>
			{open && files.map((file) => (
				<div key={file.token} className="ff-file">
					<div className="ff-row">
						{file.files ? <FolderSign /> : <FileSign name={file.name} />}
						<span className="ff-words"><span className="ff-name">{file.name}</span>{failed === file.token ? <span className="att-row-why" role="alert">That didn't work. Its folder may be gone.</span> : <FileLine did={file.files === 1 ? "1 file deleted" : "Deleted"} count={file.files} bytes={file.bytes >= LARGE_BYTES ? file.bytes : undefined} at={file.at} />}</span>
					</div>
					<span className="ff-deleted-ways">
						<button type="button" className="rs-btn rs-btn-sm" aria-label={`Put back: ${file.name}`} onClick={() => take(file.token, putBackFolderFile)}><BringBackIcon size={14} />Put back</button>
						<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label={`Delete for good: ${file.name}`} title="Delete for good" onClick={() => take(file.token, removeDeletedFile)}><TrashIcon size={15} /></button>
					</span>
				</div>
			))}
		</div>
	);
}
