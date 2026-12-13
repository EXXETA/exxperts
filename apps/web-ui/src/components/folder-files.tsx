import { type CSSProperties, type DragEvent, type MouseEvent as ReactMouseEvent, type MutableRefObject, useEffect, useRef, useState } from "react";
import { FOLDER_LEVEL_LIMIT, type FolderEntry, type FolderFileAction, type FolderLevel, type RoomFolderPlaces } from "../../../web-server/src/room-folder-shapes";
import { CAN_READ, CAN_READ_AND_CHANGE, CHOOSE_FOLDER, NO_FOLDER_LINE, ROOM_FOLDER_REFUSED_LINE } from "../../../web-server/src/room-box/card-text";
import { fetchJson } from "../api";
import { PANEL_FILE_DRAG, type PanelFileDrag } from "../panel-file-drag";
import { folderGoneLine } from "../workspace-nudge";
import { ChevronDownIcon, FolderIcon, FileGlyph } from "./icons";

/**
 * The room's folder and its Also allowed folders in the Files panel, at the
 * computer only: each by its name, opened one level at a time, a file shown in
 * the side panel on a click, opened in its program, a file or a folder shown in
 * Finder or Explorer from its ⋯ or a right-click, and a file dragged into the
 * message box by its path. Nothing here changes a file. The server's side is
 * room-folder-files.ts.
 */

export const ADDED_IN_THE_CHAT = "Added in the chat";
export const ALSO_ALLOWED = "Also allowed";
export const FOLDER_HIDDEN_LINE = "Secret files and the app's own data are hidden here.";
const FOLDER_EMPTY_LINE = "This folder is empty.";
const FOLDER_UNREAD_LINE = "This folder can't be shown right now.";
const PLACES_UNREAD_LINE = "The room's folders can't be shown right now.";
const moreLine = (finder: string): string => `Only the first ${FOLDER_LEVEL_LIMIT.toLocaleString("en-US")} items are shown. Show the folder in ${finder} to see the rest.`;
export const FILE_NOT_OPENED_LINE = "That file couldn't be opened.";
export const notOpenedLine = (action: FolderFileAction, finder: string): string => (action === "open" ? FILE_NOT_OPENED_LINE : `That couldn't be shown in ${finder}.`);
/** What Open says on a file's menu and the viewer's footer, by the program it opens in. */
export const OPEN_WORDS: Record<NonNullable<FolderEntry["opens"]>, string> = { open: "Open", word: "Open in Word", excel: "Open in Excel" };

/** The header the folder routes take from the app's own page at the computer. */
export const LOCAL_ACTION = { "X-Exxperts-Local-Action": "folder-files" };
const folderUrl = (roomId: string, folder?: string) => `/api/persistent-agents/${encodeURIComponent(roomId)}/folder${folder === undefined ? "" : `?path=${encodeURIComponent(folder)}`}`;
/** A folder file's bytes, and a workbook's or deck's view, for the side panel. */
export const folderFileUrl = (roomId: string, file: string) => `${folderUrl(roomId)}/file?path=${encodeURIComponent(file)}`;
export const folderViewUrl = (roomId: string, file: string) => `${folderUrl(roomId)}/view?path=${encodeURIComponent(file)}`;

export async function takeAction(roomId: string, file: string, action: FolderFileAction): Promise<void> {
	await fetchJson<{ ok: true }>(`${folderUrl(roomId)}/open`, { method: "POST", headers: { "Content-Type": "application/json", ...LOCAL_ACTION }, body: JSON.stringify({ path: file, action }) });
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
	system: RoomFolderPlaces["system"];
}

/** A file an answer made, as the panel lists it; `file` is its path from the room's folder, or a whole one. */
export async function findFolderFile(roomId: string, file: string): Promise<FolderFileShown> {
	const cut = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1;
	const [places, level] = await Promise.all([
		fetchJson<RoomFolderPlaces>(folderUrl(roomId), { headers: LOCAL_ACTION }),
		fetchJson<FolderLevel>(folderUrl(roomId, file.slice(0, cut) || "."), { headers: LOCAL_ACTION }),
	]);
	const entry = level.entries.find((each) => each.kind === "file" && each.name.normalize() === file.slice(cut).normalize());
	if (!entry) throw new Error(FILE_NOT_OPENED_LINE);
	return { roomId, path: entry.path, name: entry.name, opens: entry.opens, system: places.system };
}

/** Starts a drag of a panel file carrying only the app's own type (panel-file-drag.ts). */
export function startPanelFileDrag(event: DragEvent, file: PanelFileDrag): void {
	event.dataTransfer.clearData();
	event.dataTransfer.setData(PANEL_FILE_DRAG, JSON.stringify(file));
	event.dataTransfer.effectAllowed = "copy";
}

/** Which folders stand open in a room's Files, on this device: a convenience, so a failed read is the folders as they start. */
const openKey = (roomId: string) => `exxperts.folders-open.${roomId}`;
function readOpenFolders(roomId: string, places: RoomFolderPlaces | "failed"): ReadonlySet<string> | null {
	if (places === "failed" || places.room.state !== "open") return null;
	const tops = [places.room.path, ...places.alsoAllowed.map((each) => each.path)];
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(openKey(roomId)) ?? "null");
		return Array.isArray(kept) ? new Set(kept.filter((each): each is string => typeof each === "string" && tops.some((top) => each === top || each.startsWith(`${top}/`) || each.startsWith(`${top}\\`)))) : null;
	} catch {
		return null;
	}
}
function keepOpenFolders(roomId: string, open: ReadonlySet<string>): void {
	try { localStorage.setItem(openKey(roomId), JSON.stringify([...open])); } catch { /* not kept: the folders start as they do in a new room */ }
}

type LevelState = { state: "reading" } | { state: "read"; level: FolderLevel } | { state: "failed" };

/**
 * What the folders showed for a room, kept by the panel's owner: the panel
 * unmounts while a file takes its place, and back from the file it shows the
 * same folders, open as they were, at once, so the cards keep their scroll.
 */
export interface FoldersShown {
	roomId: string;
	places: RoomFolderPlaces | "failed";
	tree?: { open: ReadonlySet<string>; levels: ReadonlyMap<string, LevelState> };
}

/** The places the room reads files from, read again whenever `version` changes or the panel shows again; null until the first answer. */
export function useFolderPlaces(roomId: string | null, version: string, shown: MutableRefObject<FoldersShown | null>): RoomFolderPlaces | "failed" | null {
	const [places, setPlaces] = useState<{ roomId: string; read: RoomFolderPlaces | "failed" } | null>(() => (shown.current ? { roomId: shown.current.roomId, read: shown.current.places } : null));
	useEffect(() => {
		if (!roomId) return;
		let gone = false;
		const keep = (read: RoomFolderPlaces | "failed") => {
			if (gone) return;
			setPlaces({ roomId, read });
			shown.current = { roomId, places: read, ...(shown.current?.roomId === roomId && shown.current.tree ? { tree: shown.current.tree } : {}) };
		};
		fetchJson<RoomFolderPlaces>(folderUrl(roomId), { headers: LOCAL_ACTION })
			.then(keep)
			// A failed read keeps what was shown for this room, or says so when nothing was.
			.catch(() => { if (shown.current?.roomId !== roomId) keep("failed"); });
		return () => { gone = true; };
	}, [roomId, version, shown]);
	return roomId && places?.roomId === roomId ? places.read : null;
}

/** What the panel shows for the room's folder when it has none that opens, with the way on. */
export interface FolderWays {
	onChooseFolder: () => void;
	/** The no-folder button's window is open, or why its last pick failed. */
	choosing: boolean;
	chooseFailed: string | null;
	onFolderSettings: () => void;
}

interface Props {
	roomId: string;
	places: RoomFolderPlaces | "failed";
	/** Counts the answers ended in this room: each open folder is read again when it changes, as the answer may have made, moved or removed a file. */
	answersEnded: number;
	ways: FolderWays;
	shown: MutableRefObject<FoldersShown | null>;
	/** A file's click: it shows in the side panel. */
	onOpenFile: (file: FolderFileShown) => void;
}

/** The room's folders: its own first, then each Also allowed folder, each closed until the person opens it. */
export function FolderPlaces({ roomId, places, answersEnded, ways, shown, onOpenFile }: Props) {
	const kept = shown.current?.roomId === roomId ? shown.current.tree : undefined;
	const [levels, setLevels] = useState<ReadonlyMap<string, LevelState>>(() => kept?.levels ?? new Map());
	const [open, setOpen] = useState<ReadonlySet<string>>(() => kept?.open ?? readOpenFolders(roomId, places) ?? new Set());
	const [menuFor, setMenuFor] = useState<string | null>(null);
	const [notOpened, setNotOpened] = useState<{ path: string; line: string } | null>(null);
	const menuButtons = useRef(new Map<string, HTMLButtonElement>());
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
	// A folder is read each time it opens and each time the panel shows again.
	useEffect(() => {
		for (const folder of open) if (!asked.current.has(folder)) read(folder);
	});
	// And every open folder once more when an answer ends.
	const answersEndedBefore = useRef(answersEnded);
	useEffect(() => {
		if (answersEnded === answersEndedBefore.current) return;
		answersEndedBefore.current = answersEnded;
		for (const folder of open) read(folder);
	}, [answersEnded]);
	useEffect(() => {
		if (shown.current?.roomId === roomId) shown.current = { ...shown.current, tree: { open, levels } };
	}, [shown, roomId, open, levels]);
	useEffect(() => keepOpenFolders(roomId, open), [roomId, open]);
	// The room's folder opens when it comes to be there, as after Choose folder.
	const roomPath = places !== "failed" && places.room.state === "open" ? places.room.path : null;
	const roomPathBefore = useRef(roomPath);
	useEffect(() => {
		if (roomPath && roomPath !== roomPathBefore.current) setOpen((now) => new Set(now).add(roomPath));
		roomPathBefore.current = roomPath;
	}, [roomPath]);

	useEffect(() => {
		if (!menuFor) return;
		const close = (refocus: boolean) => {
			if (refocus) menuButtons.current.get(menuFor)?.focus();
			setMenuFor(null);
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

	const toggle = (folder: string) => setOpen((now) => {
		const next = new Set(now);
		if (next.has(folder)) {
			next.delete(folder);
			asked.current.delete(folder);
		} else next.add(folder);
		return next;
	});
	const act = (path: string, action: FolderFileAction) => {
		// A choice from the menu leaves the keyboard on its ⋯, as Escape does.
		if (menuFor === path) menuButtons.current.get(path)?.focus();
		setMenuFor(null);
		setNotOpened(null);
		takeAction(roomId, path, action).catch(() => setNotOpened({ path, line: notOpenedLine(action, finder) }));
	};

	if (places === "failed") return <p className="att-section-empty" role="alert">{PLACES_UNREAD_LINE}</p>;
	if (places.room.state !== "open") {
		const room = places.room;
		return (
			<div className="ff-line" role="note">
				<span>{room.state === "none" ? (ways.chooseFailed ? <span role="alert">{ways.chooseFailed}</span> : NO_FOLDER_LINE) : room.state === "moved" ? folderGoneLine(room.name) : ROOM_FOLDER_REFUSED_LINE}</span>
				<button type="button" className="rs-btn rs-btn-sm" disabled={room.state === "none" && ways.choosing} onClick={room.state === "none" ? ways.onChooseFolder : ways.onFolderSettings}>{CHOOSE_FOLDER}</button>
			</div>
		);
	}

	const levelOf = (folder: string, depth: number) => {
		const known = levels.get(folder);
		const indent = { "--ff-depth": depth } as CSSProperties;
		if (!known || known.state === "reading") return null;
		if (known.state === "failed") return <p className="ff-note" style={indent} role="alert">{FOLDER_UNREAD_LINE}</p>;
		const { level } = known;
		return (
			<ul className="ff-level" role="group">
				{level.entries.length === 0 && level.hidden === 0 && <li className="ff-note" style={indent}>{FOLDER_EMPTY_LINE}</li>}
				{level.entries.map((entry) => (
					<li key={entry.path}>
						{entry.kind === "folder" ? (
							<>
								<div className="ff-file" style={indent} onContextMenu={menuOnRightClick(entry.path)}>
									<button type="button" className="ff-row ff-folder" aria-expanded={open.has(entry.path)} onClick={() => toggle(entry.path)}>
										<span className="ff-chevron" aria-hidden="true"><ChevronDownIcon size={12} /></span>
										<FolderIcon size={14} />
										<span className="ff-name">{entry.name}</span>
									</button>
									{more(entry.path, entry.name)}
								</div>
								{open.has(entry.path) && levelOf(entry.path, depth + 1)}
							</>
						) : fileRow(entry, depth)}
						{notOpened?.path === entry.path && <p className="ff-note" style={indent} role="alert">{notOpened.line}</p>}
					</li>
				))}
				{level.hidden > 0 && <li className="ff-note" style={indent}>{FOLDER_HIDDEN_LINE}</li>}
				{level.more && (
					<li className="ff-note" style={indent}>
						{moreLine(finder)}{" "}
						{shows && <button type="button" className="rs-btn rs-btn-sm" onClick={() => act(folder, "show")}>{`Show in ${finder}`}</button>}
						{notOpened?.path === folder && <span role="alert"> {notOpened.line}</span>}
					</li>
				)}
			</ul>
		);
	};

	/**
	 * ⋯ on a row, a file's or a folder's, the same on each: Open when the file
	 * opens in a program, and Show in Finder or Explorer. None where the computer
	 * can't show a file.
	 */
	const more = (path: string, name: string, opens?: FolderEntry["opens"]) => {
		if (!shows) return null;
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
					onClick={() => setMenuFor((now) => (now === path ? null : path))}
				>
					<span aria-hidden="true">⋯</span>
				</button>
				{menuOpen && (
					<div className="ff-menu" role="menu">
						{opens && <button type="button" role="menuitem" autoFocus onClick={() => act(path, "open")}>{OPEN_WORDS[opens]}</button>}
						<button type="button" role="menuitem" autoFocus={!opens} onClick={() => act(path, "show")}>{`Show in ${finder}`}</button>
					</div>
				)}
			</span>
		);
	};
	// A right-click on a row opens its ⋯ menu.
	const menuOnRightClick = (path: string) => (event: ReactMouseEvent) => {
		if (!shows) return;
		event.preventDefault();
		setMenuFor(path);
	};

	const fileRow = (entry: FolderEntry, depth: number) => {
		const indent = { "--ff-depth": depth } as CSSProperties;
		return (
			<div className="ff-file" style={indent} onContextMenu={menuOnRightClick(entry.path)}>
				<button
					type="button"
					className="ff-row"
					title={`Open ${entry.name}`}
					draggable
					onDragStart={(event) => startPanelFileDrag(event, { kind: "folder", path: entry.path })}
					onClick={() => onOpenFile({ roomId, path: entry.path, name: entry.name, opens: entry.opens, system: places.system })}
				>
					<FileGlyph name={entry.name} />
					<span className="ff-name">{entry.name}</span>
				</button>
				{more(entry.path, entry.name, entry.opens)}
			</div>
		);
	};

	const place = (name: string, folder: string, access?: "read" | "write") => (
		<section className="ff-place" key={folder} aria-label={name}>
			<div className="ff-file" onContextMenu={menuOnRightClick(folder)}>
				<button type="button" className="ff-row ff-folder" aria-expanded={open.has(folder)} onClick={() => toggle(folder)}>
					<span className="ff-chevron" aria-hidden="true"><ChevronDownIcon size={12} /></span>
					<FolderIcon size={14} />
					<span className="ff-name">{name}</span>
					{access && <span className="ff-access">{access === "write" ? CAN_READ_AND_CHANGE : CAN_READ}</span>}
				</button>
				{more(folder, name)}
			</div>
			{open.has(folder) && levelOf(folder, 2)}
		</section>
	);

	return (
		<div className="ff-places">
			<div className="ff-group">
				<h3 className="att-section-title">Room folder</h3>
				{place(places.room.name, places.room.path)}
			</div>
			{places.alsoAllowed.length > 0 && (
				<div className="ff-group">
					<h3 className="att-section-title">{ALSO_ALLOWED}</h3>
					{places.alsoAllowed.map((each) => place(each.name, each.path, each.access))}
				</div>
			)}
		</div>
	);
}
