// What a room may do, as one short list: files, programs, websites, the person's other files and where it works, and
// under it the websites they allowed besides. Its folders are under the message box (works-in.tsx). A row ends with yes, asks or no, and a press opens its choices right there; each
// saves on its click, one at a time, and giving waits while the room answers. It reads and writes by itself, so it can stand wherever
// a room is shown. The server's sides are persistent-room-workspace-routes.ts, room-settings-routes.ts,
// room-computer-routes.ts and search-asks-setting.ts.

import { type FormEvent, Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { RoomComputer } from "../../../web-server/src/room-computer-shapes";
import { ALLOWED_SITES, ALWAYS_ASKS_BUT_LINE, ALWAYS_ASKS_LINE, ASKS, PERMISSIONS, FULL_ACCESS, CANCEL, CAN_CHANGE_FILES_OFF_LINE, CAN_CHANGE_FILES_OFF_NO_COMMANDS_LINE, CAN_CHANGE_FILES_OFF_UNPROTECTED_LINE, CHANGE_FILES, CHANGE_FILES_OFF_LINE, CHANGE_FILES_UNASKED_LINE, CHANGE_FILES_WHERE_LINE, CHANGE_SAVE_FAILED, COMMANDS, COMMANDS_NEED_CHANGES_LINE, FOLDER_LOAD_FAILED, FOLDER_SAVE_FAILED, LOADING, LOCATION, MAY_DO, MODE_NAMES, NO, OPEN_COMPUTER_TITLE, OPEN_FOLDER_TITLE, OPEN_REACH_ASKED_LINE, OPEN_REACH_LINE, OPEN_REACH_ONCE_ON_LINE, OPEN_SITES_ON_LINE, OTHER_FILES, OTHER_FILES_ALL_LINE, OTHER_FILES_BACK_LINE, OTHER_FILES_CHECKING_LINE, OTHER_FILES_KEPT_LINE, OTHER_FILES_NAMES_LINE, OTHER_FILES_NO_LINE, PROGRAMS_NO_LINE, PROGRAMS_ONLY_READ_LINE, PROGRAMS_STILL_CHANGE_LINE, PROGRAMS_WHAT_LINE, PROTECTION_UNAVAILABLE, PUBLIC_SITES, PUBLIC_SITES_ASK_LINE, PUBLIC_SITES_GO_ALONG_LINE, PUBLIC_SITES_WHAT_LINE, PROTECTION_OFF_LINE, PROTECTION_OFF_TITLE, ROOM_ANSWERING_CHANGE_LINE, SAVED, SEARCHES, SEARCHES_ASK_LINE, SEARCHES_WHAT_LINE, SEARCHES_YES_LINE, STOP_ALLOWING, THIS_ROOM_ONLY_LINE, WHERE_IT_WORKS, TRY_AGAIN, TURN_OFF, TURN_OFF_PROTECTION_BODY, TURN_OFF_PROTECTION_BODY_COMMANDS_OFF, TURN_OFF_PROTECTION_TITLE, TYPE_THE_PATH, UNDO, USE_THIS_FOLDER, YES, siteRemovedLine, typedPathExample } from "../../../web-server/src/room-box/card-text";
import { PICTURES_ASK_LINE, PICTURES_RIGHT, picturesYesLine } from "../../../web-server/src/pictures/picture-words";
import { fetchJson } from "../api";
import { updatePersistentRoomBashSettings } from "../persistent-room-management-api";
import { removeAlsoAllowed, restoreAlsoAllowed, savePersistentRoomWorkspaceDefault, setPersistentRoomProtection } from "../persistent-room-workspace-api";
import { canChangeOf, type CommandsLevel, commandsMay, type CommandsNow, commandsOnOf, folderInput, programsHeld, readCommands, saveCommands } from "../room-commands";
import { pollWhileShown } from "../visible-poll";
import { type Choice, Choices } from "./choices-menu";
import { confirmDialog } from "./confirm-dialog";
import { LOCAL_ACTION } from "./folder-files";
import { agreesTo, commandChoices, commandsWord } from "./room-may";
import { ChevronDownIcon, CloseIcon, GlobeIcon, LockIcon, PencilIcon, PictureIcon, ScreenIcon, SearchIcon, WarningIcon } from "./icons";
import { keepAhead, useKeptState } from "./kept-state";
import { List, ListRow } from "./list-row";
import { WhereItWorks } from "./room-place";
import { language, listOf, said, t } from "../words";

/** A question in the chat can allow a site meanwhile, and another window can change anything. */
const READ_AGAIN_MS = 5_000;
const SITES_FIRST = 6;
/** The server's codes for a folder it refuses: its own words say why. */
const FOLDER_REFUSAL_CODES = new Set(["missing_root", "root_not_absolute", "root_not_found", "root_not_directory", "forbidden_root", "under_forbidden_root", "ancestor_of_forbidden_root", "folder_refused"]);

const codeOf = (error: unknown): string | undefined => {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === "string" ? code : undefined;
};

type Site = RoomComputer["allowed"]["sites"][number];

interface PictureAsks { asks: boolean; by: string[] }

/** The room as the list shows it, all of it read together. */
interface Rights extends CommandsNow {
	/** Without what it ran: the page shows none of it. */
	computer: Omit<RoomComputer, "runs" | "now">;
	/** The question before a search with private words; null where this server has none. */
	searchAsks: boolean | null;
	/** The question before a picture, and who can make one; null where nobody can, or this server makes none. */
	pictures: PictureAsks | null;
}

const withoutRuns = ({ runs: _runs, now: _now, ...rest }: RoomComputer): Rights["computer"] => rest;

const roomPath = (roomId: string, tail: string): string => `/api/persistent-agents/${encodeURIComponent(roomId)}/${tail}`;
/** Who can make pictures may be up to a gateway that answers slowly: the list doesn't wait for it, and has the row at its next read. Given up, not only left: a browser asks few things at a time, and those that wait would hold up the rest. */
const PICTURES_WAIT_MS = 1_500;
const readPictures = (roomId: string): Promise<PictureAsks | null> => fetchJson<PictureAsks>(roomPath(roomId, "picture-asks"), { signal: AbortSignal.timeout(PICTURES_WAIT_MS) }).then((asked) => (asked.by.length > 0 ? asked : null), () => null);
async function readRights(roomId: string): Promise<Rights> {
	const [commands, computer, searchAsks, pictures] = await Promise.all([
		readCommands(roomId),
		fetchJson<RoomComputer>(roomPath(roomId, "computer"), { headers: LOCAL_ACTION }),
		fetchJson<{ asks: boolean }>(roomPath(roomId, "search-asks")).then(({ asks }) => asks, () => null),
		readPictures(roomId),
	]);
	return { ...commands, computer: withoutRuns(computer), searchAsks, pictures };
}

/** The page's first read, made before it is opened. Failed, the page reads by itself and says so. */
export function readRightsAhead(roomId: string): void {
	void readRights(roomId).then((rights) => keepAhead(`rights:${roomId}`, rights), () => {});
}

// A site on a web port is named by its host alone, as its card named it.
const siteName = ({ host, port }: Site): string => (port === 443 || port === 80 ? host : `${host}:${port}`);
const siteKey = ({ host, port }: Site): `site:${string}` => `site:${host}:${port}`;
const hasSite = (site: Site) => (now: Rights): boolean => now.computer.allowed.sites.some((each) => siteKey(each) === siteKey(site));

type RowKey = "folder" | "changes" | "programs" | "sites" | "searches" | "pictures" | "files" | `site:${string}`;

/**
 * `version`: something about the room changed elsewhere, so it is read again. `onChanged`: the person changed something
 * here.
 */
export function RoomRights({ roomId, name, answering, version, typesPath = 0, onChanged }: { roomId: string; name: string; answering: boolean; version?: string | number; /** Opens with the box for the folder's path: the person has just asked for a folder window, and this computer has none; each such press counts on. */ typesPath?: number; onChanged?: () => void}) {
	const [rights, setRights] = useKeptState<Rights | null>(`rights:${roomId}`, null);
	const [unread, setUnread] = useState(false);
	const [open, setOpen] = useState<RowKey | null>(null);
	/** The row whose change is on its way, with what it will say. */
	const [saving, setSaving] = useState<{ at: RowKey; value?: string } | null>(null);
	const [failed, setFailed] = useState<{ at: RowKey; text: string; waits?: true } | null>(null);
	const [typing, setTyping] = useState(typesPath > 0);
	const [typedRoot, setTypedRoot] = useState("");
	const [removed, setRemoved] = useState<{ site: Site; index: number } | null>(null);
	const [all, setAll] = useState(false);
	/** Heard, not shown: the row shows it. */
	const [heard, setHeard] = useState("");
	const box = useRef<HTMLDivElement>(null);
	const mounted = useRef(true);
	useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
	useEffect(() => { if (typesPath > 0) setTyping(true); }, [typesPath]);

	/** Counts the changes made here: a read that began before the last one would show the room as it was. */
	const changes = useRef(0);
	/** The room as last read: a change that waited for the one before it goes by this. */
	const latest = useRef(rights);
	latest.current = rights;
	const before = useRef<Promise<unknown>>(Promise.resolve());
	const readHere = useRef(false);
	const read = useCallback(async (): Promise<Rights | null> => {
		const began = changes.current;
		try {
			const next = await readRights(roomId);
			if (mounted.current && began === changes.current) {
				setRights((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
				setUnread(false);
				readHere.current = true;
			}
			return next;
		} catch {
			if (mounted.current && began === changes.current) {
				setUnread(true);
				// What stood here at the last visit may be over; one missed read later on is made good by the next.
				if (!readHere.current) setRights(null);
			}
			return null;
		}
	}, [roomId]);
	useEffect(() => pollWhileShown(() => void read(), READ_AGAIN_MS), [read, version]);
	// A wait belonged to the answer it waited for.
	useEffect(() => setFailed((now) => (now?.waits ? null : now)), [answering]);
	const root = rights?.folder.policy?.roots[0] ?? null;

	/** The keyboard goes on from the row that was changed, once it stands again. */
	const next = useRef<string | null>(null);
	useEffect(() => {
		if (next.current === null || saving) return;
		// Never out of something the person went on to meanwhile, such as the message box. When the button they pressed goes
		// with its row, the keyboard waits on the page or on the window around this list.
		const row = box.current?.querySelector(`[data-right="${CSS.escape(next.current)}"]`)?.closest(".list-row");
		if (document.activeElement?.contains(box.current) || box.current?.contains(document.activeElement)) row?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
		next.current = null;
	});
	const close = useCallback((byKey: boolean) => {
		if (byKey) next.current = open;
		setOpen(null);
	}, [open]);

	/**
	 * Runs one change and reads the room again. One whose answer didn't come, or says it failed, is judged by what the
	 * room has now: `landed` says whether that is what was asked. A room that can't be read then says so. A change made
	 * while another is on its way follows it, and is made also when the list was closed meanwhile: it was pressed.
	 */
	function change(at: RowKey, value: string | undefined, run: () => Promise<unknown>, landed: (now: Rights) => boolean, failedText?: string | ((now: Rights, code: string | undefined) => string | null)): Promise<boolean> {
		const done = before.current.then(() => changeNow(at, value, run, landed, failedText));
		before.current = done.catch(() => undefined);
		return done;
	}
	async function changeNow(at: RowKey, value: string | undefined, run: () => Promise<unknown>, landed: (now: Rights) => boolean, failedText: string | ((now: Rights, code: string | undefined) => string | null) = CHANGE_SAVE_FAILED): Promise<boolean> {
		setSaving({ at, value });
		setFailed(null);
		setHeard("");
		let refusal: unknown = null;
		try {
			await run();
		} catch (error) {
			refusal = error ?? {};
		}
		// Whoever shows the room beside this list hears of it at once, also where the list is closed before it has read again.
		onChanged?.();
		changes.current += 1;
		const now = await read();
		latest.current = now;
		if (!mounted.current) {
			if (now) keepAhead(`rights:${roomId}`, now);
			return false;
		}
		setSaving(null);
		if (!now) {
			setRights(null);
			return false;
		}
		const code = codeOf(refusal);
		if (refusal !== null && !landed(now)) {
			const text = typeof failedText === "string" ? failedText : failedText(now, code);
			if (code === "active_turn_in_flight") setFailed({ at, text: ROOM_ANSWERING_CHANGE_LINE, waits: true });
			else if (text) setFailed({ at, text: (code && FOLDER_REFUSAL_CODES.has(code) && (refusal as Error).message) || text });
			return false;
		}
		next.current = at;
		setHeard(SAVED);
		return true;
	}

	const saveFolder = (asked: { root?: string; canChange?: boolean }) => savePersistentRoomWorkspaceDefault(roomId, folderInput(latest.current, asked));
	const setCanChange = (canChange: boolean) => change("changes", canChange ? YES : NO, () => saveFolder({ canChange }), (now) => canChangeOf(now) === canChange);
	const setRoot = (path: string) => change("folder", undefined, () => saveFolder({ root: path }), (now) => Boolean(now.folder.policy?.roots[0]) && now.folder.policy?.roots[0]?.path !== root?.path, FOLDER_SAVE_FAILED);

	async function submitTypedRoot(event: FormEvent<HTMLFormElement>): Promise<void> {
		event.preventDefault();
		const path = typedRoot.trim();
		if (path && (await setRoot(path))) {
			setTyping(false);
			setTypedRoot("");
		}
	}
	/** Whether programs run, and whether each is asked about. Without protection, running them unasked has a question of its own first. */
	async function setPrograms(asked: CommandsLevel | "no"): Promise<void> {
		if (!(await agreesTo(asked, rights!))) return;
		await change("programs", asked === "no" ? NO : asked === "full" ? FULL_ACCESS : MODE_NAMES[asked], () => saveCommands(roomId, latest.current!, asked), (now) => commandsMay(now) === asked);
	}
	const setSites = (opens: boolean) => {
		// Given in the protection it was read in: if that changed meanwhile, the server refuses the write.
		const { protection } = rights!.folder;
		if (protection) void change("sites", opens ? YES : ASKS, () => updatePersistentRoomBashSettings(roomId, { sites: opens ? "open" : "ask", protection }), (now) => now.opensSites === opens);
	};
	const setSearches = (asks: boolean) => void change("searches", asks ? ASKS : YES, () => fetchJson(roomPath(roomId, "search-asks"), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ asks }) }), (now) => now.searchAsks === asks);
	const setPictures = (asks: boolean) => void change("pictures", asks ? ASKS : YES, () => fetchJson(roomPath(roomId, "picture-asks"), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ asks }) }), (now) => now.pictures?.asks === asks);
	async function setProtection(state: "on" | "off"): Promise<void> {
		if (state === "off" && !(await confirmDialog({ title: said(TURN_OFF_PROTECTION_TITLE), body: said(commandsOnOf(rights!) ? TURN_OFF_PROTECTION_BODY : TURN_OFF_PROTECTION_BODY_COMMANDS_OFF), confirmLabel: said(TURN_OFF), cancelLabel: said(CANCEL), danger: true }))) return;
		await change("files", state === "off" ? YES : NO, () => setPersistentRoomProtection(roomId, state), (now) => now.folder.protection?.state === state && !(now.folder.protection.state === "off" && now.folder.protection.cause), (now, code) => {
			// A cause that stands now says itself on the row.
			if (now.folder.protection?.state === "off" && now.folder.protection.cause) return null;
			return code === "protection_unavailable" ? PROTECTION_UNAVAILABLE : CHANGE_SAVE_FAILED;
		});
	}
	const stopAllowing = async (site: Site, index: number): Promise<void> => { if (await change(siteKey(site), undefined, () => removeAlsoAllowed(roomId, site), (now) => !hasSite(site)(now))) setRemoved({ site, index }); };
	const allowAgain = async (site: Site): Promise<void> => { if (await change(siteKey(site), undefined, () => restoreAlsoAllowed(roomId, site), hasSite(site))) setRemoved(null); };

	if (!rights) return (
		<div className="room-rights" ref={box} aria-label={`What ${name} may do`} role="group">
			<List label={said(MAY_DO)} quietLabel>
				{unread
					? <ListRow whole title={<span role="alert">{said(FOLDER_LOAD_FAILED)}</span>} control={<button type="button" className="rs-btn rs-btn-sm" onClick={() => void read()}>{said(TRY_AGAIN)}</button>} />
					: <ListRow title={<span className="loads-late">{said(LOADING)}</span>} />}
			</List>
		</div>
	);

	const { computer: { folder: place, allowed, namesSeen, linux }, folder: { policy, protection, protectionHelp, shellMissingNote }, mode } = rights;
	const busy = saving !== null;
	const waits = answering ? ROOM_ANSWERING_CHANGE_LINE : null;
	const canChange = canChangeOf(rights);
	const programsOn = commandsOnOf(rights) && !programsHeld(rights);
	const guarded = protection?.state === "on";
	const cause = protection?.state === "off" ? protection.cause : undefined;
	/** Nothing keeps programs from the person's other files: they turned that off, or it can't be had here. */
	const reachesAll = protection?.state === "off";
	const opens = place.state === "open";

	/** One row: what it is about, how it stands, and its choices. Without any it is only read. `title`, `said` and `line` come in the person's language, as a folder's or a site's name may be in them; the rest is the app's own and is said here. */
	const right = (at: RowKey, row: { icon: ReactNode; title: ReactNode; said: string; value?: string; line?: ReactNode; about?: string; choices?: Choice[] }) => {
		const stands = saving?.at === at ? saving.value ?? row.value : row.value, value = stands && said(stands);
		const line = failed?.at === at ? <span role={failed.waits ? "status" : "alert"} className={failed.waits ? undefined : "pc-failed"}>{said(failed.text)}</span> : row.line;
		const choices = row.choices?.length ? row.choices : undefined;
		const shows = open === at && choices !== undefined;
		return (
			<Fragment key={at}>
				<ListRow whole className={`rights-row${shows ? " is-open" : ""}`} lead={row.icon} title={<span data-right={at}>{row.title}</span>} second={line}
					end={(value || choices) && <>{stands === FULL_ACCESS ? <span className="rights-full">{value}</span> : value}{choices && <span className="rights-arrow" aria-hidden="true"><ChevronDownIcon size={14} /></span>}</>}
					pressLabel={choices && [row.said, value].filter(Boolean).join(": ")} expanded={choices && shows} onPress={choices && (() => { setFailed((now) => (now?.waits ? null : now)); setOpen(shows ? null : at); })}>
					{shows && <Choices label={row.said} about={row.about} choices={choices} waits={waits} onClose={close} />}
				</ListRow>
			</Fragment>
		);
	};

	const typeForm = typing && (
		<form className="rights-typed" onSubmit={(event) => void submitTypedRoot(event)}>
			<small role="status">{said(TYPE_THE_PATH)}</small>
			<input className="save-as-input" type="text" value={typedRoot} placeholder={said(typedPathExample(/win/i.test(navigator.platform || navigator.userAgent)))} aria-label={said(LOCATION)} disabled={busy || answering} onChange={(event) => setTypedRoot(event.target.value)} />
			{failed?.at === "folder" && <small role="alert" className="pc-failed">{said(failed.text)}</small>}
			<button className="rs-btn rs-btn-sm rs-btn-primary" type="submit" disabled={busy || answering || !typedRoot.trim()}>{said(USE_THIS_FOLDER)}</button>
		</form>
	);
	const readsOnly = guarded ? CAN_CHANGE_FILES_OFF_LINE : cause === "computer" ? CAN_CHANGE_FILES_OFF_NO_COMMANDS_LINE : CAN_CHANGE_FILES_OFF_UNPROTECTED_LINE;
	const changesRow = opens && right("changes", {
		icon: <PencilIcon size={16} />,
		title: said(CHANGE_FILES),
		said: said(CHANGE_FILES),
		value: canChange ? YES : NO,
		line: said(!canChange ? CHANGE_FILES_OFF_LINE : programsOn && mode === "ask" ? CHANGE_FILES_UNASKED_LINE : CHANGE_FILES_WHERE_LINE),
		choices: [
			{ label: YES, on: canChange, pick: () => void setCanChange(true) },
			{ label: NO, note: readsOnly, on: !canChange, pick: () => void setCanChange(false) },
		],
	});

	const programsRow = policy && right("programs", {
		icon: <ScreenIcon size={16} />,
		title: said(COMMANDS),
		said: said(COMMANDS),
		value: !programsOn ? NO : commandsWord(rights),
		line: programsHeld(rights) ? said(COMMANDS_NEED_CHANGES_LINE) : shellMissingNote ? said(shellMissingNote) : opens && !canChange && programsOn && cause !== "unknown" ? said(guarded ? PROGRAMS_ONLY_READ_LINE : PROGRAMS_STILL_CHANGE_LINE) : said(PROGRAMS_WHAT_LINE),
		choices: programsHeld(rights) ? undefined : [...commandChoices(rights, (asked) => void setPrograms(asked))!, { label: NO, icon: <CloseIcon size={16} />, note: PROGRAMS_NO_LINE, on: !programsOn, pick: () => void setPrograms("no") }],
	});

	// They go with the commands, whose choice says what of the two asks. Chosen for themselves while commands are off, or where they were chosen apart before.
	const sitesGoAlong = programsOn && commandsMay(rights) !== "mixed";
	const sitesOpen = guarded ? rights.opensSites : programsOn && mode !== "ask";
	const sitesRow = right("sites", {
		icon: <GlobeIcon size={16} />,
		title: said(PUBLIC_SITES),
		said: said(PUBLIC_SITES),
		value: sitesOpen ? YES : ASKS,
		line: said(sitesGoAlong ? PUBLIC_SITES_GO_ALONG_LINE : PUBLIC_SITES_WHAT_LINE),
		choices: !(guarded && opens) || sitesGoAlong ? [] : [
			{ label: YES, note: OPEN_SITES_ON_LINE, on: sitesOpen, pick: () => setSites(true) },
			{ label: ASKS, note: PUBLIC_SITES_ASK_LINE, on: !sitesOpen, pick: () => setSites(false) },
		],
	});
	// A room that nothing holds back and that works by itself asks before no search either, whatever was chosen here.
	const searchesGo = reachesAll && sitesOpen;
	const searchesRow = rights.searchAsks !== null && right("searches", {
		icon: <SearchIcon />,
		title: said(SEARCHES),
		said: said(SEARCHES),
		value: searchesGo || !rights.searchAsks ? YES : ASKS,
		line: said(searchesGo ? PUBLIC_SITES_GO_ALONG_LINE : SEARCHES_WHAT_LINE),
		choices: searchesGo ? [] : [
			{ label: YES, note: SEARCHES_YES_LINE, on: !rights.searchAsks, pick: () => setSearches(false) },
			{ label: ASKS, note: SEARCHES_ASK_LINE, on: rights.searchAsks, pick: () => setSearches(true) },
		],
	});

	const { pictures } = rights;
	const picturesRow = pictures && right("pictures", {
		icon: <PictureIcon size={16} />,
		title: said(PICTURES_RIGHT),
		said: said(PICTURES_RIGHT),
		value: pictures.asks ? ASKS : YES,
		choices: [
			{ label: YES, note: picturesYesLine(language() === "en" ? pictures.by : [listOf(pictures.by, "or")]), on: !pictures.asks, pick: () => setPictures(false) },
			{ label: ASKS, note: PICTURES_ASK_LINE, on: pictures.asks, pick: () => setPictures(true) },
		],
	});

	// Where the computer or the folder can't, there is nothing to choose. The note over the list says it.
	const held = cause === "computer" || cause === "folder", reach = !programsOn ? OPEN_REACH_ONCE_ON_LINE : mode === "ask" ? OPEN_REACH_ASKED_LINE : OPEN_REACH_LINE;
	const filesRow = protection && !held && (policy || reachesAll) && right("files", {
		icon: <LockIcon size={16} />,
		title: said(OTHER_FILES),
		said: said(OTHER_FILES),
		value: cause ? undefined : reachesAll ? YES : NO,
		line: said(cause ? OTHER_FILES_CHECKING_LINE : reachesAll ? PROTECTION_OFF_LINE : namesSeen && programsOn ? OTHER_FILES_NAMES_LINE : OTHER_FILES_KEPT_LINE),
		choices: cause ? [] : [
			{ label: NO, note: guarded ? OTHER_FILES_NO_LINE : OTHER_FILES_BACK_LINE, on: guarded, pick: () => void setProtection("on") },
			{ label: YES, note: guarded ? OTHER_FILES_ALL_LINE : OPEN_REACH_LINE, on: !guarded, danger: guarded, pick: () => void setProtection("off") },
		],
	});
	const openNote = reachesAll && cause !== "unknown" && policy && (
		<div className="rights-open" role="note">
			<WarningIcon />
			<p><b>{said(cause === "folder" ? OPEN_FOLDER_TITLE : cause === "computer" ? OPEN_COMPUTER_TITLE : PROTECTION_OFF_TITLE)}</b> {said(reach)}{cause === "computer" && protectionHelp && <> {protectionHelp}</>}</p>
		</div>
	);
	// The answer is how the room stands from then on; a read that began before it would show it as it was.
	const whereRow = opens && linux && cause !== "unknown" && <WhereItWorks roomId={roomId} name={name} computer={rights.computer} answering={answering} onChanged={(now) => { changes.current += 1; setRights((before) => before && { ...before, computer: withoutRuns(now) }); onChanged?.(); }} />;

	const { sites } = allowed, shown = all ? sites : sites.slice(0, SITES_FIRST);
	const siteRows: ReactNode[] = shown.map((site, index) => right(siteKey(site), { icon: <GlobeIcon size={16} />, title: siteName(site), said: siteName(site), choices: [{ label: STOP_ALLOWING, always: true, pick: () => void stopAllowing(site, index) }] }));
	// What was just taken away stands where it was, with its way back.
	if (removed && !hasSite(removed.site)(rights)) siteRows.splice(removed.index, 0, <Fragment key="removed"><ListRow whole className="pc-removed" title={<span role="status" data-right={siteKey(removed.site)}>{said(siteRemovedLine(siteName(removed.site)))}</span>} second={failed?.at === siteKey(removed.site) && <span role="alert" className="pc-failed">{said(failed.text)}</span>} control={<button type="button" className="rs-btn rs-btn-sm" aria-label={t("Undo: allow {name} again", { name: siteName(removed.site) })} disabled={busy || answering} title={waits ? said(waits) : undefined} onClick={() => void allowAgain(removed.site)}>{said(UNDO)}</button>} /></Fragment>);

	return (
		<div className="room-rights" ref={box} aria-label={`What ${name} may do`} role="group">
			{openNote}
			{typeForm}
			<List label={said(PERMISSIONS)}>
				{changesRow}
				{programsRow}
				{sitesRow}
				{searchesRow}
				{picturesRow}
				{filesRow}
			</List>
			{whereRow && <List label={said(WHERE_IT_WORKS)} quietLabel>{whereRow}</List>}
			{siteRows.length > 0 && (
				<List label={said(ALLOWED_SITES)}>
					{siteRows}
					{shown.length < sites.length && <ListRow title={`Show all ${sites.length} websites`} onPress={() => setAll(true)} />}
				</List>
			)}
			<p className="rights-always">{said(THIS_ROOM_ONLY_LINE)} {said(commandsMay(rights) === "full" ? ALWAYS_ASKS_BUT_LINE : ALWAYS_ASKS_LINE)}</p>
			{/* One live line, there before any change, so a screen reader hears each one take. */}
			<span className="sr-only" role="status">{said(heard)}</span>
		</div>
	);
}

/** The same list on a paired phone, only to read, from what a phone is told: its folder's name and what was allowed besides stay at the computer. */
export function RoomRightsToRead({ roomId, name }: { roomId: string; name: string }) {
	const [rights, setRights] = useState<Omit<Rights, "computer"> | null>(null);
	const [unread, setUnread] = useState(false);
	const read = useCallback(async () => {
		try {
			const [commands, searchAsks, pictures] = await Promise.all([readCommands(roomId), fetchJson<{ asks: boolean }>(roomPath(roomId, "search-asks")).then(({ asks }) => asks, () => null), readPictures(roomId)]);
			setRights({ ...commands, searchAsks, pictures });
			setUnread(false);
		} catch {
			setUnread(true);
		}
	}, [roomId]);
	useEffect(() => pollWhileShown(() => void read(), READ_AGAIN_MS), [read]);
	if (!rights) return unread
		? <List label={said(MAY_DO)} quietLabel><ListRow whole title={<span role="alert">{said(FOLDER_LOAD_FAILED)}</span>} control={<button type="button" className="rs-btn rs-btn-sm" onClick={() => void read()}>{said(TRY_AGAIN)}</button>} /></List>
		: <List label={said(MAY_DO)} quietLabel><ListRow title={<span className="loads-late">{said(LOADING)}</span>} /></List>;
	const now = rightsToRead(rights);
	const row = (icon: ReactNode, title: string, value: string, line?: ReactNode) => <ListRow key={title} whole className="rights-row" lead={icon} title={<span>{said(title)}</span>} second={line} end={value === FULL_ACCESS ? <span className="rights-full">{said(value)}</span> : <>{said(value)}</>} />;
	const root = rights.folder.policy?.roots[0];
	return (
		<div className="room-rights" aria-label={`What ${name} may do`} role="group">
			<List label={said(MAY_DO)} quietLabel>
				{now.files && row(<PencilIcon size={16} />, CHANGE_FILES, now.files, root && (root.source === "own" ? "In the room's folder inside exxperts" : "In the folder you chose"))}
				{row(<ScreenIcon size={16} />, COMMANDS, now.programs)}
				{row(<GlobeIcon size={16} />, PUBLIC_SITES, now.sites)}
				{now.searches && row(<SearchIcon />, SEARCHES, now.searches)}
				{now.pictures && row(<PictureIcon size={16} />, PICTURES_RIGHT, now.pictures)}
				{now.otherFiles && row(<LockIcon size={16} />, OTHER_FILES, now.otherFiles)}
			</List>
			<p className="rights-always">You can change this at your computer. {said(THIS_ROOM_ONLY_LINE)} {said(now.programs === FULL_ACCESS ? ALWAYS_ASKS_BUT_LINE : ALWAYS_ASKS_LINE)}</p>
		</div>
	);
}

/** How each row stands. The person's other files only where nothing keeps programs from them: a phone isn't told which of them were allowed one by one. */
export function rightsToRead({ folder, mode, opensSites, searchAsks, pictures }: Omit<Rights, "computer">): { files: string | null; programs: string; sites: string; searches: string | null; pictures: string | null; otherFiles: string | null } {
	const off = folder.protection?.state === "off", guarded = folder.protection?.state === "on", cause = folder.protection?.state === "off" ? folder.protection.cause : undefined;
	const programsOn = commandsOnOf({ folder }) && !programsHeld({ folder });
	const sitesOpen = guarded ? opensSites : programsOn && mode !== "ask";
	return {
		files: folder.policy ? (canChangeOf({ folder }) ? YES : NO) : null,
		programs: !programsOn ? NO : commandsWord({ folder, mode, opensSites }),
		sites: sitesOpen ? YES : ASKS,
		pictures: pictures && (pictures.asks ? ASKS : YES),
		searches: searchAsks === null ? null : (off && sitesOpen) || !searchAsks ? YES : ASKS,
		otherFiles: off && (!cause || programsOn) && cause !== "unknown" ? YES : null,
	};
}
