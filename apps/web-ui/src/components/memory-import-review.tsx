// The review of a memory brought from another assistant (memory-import.tsx): each note with its tick, its words, the room
// it goes to, and what that room says about the same thing already. Nothing is saved before Save.

import { type Dispatch, type ReactNode, type SetStateAction, useEffect, useMemo, useRef, useState } from "react";
import { asksALook, type ImportCare, IMPORT_NOTE_MAX_CHARS, IMPORT_NOTES_MAX, IMPORT_SOURCES, importedNote, importedText, importRefusal, type ImportSource } from "../../../web-server/src/memory-import-check";
import { ABOUT_YOU, HOW_YOU_LIKE_ANSWERS, type ImportRead } from "../../../web-server/src/memory-import-read";
import { memoryTextHasWords } from "../../../web-server/src/memory-typed-text";
import { knownUserName, rememberLastUserName } from "../known-user-name";
import { checkImportNotes, type ImportCheckAnswer, type ImportSaveAnswer, saveImportNotes } from "../memory-import-api";
import * as words from "../memory-import-words";
import { askUntilAnswered } from "../memory-save-answer";
import { fmtMemoryDay } from "../memory-surface-copy";
import { createPersistentAgent, fetchPersistentAgentStatuses, roomMade } from "../room-list-api";
import { Choices } from "./choices";
import { ChevronDownIcon, PencilIcon } from "./icons";
import { RoomDoor } from "./room-door";
import { newRequestId } from "./room-memory-entries";
import { failedUnsaid } from "../api";
import { said } from "../words";

type Room = { id: string; name: string };
type Problem = { text: string; again?: () => void };
type Beside = ImportCheckAnswer["notes"][number];

/** One note in the review: its words as they stand now. */
export interface ReviewNote {
	id: number;
	text: string;
	/** Its words as they came. */
	was: string;
	topic: string;
	day?: string;
	wish?: true;
	/** Why it waits for the person's own tick (asksALook), until they change its words. */
	care?: ImportCare;
	/** The person's own tick. Absent, startsTicked says. */
	picked?: boolean;
	/** Ticked beside a note of the room that says otherwise: both stay. Absent, it takes that one's place. */
	both?: boolean;
	/** What stood against it when the person ticked it: a tick says "take this one" only of the notes they saw. */
	over?: string;
	/** The room it goes to, when it is not the one picked for all. */
	room?: Room;
	/** It is in its room already: another room's save failed after it. */
	saved?: true;
}

/** One room's notes, saved. */
export interface SavedPart {
	room: Room;
	answer: ImportSaveAnswer;
}

/** No room is made yet: the notes wait for the first one (memory-import.tsx), and nothing there can say otherwise. */
export const FIRST_ROOM: Room = { id: "", name: words.YOUR_FIRST_ROOM };

export type SaveBody = Parameters<typeof saveImportNotes>[1];

const messageOf = (error: unknown, otherwise: string) => (error instanceof Error && error.message && !failedUnsaid(error) ? error.message : otherwise);

/** Why a note's words can't be saved as they are, or null. */
function editProblem(text: string): string | null {
	const refused = importRefusal(text);
	return refused === "secret" ? words.EDIT_SECRET : refused === "order" ? words.EDIT_ORDER : text.length > IMPORT_NOTE_MAX_CHARS ? words.EDIT_LONG : null;
}

/** What starts unticked: an instruction, since it changes how a room behaves; a note about what may be done, sent or paid; and one the room says otherwise, knows already, or that the person threw out before. */
const startsTicked = (note: ReviewNote, beside: Beside | undefined) => !note.wish && !note.care && (beside?.is === undefined || beside.is === "part");

const NEW_ROOM = "new";

/** Where notes go: the rooms, and a new one. `small` shows the door alone, for a single note. */
function PlacePick({ room, rooms, label, small, disabled, onRoom, onNew }: { room: Room | null; rooms: readonly Room[]; label: string; small?: boolean; disabled: boolean; onRoom: (room: Room) => void; /** Absent while a note is changed: making a room would close its field. */ onNew?: () => void }) {
	if (rooms.length === 0) return null;
	return (
		<span className={`memory-import-place${small ? " is-small" : ""}`} title={small ? `${label}: ${room?.name ?? words.SEVERAL_ROOMS}` : undefined}>
			{room && <RoomDoor id={room.id} name={room.name} size={small ? 20 : 26} />}
			<select aria-label={label} value={room?.id ?? ""} disabled={disabled} onChange={(event) => { if (event.target.value === NEW_ROOM) onNew?.(); else { const next = rooms.find((each) => each.id === event.target.value); if (next) onRoom(next); } }}>
				{!room && <option value="" disabled>{words.SEVERAL_ROOMS}</option>}
				{rooms.map((each) => <option key={each.id} value={each.id}>{each.name}</option>)}
				{onNew && <option value={NEW_ROOM}>{words.NEW_ROOM}</option>}
			</select>
		</span>
	);
}

/** Makes a room without leaving the review. */
function NewRoom({ userName: known, onMade, onCancel }: { /** "" where nobody has said it here yet: it is asked for then. */ userName: string; onMade: (room: Room) => void; onCancel: () => void }) {
	const [name, setName] = useState("");
	const [typedName, setTypedName] = useState("");
	const userName = known || typedName.trim();
	const [making, setMaking] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const make = async () => {
		if (!name.trim() || !userName || making) return;
		setMaking(true);
		setProblem(null);
		try {
			const { agent } = await createPersistentAgent({ displayName: name.trim(), userName });
			rememberLastUserName(userName);
			roomMade();
			onMade({ id: agent.id, name: agent.displayName });
		} catch (error) {
			setProblem(messageOf(error, words.NEW_ROOM_FAILED));
			setMaking(false);
		}
	};
	return (
		<form className="memory-import-new-room" onSubmit={(event) => { event.preventDefault(); void make(); }} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.nativeEvent.stopImmediatePropagation(); onCancel(); } }}>
			<input autoFocus type="text" value={name} maxLength={80} aria-label={words.NEW_ROOM_NAME} placeholder={words.NEW_ROOM_NAME} onChange={(event) => setName(event.target.value)} />
			{!known && <input type="text" value={typedName} maxLength={80} autoComplete="name" aria-label={words.YOUR_NAME} placeholder={words.YOUR_NAME} onChange={(event) => setTypedName(event.target.value)} />}
			<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" disabled={making} onClick={onCancel}>{words.CANCEL}</button>
			<button type="submit" className="rs-btn rs-btn-sm" disabled={making || !name.trim() || !userName}>{making ? words.MAKING_ROOM : words.MAKE_ROOM}</button>
			{problem && <p className="memory-import-problem" role="alert">{problem}</p>}
		</form>
	);
}

export function ReviewStep({ head, read, onSource, notes: all, setNotes, here, room, onRoom, saving, onSaving, onBack, onPart, onAllSaved, onAlong, failed }: { head: ReactNode; read: ImportRead; /** The person names another assistant than the one it was read as. */ onSource: (source: ImportSource) => void; notes: ReviewNote[]; setNotes: Dispatch<SetStateAction<ReviewNote[]>>; here: Room; /** Where notes go that have no room of their own. */ room: Room; onRoom: (room: Room) => void; saving: boolean; onSaving: (saving: boolean) => void; onBack: () => void; onPart: (part: SavedPart) => void; onAllSaved: () => void; /** The ticked notes, where they wait for the first room. */ onAlong: (body: SaveBody) => void; /** Why the window opened by itself. */ failed?: string }) {
	const notes = useMemo(() => all.filter((note) => !note.saved), [all]);
	const [rooms, setRooms] = useState<Room[]>(here === FIRST_ROOM ? [] : [here]);
	const [userName, setUserName] = useState("");
	/** The notes a new room is being made for, or every one without a room of its own. */
	const [newFor, setNewFor] = useState<ReadonlySet<number> | "all" | null>(null);
	/** The notes being changed right now: Save waits for them, or it would save the words they had before. */
	const [editing, setEditing] = useState<ReadonlySet<number>>(new Set());
	const [checked, setChecked] = useState<{ of: string; rooms: ReadonlyMap<string, { answer: ImportCheckAnswer; texts: ReadonlyMap<string, Beside> }> }>({ of: "", rooms: new Map() });
	const [problem, setProblem] = useState<Problem | null>(failed ? { text: failed } : null);
	const [showLeft, setShowLeft] = useState(false);

	const waits = here === FIRST_ROOM;
	useEffect(() => {
		if (waits) return;
		let live = true;
		void fetchPersistentAgentStatuses().then((found) => {
			if (live) setRooms((had) => { const next = [here, ...found.filter((each) => each.id !== here.id && each.exists && (each.status === "ready" || each.status === "needs_absorb")).map((each) => ({ id: each.id, name: each.displayName ?? each.id }))]; return [...next, ...had.filter((each) => !next.some((one) => one.id === each.id))]; });
		}).catch(() => { /* the room it was opened from is still there to pick */ });
		void knownUserName().then((name) => { if (live) setUserName(name); });
		return () => { live = false; };
	}, [here]);

	const roomOf = (note: ReviewNote) => note.room ?? room;
	/** Each room that is to get notes, with their words in the list's order: a room is asked only about its own. */
	const asked = JSON.stringify([...notes.reduce((map, note) => map.set(roomOf(note).id, (map.get(roomOf(note).id) ?? new Set<string>()).add(note.text)), new Map<string, Set<string>>())].map(([id, texts]) => [id, [...texts]]));
	const asks = useRef(0);
	const askRooms = async () => {
		// Only the newest ask is heard: an answer for a room picked before says nothing about this one.
		const ask = (asks.current += 1);
		if (waits) return setChecked({ of: asked, rooms: new Map() });
		try {
			const answers = await Promise.all((JSON.parse(asked) as Array<[string, string[]]>).map(async ([id, texts]) => {
				const parts: ImportCheckAnswer[] = [];
				for (let from = 0; from === 0 || from < texts.length; from += IMPORT_NOTES_MAX) parts.push(await checkImportNotes(id, texts.slice(from, from + IMPORT_NOTES_MAX)));
				const beside = parts.flatMap((part) => part.notes);
				return [id, { answer: parts[0]!, texts: new Map(texts.map((text, at) => [text, beside[at] ?? { tokens: 0 }])) }] as const;
			}));
			if (ask !== asks.current) return;
			setChecked({ of: asked, rooms: new Map(answers) });
			setProblem((now) => (now?.again ? null : now));
		} catch (error) {
			if (ask === asks.current) setProblem({ text: messageOf(error, words.CHECK_FAILED), again: () => void askRooms() });
		}
	};
	useEffect(() => {
		void askRooms();
		return () => { asks.current += 1; };
	}, [asked]);

	const answered = checked.of === asked;
	const beside = (note: ReviewNote) => checked.rooms.get(roomOf(note).id)?.texts.get(note.text);
	const against = (note: ReviewNote) => (beside(note)?.is === "differs" ? JSON.stringify([roomOf(note).id, note.text, beside(note)!.notes]) : undefined);
	// A room's note is only replaced where they said so: changed words, another room or another note against it ask anew.
	const isPicked = (note: ReviewNote) => beside(note)?.is !== "here" && (note.picked === true ? note.over === against(note) || beside(note)?.is !== "differs" : note.picked ?? startsTicked(note, beside(note)));
	const change = (ids: ReadonlySet<number>, next: Partial<ReviewNote>) => setNotes((now) => now.map((note) => (ids.has(note.id) ? { ...note, ...next, ...(next.picked && next.text === undefined ? { over: against(note) } : {}) } : note)));
	const place = (ids: ReadonlySet<number>, to: Room) => change(ids, { room: to.id === room.id ? undefined : to });

	const groups = useMemo(() => {
		const byTopic = new Map<string, ReviewNote[]>();
		for (const note of notes) byTopic.set(note.topic, [...(byTopic.get(note.topic) ?? []), note]);
		// What it was told to do comes last: it asks for more thought than a list of facts.
		return [...byTopic].sort(([a], [b]) => Number(a === HOW_YOU_LIKE_ANSWERS) - Number(b === HOW_YOU_LIKE_ANSWERS));
	}, [notes]);

	// In the order they are shown, so each room keeps it.
	const picked = groups.flatMap(([, group]) => group.filter(isPicked));
	const going = [...picked.reduce((map, note) => map.set(roomOf(note).id, [...(map.get(roomOf(note).id) ?? []), note]), new Map<string, ReviewNote[]>()).values()];
	const tooMany = going.some((group) => group.length > IMPORT_NOTES_MAX);

	const percent = (tokens: number, budget: ImportCheckAnswer["budget"]) => Math.round((tokens / Math.max(1, budget.budgetTokens)) * 100);
	const fullOf = (id: string) => {
		const budget = checked.rooms.get(id)?.answer.budget;
		if (!budget) return null;
		const adds = picked.reduce((sum, note) => sum + (roomOf(note).id === id ? beside(note)?.tokens ?? 0 : 0), 0);
		return { now: percent(budget.reviewTargetTokens, budget), after: percent(budget.reviewTargetTokens + adds, budget) };
	};
	const full = fullOf(room.id);
	const overFull = going.some((group) => (fullOf(roomOf(group[0]!).id)?.after ?? 0) > 100);

	/** What a room is sent: `group` is ticked, `aimed` is all it was to get. */
	const bodyFor = (group: readonly ReviewNote[], aimed: readonly ReviewNote[], requestId: string): SaveBody => ({
		source: read.source,
		notes: group.map((note) => {
			const says = beside(note);
			const instead = says?.is === "differs" && !note.both ? (says.notes ?? []).flatMap(({ id, text }) => (id ? [{ id, text }] : [])) : [];
			return { text: note.text, topic: note.topic, ...(note.day ? { day: note.day } : {}), ...(instead.length > 0 ? { instead } : {}) };
		}),
		// So that they don't come back ticked when the same text is brought in again.
		left: aimed.filter((note) => !isPicked(note) && beside(note)?.is !== "here").map((note) => note.was),
		changed: group.filter((note) => note.text !== note.was).map((note) => note.was),
		requestId,
	});

	async function save() {
		if (saving || !answered || picked.length === 0 || tooMany || editing.size > 0) return;
		if (waits) return onAlong(bodyFor(picked, notes, newRequestId()));
		onSaving(true);
		setProblem(null);
		let into = room;
		const savedIn: string[] = [];
		try {
			for (const group of going) {
				into = roomOf(group[0]!);
				const aimed = notes.filter((note) => roomOf(note).id === into.id);
				// One id for these notes: sent again after a lost answer they land once. A later Save, also into the same room, brings others and has its own.
				const body = bodyFor(group, aimed, newRequestId());
				const answer = await askUntilAnswered(() => saveImportNotes(into.id, body));
				onPart({ room: into, answer });
				savedIn.push(into.name);
				const ids = new Set(group.map((note) => note.id));
				setNotes((now) => now.map((note) => (ids.has(note.id) ? { ...note, saved: true as const } : note)));
			}
			onAllSaved();
		} catch (error) {
			const said = messageOf(error, words.NOT_SAVED);
			setProblem({ text: savedIn.length > 0 ? words.savedInPart(savedIn, into.name, said) : said });
			// A note of the room changed since it was asked: what stands beside each is read again.
			void askRooms();
		} finally {
			onSaving(false);
		}
	}

	const orders = read.leftOut.filter((each) => each.why === "order");
	const others = read.leftOut.filter((each) => each.why !== "order");
	const makeFor = (ids: ReadonlySet<number> | "all") => () => setNewFor(ids);
	/** Notes that can't be true together with the room's stand first and together, wherever they were in the list. */
	const opposed = notes.filter((note) => beside(note)?.is === "differs");
	const shownGroups = groups.map(([topic, group]) => [topic, group.filter((note) => !opposed.includes(note))] as const).filter(([, group]) => group.length > 0);
	const onRowEditing = (id: number, on: boolean) => setEditing((now) => { const next = new Set(now); if (on) next.add(id); else next.delete(id); return next; });
	return (
		<>
			{head}
			<div className="memory-import-into">
				{newFor !== null
					? <NewRoom userName={userName} onCancel={() => setNewFor(null)} onMade={(made) => { setRooms((had) => [...had, made]); if (newFor === "all") onRoom(made); else place(newFor, made); setNewFor(null); }} />
					: <>
						<label>
							<span>{words.FROM}</span>
							<select aria-label={words.IMPORT_FROM} value={read.source} disabled={saving || editing.size > 0} onChange={(event) => onSource(event.target.value as ImportSource)}>
								{IMPORT_SOURCES.map((each) => <option key={each} value={each}>{words.sourceName(each)}</option>)}
							</select>
						</label>
						{waits ? <span>{words.INTO_FIRST}</span> : <label>
							<span>{words.INTO}</span>
							<PlacePick room={room} rooms={rooms} label={words.SAVE_INTO} disabled={saving} onRoom={onRoom} onNew={makeFor("all")} />
						</label>}
						{full && <span className={`memory-import-full${full.after > 100 ? " is-over" : ""}`}>{words.memoryFull(full.now, full.after)}</span>}
					</>}
			</div>
			<div className="memory-import-body">
				{read.from === "chats" && <p className="memory-import-hint">{words.FROM_CHATS}</p>}
				{read.mayHoldDeleted && <p className="memory-import-hint">{words.MAY_HOLD_DELETED}</p>}
				{overFull && <p className="memory-import-hint">{words.OVER_FULL}</p>}
				{orders.length > 0 && (
					<section className="memory-import-odd" aria-label={words.oddHeading(orders.length)}>
						<h3>{words.oddHeading(orders.length)}</h3>
						<ul>{orders.map((each, at) => <li key={at}>{each.text}</li>)}</ul>
						<p>{words.oddWhy(orders.length, read.source)}</p>
					</section>
				)}
				{checked.of === "" && !problem && <p className="memory-import-hint" role="status">{words.readingRoom(room.name)}</p>}
				{opposed.length > 0 && (
					<section className="memory-import-group" aria-label={words.WHICH}>
						<header><h3>{words.WHICH}</h3></header>
						<p className="memory-import-hint is-wide">{words.opposedLine(opposed.length)}</p>
						<ul>{opposed.map((note) => <NoteRow key={note.id} note={note} picked={isPicked(note)} onEditing={(on) => onRowEditing(note.id, on)} source={read.source} disabled={saving} beside={beside(note)} onChange={(next) => change(new Set([note.id]), next)} room={roomOf(note)} main={room} rooms={rooms} onPlace={place} onNew={makeFor} />)}</ul>
					</section>
				)}
				{(checked.of !== "" || problem) && shownGroups.map(([topic, group]) => <Group key={topic} topic={topic} notes={group} source={read.source} disabled={saving} beside={beside} isPicked={isPicked} onChange={change} roomOf={roomOf} main={room} rooms={rooms} onPlace={place} onNew={makeFor} onEditing={onRowEditing} />)}
				{others.length > 0 && (
					<section className="memory-import-left">
						<button type="button" className="memory-import-fold" aria-expanded={showLeft} onClick={() => setShowLeft(!showLeft)}><ChevronDownIcon />{words.leftOutHeading(others.length)}</button>
						{showLeft && <ul>{others.map((each, at) => <li key={at}><span>{each.text}</span><small>{words.LEFT_OUT_WHY[each.why]}</small></li>)}</ul>}
					</section>
				)}
			</div>
			<footer className="memory-import-foot">
				<div className="memory-import-said">
					{editing.size > 0
						? <span className="memory-import-promise">{words.FINISH_EDIT}</span>
						: tooMany
						? <p className="memory-import-problem" role="alert">{words.tooMany(IMPORT_NOTES_MAX)}</p>
						: problem
							? <p className="memory-import-problem" role="alert">{problem.text}{problem.again && <> <button type="button" className="rs-text-btn" onClick={problem.again}>{words.TRY_AGAIN}</button></>}</p>
							: <span className="memory-import-promise">{going.length > 1 ? words.intoRooms(going.length) : waits ? words.WAITS_FOR_ROOM : words.NOTHING_SAVED_YET}</span>}
				</div>
				<button type="button" className="rs-btn" disabled={saving} onClick={onBack}>{words.BACK}</button>
				<button type="button" className="rs-btn rs-btn-primary" disabled={saving || !answered || editing.size > 0 || picked.length === 0 || tooMany} onClick={() => void save()}>{saving ? words.SAVING : waits ? words.alongLabel(picked.length) : words.saveLabel(picked.length)}</button>
			</footer>
		</>
	);
}

interface Placing {
	/** The room picked for all. */
	main: Room;
	rooms: readonly Room[];
	onPlace: (ids: ReadonlySet<number>, room: Room) => void;
	onNew: (ids: ReadonlySet<number>) => () => void;
}

function Group({ topic, notes, source, disabled, beside, isPicked, onChange, roomOf, onEditing, ...placing }: Placing & { topic: string; notes: ReviewNote[]; source: ImportSource; disabled: boolean; beside: (note: ReviewNote) => Beside | undefined; isPicked: (note: ReviewNote) => boolean; onChange: (ids: ReadonlySet<number>, next: Partial<ReviewNote>) => void; roomOf: (note: ReviewNote) => Room; onEditing: (id: number, on: boolean) => void }) {
	const free = notes.filter((note) => beside(note)?.is !== "here");
	const on = free.filter(isPicked).length;
	// One press ticks the plain notes only: a note that asks for a look would slip in unseen among them.
	const plain = free.filter((note) => !note.care);
	const allPlain = plain.every(isPicked);
	const ids = new Set(notes.map((note) => note.id));
	const [first] = notes;
	const together = first && notes.every((note) => roomOf(note).id === roomOf(first).id) ? roomOf(first) : null;
	const name = topic === ABOUT_YOU || topic === HOW_YOU_LIKE_ANSWERS ? said(topic) : topic;
	return (
		<section className="memory-import-group" aria-label={name}>
			<header>
				<label>
					<input type="checkbox" disabled={disabled || (plain.length === 0 && on === 0)} checked={free.length > 0 && on === free.length} ref={(box) => { if (box) box.indeterminate = on > 0 && on < free.length; }} onChange={() => onChange(new Set((allPlain ? free : plain).map((note) => note.id)), { picked: !allPlain })} />
					<h3>{name}</h3>
				</label>
				{free.length > 0 && <span>{on} of {free.length}</span>}
				<PlacePick small room={together} rooms={placing.rooms} label={words.placeOf(name)} disabled={disabled} onRoom={(room) => placing.onPlace(ids, room)} onNew={placing.onNew(ids)} />
			</header>
			{notes.some((note) => note.wish) && <p className="memory-import-hint">{words.wishesLine(source)}</p>}
			<ul>{notes.map((note) => <NoteRow key={note.id} note={note} picked={isPicked(note)} onEditing={(on) => onEditing(note.id, on)} source={source} disabled={disabled} beside={beside(note)} onChange={(next) => onChange(new Set([note.id]), next)} room={roomOf(note)} {...placing} />)}</ul>
		</section>
	);
}

/** What the room says about the same thing, and why the note starts as it does. */
function BesideLine({ note, beside }: { note: ReviewNote; beside: Beside | undefined }) {
	const said = beside?.notes ?? [];
	const list = beside?.is === undefined ? [] : beside.is === "here" ? [words.HERE_ALREADY] : beside.is === "gone" ? [words.GONE_SINCE] : beside.is === "left" ? [words.LEFT_BEFORE] : said.map(({ text }) => words.SAYS[beside.is as keyof typeof words.SAYS](text));
	return (
		<>
			{list.map((line, at) => <small key={at} className={beside?.is === "differs" ? "is-differs" : undefined}>{line}</small>)}
			{beside?.is !== "here" && note.care && <small className="is-differs">{words.CARE_WHY[note.care]}</small>}
		</>
	);
}

function NoteRow({ note, picked, onEditing, source, disabled, beside, onChange, room, main, rooms, onPlace, onNew }: Placing & { note: ReviewNote; picked: boolean; onEditing: (on: boolean) => void; source: ImportSource; disabled: boolean; beside?: Beside; onChange: (next: Partial<ReviewNote>) => void; room: Room }) {
	const [draft, setDraft] = useState<string | null>(null);
	const row = useRef<HTMLLIElement>(null);
	const box = useRef<HTMLTextAreaElement>(null);
	const here = beside?.is === "here";
	const typed = draft === null ? "" : importedText(draft);
	const problem = draft === null ? null : editProblem(typed);
	useEffect(() => {
		// As tall as its words, so none scroll out of sight while they are changed.
		const area = box.current;
		if (area) { area.style.height = "auto"; area.style.height = `${area.scrollHeight + 2}px`; }
	}, [draft]);
	const close = () => { setDraft(null); onEditing(false); requestAnimationFrame(() => row.current?.querySelector<HTMLElement>(".memory-import-edit")?.focus()); };
	const keep = () => {
		if (problem) return;
		// Emptied, it is a note the person doesn't want.
		if (!memoryTextHasWords(typed)) onChange({ picked: false });
		else if (typed !== note.text) { const text = importedNote(source, typed); onChange({ text, care: asksALook(text) === null ? undefined : note.care, picked: true }); }
		close();
	};
	if (draft !== null) {
		return (
			<li ref={row} className="memory-import-note is-edited">
				<textarea ref={box} autoFocus rows={1} aria-label={words.EDIT_NOTE} aria-invalid={problem !== null} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
					if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); keep(); }
					// This Escape only leaves the note as it was; the window's own listener never hears it.
					if (event.key === "Escape") { event.preventDefault(); event.nativeEvent.stopImmediatePropagation(); close(); }
				}} />
				<div className="memory-import-edit-foot">
					{problem ? <p className="memory-import-problem" role="alert">{problem}</p> : <PlacePick room={room} rooms={rooms} label={words.placeOf(note.text)} disabled={disabled} onRoom={(to) => onPlace(new Set([note.id]), to)} />}
					<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={close}>{words.CANCEL}</button>
					<button type="button" className="rs-btn rs-btn-sm" disabled={problem !== null} onClick={keep}>{words.EDIT_DONE}</button>
				</div>
			</li>
		);
	}
	return (
		<li ref={row} className={`memory-import-note${here ? " is-here" : ""}${beside?.is === "differs" ? " is-choice" : ""}`}>
			<label>
				<input type="checkbox" disabled={disabled || here} checked={picked} onChange={(event) => onChange({ picked: event.target.checked, both: undefined })} />
				<span className="memory-import-words">
					<span>{note.text}</span>
					<BesideLine note={note} beside={beside} />
				</span>
			</label>
			{beside?.is === "differs" && (
				<Choices className="memory-import-which" role="group" aria-label={words.WHICH}>
					<button type="button" disabled={disabled} aria-pressed={!picked} onClick={() => onChange({ picked: false, both: undefined })}>{words.WHICH_ROOMS}</button>
					<button type="button" disabled={disabled} aria-pressed={picked && !note.both} title={words.WHICH_NEW_TITLE} onClick={() => onChange({ picked: true, both: undefined })}>{words.WHICH_NEW}</button>
					<button type="button" disabled={disabled} aria-pressed={picked && note.both === true} onClick={() => onChange({ picked: true, both: true })}>{words.WHICH_BOTH}</button>
				</Choices>
			)}
			{note.day && !here && <time dateTime={note.day}>{fmtMemoryDay(note.day)}</time>}
			<span className={`memory-import-acts${room.id !== main.id ? " is-moved" : ""}`}>
				{!here && <span className="memory-import-pencil"><button type="button" className="rs-btn rs-btn-icon rs-btn-sm rs-btn-quiet memory-import-edit" disabled={disabled} aria-label={`${words.EDIT_NOTE}: ${note.text}`} title={words.EDIT_NOTE} onClick={() => { setDraft(note.text); onEditing(true); }}><PencilIcon /></button></span>}
				<PlacePick small room={room} rooms={rooms} label={words.placeOf(note.text)} disabled={disabled} onRoom={(to) => onPlace(new Set([note.id]), to)} onNew={onNew(new Set([note.id]))} />
			</span>
		</li>
	);
}
