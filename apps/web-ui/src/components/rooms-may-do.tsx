import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { commandModeOf, FULL_ACCESS, MODE_NAMES, OTHER_FILES_CHECKING_LINE } from "../../../web-server/src/room-box/card-text";
import { fetchJson } from "../api";
import { roomNameOf } from "../home-rooms";
import { fetchPersistentRoomBashSettings, updatePersistentRoomBashSettings } from "../persistent-room-management-api";
import { fetchPersistentRoomWorkspaceDefault } from "../persistent-room-workspace-api";
import type { PersistentAgentId, PersistentAgentStatus, PersistentRoomBashSettings, PersistentRoomProtection, PersistentRoomWorkspaceDefaultResponse } from "../types";
import { Choices } from "./choices";
import { useKeptState } from "./kept-state";
import { PaneFoot, PaneHeader } from "./pane-header";
import { RoomDoor } from "./room-door";
import { listOf, plural, said } from "../words";

export const ROOMS_MAY_DO = "What rooms may do";

/** How a room stands, in a word, and what that means for the person's files and for websites. */
interface RoomStands { is: string; means: string; /** It runs programs or opens websites by itself. */ byItself: boolean; /** It goes on without asking, or has no protection: its word stands out from the ones that ask. */ free?: boolean; full?: boolean }

/**
 * The same as the rows of the room's own page say (room-rights.tsx), from the two reads every page may make. Programs
 * that nothing keeps from the person's other files go before everything else, whatever else was chosen for the room.
 */
function roomStands({ policy, protection, warnings, folderRefused }: Pick<PersistentRoomWorkspaceDefaultResponse, "policy" | "protection" | "warnings" | "folderRefused">, settings: Pick<PersistentRoomBashSettings, "autoApprove" | "opensSites">): RoomStands {
	const off = protection?.state === "off" ? protection : null;
	const changes = policy?.allowedToolNames.some((name) => name === "write" || name === "edit") === true;
	// On a computer that can't protect, programs run only while the room may change files.
	const programs = policy?.bashEnabled === true && !(off?.cause === "computer" && !changes);
	const asks = commandModeOf(settings, !off) === "ask";
	const opensSites = off ? programs && !asks : settings.opensSites === true;
	const more = { byItself: (programs && !asks) || opensSites };
	if (off && off.cause !== "unknown" && (programs || !off.cause)) {
		return { ...more, free: true, is: programs && !asks ? FULL_ACCESS : "Without protection", full: programs && !asks, means: !programs ? "Can use all your files, runs no commands" : asks ? "Asks before a command, which then reaches all your files" : "Its commands reach all your files and any website" };
	}
	// Just after a start: whether anything keeps its programs from the other files isn't known yet, so nothing is said of them.
	if (off?.cause === "unknown") return { ...more, is: MODE_NAMES[asks ? "ask" : "auto"], means: OTHER_FILES_CHECKING_LINE };
	const files = folderRefused ? "Can't use its folder" : warnings?.length ? "Its folder is gone" : !policy?.roots.length ? "Has no folder" : changes ? "Changes files in its folder" : "Only reads files in its folder";
	// A room that asks says before what: programs too, where it has any. Without them there is nothing but websites it could ask about.
	const about = programs && asks ? (opensSites ? "asks before commands, opens websites by itself" : "asks before commands and new websites") : opensSites ? "opens websites by itself" : "asks before a new website";
	return { ...more, free: more.byItself, is: MODE_NAMES[(programs ? asks : !opensSites) ? "ask" : opensSites ? "auto" : "semi"], means: `${files}, ${about}` };
}

const readStands = (roomId: string): Promise<RoomStands | "unread"> =>
	Promise.all([fetchPersistentRoomWorkspaceDefault(roomId), fetchPersistentRoomBashSettings(roomId)]).then(([folder, { settings }]) => roomStands(folder, settings), () => "unread" as const);

/** What a room had before it was made to ask, as its own list would write it. */
interface Had { room: PersistentAgentId; name: string; autoApprove: boolean; sites?: "open" | "ask"; protection: PersistentRoomProtection }

/** Nothing of the room runs a program or opens a website by itself, also not once it gets its first folder, which brings programs along. */
const asksFirst = (settings: Pick<PersistentRoomBashSettings, "autoApprove" | "opensSites">): boolean => !settings.autoApprove && settings.opensSites !== true;

const sameProtection = (a: PersistentRoomProtection, b?: PersistentRoomProtection): boolean => a.state === b?.state && (a.state === "on" || (b.state === "off" && a.cause === b.cause));

/** Makes a room ask, by the write its own list makes. It only ever takes away: true and nothing written where the room asks already. */
async function askFirst(room: PersistentAgentId, name: string): Promise<Had | "asked"> {
	const { settings, protection } = await fetchPersistentRoomBashSettings(room);
	if (asksFirst(settings)) return "asked";
	if (!protection) throw new Error("its protection isn't known");
	const now = await updatePersistentRoomBashSettings(room, { autoApprove: false, protection });
	if (!asksFirst(now.settings)) throw new Error("it still works by itself");
	return { room, name, autoApprove: settings.autoApprove, sites: settings.ownSites, protection };
}

/** Gives a room back what it had, only while it stands as that press left it: what was chosen for it since stays, and is said. */
async function giveBack({ room, autoApprove, sites, protection }: Had): Promise<void> {
	const now = await fetchPersistentRoomBashSettings(room);
	if (!asksFirst(now.settings) || now.settings.ownSites || !sameProtection(protection, now.protection)) throw new Error("it was changed since");
	await updatePersistentRoomBashSettings(room, { autoApprove, ...(sites ? { sites } : {}), protection });
}

/** How a new room starts, chosen for the whole app; `choice` is false where this computer can't protect one, which then starts with its programs off. */
interface NewRooms { ask: boolean; choice: boolean }
const NEW_ROOMS = "/api/settings/new-rooms";

/** The row under the rooms: how the next one starts. It says and changes nothing of the rooms above it. */
function NewRoomsRow({ mayChange }: { mayChange: boolean }) {
	const [how, setHow] = useKeptState<NewRooms | null>("new-rooms-start", null);
	const [saving, setSaving] = useState<boolean | null>(null), [failed, setFailed] = useState(false);
	/** A read begun before a press says what stood before it. */
	const presses = useRef(0);
	useEffect(() => {
		let gone = false;
		const read = () => { const before = presses.current; void fetchJson<NewRooms>(NEW_ROOMS).then((now) => { if (!gone && before === presses.current) setHow(now); }, () => {}); };
		read();
		window.addEventListener("focus", read);
		return () => { gone = true; window.removeEventListener("focus", read); };
	}, [setHow]);
	if (!how?.choice) return null;
	const choose = async (ask: boolean) => {
		if (saving !== null || ask === how.ask) return;
		presses.current += 1;
		setSaving(ask);
		setFailed(false);
		try {
			setHow(await fetchJson<NewRooms>(NEW_ROOMS, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ask }) }));
		} catch {
			setFailed(true);
		} finally {
			presses.current += 1;
			setSaving(null);
		}
	};
	const asks = saving ?? how.ask;
	return (
		<div className="settings-rows">
			<div className="settings-row">
				<div className="settings-row-main">
					<span className="settings-row-label">A new room</span>
					<span className="settings-row-sub">{failed ? <span role="alert">That couldn't be saved. Try again.</span> : "The rooms you have stay as they are."}</span>
				</div>
				{mayChange ? (
					<Choices className="settings-segments" role="group" aria-label="How a new room starts">
						{[false, true].map((ask) => <button key={String(ask)} type="button" className={`settings-segment${asks === ask ? " active" : ""}`} aria-pressed={asks === ask} onClick={() => void choose(ask)}>{said(MODE_NAMES[ask ? "ask" : "auto"])}</button>)}
					</Choices>
				) : <span className="settings-page-row-end">{said(MODE_NAMES[how.ask ? "ask" : "auto"])}</span>}
			</div>
		</div>
	);
}

/** Up to three rooms by name; of more, two and how many are left. */
const inWords = (names: readonly string[]): string => listOf(names.length > 3 ? [names[0], names[1], plural(names.length - 2, "{n} more|{n} more")] : names);

/**
 * Settings, Privacy and data, What rooms may do: every room and how it stands, so that who looks here for all of them
 * sees each one, and that a change is a room's own. A press opens that room's page. One button makes every room ask
 * first, at the computer only. There is none the other way on purpose, since one press would give every room more at once.
 */
export function RoomsMayDo({ rooms, back, onOpen, mayChange, onChanged }: { /** In the sidebar's order. */ rooms: readonly PersistentAgentStatus[]; /** The room whose page the person comes back from: the keys land on it again. */ back?: string; onOpen: (roomId: PersistentAgentId) => void; /** At the computer: a phone may change none of it. */ mayChange: boolean; /** Something was changed here: the room at hand reads its own again. */ onChanged: () => void }) {
	const [stands, setStands] = useKeptState<Record<string, RoomStands | "unread">>("rooms-may-do", {});
	const [read, setRead] = useState(false);
	const ids = useMemo(() => rooms.map(({ id }) => id).join(" "), [rooms]);
	const newest = useRef(0);
	// All of them at once: rows that fill in one after the other would move under the pointer.
	const readAll = useCallback(async () => {
		const mine = ++newest.current;
		const all = await Promise.all(ids.split(" ").filter(Boolean).map(async (id) => [id, await readStands(id)] as const));
		if (mine !== newest.current) return;
		setStands(Object.fromEntries(all));
		setRead(true);
	}, [ids, setStands]);
	useEffect(() => {
		void readAll();
		const again = () => void readAll();
		window.addEventListener("focus", again);
		return () => { newest.current += 1; window.removeEventListener("focus", again); };
	}, [readAll]);
	// The app says a moment later what it found: the page then says it too, without being opened again.
	useEffect(() => {
		if (!Object.values(stands).some((how) => how !== "unread" && how.means === OTHER_FILES_CHECKING_LINE)) return;
		const soon = setTimeout(() => void readAll(), 2_000);
		return () => clearTimeout(soon);
	}, [stands, readAll]);
	const [busy, setBusy] = useState(false);
	/** What the press came to, until the page is left. */
	const [done, setDone] = useState<{ had: Had[]; left: string[]; undone?: true } | null>(null);
	const changing = useRef(false), undoButton = useRef<HTMLButtonElement>(null);
	/** Both presses change several rooms, one write each, and the page then reads all of them again. */
	const change = async (rooms: () => Promise<typeof done>) => {
		if (changing.current) return;
		changing.current = true;
		setBusy(true);
		try {
			const came = await rooms();
			await readAll();
			setDone(came);
		} finally {
			changing.current = false;
			setBusy(false);
			onChanged();
		}
	};
	const allAsk = () => change(async () => {
		const had: Had[] = [], left: string[] = [];
		await Promise.all(rooms.map((room) => askFirst(room.id, roomNameOf(room)).then((was) => { if (was !== "asked") had.push(was); }, () => { left.push(roomNameOf(room)); })));
		// Pressed again for a room that couldn't be changed: the way back still holds those of the press before.
		return { had: [...(done?.had ?? []).filter((was) => !had.some(({ room }) => room === was.room)), ...had], left };
	});
	const undo = (had: readonly Had[]) => change(async () => {
		const left: string[] = [];
		await Promise.all(had.map((was) => giveBack(was).catch(() => { left.push(was.name); })));
		return { had: [], left, undone: true };
	});
	const theirs = rooms.flatMap(({ id }) => { const how = stands[id]; return how && how !== "unread" ? [how] : []; });
	const offers = mayChange && theirs.some(({ byItself }) => byItself);
	// The button goes once every room asks: the keys go to the way back, which came in its place.
	const pressed = useRef(false);
	useEffect(() => { if (done && !done.undone && pressed.current) undoButton.current?.focus(); pressed.current = false; }, [done]);
	// A room set to work by itself again elsewhere, while the page stands: nothing here claims otherwise.
	const how = !done || (offers && !done.undone && done.left.length === 0) ? "You choose this room by room. A change in one leaves the others as they are."
		: done.undone ? (done.left.length === 0 ? "Every room stands as it did before." : `${inWords(done.left)} couldn't be set back. Press the room to change it.`)
		: done.left.length === 0 ? "All rooms ask first now."
		: `${inWords(done.left)} couldn't be changed. ${done.left.length === rooms.length ? "Try again." : "The other rooms ask first now."}`;
	const list = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!back) return;
		// After the window has put the keys on its own first place.
		const frame = requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-opens="${CSS.escape(back)}"]`)?.focus());
		return () => cancelAnimationFrame(frame);
	}, []);
	const line = <span role="status">{how}{done && done.had.length > 0 && <> <button ref={undoButton} type="button" className="rs-text-btn" disabled={busy} onClick={() => void undo(done.had)}>Undo</button></>}</span>;
	return (
		<div className="landing ai-setup-page rooms-may-do">
			<PaneHeader title={ROOMS_MAY_DO}
				actions={offers && <button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => { pressed.current = true; void allAsk(); }}>{busy ? "Changing…" : "Make all rooms ask first"}</button>} />
			<div className="settings-rows" ref={list} aria-busy={!read}>
				{rooms.length === 0 && <p className="settings-help">No rooms yet.</p>}
				{rooms.map((room) => {
					const how = stands[room.id], name = roomNameOf(room);
					return (
						<button key={room.id} type="button" className="settings-row settings-page-row" data-opens={room.id} onClick={() => onOpen(room.id)}>
							<RoomDoor id={room.id} name={name} size={28} light={null} />
							<span className="settings-row-main">
								<span className="settings-row-label">{name}</span>
								<span className="settings-row-sub">{how === "unread" ? "Couldn't be read. Open it to try again." : how ? said(how.means) : "\u00a0"}</span>
							</span>
							<span className={`settings-page-row-end${how && how !== "unread" && how.free ? " is-free" : ""}${how && how !== "unread" && how.full ? " is-full" : ""}`}>{how && how !== "unread" && said(how.is)}<span className="disclosure-chevron" aria-hidden="true" /></span>
						</button>
					);
				})}
			</div>
			<PaneFoot>{line}</PaneFoot>
			<NewRoomsRow mayChange={mayChange} />
		</div>
	);
}
