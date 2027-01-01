// "Copy this room": the dialog, and the lines a room started from another shows (its first line with Undo,
// the quote, the old room's line, the card). The server decides what comes along (room-from-room.ts); the words are
// in new-room-from-room-copy.ts.
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { chooseSystemFolder } from "../persistent-room-workspace-api";
import type { ChatItem } from "../types";
import type { ShownRoom } from "../../../web-server/src/thread-items-by-id";
import * as copy from "../new-room-from-room-copy";
import { fmtMemoryDay } from "../memory-surface-copy";
import { useEscapeKey } from "./use-escape-key";
import { CloseIcon, FileGlyph } from "./icons";
import { MarkdownRenderer } from "./Markdown";
import { UserMessageText } from "./Message";
import { newRequestId } from "./room-memory-entries";
import { plural, said } from "../words";

type Folder = "same" | "inside" | "other" | "later";
type Bring = { files: boolean; notes: boolean; instructions: boolean; skills: boolean; connectors: boolean; quote: boolean };

/** What the dialog lists, as GET /api/persistent-agents/:id/new-room answers it. */
export interface NewRoomOffer {
	from: { id: string; name: string };
	hidden: boolean;
	answering: boolean;
	folder: { name: string } | null;
	files: number;
	/** The notes that come: fewer where a phone's budget holds them. */
	notes: number;
	/** How many of those are hers, which come first. */
	yours: number;
	instructions: string | null;
	skills: string[];
	connectors: string[];
	quote: number;
	/** The open items and scheduled tasks, which stay in the old room. */
	items: number;
	tasks: number;
	carries: { folder: boolean; connectors: boolean; skills: boolean; notesBudget: boolean };
	startsWithLess: { commands: boolean; places: boolean; connectors: boolean };
}

const roomUrl = (roomId: string, tail: string) => `/api/persistent-agents/${encodeURIComponent(roomId)}${tail}`;

/** A refusal in words: ours for a code we know, the server's own for another it refused, ours for a failure. */
export async function refusalOf(response: Response): Promise<string> {
	const body = (await response.json().catch(() => null)) as { code?: unknown; error?: unknown } | null;
	const code = typeof body?.code === "string" ? body.code : "";
	const own = response.status < 500 && typeof body?.error === "string" && body.error !== code ? body.error : null;
	return copy.NEW_ROOM_REFUSALS[code] ?? (own && said(own)) ?? copy.NEW_ROOM_FAILED;
}

export interface NewRoomFromRoomDialogProps {
	roomId: string;
	onClose: () => void;
	/** `stillOpen`: false when the dialog was closed before the answer came, so the page stays where she went. */
	onCreated: (roomId: string, stillOpen: boolean) => void;
}

/** The dialog: name, folder, what comes along and what stays. */
export function NewRoomFromRoomDialog({ roomId, onClose, onCreated }: NewRoomFromRoomDialogProps) {
	const [offer, setOffer] = useState<NewRoomOffer | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [takenName, setTakenName] = useState<string | null>(null);
	const [folder, setFolder] = useState<Folder>("later");
	const [otherPath, setOtherPath] = useState<string | null>(null);
	const [bring, setBring] = useState<Bring>({ files: true, notes: true, instructions: true, skills: true, connectors: true, quote: true });
	const [creating, setCreating] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// One id for this Create, sent again with it after a lost answer, so the room it made comes back; a refusal ends it.
	const requestId = useRef(newRequestId());
	// A Create whose answer never came, as it was sent: sent again unchanged while the name and choices are the same.
	const unanswered = useRef<{ name: string; choice: string; body: string } | null>(null);
	const nameRef = useRef<HTMLInputElement | null>(null);
	// A refused Create's words sit at the end of a body that scrolls: brought into view wherever she was in it.
	const errorRef = useRef<HTMLParagraphElement | null>(null);
	useEffect(() => { errorRef.current?.scrollIntoView({ block: "nearest" }); }, [error]);
	const openerRef = useRef<Element | null>(typeof document !== "undefined" ? document.activeElement : null);
	const openRef = useRef(true);
	useEffect(() => {
		openRef.current = true;
		return () => { openRef.current = false; };
	}, []);
	useEscapeKey(onClose);

	useEffect(() => {
		let live = true;
		void (async () => {
			try {
				const response = await apiFetch(roomUrl(roomId, "/new-room"));
				if (!response.ok) throw new Error(await refusalOf(response));
				const read = (await response.json()) as NewRoomOffer;
				if (!live) return;
				setOffer(read);
				setFolder(read.carries.folder && read.folder ? "same" : "later");
			} catch (e) {
				if (live) setLoadError((e as Error).message || copy.NEW_ROOM_FAILED);
			}
		})();
		return () => { live = false; };
	}, [roomId]);

	useEffect(() => {
		nameRef.current?.focus();
		const opener = openerRef.current;
		return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus(); };
	}, []);

	// The name is checked as it is typed, as the server checks it; the server's refusal stays the backstop.
	const trimmed = name.trim();
	useEffect(() => {
		if (!trimmed) {
			setTakenName(null);
			return;
		}
		let live = true;
		const timer = window.setTimeout(() => {
			void apiFetch(roomUrl(roomId, `/new-room/name-taken?name=${encodeURIComponent(trimmed)}`))
				.then((response) => (response.ok ? response.json() : null))
				.then((body: { taken?: boolean } | null) => { if (live) setTakenName(body?.taken ? trimmed : null); })
				.catch(() => {});
		}, 200);
		return () => { live = false; window.clearTimeout(timer); };
	}, [roomId, trimmed]);
	// Where the new room gets a new room's notes budget, how many notes fit depends on its name: asked again as it is typed.
	const [countsFor, setCountsFor] = useState<{ name: string } & Pick<NewRoomOffer, "notes" | "yours"> | null>(null);
	const budgeted = offer !== null && !offer.carries.notesBudget;
	useEffect(() => {
		if (!budgeted || !trimmed) return;
		let live = true;
		const timer = window.setTimeout(() => {
			void apiFetch(roomUrl(roomId, `/new-room?name=${encodeURIComponent(trimmed)}`))
				.then((response) => (response.ok ? response.json() : null))
				.then((body: NewRoomOffer | null) => { if (live && body) setCountsFor({ name: trimmed, notes: body.notes, yours: body.yours }); })
				.catch(() => {});
		}, 200);
		return () => { live = false; window.clearTimeout(timer); };
	}, [roomId, trimmed, budgeted]);
	// The room a Create whose answer never came may have made holds the name: that's no reason to stop sending it again.
	const taken = takenName !== null && takenName === trimmed && unanswered.current?.name !== trimmed;
	/** The notes that come, for the name typed once the server has counted them for it. */
	const notesComing = (offer: NewRoomOffer) => (countsFor?.name === trimmed ? countsFor : offer).notes;
	const yoursComing = (offer: NewRoomOffer) => (countsFor?.name === trimmed ? countsFor : offer).yours;
	// The notes row shows from the count Create sends, so no notes go that she had no tick for.
	const notesNow = offer ? notesComing(offer) : 0;

	async function pickOther() {
		try {
			const chosen = await chooseSystemFolder("workspace");
			if (chosen.cancelled) return;
			setOtherPath(chosen.path);
			setFolder("other");
		} catch {
			setError(copy.NEW_ROOM_FAILED);
		}
	}

	async function create() {
		if (!offer || !trimmed || taken || creating) return;
		setCreating(true);
		setError(null);
		const carries = offer.carries;
		const choice = JSON.stringify({
			name: trimmed,
			folder: folder === "other" && otherPath ? { kind: "other", path: otherPath } : { kind: carries.folder ? folder : "later" },
			bring: { ...bring, files: bring.files && offer.files > 0, notes: bring.notes && notesNow > 0, instructions: bring.instructions && !!offer.instructions, skills: carries.skills && bring.skills && offer.skills.length > 0, connectors: carries.connectors && bring.connectors && offer.connectors.length > 0, quote: bring.quote && offer.quote > 0 },
		});
		// Sent again only as it was: a name or a choice changed since makes it a new Create, which a room the first one
		// made answers as a taken name.
		if (unanswered.current && unanswered.current.choice !== choice) {
			unanswered.current = null;
			requestId.current = newRequestId();
		}
		const body = unanswered.current?.body ?? JSON.stringify({ ...JSON.parse(choice), requestId: requestId.current });
		try {
			const response = await apiFetch(roomUrl(roomId, "/new-room"), { method: "POST", headers: { "content-type": "application/json" }, body });
			const code = response.status === 409 ? ((await response.clone().json().catch(() => null)) as { code?: unknown } | null)?.code : undefined;
			if (code === "display_name_taken") {
				unanswered.current = null;
				requestId.current = newRequestId();
				setTakenName(trimmed);
				return;
			}
			if (!response.ok) {
				// A refusal ends this Create; after a failure the room may be there, and sent again the same id finds it.
				if (response.status < 500) {
					unanswered.current = null;
					requestId.current = newRequestId();
				} else unanswered.current = { name: trimmed, choice, body };
				setError(await refusalOf(response));
				return;
			}
			const created = (await response.json()) as { roomId: string };
			onCreated(created.roomId, openRef.current);
		} catch {
			unanswered.current = { name: trimmed, choice, body };
			setError(copy.NEW_ROOM_FAILED);
		} finally {
			setCreating(false);
		}
	}

	const tick = (key: keyof Bring, label: string, detail?: string) => {
		const flip = () => setBring((now) => ({ ...now, [key]: !now[key] }));
		return (
			<label className="nrfr-tick" key={key}>
				<input type="checkbox" checked={bring[key]} onChange={flip} />
				<span className="nrfr-tick-label">{label}</span>
				{detail && <span className="nrfr-tick-detail">{detail}</span>}
			</label>
		);
	};
	const radio = (value: Folder, label: string, onPick?: () => void) => (
		<label className="nrfr-radio" key={value}>
			<input type="radio" name="nrfr-folder" checked={folder === value} onChange={() => (onPick ? onPick() : setFolder(value))} />
			<span>{label}</span>
		</label>
	);

	const fromName = offer?.from.name ?? "";
	const stays = offer ? copy.staysHere(fromName, { items: offer.items > 0, tasks: offer.tasks > 0, files: offer.carries.folder && folder !== "same" }) : "";
	const goodToKnow = [offer?.startsWithLess.commands ? copy.COMMANDS_START_AS_NEW : "", offer ? copy.allowedAskedAgain(offer.startsWithLess) : "", offer?.hidden ? copy.startsHidden(fromName) : ""].filter(Boolean);

	return (
		<div className="room-settings-overlay nrfr-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
			<section className="sched-dialog nrfr-sheet" role="dialog" aria-modal="true" aria-labelledby="nrfr-title">
				<header>
					<h2 id="nrfr-title">{offer ? copy.newRoomTitle(fromName) : copy.COPY_THIS_ROOM}</h2>
					<button type="button" className="sched-close" aria-label="Close" onClick={onClose}><CloseIcon size={16} /></button>
				</header>
				<div className="nrfr-top">
					{offer && <p className="nrfr-sub">{copy.newRoomSubtitle(fromName)}</p>}
					<label className="sched-field nrfr-name">
						<span>{copy.NAME_LABEL}</span>
						<input ref={nameRef} className="sched-input" type="text" autoComplete="off" placeholder={copy.NAME_PLACEHOLDER} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void create(); } }} aria-invalid={taken} aria-describedby="nrfr-name-check" />
						<span className="nrfr-name-check" id="nrfr-name-check" role="status">{taken ? copy.nameTaken(trimmed) : ""}</span>
					</label>
				</div>
				<div className="sched-fields nrfr-body">
					{loadError && <p className="nrfr-error" role="alert">{loadError}</p>}
					{offer && (
						<>
							{offer.carries.folder && (
								<>
									<h3 className="nrfr-heading">{copy.FOLDER_HEADING}</h3>
									{offer.folder && radio("same", copy.sameFolder(offer.folder.name))}
									{offer.folder && radio("inside", copy.INSIDE_FOLDER)}
									{radio("later", copy.OWN_FOLDER)}
									{radio("other", otherPath ? `${copy.OTHER_FOLDER.replace(/…$/, "")}: ${otherPath}` : copy.OTHER_FOLDER, () => void pickOther())}
								</>
							)}
							{(offer.files > 0 || notesNow > 0 || offer.instructions || offer.skills.length > 0 || offer.connectors.length > 0 || offer.quote > 0) && (
								<>
									<h3 className="nrfr-heading">{copy.BRING_HEADING}</h3>
									{offer.files > 0 && tick("files", copy.BRING_FILES, plural(offer.files, "{n} file|{n} files"))}
									{notesNow > 0 && tick("notes", copy.BRING_NOTES, copy.notesCount(notesNow, yoursComing(offer)))}
									{offer.instructions && tick("instructions", copy.BRING_INSTRUCTIONS, `“${offer.instructions.slice(0, 40)}${offer.instructions.length > 40 ? "…" : ""}”`)}
									{offer.skills.length > 0 && tick("skills", copy.BRING_SKILLS, offer.skills.join(", "))}
									{offer.connectors.length > 0 && tick("connectors", copy.BRING_CONNECTORS, offer.connectors.join(", "))}
									{offer.quote > 0 && tick("quote", copy.bringQuote(offer.quote))}
								</>
							)}
							{stays && <p className="nrfr-note" data-line="stays">{stays}</p>}
							{goodToKnow.length > 0 && (
								<>
									<h3 className="nrfr-heading">{copy.GOOD_TO_KNOW_HEADING}</h3>
									{goodToKnow.map((line) => <p className="nrfr-good" key={line}>{line}</p>)}
								</>
							)}
						</>
					)}
					{error && <p className="nrfr-error" role="alert" ref={errorRef}>{error}</p>}
				</div>
				<footer>
					<button type="button" className="rs-btn" onClick={onClose}>{copy.CANCEL}</button>
					<button type="button" className="rs-btn rs-btn-primary" disabled={!offer || !trimmed || taken || creating} onClick={() => void create()}>{copy.CREATE_ROOM}</button>
				</footer>
			</section>
		</div>
	);
}

// --- The lines ------------------------------------------------------------------------------------------------

/** What the lines can do in this page: open a room, and Undo. */
export interface RoomLinesActions {
	openRoom: (roomId: string) => void;
	/** Undo on the new room: asked of the room it came from. None on a view-only device, which can't undo. */
	undo?: (fromId: string, made?: string) => void;
	/** The chat made a room: the list of rooms is read again. */
	made?: () => void;
}

export const RoomLinesContext = createContext<RoomLinesActions | null>(null);

type SystemItem = Extract<ChatItem, { kind: "system" }>;

/** Whether this item is one of the lines below. */
export function isRoomFromRoomLine(item: ChatItem): boolean {
	return item.kind === "system" && !!(item.startedFrom || item.startedHere || item.quote);
}

export function RoomName({ room, open }: { room: ShownRoom; open?: (roomId: string) => void }): ReactNode {
	if (room.is !== "room") return <span className="nrfr-another">{copy.ANOTHER_ROOM}</span>;
	return open ? <button type="button" className="nrfr-link" onClick={() => open(room.id)}>{room.name}</button> : <span>{room.name}</span>;
}

/** One of the lines: the new room's first line, the quote, the old room's line, or the card. */
export function RoomFromRoomLine({ item: chatItem }: { item: ChatItem }) {
	const actions = useContext(RoomLinesContext);
	if (chatItem.kind !== "system") return null;
	const item: SystemItem = chatItem;
	const open = actions?.openRoom;
	if (item.startedFrom) {
		const { room, carried, undo, made } = item.startedFrom;
		const parts = copy.carriedParts(carried);
		return (
			<div className="nrfr-line" data-line="started-from">
				<span className="nrfr-mark" aria-hidden="true">↳</span>
				{parts.length ? <span>Started from <RoomName room={room} open={open} />: {parts.join(", ")}</span> : <span>Started from <RoomName room={room} open={open} /></span>}
				{undo && room.is === "room" && actions?.undo && (
					<>
						<span className="nrfr-sep" aria-hidden="true">·</span>
						<button type="button" className="nrfr-link nrfr-undo" onClick={() => actions.undo?.(room.id, made)}>{copy.UNDO}</button>
					</>
				)}
			</div>
		);
	}
	if (item.startedHere) {
		const { room } = item.startedHere;
		return (
			<div className="nrfr-line" data-line="started-here">
				<span className="nrfr-mark" aria-hidden="true">↳</span>
				<span>Started <RoomName room={room} open={open} /> from here.</span>
			</div>
		);
	}
	if (item.quote) {
		const { room, day, messages } = item.quote;
		return (
			<div className="nrfr-quote" data-line="quote">
				<div className="nrfr-quote-head">From <RoomName room={room} open={open} />, {fmtMemoryDay(day)}</div>
				{/* Each message as the old room's chat drew it: her words with her files' chips under them, the room's in Markdown. */}
				{messages.map((message, at) => (
					<div className="nrfr-quote-message" key={at}>
						<b>{message.who === "you" ? copy.QUOTE_YOU : copy.QUOTE_ROOM}:</b>
						{message.who === "room" ? (
							<div className="md assistant-markdown"><MarkdownRenderer answer>{message.text}</MarkdownRenderer></div>
						) : (
							<>
								{message.text && <UserMessageText text={message.text} />}
								{message.files && message.files.length > 0 && (
									<div className="task-artifact-strip user-attachment-strip">
										{message.files.map((name) => (
											<span key={name} className="task-file-chip user-attachment-chip" title={name}>
												<FileGlyph name={name} />
												<span className="task-file-name">{name}</span>
											</span>
										))}
									</div>
								)}
							</>
						)}
					</div>
				))}
			</div>
		);
	}
	return null;
}

/** A copied note's line: "from ‹room›, ‹day›", the room linked where this page may see it. */
export function CopiedNoteLine({ copied }: { copied: { room: ShownRoom; day: string } }) {
	const actions = useContext(RoomLinesContext);
	return (
		<span className="nrfr-copied">from <RoomName room={copied.room} open={actions?.openRoom} />, {fmtMemoryDay(copied.day)}</span>
	);
}
