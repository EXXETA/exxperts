import { type CSSProperties, useEffect, useState, type ReactNode } from "react";
import { fetchMemoryEntries, onMemoryChanged } from "../memory-entries-api";
import { entryFirstLine, ROOM_START_LINE } from "../memory-v2-copy";
import { LEFT_STANDS_MS } from "../room-picture";
import { roomStarters } from "../room-starters";
import type { PersistentAgentId } from "../types";
import { ArrowRightIcon, BrainIcon, ClockIcon, FolderIcon, GlobeIcon, PencilIcon } from "./icons";
import { RoomDoor, roomColour } from "./room-door";

interface Starter {
	icon: ReactNode;
	title: string;
	sub: string;
	/** What goes in the message box. */
	words: string;
	/** The words are whole, so a press sends them. The others wait in the box for the person's own. */
	sends?: boolean;
	/** What it opens instead of words. */
	opens?: () => void;
}

interface Known {
	notes: number;
	items: string[];
	/** The first line of each note, for what the room is about. */
	lines: string[];
}

const NOTHING: Known = { notes: 0, items: [], lines: [] };
const known = new Map<string, Known>();

/** The words went into a message box drawn anew: the person types on after them. */
export function typeOn(): void {
	requestAnimationFrame(() => {
		// The room left can stand hidden beside the one that opens, with a box of its own.
		const box = [...document.querySelectorAll<HTMLTextAreaElement>(".composer-box textarea")].find((one) => one.offsetParent !== null);
		box?.focus();
		box?.setSelectionRange(box.value.length, box.value.length);
	});
}

/**
 * A note may have come from a page or a mail, and an address in the person's own message opens without asking. So one that
 * may name a site is never sent by one press: it waits in the box, where the person reads all of it first. A word with a
 * dot in it is enough, as every site's name has one.
 */
export const mayNameASite = (text: string): boolean => /\S[.\u3002\uff0e\uff61]\S|:\/\/|@/.test(text);

const ICONS = { look: GlobeIcon, write: PencilIcon, plan: ClockIcon };
/** The most things to press. */
const SHOWN = 3;

/** Said while the room knows nothing yet. */
const REMEMBERS = "I remember what you tell me here, and only here. You can see, change and undo every note.";

function startersFor(name: string, { notes, items, lines }: Known, onFolder?: () => void): Starter[] {
	const starters: Starter[] = [];
	for (const item of items.slice(0, 2)) starters.push({ icon: <ArrowRightIcon size={16} />, title: item, sub: "Get this done", words: `Help me get this done: ${item}`, sends: !mayNameASite(item) });
	if (notes + items.length > 1) starters.push({ icon: <BrainIcon size={16} />, title: "Catch me up", sub: "What we know and what is open", words: "Catch me up: what do we know so far, and what is still open?", sends: true });
	// What fits the room stands before the folder and the note, which keep the last places: memory is one of the four in every room.
	const last: Starter[] = [];
	if (onFolder) last.push({ icon: <FolderIcon size={16} />, title: "Work with a folder", sub: "You choose which one. It sees no other.", words: "", opens: onFolder });
	if (notes + items.length < 2) last.push({ icon: <BrainIcon size={16} />, title: "Get short answers from now on", sub: "Kept as a note you can change or undo", words: "Remember this: I like short answers, with the main point first." });
	for (const { kind, title, sub, words } of roomStarters(name, [...lines, ...items]).slice(0, Math.max(0, SHOWN - starters.length - last.length))) {
		const Icon = ICONS[kind];
		starters.push({ icon: <Icon size={16} />, title, sub, words });
	}
	starters.push(...last);
	return starters;
}

/**
 * A room before its first message: a question, what it remembers, and things to press. Its door and its name stand in the bar over it, so not here again. They come from its own open
 * items where it has some, and fit what its name or its notes say it is for (room-starters.ts).
 */
/** Reads what the room knows, for its welcome to be there as the room opens. */
function readKnown(id: PersistentAgentId): Promise<Known> {
	return fetchMemoryEntries(id).then(({ topics }) => {
		const all = topics.flatMap((topic) => topic.entries);
		const items = all.filter((entry) => entry.kind === "item");
		const facts = all.filter((entry) => entry.kind !== "item" && entryFirstLine(entry.text) !== ROOM_START_LINE);
		const now: Known = { notes: facts.length, lines: facts.map((entry) => entryFirstLine(entry.text)), items: items.filter((entry) => entry.status !== "done").map((entry) => entryFirstLine(entry.text)) };
		known.set(id, now);
		return now;
	});
}

export function EmptyChat({ id, name, notes, inFrame = false, waits = false, onFolder, onSay, onFill }: { id: PersistentAgentId; name: string; /** How many notes the room list says it has: with none there is nothing to read first. */ notes?: number; /** The room is still opening: this stands in its frame. */ inFrame?: boolean; /** A message not sent yet stands under it: nothing that comes late may push that one out of sight. */ waits?: boolean; /** Opens this computer's folder window; absent where the room has a folder or this page can't give it one. */ onFolder?: () => void; onSay: (words: string) => boolean; onFill: (words: string) => void }) {
	const [read, setRead] = useState<Known | null>(() => known.get(id) ?? (notes === 0 ? NOTHING : null));
	useEffect(() => {
		let here = true;
		const load = () => void readKnown(id).then((now) => { if (here) setRead(now); }, () => { if (here) setRead((was) => was ?? NOTHING); });
		load();
		// Notes brought in from here show in its line at once.
		const stop = onMemoryChanged((room) => { if (room === id) load(); });
		return () => { here = false; stop(); };
	}, [id]);
	return (
		<section className={`empty-chat${read ? "" : " is-reading"}`} aria-label={name}>
			<div className="empty-chat-head">
				<h2>What should we do?</h2>
				{/* What it knows stands beside the chat: said here only while there is nothing to see there. */}
				{read ? (read.notes + read.items.length === 0 && <p>{REMEMBERS}</p>) : <p><span className="empty-chat-wait">Reading its notes…</span></p>}
			</div>
			<ul className="empty-chat-starters">
				{startersFor(name, read ?? NOTHING, onFolder).map((starter) => (
					<li key={starter.title}>
						<button type="button" title={starter.sub} onClick={() => { if (starter.opens) return starter.opens(); if (starter.sends && onSay(starter.words)) return; onFill(starter.words); typeOn(); }}>
							<span className="empty-chat-icon" aria-hidden="true">{starter.icon}</span>
							<strong>{starter.title}</strong>
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}

/** From here on the frame says that the line is slow, so nobody takes it for broken. */
const SLOW_AFTER_MS = 5_000;

/** A room asked for without a connection, of whose chat this page has nothing to show. */
export function ChatNotHere({ id, name }: { id: PersistentAgentId; name: string }) {
	return (
		<section className="empty-chat chat-on-its-way has-room-colour" style={roomColour(id)} aria-label={name}>
			<div className="empty-chat-head">
				<RoomDoor id={id} name={name} size={64} />
				<h2>{name}</h2>
				<p role="status">Your chat shows once the connection is back. What you write here goes out then.</p>
			</div>
		</section>
	);
}

/** In a room's frame where this page has none of its chat yet: which room it is and that its chat is on its way. Nothing in the first moment, when most rooms open; it is there just before what was left goes, so no empty chat shows between them. */
export function ChatOnItsWay({ id, name, since }: { id: PersistentAgentId; name: string; /** When it was pressed (performance.now()). */ since: number }) {
	const [at, setAt] = useState<"soon" | "waits" | "slow">("soon");
	useEffect(() => {
		const after = (ms: number, next: "waits" | "slow") => window.setTimeout(() => setAt(next), Math.max(0, since + ms - performance.now()));
		const timers = [after(LEFT_STANDS_MS - 60, "waits"), after(SLOW_AFTER_MS, "slow")];
		return () => timers.forEach((timer) => window.clearTimeout(timer));
	}, [since]);
	if (at === "soon") return null;
	return (
		<section className="empty-chat chat-on-its-way has-room-colour" style={roomColour(id)} aria-label={name}>
			<div className="empty-chat-head">
				<RoomDoor id={id} name={name} size={64} />
				<h2>{name}</h2>
				<p role="status">{at === "slow" ? "Your connection is slow. Your chat is still on its way, and you can write meanwhile." : "Getting your chat…"}</p>
			</div>
		</section>
	);
}

/** An opening that is over sooner than this shows nothing of its own: words that flash by help nobody. */
const OPENING_SHOWS_AFTER_MS = 300;

/**
 * A room this page knows nothing of yet, a linked one, on its way in: its name and "Opening…". `since` is the press's
 * time (performance.now()): the frame around it may be drawn anew on the way, and this then goes on as it was.
 */
export function RoomOpening({ id, name, since }: { id: PersistentAgentId | ""; name: string; since: number }) {
	const [wait] = useState(() => since + OPENING_SHOWS_AFTER_MS - performance.now());
	return (
		<div className="messages">
			<section className="room-opening" style={{ "--opening-wait": `${Math.round(wait)}ms` } as CSSProperties}>
				<div className="empty-chat-head">
					{id && <RoomDoor id={id} name={name} size={64} />}
					<h2>{name}</h2>
					<p role="status">Opening…</p>
				</div>
			</section>
		</div>
	);
}
