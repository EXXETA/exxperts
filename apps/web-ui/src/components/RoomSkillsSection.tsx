import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PersistentAgentStatus } from "../types";
import { apiErrorCode } from "../api";
import { fetchPersistentRoomSkillSettings, updatePersistentRoomSkillSetting, type PersistentRoomEnabledSkillStatus, type PersistentRoomSkillSettingsResponse } from "../persistent-room-management-api";
import { fetchSkill, fetchSkills, skillRefusalLine, type SkillListItem } from "../skills-api";
import { OPEN_SKILL, ROOM_SKILL_UNREADABLE_LINE, ROOM_SKILLS_EMPTY_LIBRARY, ROOM_SKILLS_DISABLE_ALL, ROOM_SKILLS_ENABLE_ALL, SKILL_UPLOAD_MAX_BYTES, skillTooBigLine, ROOM_SKILLS_SEARCH, roomListOnCount, roomSkillsNoMatch, roomSkillSwitchFailedLine, roomSkillSwitchName, SKILL_INSTRUCTIONS_ONLY_LINES, SKILL_SCRIPTS_READ_ONLY_LINE, skillNameTakenByOtherLine, skillPickHowLine } from "../skill-source-copy";
import { GroupHeader, PaneFoot, PaneHeader } from "./pane-header";
import { SettingsEmpty } from "./settings-empty";
import { SkillTile } from "./skill-tile";
import { SkillByHandTag, SkillFilesAt } from "./skill-facts";
import { ROOM_SKILL_FILES_LINES } from "../../../web-server/src/room-box/card-text";
import { useRoomReadOnly } from "../room-read-only";
import { type AddsToRoom, AddsToRoomContext, notOnInRoomLine, onInRoomLine } from "../in-room-adding";
import { sharedServerNonAdmin, showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { shownRoomName } from "../../../web-server/src/room-name";
import { AddSkillMenu, SkillsPage, type SkillsPageMode, SkillUploadModal, openedFile } from "./SkillsPage";
import { useKeptState } from "./kept-state";
import { said } from "../words";

/** One library skill as this room has it. */
interface RoomSkillRow {
	name: string;
	label: string;
	description: string;
	on: boolean;
	/** Its author marked it to start only when picked. */
	byHand: boolean;
	/** Its files can't be opened: it can be switched off, never on. */
	unreadable: boolean;
	/** The "/" name another skill has, which it would need: it has no switch here. */
	nameTaken?: string;
	/** Why rooms use only its instructions, for a skill from the folder shared with other tools. */
	instructionsOnly?: SkillListItem["instructionsOnly"];
	/** Where its files are, for a skill from the folder shared with other tools whose link leads outside ~/.agents. */
	filesAt?: string;
	/** On this Windows computer, its scripts run in a protected room only from a folder the room already opens. */
	scriptsReadOnly?: boolean;
	/** In the library, so its name opens its page. */
	inLibrary: boolean;
}

/** The library's skills, in its order, each on or off here; then any skill the room has on that the library no longer lists. */
function roomSkillRows(library: SkillListItem[], enabled: PersistentRoomEnabledSkillStatus[]): RoomSkillRow[] {
	const onByName = new Map(enabled.map((state) => [state.name, state] as const));
	const rows: RoomSkillRow[] = library.map((skill) => {
		const state = onByName.get(skill.name);
		return {
			name: skill.name,
			label: skill.displayName || skill.name,
			description: skill.description,
			on: state !== undefined,
			byHand: skill.disableModelInvocation === true || state?.manualOnly === true,
			unreadable: skill.unreadable === true || state?.status === "unreadable",
			nameTaken: skill.nameTaken,
			instructionsOnly: skill.instructionsOnly,
			filesAt: skill.filesAt,
			scriptsReadOnly: skill.scriptsReadOnly,
			inLibrary: true,
		};
	});
	const listed = new Set(library.map((skill) => skill.name));
	for (const state of enabled) {
		if (listed.has(state.name)) continue;
		rows.push({ name: state.name, label: state.displayName || state.name, description: "", on: true, byHand: state.manualOnly === true, unreadable: state.status === "unreadable", inLibrary: false });
	}
	return rows;
}

/** Up to this many skills are seen whole: no search over them and no button for all at once. */
const LONG_LIST = 8;

/** Where each row sits, by name: on or off as the room had it when the page opened or the search last changed. */
type Placement = ReadonlyMap<string, boolean>;

/** The rows a bulk switch can act on: a skill whose name another has carries no switch, and one whose files can't be opened can only be switched off. */
function bulkTargets(rows: RoomSkillRow[], on: boolean): RoomSkillRow[] {
	return on ? rows.filter((row) => !row.on && !row.unreadable && !row.nameTaken) : rows.filter((row) => row.on && !row.nameTaken);
}

/**
 * Room settings, Skills: every library skill with its switch, the ones on in
 * this room first, and a search field over names and descriptions. A switch
 * saves on its click; one the server refuses goes back and says so on its row.
 * A row keeps its place while its switch is used, so nothing moves under the
 * finger; it moves when the search changes or the page opens again. It is one
 * list under how many are on. Adding a skill, and a skill's own page, open in
 * the list's place and lead back to it: what is added here is switched on here
 * (in-room-adding.ts), and nobody is sent to Settings, which stands for all
 * rooms. Under the lead, one line says when the room's skills can't read their
 * files or can't run their scripts, read again each time the page is shown,
 * since the Folder page beside it changes that. The two buttons over the list
 * turn every switchable skill on or off at once, one save after another,
 * stopping where a save is refused or the page is left.
 */
export function RoomSkillsSection({ status, visible }: { status: PersistentAgentStatus; /** The page is the one shown in Room settings. */ visible: boolean }) {
	const readOnly = useRoomReadOnly();
	// Opened again, the list stands as it was last read until this opening's read is in.
	const [library, setLibrary] = useKeptState<SkillListItem[] | null>(`room-skills-library:${status.id}`, null);
	const [enabled, setEnabled] = useKeptState<PersistentRoomEnabledSkillStatus[] | null>(`room-skills-on:${status.id}`, null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [loadAttempt, setLoadAttempt] = useState(0);
	const [skillFiles, setSkillFiles] = useState<PersistentRoomSkillSettingsResponse["skillFiles"]>(undefined);
	// A switch being saved, shown at the place it was moved to until the room's answer comes back.
	const [saving, setSaving] = useState<{ name: string; on: boolean } | null>(null);
	// A switch that did not take; `line` is the server's own sentence when a remote device may not save here.
	const [failed, setFailed] = useState<{ name: string; on: boolean; line?: string; run?: boolean } | null>(null);
	// A bulk switch saving: every switchable skill turned on or off one save after another.
	const [bulk, setBulk] = useState<{ on: boolean } | null>(null);
	const [query, setQuery] = useState("");
	// A long list starts with its first rows.
	const idBase = useId();
	const [placement, setPlacement] = useState<Placement | null>(null);
	// The switch to give the keyboard back to once its save is done, or its name when that switch can't be used.
	const [refocus, setRefocus] = useState<string | null>(null);
	const sectionRef = useRef<HTMLDivElement | null>(null);
	// Counts saves, so the read after one is dropped once a later save has started.
	const saveCount = useRef(0);
	// Leaving the page ends a run of saves: the one on its way finishes and no further one is sent,
	// so the page opened again never has an older run saving under it.
	useEffect(() => () => {
		saveCount.current += 1;
	}, []);
	const remoteClient = useRemoteClientContext();
	const canAddSkills = !readOnly && !remoteClient.remote && !sharedServerNonAdmin(remoteClient);
	// A page shown in the list's place, in this window: a way to add a skill, or a skill's own page.
	const [page, setPage] = useState<SkillsPageMode | null>(null);
	const [uploading, setUploading] = useState(false);
	// What was just added or done on such a page, or why one couldn't open.
	const [notice, setNotice] = useState<{ text: string; failed?: boolean } | null>(null);
	const roomName = shownRoomName(status.displayName) || status.id;

	// Both reads of the files line take a number, and an answer shows only when no later read has answered: a first read that lands after a later one never brings back an old line.
	const filesRead = useRef(0);
	const filesShown = useRef(0);
	const showFiles = (read: number, answer: PersistentRoomSkillSettingsResponse["skillFiles"]) => {
		if (read <= filesShown.current) return;
		filesShown.current = read;
		setSkillFiles(answer);
	};

	useEffect(() => {
		let cancelled = false;
		const read = ++filesRead.current;
		setLoadError(null);
		setFailed(null);
		setSkillFiles(undefined);
		Promise.all([fetchSkills(), fetchPersistentRoomSkillSettings(status.id)])
			.then(([skills, response]) => {
				if (cancelled) return;
				setLibrary(skills);
				setEnabled(response.skills);
				showFiles(read, response.skillFiles);
			})
			.catch((e) => {
				if (cancelled) return;
				setLibrary(null);
				setEnabled(null);
				setLoadError((e as Error).message);
			});
		return () => {
			cancelled = true;
		};
	}, [status.id, loadAttempt]);

	/** The list and the room's switches again, after a page that may have changed either; a failed read keeps both. */
	async function readAgain(): Promise<SkillListItem[] | null> {
		const save = ++saveCount.current;
		const [skills, response] = await Promise.all([fetchSkills().catch(() => null), fetchPersistentRoomSkillSettings(status.id).catch(() => null)]);
		if (save !== saveCount.current) return skills;
		if (skills) setLibrary(skills);
		if (response) setEnabled(response.skills);
		return skills;
	}
	const adding: AddsToRoom = {
		id: status.id,
		room: roomName,
		added: async (id) => {
			const on = await updatePersistentRoomSkillSetting(status.id, "enable", id).then(() => true, () => false);
			const skills = await readAgain();
			const line = (on ? onInRoomLine : notOnInRoomLine)(skills?.find((skill) => skill.name === id)?.displayName || id, roomName);
			// Among the ones on, at the top, where the person looks for it.
			if (on) setPlacement((placed) => new Map([...(placed ?? []), [id, true] as const]));
			setNotice({ text: line, failed: !on });
			return line;
		},
		leave: (text) => {
			setPage(null);
			setNotice(text ? (now) => (now?.text === text ? now : { text }) : (now) => now);
			void readAgain();
		},
	};
	// A page in the list's place starts at its top, and the list comes back where it was, with the keys on what led there.
	const listTop = useRef(0);
	const ledFrom = useRef<string | null>(null);
	const pageOpen = page !== null;
	const wasOpen = useRef(false);
	useLayoutEffect(() => {
		if (pageOpen === wasOpen.current) return;
		wasOpen.current = pageOpen;
		const pane = sectionRef.current?.closest(".settings-dialog-pane");
		if (pane) pane.scrollTop = pageOpen ? 0 : listTop.current;
		const section = sectionRef.current;
		if (pageOpen) section?.querySelector<HTMLElement>("input, .pane-head-back")?.focus({ preventScroll: true });
		else (ledFrom.current !== null ? section?.querySelector<HTMLElement>(`[data-opens-skill="${CSS.escape(ledFrom.current)}"]`) : section?.querySelector<HTMLElement>(".skill-add-menu-wrap button"))?.focus({ preventScroll: true });
	}, [pageOpen]);
	function openPage(next: SkillsPageMode, from: string | null = null) {
		listTop.current = sectionRef.current?.closest(".settings-dialog-pane")?.scrollTop ?? 0;
		ledFrom.current = from;
		setNotice(null);
		setPage(next);
	}
	/** Each opens only once there is something to show, so no empty page stands between. */
	async function openSkill(name: string) {
		try {
			openPage({ kind: "detail", skill: await fetchSkill(name) }, name);
		} catch (e) {
			setNotice({ text: (e as Error).message, failed: true });
		}
	}
	async function upload(file: File) {
		setUploading(false);
		setNotice(null);
		if (file.size > SKILL_UPLOAD_MAX_BYTES) return setNotice({ text: skillTooBigLine({ fileBytes: file.size }), failed: true });
		try {
			openPage(await openedFile(file));
		} catch (e) {
			setNotice({ text: skillRefusalLine(e), failed: true });
		}
	}

	// Shown again after another page: what the skills can do may have changed meanwhile, so only the files line is read again and no row moves.
	const shownBefore = useRef(visible);
	useEffect(() => {
		const wasShown = shownBefore.current;
		shownBefore.current = visible;
		if (!visible || wasShown) return;
		let cancelled = false;
		const read = ++filesRead.current;
		fetchPersistentRoomSkillSettings(status.id)
			.then((response) => {
				if (!cancelled) showFiles(read, response.skillFiles);
			})
			.catch(() => {
				// A failed read keeps the line as it was.
			});
		return () => {
			cancelled = true;
		};
	}, [visible, status.id]);

	// What a failed save shows, for one switch and for a run of them. True when the switch took all the same.
	async function showFailed(e: unknown, save: number, name: string, on: boolean, run = false): Promise<boolean> {
		// A remote device may not switch a room's skills (only the computer itself saves them):
		// nothing was saved, and the server's sentence says why. Any other failure gets the plain line.
		if (apiErrorCode(e) === "remote_local_only") {
			setFailed({ name, on, line: (e as Error).message, run });
			return false;
		}
		// A save whose answer was lost may still have reached the room: what the room says now wins,
		// and the failure line stays only where the switch did not take.
		try {
			const read = (await fetchPersistentRoomSkillSettings(status.id)).skills;
			if (save !== saveCount.current) return false;
			setEnabled(read);
			if (read.some((state) => state.name === name) === on) return true;
			setFailed({ name, on, run });
		} catch {
			if (save === saveCount.current) setFailed({ name, on, run });
		}
		return false;
	}

	async function flip(name: string, on: boolean) {
		const hadFocus = document.activeElement instanceof HTMLInputElement && document.activeElement.dataset.skill === name;
		const save = ++saveCount.current;
		setSaving({ name, on });
		setFailed(null);
		try {
			setEnabled((await updatePersistentRoomSkillSetting(status.id, on ? "enable" : "disable", name)).skills);
		} catch (e) {
			setSaving(null);
			if (hadFocus) setRefocus(name);
			await showFailed(e, save, name, on);
			return;
		}
		setSaving(null);
		if (hadFocus) setRefocus(name);
		// The save's answer carries no author's mark; the full view adds it, and a failed read keeps what was saved.
		try {
			const read = (await fetchPersistentRoomSkillSettings(status.id)).skills;
			if (save === saveCount.current) setEnabled(read);
		} catch {
			// The switch already shows what the room saved.
		}
	}

	// Turn every switchable skill on or off at once, one save after another: the room's answer to
	// each shows as it comes, and a save the server refuses stops the rest where it happened, said
	// over the list: its row may be out of view. One whose answer was lost though it took stops nothing.
	// The whole list is acted on, whatever the search shows: the buttons belong to the room, and so
	// does its count.
	async function bulkSet(on: boolean) {
		if (readOnly || bulk !== null || saving !== null || !rows) return;
		const targets = bulkTargets(rows, on);
		if (targets.length === 0) return;
		const save = ++saveCount.current;
		setBulk({ on });
		setFailed(null);
		try {
			for (const row of targets) {
				try {
					const response = await updatePersistentRoomSkillSetting(status.id, on ? "enable" : "disable", row.name);
					if (save !== saveCount.current) return;
					setEnabled(response.skills);
				} catch (e) {
					if (save !== saveCount.current || !(await showFailed(e, save, row.name, on, true))) return;
				}
			}
			// The saves' answers carry no author's mark; one read at the end adds it, as a single switch's does.
			try {
				const read = (await fetchPersistentRoomSkillSettings(status.id)).skills;
				if (save === saveCount.current) setEnabled(read);
			} catch {
				// The switches already show what the room saved.
			}
		} finally {
			if (save === saveCount.current) setBulk(null);
		}
	}

	useEffect(() => {
		if (!refocus) return;
		// A switch that can't be used now (a skill switched off whose files can't be opened) hands the keyboard to its row's name.
		const input = sectionRef.current?.querySelector<HTMLInputElement>(`input[data-skill="${CSS.escape(refocus)}"]`);
		(input?.disabled ? input.closest(".room-skill")?.querySelector<HTMLButtonElement>("button.room-skill-open") : input)?.focus();
		setRefocus(null);
	}, [refocus, enabled, failed]);

	const rows = useMemo(() => (library && enabled ? roomSkillRows(library, enabled) : null), [library, enabled]);
	const placeRows = (from: RoomSkillRow[]): Placement => new Map(from.map((row) => [row.name, row.on] as const));
	// The first read places the rows; later reads only change their switches.
	useEffect(() => {
		if (rows && !placement) setPlacement(placeRows(rows));
	}, [rows, placement]);
	const placedOn = (row: RoomSkillRow) => placement?.get(row.name) ?? row.on;
	const shown = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!rows || !q) return rows ?? [];
		return rows.filter((row) => `${row.label} ${row.name} ${row.description}`.toLowerCase().includes(q));
	}, [rows, query]);
	// A switch that did not take says so on its row; what stopped one of the two buttons says so over the list, near them, as its row may be hidden or out of view.
	const failedRow = failed ? rows?.find((row) => row.name === failed.name) : undefined;
	const failedLine = failed && failedRow ? failed.line ?? roomSkillSwitchFailedLine(failedRow.label, failed.on) : null;
	const failedOverList = failedLine !== null && (failed!.run === true || !shown.some((row) => row.name === failedRow!.name));
	// Only where a skill that is on has files beside SKILL.md that rooms open: the person's own, or a shared-folder skill's that list them. Other skills' files open in no room.
	const filesLine = skillFiles && skillFiles !== "run" && !remoteClient.sharedServer && library && enabled
		&& library.some((skill) => (skill.source === "user" || skill.source === "shared") && skill.fileCount > 1 && enabled.some((state) => state.name === skill.name))
		? ROOM_SKILL_FILES_LINES[skillFiles]
		: null;

	function renderRow(row: RoomSkillRow) {
		const checked = saving?.name === row.name ? saving.on : row.on;
		const opens = row.inLibrary;
		// Where the description is: why the room can't use it, when it can't.
		// The name names the button that opens the skill's page; the line under it describes it.
		const nameId = `${idBase}-${row.name}-name`;
		const lineId = `${idBase}-${row.name}-line`;
		// The reason says what pressing its target does: open the skill's page.
		// A by-hand skill that is on says how to use it, and a shared-folder skill says why rooms can't open its
		// files, or where they are when its link leads outside ~/.agents, after its description and never cut with it.
		const how = row.byHand && row.on ? skillPickHowLine(row.name) : null;
		const kept = row.instructionsOnly ? SKILL_INSTRUCTIONS_ONLY_LINES[row.instructionsOnly] : row.filesAt ? <SkillFilesAt place={row.filesAt} /> : null;
		// On Windows, where Commands on would not let this skill's scripts run from outside the room's folder.
		const runs = row.scriptsReadOnly ? SKILL_SCRIPTS_READ_ONLY_LINE : null;
		const line = row.unreadable || row.nameTaken
			? <span id={lineId} className="settings-row-sub room-skill-problem">{row.unreadable ? ROOM_SKILL_UNREADABLE_LINE : skillNameTakenByOtherLine(row.nameTaken!)}{opens && <>{" "}<span className="room-skill-open-link">{OPEN_SKILL}</span></>}</span>
			: how || kept || runs
				? <span id={lineId} className="settings-row-sub">{row.description && <span className="settings-row-clamp" title={row.description}>{row.description}</span>}{how && <span className="room-skill-how">{how}</span>}{kept && <span className="room-skill-how">{kept}</span>}{runs && <span className="room-skill-how">{runs}</span>}</span>
				: row.description && <span id={lineId} className="settings-row-sub settings-row-clamp" title={row.description}>{row.description}</span>;
		const head = (
			<span className="room-skill-head">
				{/* The chevron belongs to the name: one inline group, so it stays on the name's last word, before any tag. */}
				<span className="room-skill-label">
					<span id={nameId} className="settings-row-label room-skill-name">{row.label}</span>
					{opens && <span className="room-skill-chevron" aria-hidden="true">{"\u00a0›"}</span>}
				</span>
				{row.byHand && <SkillByHandTag />}
			</span>
		);
		return (
			<div key={row.name} className="settings-row room-skill">
				<SkillTile name={row.label} description={row.description} />
				<div className="settings-row-main">
					{/* The name and its line are one target that opens the skill's page; the switch is its own. */}
					{opens
						? <button type="button" className="rs-text-btn room-skill-open" aria-labelledby={nameId} aria-describedby={line ? lineId : undefined} data-opens-skill={row.name} onClick={() => void openSkill(row.name)}>{head}{line}</button>
						: <>{head}{line}</>}
					{failed?.name === row.name && !failedOverList && <span className="settings-row-sub room-skill-problem" role="alert">{failedLine}</span>}
				</div>
				{/* The label around the switch widens what a finger can hit, the drawn switch unchanged. A skill whose name another has can't be on here: no switch. */}
				{!row.nameTaken && <label className="room-skill-switch">
					<input
						className="workspaces-tool-switch"
						type="checkbox"
						role="switch"
						checked={checked}
						disabled={readOnly || saving !== null || bulk !== null || (!row.on && row.unreadable)}
						data-skill={row.name}
						onChange={() => void flip(row.name, !row.on)}
						aria-label={roomSkillSwitchName(row.label)}
					/>
				</label>}
			</div>
		);
	}

	// One list, the ones on first, how many are on now beside the title, and on a phone, which has no title, over the list.
	const groups = [{ id: "all", kicker: null, rows: [...shown.filter(placedOn), ...shown.filter((row) => !placedOn(row))] }];
	const onCount = rows && rows.length > 0 ? roomListOnCount(rows.filter((row) => row.on).length, rows.length) : null;
	const none = rows !== null && rows.length === 0;
	const fromRepositories = showsComputerOnlyControls(remoteClient);
	const manage = canAddSkills
		? <AddSkillMenu onWrite={() => openPage({ kind: "write" })} onUpload={() => setUploading(true)} onImportRepo={fromRepositories ? () => openPage({ kind: "import-repo" }) : undefined} onBrowse={fromRepositories ? () => openPage({ kind: "browse" }) : undefined} />
		: null;
	// The two bulk buttons act on the room's whole list, whatever the search shows; each has
	// nothing to do when no switchable skill is in the state it would bring, and waits while any
	// switch is saving.
	const bulkClass = "rs-btn rs-btn-sm rs-btn-quiet";
	// In a list short enough to be seen whole, the switches themselves are quicker.
	const bulkActions = rows && rows.length > LONG_LIST && !readOnly
		? <>
			<button type="button" className={bulkClass} disabled={bulk !== null || saving !== null || bulkTargets(rows, true).length === 0} onClick={() => void bulkSet(true)}>{ROOM_SKILLS_ENABLE_ALL}</button>
			<button type="button" className={bulkClass} disabled={bulk !== null || saving !== null || bulkTargets(rows, false).length === 0} onClick={() => void bulkSet(false)}>{ROOM_SKILLS_DISABLE_ALL}</button>
		</>
		: null;

	if (page) {
		return (
			<div className="room-skills-section" ref={sectionRef}>
				<AddsToRoomContext.Provider value={adding}><SkillsPage start={page} /></AddsToRoomContext.Provider>
			</div>
		);
	}

	const filesOf = filesLine && <span className="room-skills-files">{remoteClient.remote ? said(filesLine.what) : `${said(filesLine.what)} ${said(filesLine.how)}`}</span>;
	return (
		<div className="room-skills-section" ref={sectionRef}>
			{uploading && <SkillUploadModal onClose={() => setUploading(false)} onFile={(file) => void upload(file)} />}
			{/* The files line ends the lead. A folder and Commands are chosen at the computer, so a phone gets what can't happen alone. */}
			<PaneHeader
				title="Skills"
				beside={onCount}
				actions={none ? undefined : (bulkActions || manage ? <>{bulkActions}{manage}</> : undefined)}
			/>
			{none && <SettingsEmpty line={<>{remoteClient.sharedServer ? ROOM_SKILLS_EMPTY_LIBRARY.company : `A skill shows a room how you do something, like your monthly report.${remoteClient.remote ? " You add skills at your computer." : ""}`}{filesLine && <> {filesOf}</>}</>}>{manage}</SettingsEmpty>}
			{notice && <p className={notice.failed ? "checkpoint-proposal-error" : "added-in-room"} role={notice.failed ? "alert" : "status"}>{notice.text}</p>}
			{loadError && <div className="checkpoint-proposal-error"><span>{loadError}</span><button type="button" className="rs-btn" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again</button></div>}
			{!rows && loadError === null && <p className="ai-setup-copy loads-late">Loading…</p>}
			{rows && rows.length > 0 && (
				<>
					{rows.length > LONG_LIST && <input
						type="search"
						className="room-skills-search"
						placeholder={ROOM_SKILLS_SEARCH}
						aria-label={ROOM_SKILLS_SEARCH}
						value={query}
						onChange={(e) => {
							setQuery(e.target.value);
							if (rows) setPlacement(placeRows(rows));
						}}
					/>}
					{failedOverList && <p className="settings-row-sub room-skill-problem room-skills-failed" role="alert">{failedLine}</p>}
					{shown.length === 0 && <p className="ai-setup-copy room-skills-empty">{roomSkillsNoMatch(query.trim())}</p>}
					{shown.length > 0 && groups.map((group) => (
						<div key={group.id} className="settings-group room-skills-group">
							{group.kicker && <GroupHeader kicker={group.kicker} />}
							{onCount && <p className="room-list-count">{onCount}</p>}
							<div className="settings-rows">{group.rows.map(renderRow)}</div>
						</div>
					))}
					{filesOf && <PaneFoot>{filesOf}</PaneFoot>}
				</>
			)}
		</div>
	);
}
