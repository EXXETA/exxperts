import { useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { apiFetch } from "../api";
import { appRouteHash, followLink } from "../app-route";
import { agoOf, HomeRooms, roomNameOf, useWaiting, type Waiting } from "../home-rooms";
import { onMemoryChanged, updateMemoryEntry } from "../memory-entries-api";
import { fmtMemoryDay } from "../memory-surface-copy";
import { useRemoteClientContext } from "../remote-client-context";
import type { PersistentAgentId, PersistentAgentStatus } from "../types";
import { pollWhileShown } from "../visible-poll";
import type { HomeView } from "../../../web-server/src/home-view";
import { roomControls } from "../../../web-server/src/shared-room-label";
import { MemoryAsk } from "./memory-ask";
import { showChat, useAskYourRooms } from "../ask-your-rooms-store";

/** Open items a room shows; never "more" for a single one. */
const SHOWN = 4;
const READ_EVERY_MS = 60_000;

/** What Home showed last, so it opens with it while it reads again. */
let lastShown: HomeView | null = null;

/** Two rooms' items can have the same id. */
const tickOf = (roomId: string, id: string) => `${roomId} ${id}`;

/** Home's ticks, kept for the page's life, so leaving Home and coming back keeps each item's save and what the ticks
 *  said. Done or open, by item, where a tick says other than Home's last read: what the tick asked while its save is
 *  on its way, then what the server answered, until Home is read again after it. */
const ticks = {
	said: new Map<string, boolean>() as ReadonlyMap<string, boolean>,
	// The items whose save is on its way: one at a time, so no tick waits in the page, where a reload would lose it, and
	// the server keeps the ticks in the order they were made. `gone`: its room went, so its answer shows nowhere.
	saves: new Map<string, { gone?: boolean }>(),
	// Home reads started, the newest one shown, and the read each item's last save had come back by.
	reads: 0,
	shownRead: 0,
	settledAt: new Map<string, number>(),
	listeners: new Set<() => void>(),
};
function setSaid(next: ReadonlyMap<string, boolean>): void {
	ticks.said = next;
	for (const listener of ticks.listeners) listener();
}
function setShown(next: HomeView): void {
	lastShown = next;
	for (const listener of ticks.listeners) listener();
}

/** Rooms that went, each with the last Home read started before it went: a read up to that one may still list it. */
const goneRooms = new Map<string, number>();
/** Rooms whose notes changed elsewhere (a Forget, an edit), each with the last Home read started before: an open item
 *  such a read lists may be one that went. */
const notesChanged = new Map<string, number>();
const withoutGone = (view: HomeView, started: number): HomeView => {
	const listed = (roomId: string) => (goneRooms.get(roomId) ?? -1) < started;
	const itemsHold = (roomId: string) => listed(roomId) && (notesChanged.get(roomId) ?? -1) < started;
	return { open: view.open.filter((room) => itemsHold(room.roomId)), coming: view.coming.filter((run) => listed(run.roomId)) };
};
/** A read sent before an item's save has answered may miss what the save did: the item keeps the row Home showed it in. */
const withTicked = (view: HomeView, started: number): HomeView => {
	const waits = (key: string) => ticks.saves.has(key) || (ticks.settledAt.get(key) ?? -1) >= started;
	const open = view.open.map((room) => ({ ...room, items: [...room.items] }));
	for (const room of lastShown?.open ?? []) for (const item of room.items) {
		if (!waits(tickOf(room.roomId, item.id))) continue;
		let into = open.find((one) => one.roomId === room.roomId);
		if (!into) open.push(into = { roomId: room.roomId, items: [] });
		if (!into.items.some((one) => one.id === item.id)) into.items.push(item);
	}
	return { ...view, open };
};
// Heard while Home is closed too: Home opens with what it showed last, and a forgotten item's words must not be in it.
onMemoryChanged((roomId) => {
	notesChanged.set(roomId, ticks.reads);
	if (lastShown) setShown(withoutGone(lastShown, ticks.reads));
});

/** A room that went, or a new one at a gone room's address: what Home showed for it goes, and so it does from a read
 *  sent before; its ticks go, and an answer still on its way shows nowhere. */
export function forgetHomeRoom(roomId: string): void {
	goneRooms.set(roomId, ticks.reads);
	const ofRoom = (key: string) => key.startsWith(tickOf(roomId, ""));
	for (const [key, item] of ticks.saves) if (ofRoom(key)) { item.gone = true; ticks.saves.delete(key); }
	for (const key of ticks.settledAt.keys()) if (ofRoom(key)) ticks.settledAt.delete(key);
	setSaid(new Map([...ticks.said].filter(([key]) => !ofRoom(key))));
	if (lastShown) setShown(withoutGone(lastShown, ticks.reads));
}
const watchTicks = (listener: () => void) => { ticks.listeners.add(listener); return () => { ticks.listeners.delete(listener); }; };

/** A tick is taken once the item's save before it has answered; until then the tick shows what that save asked. */
function tick(roomId: PersistentAgentId, id: string): void {
	const key = tickOf(roomId, id);
	if (ticks.saves.has(key)) return;
	const done = !(ticks.said.get(key) ?? false);
	const show = (value: boolean | undefined) => {
		const next = new Map(ticks.said);
		if (value === undefined) next.delete(key); else next.set(key, value);
		setSaid(next);
	};
	const item: { gone?: boolean } = {};
	ticks.saves.set(key, item);
	ticks.settledAt.delete(key);
	show(done);
	void updateMemoryEntry(roomId, id, { status: done ? "done" : "open" }).then((saved) => saved.entry?.status === "done", () => undefined).then((answer) => {
		if (item.gone) return;
		// The save is back: the server's answer shows; with none, Home's read does.
		ticks.saves.delete(key);
		ticks.settledAt.set(key, ticks.reads);
		show(answer);
	});
}

function greeting(): string {
	const hour = new Date().getHours();
	return hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 18 ? "Good afternoon" : "Good evening";
}

const NUMBERS = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/** What waits for the person, or a greeting when nothing does. */
function HomeHeading({ waiting }: { waiting: number }) {
	return <h1>{waiting === 0 ? greeting() : waiting === 1 ? "One room is waiting for you" : `${NUMBERS[waiting] ?? waiting} rooms are waiting for you`}</h1>;
}

/** "Today at 23:50", "Monday at 08:30", "9 Jan at 18:00". */
function momentWords(iso: string): string {
	const at = new Date(iso);
	const days = Math.round((new Date(at.toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000);
	const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days > 1 && days < 7 ? at.toLocaleDateString("en", { weekday: "long" }) : fmtMemoryDay(at.getTime());
	return `${day} at ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/** A room with something for the person: what it says, and one click into it, or its notes on a device that only looks. */
function WaitingRow({ status, is }: Waiting) {
	const { open } = useContext(HomeRooms);
	return (
		<a className={`home-waits is-${is}`} href={appRouteHash({ screen: "room", agentId: status.id })} onClick={(event) => followLink(event, () => open(status.id))}>
			<i aria-hidden="true" />
			<strong>{roomNameOf(status)}</strong>
			<span>{is === "asks" ? "Needs your answer" : is === "works" ? "Working on it" : status.activeThread?.lastLine ?? ""}</span>
			{is !== "works" && status.lastUsedAt && <small>{agoOf(status.lastUsedAt)}</small>}
		</a>
	);
}

/** One room's open items: tick one off, or open its room. */
function OpenRoom({ status, items, ticked, onTick }: { status: PersistentAgentStatus; items: HomeView["open"][number]["items"]; ticked: ReadonlySet<string>; onTick: (id: string) => void }) {
	const { open } = useContext(HomeRooms);
	const { remote, capability } = useRemoteClientContext();
	const readOnly = remote && capability === "read-only";
	const [whole, setWhole] = useState(false);
	const all = whole || items.length <= SHOWN + 1;
	return (
		<div className="home-group">
			<button type="button" className="home-group-room" onClick={() => open(status.id)}>{roomNameOf(status)}</button>
			<ul>
				{(all ? items : items.slice(0, SHOWN)).map(({ id, text }) => {
					const done = ticked.has(tickOf(status.id, id));
					return (
						<li key={id} className={done ? "is-done" : undefined}>
							{!readOnly && roomControls(status.sharing).changes && <button type="button" className="home-tick" role="checkbox" aria-checked={done} aria-disabled={ticks.saves.has(tickOf(status.id, id)) || undefined} aria-label={text} onClick={() => onTick(id)} />}
							<span className="home-item-words">{text}</span>
						</li>
					);
				})}
			</ul>
			{!all && <button type="button" className="home-group-more" onClick={() => setWhole(true)}>{`${items.length - SHOWN} more`}</button>}
		</div>
	);
}

/** What waits for the person, everything still open in every room, and what comes next. */
function HomeCards({ waiting }: { waiting: Waiting[] }) {
	const { statuses, open: openRoom } = useContext(HomeRooms);
	const shown = useSyncExternalStore(watchTicks, () => lastShown);
	const [failed, setFailed] = useState(false);
	const said = useSyncExternalStore(watchTicks, () => ticks.said);
	useEffect(() => {
		let current = true;
		const read = () => {
			const started = ++ticks.reads;
			void apiFetch("/api/home").then(async (response) => {
				if (!response.ok) throw new Error(String(response.status));
				const read = await response.json() as HomeView;
				// A read that lands after a newer one has been shown is older than what Home shows.
				if (!current || started < ticks.shownRead) return;
				ticks.shownRead = started;
				setFailed(false);
				setShown(withoutGone(withTicked(read, started), started));
				// A read sent after an item's saves came back is newer than their answer: it shows the item as it is now.
				const stale = [...ticks.settledAt].filter(([, at]) => at < started).map(([key]) => key);
				for (const key of stale) ticks.settledAt.delete(key);
				if (stale.length) setSaid(new Map([...ticks.said].filter(([key]) => !stale.includes(key))));
			}).catch(() => { if (current && started >= ticks.shownRead) setFailed(true); });
		};
		const stop = pollWhileShown(read, READ_EVERY_MS);
		// A room's notes changed: its open items left what Home shows (above), and this read brings back what is still open.
		const stopHearing = onMemoryChanged(read);
		return () => { current = false; stop(); stopHearing(); };
	}, []);
	const ticked: ReadonlySet<string> = new Set([...said].filter(([, done]) => done).map(([key]) => key));
	// All of it at once, so no card moves another.
	if (!shown) return <div className="home-cards">{failed && <p className="home-empty home-unread" role="status">Your open items can't be shown right now.</p>}</div>;
	const roomOf = (id: string) => statuses.find((status) => status.id === id);
	const open = shown.open.flatMap(({ roomId, items }) => { const status = roomOf(roomId); return status ? [{ status, items }] : []; });
	const coming = shown.coming.flatMap((run) => { const status = roomOf(run.roomId); return status ? [{ ...run, status }] : []; });
	const count = open.reduce((sum, room) => sum + room.items.filter((item) => !ticked.has(tickOf(room.status.id, item.id))).length, 0);
	// Nothing waits, nothing is open and nothing comes up: no place is kept for cards.
	if (waiting.length === 0 && open.length === 0 && coming.length === 0) return null;
	return (
		// With nothing open in any room there is no Open items card, and Coming up has the row to itself.
		<div className={`home-cards${open.length > 0 && coming.length > 0 ? "" : " is-one"}`}>
			{waiting.length > 0 && <section className="home-card home-waiting" aria-label="Waiting for you">{waiting.map((one) => <WaitingRow key={one.status.id} {...one} />)}</section>}
			{open.length > 0 && (
				<section className="home-card home-open">
					<h2>Open items{count > 0 && <span>{count}</span>}</h2>
					<div className="home-groups">{open.map(({ status, items }) => <OpenRoom key={status.id} status={status} items={items} ticked={ticked} onTick={(id) => tick(status.id, id)} />)}</div>
				</section>
			)}
			{coming.length > 0 && (
				<section className="home-card home-coming">
					<h2>Coming up</h2>
					<ul>{coming.map((run) => <li key={`${run.roomId} ${run.taskId}`}><button type="button" className="home-coming-run" onClick={() => openRoom(run.status.id)}><small>{momentWords(run.at)}</small><strong>{run.name}</strong><span>{roomNameOf(run.status)}</span></button></li>)}</ul>
				</section>
			)}
		</div>
	);
}

/** Home: one box to all rooms or into one of them, what waits for the person, every open item, and what comes up. */
export function HomePage({ sidebar, notices, onConnectAi }: { /** The one sidebar (rooms-sidebar.tsx). */ sidebar: ReactNode; notices: ReactNode; /** No AI is connected: where the person connects one. */ onConnectAi?: () => void }) {
	const { remote, capability } = useRemoteClientContext();
	// Where Ask can't be used, Home always shows its own start.
	const canAsk = !(remote && capability === "read-only");
	const asking = useAskYourRooms().chatOpen && canAsk;
	const waiting = useWaiting();
	// Back from the chat, Home shows from its top.
	const page = useRef<HTMLDivElement>(null);
	useEffect(() => { if (!asking) page.current?.scrollTo({ top: 0 }); }, [asking]);
	return (
		<div className="landing-shell with-product-sidebar">
			{sidebar}
			<div className="landing home-view" ref={page}>
				{!asking && <section className="landing-hero"><HomeHeading waiting={waiting.filter((one) => one.is !== "works").length} /></section>}
				{notices}
				{onConnectAi && (
					<div className="home-resume-status is-needed" role="status">
						<span>No AI is connected, so your rooms can't answer.</span>
						<button type="button" className="rs-btn" onClick={onConnectAi}>Connect AI</button>
					</div>
				)}
				{canAsk && <MemoryAsk open={asking} onOpen={showChat} />}
				{!asking && <HomeCards waiting={waiting} />}
			</div>
		</div>
	);
}
