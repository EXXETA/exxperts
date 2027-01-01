import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { foldedText, placesIn, readQuery, scoreOf } from "../../../web-server/src/find-words";
import { FIND_SHOWN_MOST } from "../../../web-server/src/find-view";
import { PLUGINS_OFFERED } from "../../../web-server/src/plugins/plugins-offered";
import { appRouteHash, type AppRoute, followLink } from "../app-route";
import { closeAskAll, openAskAll } from "../ask-all-open";
import { useAskYourRooms } from "../ask-your-rooms-store";
import { type FindShown, findEverywhere, type FindView, type FoundFile, type FoundMessage, type FoundNote, type FoundWords, warmFinder } from "../finder-api";
import { type FinderDays, moreOfDays, readDays } from "../finder-days";
import { TEMPORARY_CHAT } from "./temporary-chat";
import { type FinderJump, jumpTo } from "../finder-jump";
import { closeFinder, finderBegins, finderFromAsk, finderHolds, finderJustAsked, noteRoomVisit, openFinder, roomVisits, useFinderOpen } from "../finder-open";
import { roomNameOf } from "../home-rooms";
import { ownKeyOf } from "../own-keys";
import { isTouchScreen } from "../platform";
import { useRemoteClientContext } from "../remote-client-context";
import { fmtMemoryDay } from "../memory-surface-copy";
import { clockTime } from "../clock";
import { roomSays, roomWhen, saysLine, shortWhen } from "../room-row-words";
import type { ArchivedPersistentAgentSummary, PersistentAgentStatus } from "../types";
import { shownRoomName } from "../../../web-server/src/room-name";
import { INPUT_NEEDED_MARK } from "../turn-running-words";
import { questionTitle } from "../question-title";
import { openReport } from "../open-report";
import { ClockIcon, ChatIcon, GearIcon, KeyboardIcon, MailIcon, MoonIcon, PlusIcon, RoomsIcon, ScreenIcon, SearchIcon, SunIcon, WalletIcon } from "./icons";
import { openShortcuts, useShortcutsOffered } from "./keys-list";
import { closeSidebarOnPhone } from "../sidebar-collapse";
import { roomActivityMark } from "./launcher-room-card";
import { shownFileName } from "./file-line";
import { RoomDoor } from "./room-door";
import { leaveWayBack, useWayBackEnds } from "./way-back";
import { plural, said, t } from "../words";
import { dayLocale } from "../person-locale";

export interface FinderProps {
	rooms: readonly PersistentAgentStatus[];
	/** Rooms whose answer finished after the person left them. */
	ready: ReadonlySet<string>;
	archived: readonly ArchivedPersistentAgentSummary[];
	/** The room on screen. */
	here: string | null;
	onGo: (route: AppRoute) => Promise<void>;
	/** Shows an archived room in its list on All rooms, where it is brought back. */
	onArchived: (roomId: string) => void;
	onSettings: () => void;
	/** Opens Settings on one of its pages. */
	onSettingsPage: (section: "connectors" | "ai-setup" | "skills" | "instructions" | "appearance") => void;
	onTheme: (theme: "light" | "dark" | "system") => void;
	onNewRoom: (name: string) => void;
	/** Starts a temporary chat; none on a shared server. */
	onTemporaryChat?: () => void;
	/** Opens a room to read, on a phone that may only look. */
	onLook: (roomId: string) => void;
	/** Shows a room's memory over the page, on a device that may only look. */
	onMemory: (roomId: string) => void;
	/** Closes Settings ahead of a move, and says whether it could: words not saved there are asked about first. */
	leaveSettings: () => Promise<boolean>;
}

/** Rooms listed before anything is typed, and by name. */
const ROOMS_LAST = 6;
const ROOMS_NAMED = 5;
/** A room whose whole name was typed stands before every other, however lately that was used. */
const EXACT = 100;
const OWN_NAMED = 4;
/** Other words people have for the app's own pages. */
const PAGE_WORDS: Record<string, string> = {
	rooms: "rooms list archive archived chats home start overview main",
	scheduled: "today schedule tasks jobs reminders calendar routine every day automatic timer",
	usage: "cost costs money spending tokens price bill statistics",
	settings: "options preferences setup config configuration account",
};

/** One letter too many, too few, wrong or changed places: "setings", "shedule". */
function slipApart(typed: string, word: string): boolean {
	if (Math.abs(typed.length - word.length) > 1) return false;
	let at = 0;
	while (at < typed.length && typed[at] === word[at]) at++;
	const [a, b] = [typed.slice(at), word.slice(at)];
	return a.slice(1) === b || a === b.slice(1) || a.slice(1) === b.slice(1) || (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2));
}
/** How well words typed fit the ones a page goes by: each starts one of them, or from five letters on is one slip from it; 0 where one fits none. */
function nearWords(typed: string, words: string): number {
	const known = foldedText(words).split(" ").filter(Boolean);
	let score = 0;
	const each = typed.split(" ").filter((word) => word && !["my", "the", "a", "an", "to", "me", "and"].includes(word));
	for (const word of each) {
		const how = known.includes(word) ? 3 : word.length > 1 && known.some((one) => one.startsWith(word)) ? 2 : word.length >= 5 && known.some((one) => slipApart(word, one)) ? 1 : 0;
		if (!how) return 0;
		score += how;
	}
	return each.length ? score / each.length : 0;
}
/** The places of the first letters typed for a name: "lm" or "lim" for Lisbon in March, the first word's among them; null where they aren't. */
function firstLetters(typed: string, name: string): Array<[number, number]> | null {
	if (typed.length < 2 || typed.length > 4) return null;
	const words = [...name.matchAll(/[\p{L}\p{N}]+/gu)], places: Array<[number, number]> = [];
	for (const [at, word] of words.entries()) {
		if (places.length < typed.length && foldedText(word[0]).startsWith(typed[places.length]!)) places.push([word.index, word.index + 1]);
		else if (at === 0) return null;
	}
	return places.length === typed.length ? places : null;
}
/** From so many messages on, the list says how to narrow them. */
const MANY = 20;
/** Each "Show more" lists so many more, up to the most the server gives. */
const MORE_AT_ONCE = 50, ALL_FOUND = FIND_SHOWN_MOST;
/** An answer that takes longer says that it is looking. */
const LOOKING_AFTER_MS = 400;
/** A question or a window of its own is answered first; Settings can be left for somewhere else. */
const HOLDS_THE_KEYS = '[role="alertdialog"], [aria-modal="true"]:not(.settings-overlay, .finder, .ask-window, .rooms-sidebar)';
/** Windows that only show something: going somewhere else closes them. */
const ONLY_SHOWS = ".help-overlay, .whats-new-backdrop, .mermaid-viewer-overlay";
/** Closed without going anywhere: back to the answer of "Ask all rooms" it was opened from. */
function leaveFinder(): void {
	closeFinder();
	if (finderFromAsk()) openAskAll();
}
/** Opens the finder for its key, unless something on screen has to be answered first. */
export function finderByKey(): void {
	if (document.querySelector(".finder")) return leaveFinder();
	if (![...document.querySelectorAll(HOLDS_THE_KEYS)].every((held) => held.closest(ONLY_SHOWS))) return;
	// Gone, and the keys given back, before the finder takes them.
	flushSync(() => {
		document.querySelectorAll(ONLY_SHOWS).forEach((shown) => shown.querySelector<HTMLElement>(`button[aria-label="${t("Close")}"]`)?.click());
		closeSidebarOnPhone();
		closeAskAll();
	});
	openFinder();
}

/**
 * The finder: Ctrl+K, or ⌘K on a Mac, from anywhere. Empty it lists the rooms used last, the one before this first, so
 * the key and Enter go back and forth between two rooms. Typed in, it finds rooms, notes, open items and messages in
 * every room. Mounted once, beside every screen.
 */
export function Finder(props: FinderProps) {
	const open = useFinderOpen();
	const { here } = props;
	useEffect(() => { if (here) noteRoomVisit(here); }, [here]);
	useWayBackEnds(here);
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			// A row in Shortcuts that waits for new keys takes them (keys-list.tsx).
			if (ownKeyOf(event) !== "find" || document.querySelector('.keys-list-own[aria-pressed="true"]')) return;
			// Also where nothing opens: the browser's own Ctrl+K would take the person out of the page.
			event.preventDefault();
			if (event.repeat) return;
			finderByKey();
		};
		// Captured: an editor with keys of its own must not take it first.
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);
	return open ? <FinderWindow {...props} /> : null;
}

interface Row {
	key: string;
	icon: ReactNode;
	title: ReactNode;
	/** The line under it, or beside it on a wide screen for a room. */
	line?: ReactNode;
	side?: string;
	/** Drawn as one line, a page or something to do. */
	short?: boolean;
	href?: string;
	/** Stays open, for a row that lists more. */
	stays?: boolean;
	open: () => void;
}
/** A question in whole words, not words to look for. */
const isQuestion = (typed: string): boolean =>
	/\?\s*$/.test(typed) || (/^(?:what|when|who|where|which|why|how|was|wann|wer|wo|welche[rsn]?|warum|wieso|wie)\s/i.test(typed) && typed.split(/\s+/).length >= 4);

interface Group { key: string; title?: string; hint?: string; rows: Row[] }

function Marked({ text, marks }: FoundWords) {
	const parts: ReactNode[] = [];
	let at = 0;
	for (const [from, to] of marks) {
		if (from > at) parts.push(text.slice(at, from));
		parts.push(<mark key={from}>{text.slice(from, to)}</mark>);
		at = to;
	}
	parts.push(text.slice(at));
	return <>{parts}</>;
}

/** A note has a day and no time, "2026-12-03", read as a day in the reader's own time zone. */
const noteDay = (on: string): string => (new Date(`${on}T12:00`).toDateString() === new Date().toDateString() ? "Today" : shortWhen(`${on}T12:00`));

/** When something found was said: a day in the past with its weekday, as people remember it, and its time where the list is of one day. */
function foundWhen(at: number, ofOneDay = false): string {
	const day = new Date(at), now = new Date(), clock = clockTime(day.toISOString());
	if (ofOneDay || day.toDateString() === now.toDateString()) return clock;
	if (day.toDateString() === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return `Yesterday ${clock}`;
	return `${day.toLocaleDateString(dayLocale(), { weekday: "short" })} ${fmtMemoryDay(at, now)}`;
}


function FinderWindow({ rooms: every, archived, ready, here, onGo, onArchived, onSettings, onSettingsPage, onTheme, onNewRoom, onTemporaryChat, onLook, onMemory, leaveSettings }: FinderProps) {
	const { remote, capability, sharedServer } = useRemoteClientContext();
	const onlyLooks = remote && capability !== "full";
	const [words, setWords] = useState(finderBegins);
	const typed = words.trim();
	const [shown, setShown] = useState<FindShown>({});
	const [answer, setAnswer] = useState<{ words: string; days: FinderDays | null; found: FindView } | null>(null);
	const [failed, setFailed] = useState(false);
	const [looking, setLooking] = useState(false);
	// The row the person marked with the arrows or the mouse; until they do, it is the first.
	const [marked, setMarked] = useState<string | null>(null);
	const enterWaits = useRef(false);
	const input = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const box = useRef<HTMLDivElement>(null);
	const id = useId();

	const keysShown = useShortcutsOffered(), unasked = useAskYourRooms().draft.trim() !== "";
	const rooms = useMemo(() => every.filter((room) => room.exists), [every]);
	const roomById = useMemo(() => new Map(rooms.map((room) => [room.id, room])), [rooms]);

	useEffect(warmFinder, []);
	useEffect(() => {
		if (!typed) {
			setAnswer(null);
			setFailed(false);
			setLooking(false);
			return;
		}
		// Each letter's search takes the place of the one before it, whose late answer is dropped.
		const stop = new AbortController();
		const slow = window.setTimeout(() => setLooking(true), LOOKING_AFTER_MS);
		const days = readDays(typed);
		findEverywhere(typed, days, shown, stop.signal).then(
			(found) => { if (!stop.signal.aborted) { setAnswer({ words: typed, days, found }); setFailed(false); } },
			() => { if (!stop.signal.aborted) { setAnswer(null); setFailed(true); } },
		).finally(() => { window.clearTimeout(slow); if (!stop.signal.aborted) setLooking(false); });
		return () => { stop.abort(); window.clearTimeout(slow); };
	}, [typed, shown]);

	const groups = useMemo((): Group[] => {
		const hereRoom = here ? roomById.get(here) : undefined;
		const toRoom = (roomId: string, toWrite = false, inPlace = false) => {
			if (roomId !== here || inPlace) leaveWayBack(hereRoom ? { roomId: hereRoom.id, name: roomNameOf(hereRoom) } : null, roomId);
			void onGo({ screen: "room", agentId: roomId }).then(() => focusMessageBox(toWrite && roomId === here));
		};
		const roomRow = (room: PersistentAgentStatus, name: ReactNode): Row => {
			const mark = room.id === here ? null : roomActivityMark(room, ready.has(room.id), sharedServer);
			const light = mark === "locked" ? null : mark;
			const says = roomSays(room, mark);
			return {
				key: `room ${room.id}`,
				icon: <RoomDoor id={room.id} name={roomNameOf(room)} size={24} light={light} />,
				title: name,
				// A question is read here and answered in the room.
				line: says.tone === "waits" ? <span className="is-asking">{room.asks && says.words === questionTitle(room.asks) ? `${INPUT_NEEDED_MARK} · ${says.words}` : says.words}</span> : says.beside ? <><b>{says.beside}</b> · {saysLine(says)}</> : saysLine(says),
				side: room.id === here ? "You are here" : shortWhen(roomWhen(room)) || undefined,
				...(onlyLooks ? { open: () => onLook(room.id) } : { href: appRouteHash({ screen: "room", agentId: room.id }), open: () => toRoom(room.id, true) }),
			};
		};
		const page = (is: string, name: string, route: AppRoute | null, icon: ReactNode): Row => ({ key: `page ${is}`, icon, title: name, short: true, ...(route ? { href: appRouteHash(route), open: () => { void onGo(route); } } : { open: onSettings }) });
		const pages = [
			page("rooms", "All rooms", { screen: "home" }, <RoomsIcon />),
			page("scheduled", "Scheduled", { screen: "scheduled" }, <ClockIcon />),
			page("usage", "Usage", { screen: "dashboard" }, <WalletIcon />),
			page("settings", "Settings", null, <GearIcon size={16} />),
		];
		const asks = !onlyLooks && rooms.length > 0;
		const askAll: Row = { key: "ask all", icon: <ChatIcon size={16} />, title: "Ask all rooms", short: true, ...(unasked ? { side: "Unsent question" } : {}), open: () => openAskAll() };
		const newRoom = (title: ReactNode, name: string): Row => ({ key: "new room", icon: <PlusIcon size={16} />, title, short: true, open: () => onNewRoom(name) });

		if (!typed) {
			const visited = roomVisits();
			const order = (room: PersistentAgentStatus) => { const at = visited.indexOf(room.id); return at < 0 ? visited.length : at; };
			const last = rooms.filter((room) => room.id !== here).sort((a, b) => order(a) - order(b) || (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""))
				// A room that waits is there however long ago it was visited, and in its own place: the first row stays the room before this.
				.filter((room, at) => at < ROOMS_LAST || room.waitsForYou === true);
			return [
				{ key: "last", title: "Recent rooms", rows: last.map((room) => roomRow(room, roomNameOf(room))) },
				{ key: "pages", title: "Go to", rows: [...(asks ? [askAll] : []), ...pages, ...(onlyLooks ? [] : [newRoom("New room", "")])] },
			].filter((group) => group.rows.length > 0);
		}

		const query = readQuery(typed), whole = foldedText(typed).trim().replace(/\s+/g, " ");
		const named = query ? rooms.flatMap((room) => {
			const text = roomNameOf(room), folded = foldedText(text);
			const score = scoreOf(query, text, folded);
			if (!score) {
				const letters = firstLetters(whole, text);
				return letters ? [{ room, score: 0, text, marks: letters }] : [];
			}
			const marks = placesIn(query, text, folded);
			return [{ room, score: folded === whole ? EXACT : score + (marks[0]?.[0] === 0 ? 1 : 0), text, marks }];
		}).sort((a, b) => b.score - a.score || (b.room.lastUsedAt ?? "").localeCompare(a.room.lastUsedAt ?? "")).slice(0, ROOMS_NAMED) : [];
		// A name with one slip in it is a guess: it stands after what holds the words as typed.
		const slipped = query && !named.length ? rooms.filter((room) => nearWords(whole, roomNameOf(room)) > 0).slice(0, ROOMS_NAMED) : [];
		// What the app itself has and does, by its name first and then by the other words people have for it.
		const does = (name: string, icon: ReactNode, open: () => void): Row => ({ key: `does ${name}`, icon, title: name, short: true, open });
		const own: Array<{ row: Row; also: string }> = [
			...pages.map((row) => ({ row, also: PAGE_WORDS[row.key.slice("page ".length)] ?? "" })),
			...(onlyLooks ? [] : [
				...(asks ? [{ row: askAll, also: "question answer everything home notes" }] : []),
				{ row: newRoom("New room", ""), also: "create add make start room chat project" },
				...(onTemporaryChat ? [{ row: does(TEMPORARY_CHAT, <PlusIcon size={16} />, onTemporaryChat), also: "private incognito secret once off the record nothing noted forget delete" }] : []),
				{ row: does("Connect mail or calendar", <MailIcon />, () => onSettingsPage("connectors")), also: "email e-mail gmail outlook inbox account slack drive google microsoft onedrive sharepoint teams notion linear apps connector connectors integration tools" },
				{ row: does("AI accounts and models", <GearIcon size={16} />, () => onSettingsPage("ai-setup")), also: "provider key api model chatgpt claude login sign in connect ai" },
				{ row: does("Skills", <GearIcon size={16} />, () => onSettingsPage("skills")), also: PLUGINS_OFFERED ? "abilities plugins" : "abilities" },
			]),
			...(keysShown ? [{ row: does("Shortcuts", <KeyboardIcon size={16} />, openShortcuts), also: "keys keyboard hotkeys key bindings" }] : []),
			{ row: does("Dark theme", <MoonIcon />, () => onTheme("dark")), also: "dark mode night black appearance colours colors" },
			{ row: does("Light theme", <SunIcon />, () => onTheme("light")), also: "light mode day white bright appearance colours colors" },
			{ row: does("Theme like this device", <ScreenIcon />, () => onTheme("system")), also: "system automatic appearance" },
		];
		const ownNamed = !query ? [] : own.flatMap(({ row, also }): Array<{ row: Row; score: number }> => {
			const text = String(row.title), folded = foldedText(text);
			const named = scoreOf(query, text, folded);
			if (named) return [{ row: { ...row, title: <Marked text={text} marks={placesIn(query, text, folded)} /> }, score: folded === whole ? 20 : 10 + named }];
			const near = nearWords(whole, `${text} ${also}`);
			return near ? [{ row, score: near }] : [];
		}).sort((a, b) => b.score - a.score).slice(0, OWN_NAMED);
		const pagesNamed = ownNamed.map(({ row }) => row);
		// The whole of a page's name typed is that page, before rooms that only have the word in theirs.
		// One found only by a slip is a guess, as with rooms: it stands after what holds the words as typed.
		const guessed = ownNamed[0]?.score === 1;
		const pagesFirst = ownNamed[0]?.score === 20 && !rooms.some((room) => foldedText(roomNameOf(room)) === whole);
		// One row for each: its name, and the words found in it. It opens once it is restored, so its row leads there.
		const put = query ? archived.flatMap((room): Row[] => {
			const text = shownRoomName(room.displayName) || room.id, folded = foldedText(text), inside = answer?.found.archived?.find((one) => one.roomId === room.id);
			return scoreOf(query, text, folded) || inside ? [{ key: `archived ${room.id}`, icon: <RoomDoor id={room.id} name={text} size={24} />, title: <Marked text={text} marks={placesIn(query, text, folded)} />, line: inside ? <>Archived · <Marked {...inside} /></> : "Archived", href: appRouteHash({ screen: "home" }), open: () => onArchived(room.id) }] : [];
		}).slice(0, ROOMS_NAMED) : [];
		const found = answer?.found;
		const jump = (roomId: string, to: FinderJump) => {
			toRoom(roomId, false, to.message !== undefined);
			jumpTo(to);
		};
		const inRoom = (roomId: string, icon: (room: PersistentAgentStatus) => Row): Row[] => { const room = roomById.get(roomId); return room ? [icon(room)] : []; };
		const door = (room: PersistentAgentStatus) => <RoomDoor id={room.id} name={roomNameOf(room)} size={24} />;
		const ofDays = found?.ofDays, oneDay = answer?.days?.spans.length === 1 && answer.days.spans[0]![1] - answer.days.spans[0]![0] < 26 * 3_600_000;
		const noteRow = (note: FoundNote): Row[] => inRoom(note.roomId, (room) => ({
			key: `note ${note.roomId} ${note.noteId}`,
			icon: door(room),
			title: <Marked {...note} />,
			line: [roomNameOf(room), note.kind === "item" ? "To do" : "Note", note.on ? noteDay(note.on) : ""].filter(Boolean).join(" · "),
			...(onlyLooks
				? { open: () => { onMemory(room.id); jumpTo({ roomId: room.id, note, alone: true }); } }
				: { href: appRouteHash({ screen: "room", agentId: room.id }), open: () => jump(room.id, { roomId: room.id, note }) }),
		}));
		const messageRow = (message: FoundMessage, timeOnly = false): Row[] => inRoom(message.roomId, (room) => ({
			key: `message ${message.roomId} ${message.from ?? ""} ${message.itemId}`,
			icon: door(room),
			title: <Marked {...message} />,
			line: [roomNameOf(room), message.did ? said(message.did) : message.who === "you" ? "You" : message.who === "other" ? message.name ?? "Someone else" : "The room", message.at ? foundWhen(message.at, timeOnly) : ""].filter(Boolean).join(" · "),
			href: appRouteHash({ screen: "room", agentId: room.id }),
			open: () => jump(room.id, { roomId: room.id, message }),
		}));
		const fileRow = (file: FoundFile): Row[] => inRoom(file.roomId, (room) => ({
			key: `file ${file.roomId} ${file.jobId ?? file.path ?? file.name.text}`,
			icon: door(room),
			// Shown as in Files, unless what was typed is in the ending itself.
			title: <Marked text={file.name.marks.some(([, to]) => to > shownFileName(file.name.text).length) ? file.name.text : shownFileName(file.name.text)} marks={file.name.marks} />,
			line: <>{[roomNameOf(room), file.is === "report" ? "Report" : "File", file.at ? foundWhen(file.at) : ""].filter(Boolean).join(" · ")}{file.words?.text && <> · <Marked {...file.words} /></>}</>,
			href: appRouteHash({ screen: "room", agentId: room.id }),
			open: () => (file.jobId ? openReport({ roomId: room.id, id: file.jobId }, file.words?.marks[0] && file.words.text.slice(...file.words.marks[0])) : jump(room.id, { roomId: room.id, file })),
		}));
		// The mark goes to the first of the new ones, where the reading goes on.
		const moreRow = (what: "notes" | "messages" | "files" | "ofDays", brings: number, hidden: number, ask: number, firstNew: number): Row => ({
			key: `more ${what}`, icon: null, title: hidden > brings ? `Show ${brings} more of ${hidden}` : `Show ${brings} more`, short: true, stays: true,
			open: () => { setMarked(`after ${what} ${firstNew}`); setShown({ ...shown, [what]: ask }); },
		});
		const more = (what: "notes" | "messages" | "files", rows: Row[], listed = 0): Row[] => {
			const hidden = found?.more[what] ?? 0, left = Math.min(hidden, MORE_AT_ONCE, ALL_FOUND - listed);
			return left <= 0 ? rows : [...rows, moreRow(what, left, hidden, listed + left, rows.length)];
		};
		// What is of the day typed comes first, and stands there once: with it the words are most often answered.
		const dayRows = !ofDays ? [] : [...(onlyLooks ? [] : ofDays.messages.flatMap((message) => messageRow(message, oneDay))), ...ofDays.notes.flatMap(noteRow), ...(onlyLooks ? [] : ofDays.files.flatMap(fileRow))];
		const moreDay = ofDays && moreOfDays((onlyLooks ? ["notes"] as const : ["messages", "notes", "files"] as const).map((kind) => ({ shown: ofDays[kind].length, more: ofDays.more[kind] })), MORE_AT_ONCE, ALL_FOUND);
		const inDays = new Set(dayRows.map((row) => row.key));
		const narrows = !answer?.days && typed.length <= 24 && (found?.more.messages ?? 0) + (found?.messages.length ?? 0) > MANY;
		const besides = (rows: Row[]) => rows.filter((row) => !inDays.has(row.key));
		// A device that may only look opens no room, so a message or a file would lead nowhere.
		const files = onlyLooks ? [] : found?.files.flatMap(fileRow) ?? [];
		const messages = onlyLooks ? [] : found?.messages.flatMap((message) => messageRow(message)) ?? [];
		// What to do with the words comes after what was found: before an answer it would stand where a found note comes.
		const answered = answer !== null || failed;
		const pageGroup: Group = { key: guessed ? "guessed pages" : "named pages", title: "In exxperts", rows: guessed && !answered ? [] : pagesNamed };
		const askWords: Row[] = asks && answered && !finderJustAsked(typed) ? [{ key: "ask", icon: <ChatIcon size={16} />, title: <>Ask all rooms: <b>{typed}</b></>, short: true, open: () => openAskAll(typed) }] : [];
		// Whole questions are for the rooms rather than for the search; one about a day finds that day.
		const question = !answer?.days && isQuestion(typed);
		const toDo: Row[] = onlyLooks || !answered ? [] : [
			...(question ? [] : askWords),
			newRoom(<>New room called <b>{typed}</b></>, typed),
		];
		return [
			{ key: "ask first", rows: question ? askWords : [] },
			...(pagesFirst ? [pageGroup] : []),
			{ key: "rooms", title: "Rooms", rows: named.map(({ room, text, marks }) => roomRow(room, <Marked text={text} marks={marks} />)) },
			...(pagesFirst || guessed ? [] : [pageGroup]),
			{ key: "ofDays", title: answer?.days?.title, rows: moreDay ? [...dayRows, moreRow("ofDays", moreDay.brings, moreDay.left, moreDay.ask, moreDay.firstNew)] : dayRows },
			{ key: "notes", title: "Notes and things to do", rows: more("notes", besides(found?.notes.flatMap(noteRow) ?? []), found?.notes.length) },
			{ key: "files", title: "Reports and files", rows: more("files", besides(files), found?.files.length) },
			{ key: "messages", title: "Messages", ...(narrows ? { hint: `Add a day or a room to narrow it: “${typed} yesterday”` } : {}), rows: more("messages", besides(messages), found?.messages.length) },
			{ key: "slipped", title: "Rooms", rows: slipped.map((room) => roomRow(room, roomNameOf(room))) },
			...(guessed ? [pageGroup] : []),
			{ key: "archived", title: "Archived rooms", rows: put },
			{ key: "again", rows: failed ? [{ key: "again", icon: <SearchIcon size={16} />, title: "Try again", short: true, stays: true, open: () => setShown({ ...shown }) }] : [] },
			{ key: "do", rows: toDo },
		].filter((group) => group.rows.length > 0);
	}, [typed, answer, failed, shown, rooms, archived, roomById, ready, here, onlyLooks, sharedServer, onGo, onArchived, onSettings, onSettingsPage, onTheme, onNewRoom, onTemporaryChat, onLook, onMemory, keysShown, unasked]);

	const rows = groups.flatMap((group) => group.rows);
	const afterMore = marked?.startsWith("after ") ? marked.split(" ") : null;
	const afterRow = afterMore ? groups.find((group) => group.key === afterMore[1])?.rows[Number(afterMore[2])]?.key : undefined;
	const current = rows.find((row) => row.key === (afterRow ?? marked)) ?? rows[0];
	const nothing = typed !== "" && answer !== null && !groups.some((group) => group.key !== "do" && group.key !== "ask first");

	const choose = (row: Row) => {
		if (row.stays) { row.open(); input.current?.focus(); return; }
		closeFinder();
		void leaveSettings().then((left) => { if (left) row.open(); });
	};
	// Enter pressed ahead of the answer opens the first thing it finds, as if the person had waited for it.
	const waits = typed !== "" && !failed && answer?.words !== typed && marked === null && groups[0]?.key !== "rooms" && groups[0]?.key !== "named pages";
	useEffect(() => {
		if (!enterWaits.current || waits) return;
		enterWaits.current = false;
		if (current) choose(current);
	});

	const optionId = (row: Row) => `${id}-${rows.indexOf(row)}`;
	// The arrows bring the marked row into view; a list that changes under the person stays where it is.
	const byKey = useRef(false);
	useLayoutEffect(() => {
		if (!byKey.current || !current) return;
		byKey.current = false;
		if (current === rows[0]) list.current?.scrollTo({ top: 0 });
		else document.getElementById(optionId(current))?.scrollIntoView({ block: "nearest" });
	});
	useLayoutEffect(() => { list.current?.scrollTo({ top: 0 }); }, [typed]);

	const onKeyDown = (event: ReactKeyboardEvent) => {
		if (event.nativeEvent.isComposing || event.keyCode === 229) return;
		if (event.key === "Enter") {
			event.preventDefault();
			if (waits) enterWaits.current = true;
			else if (current) choose(current);
			return;
		}
		const at = current ? rows.indexOf(current) : -1;
		const to = event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || rows.length === 0 ? undefined
			: event.key === "ArrowDown" ? (at + 1) % rows.length
			: event.key === "ArrowUp" ? (at + rows.length - 1) % rows.length
			: event.key === "Home" ? 0
			: event.key === "End" ? rows.length - 1 : undefined;
		if (to === undefined) return;
		event.preventDefault();
		byKey.current = true;
		setMarked(rows[to]!.key);
	};

	// The mouse marks a row only when it moves: a list that scrolls or changes under a resting pointer keeps the keyboard's mark.
	const pointer = useRef<{ x: number; y: number } | null>(null);
	const onPointer = (event: { clientX: number; clientY: number }, row: Row) => {
		const last = pointer.current;
		pointer.current = { x: event.clientX, y: event.clientY };
		if (!last || (last.x === event.clientX && last.y === event.clientY) || row === current) return;
		setMarked(row.key);
	};

	// While it is open it owns Esc and the focus, as the Shortcuts window does. The focus goes back before a row opens
	// anything, so what opens can take it.
	useLayoutEffect(() => {
		const before = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
		input.current?.focus();
		const ownEscape = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			leaveFinder();
		};
		const keepFocus = (event: FocusEvent) => { if (!box.current?.contains(event.target as Node)) input.current?.focus(); };
		window.addEventListener("keydown", ownEscape, true);
		document.addEventListener("focusin", keepFocus);
		return () => {
			window.removeEventListener("keydown", ownEscape, true);
			document.removeEventListener("focusin", keepFocus);
			if (before?.isConnected) before.focus({ preventScroll: true });
		};
	}, []);

	const found = answer?.found;
	const spoken = !typed || !found ? "" : nothing ? "Nothing found" : [
		plural(rows.filter((row) => /^(room|archived) /.test(row.key)).length, "{n} room|{n} rooms"),
		...(found.ofDays && answer?.days ? [`${answer.days.title}: ${plural(found.ofDays.messages.length + found.ofDays.more.messages, "{n} message|{n} messages")}`] : []),
		plural(found.notes.length + found.more.notes, "{n} note|{n} notes"),
		...(onlyLooks ? [] : [plural(found.files.length + found.more.files, "{n} file|{n} files"), plural(found.messages.length + found.more.messages, "{n} message|{n} messages")]),
	].join(", ");
	return (
		<div className="finder-veil" onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); leaveFinder(); } }}>
			<div className="finder" ref={box} role="dialog" aria-modal="true" aria-label="Find">
				<div className="finder-head">
					<SearchIcon size={18} />
					<input ref={input} type="text" value={words} placeholder={onlyLooks ? "Find a room or a note" : "Find a room, a note, a file or a message"} aria-label="Find" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go"
						role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls={`${id}-list`} aria-activedescendant={current ? optionId(current) : undefined}
						onChange={(event) => { finderHolds(event.target.value); setWords(event.target.value); setMarked(null); setShown({}); enterWaits.current = false; }} onKeyDown={onKeyDown} />
					{looking && <span className="spinner" aria-hidden="true" />}
					<span className="finder-close"><button type="button" className="rs-btn rs-btn-quiet" onClick={leaveFinder}>Close</button></span>
				</div>
				{/* The list is never focused: the keys stay with the words, and the marked row is named to a screen reader from there. */}
				<div className="finder-list" ref={list} id={`${id}-list`} role="listbox" aria-label="What was found" onMouseDown={(event) => event.preventDefault()}>
					{failed && <p className="finder-line">Notes, files and messages can't be searched right now. Rooms still open from here.</p>}
					{nothing && <p className="finder-line">Nothing found for <b>{typed}</b>. {onlyLooks ? "Try another word, or fewer letters." : `Try fewer letters or another word,${finderJustAsked(typed) ? "" : " ask your rooms,"} or start a room for it.`}</p>}
					{groups.map((group) => (
						<div key={group.key} className="finder-group" role="group" {...(group.title ? { "aria-label": group.title } : {})}>
							{group.title && <div className="finder-group-name" aria-hidden="true">{group.title}{group.hint && <span className="finder-hint">{group.hint}</span>}</div>}
							{group.rows.map((row) => {
								const Tag = row.href ? "a" : "button";
								return (
									<Tag key={row.key} id={optionId(row)} role="option" tabIndex={-1} aria-selected={row === current} className={`finder-row${row.short ? " is-short" : ""}${row.key.startsWith("room ") ? " is-room" : ""}`}
										{...(row.href ? { href: row.href } : { type: "button" as const })}
										onMouseMove={(event) => onPointer(event, row)}
										onClick={(event) => (row.href ? followLink(event as React.MouseEvent<HTMLAnchorElement>, () => choose(row)) : choose(row))}>
										<span className="finder-icon">{row.icon}</span>
										<span className="finder-words">
											<span className="finder-title">{row.title}</span>
											{row.line && <span className="finder-under">{row.line}</span>}
										</span>
										{row.side && <span className="finder-side">{row.side}</span>}
									</Tag>
								);
							})}
						</div>
					))}
				</div>
				<p className="sr-only" role="status">{spoken}</p>
			</div>
		</div>
	);
}

/**
 * The room's message box, ready to type in, unless the room gave the focus to something of its own: a question that waits.
 * `here`: the room is the one already open, so what had the focus there gives it up. No keyboard comes up on a touch
 * screen for it.
 */
function focusMessageBox(here: boolean): void {
	if (isTouchScreen()) return;
	let tries = 0;
	const ready = (): boolean => {
		const active = document.activeElement;
		if (active && active !== document.body && !(here && !active.closest(".ask-panel"))) return true;
		const area = document.querySelector<HTMLTextAreaElement>(".composer textarea:enabled");
		area?.focus({ preventScroll: true });
		return (area !== null && document.activeElement === area) || ++tries > 40;
	};
	// In the open room the first try is at once: the next letter may be on its way already.
	if (here && ready()) return;
	const timer = window.setInterval(() => { if (ready()) window.clearInterval(timer); }, here ? 20 : 50);
}
