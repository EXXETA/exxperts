import { type FormEvent, type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import type { PersistentAgentCreateRequest, PersistentAgentCreateResponse } from "../types";
import { trimHumanText } from "../../../web-server/src/room-name";
import { accountName, keepTypedName, readLastUserName, rememberLastUserName, savedUserName } from "../known-user-name";
import { roomNameFromWords } from "../room-name-from-words";
import type { RoomLook } from "../../../web-server/src/room-look-choice";
import { useRemoteClientContext } from "../remote-client-context";
import { newRoomLook } from "../room-look";
import { RoomDoor } from "./room-door";
import { FieldMicrophone } from "./voice-field";
import { TEMPORARY_CHAT, TEMPORARY_CHAT_SHORT } from "./temporary-chat";

export interface CreateRoomFormValues {
	/** The room's first message, sent as it opens. Empty opens the room with nothing sent. */
	firstJob: string;
	personalAgentName: string;
	userName: string;
}

/** Which field the form's one error line is about, so the focus goes there. */
type Missing = "words" | "userName";

const nameTaken = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === "display_name_taken";

/** A second room for the same kind of job is "Two offers 2": the person chose no name, so none is refused to them. */
const NAMES_TRIED = 20;

const numbered = (name: string, nth: number): string => nth === 1 ? name : `${name} ${nth}`;
/** The first number whose name no room has yet, so the name the dialog shows is the one the room gets. */
function firstFree(name: string, roomNames: readonly string[]): number {
	const same = (one: string) => trimHumanText(one).normalize("NFC").toLowerCase();
	const taken = new Set(roomNames.map(same));
	let nth = 1;
	while (nth < NAMES_TRIED && taken.has(same(numbered(name, nth)))) nth += 1;
	return nth;
}

/** What was typed into Create a room and left with Escape or a click beside it: there when it opens again, until the room is made or Cancel is pressed. */
let begun: Pick<CreateRoomFormValues, "firstJob" | "personalAgentName"> | null = null;
/** At sign-out: the next person starts empty. */
export function clearBegunRoom(): void { begun = null; }

/**
 * Making a room: the form's values, what is missing, and the create itself.
 * Shared by the Create a room dialog and the first run on the page, which draw
 * it differently. A room needs a name or a first job; without a name it is
 * named after the job.
 */
export function useCreateRoom({ startName = "", startJob = "", startLook, keeps = false, roomNames = [], onCreate, onCreated }: {
	startName?: string;
	startJob?: string;
	/** The door the room was shown with before: it keeps it for as long as the name stays and no other is asked for. */
	startLook?: RoomLook;
	/** The names of the rooms there are, so a suggested one is free. */
	roomNames?: readonly string[];
	/** Its words outlive the form, for the dialog, which one key closes. */
	keeps?: boolean;
	onCreate: (request: PersistentAgentCreateRequest) => Promise<PersistentAgentCreateResponse | void>;
	onCreated?: (created: PersistentAgentCreateResponse | null, firstJob: string) => void;
}) {
	const [values, setValues] = useState<CreateRoomFormValues>(() => ({ firstJob: startJob, personalAgentName: startName, ...(keeps && !startName ? begun : null), userName: readLastUserName() }));
	// Known already: the dialog then has no field for it, nor while it is looked up (null), or the field would go again under the person's hands.
	const [userNameKnown, setUserNameKnown] = useState<boolean | null>(() => values.userName.trim() !== "" || null);
	const lookedUpRef = useRef<Promise<string | null>>(Promise.resolve(null));
	/** Typed here, not only filled in. */
	const nameTyped = useRef(false);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [missing, setMissing] = useState<Missing | null>(null);
	const jobName = roomNameFromWords(values.firstJob);
	const freeNth = firstFree(jobName, roomNames);
	const suggestedName = jobName && numbered(jobName, freeNth);

	// This browser may be new to rooms that know the name already. Else the computer's own account usually has one,
	// which is only filled in. A name typed meanwhile stays.
	useEffect(() => {
		if (userNameKnown !== null) return;
		let stopped = false;
		const fill = (name: string | null) => { if (!stopped && name) setValues((current) => current.userName ? current : { ...current, userName: name }); };
		// A phone and a shared server have no such answers: the field then comes empty and asks.
		lookedUpRef.current = savedUserName().catch(() => null).then(async (saved) => {
			fill(saved ?? await accountName().catch(() => null));
			if (!stopped) setUserNameKnown(saved !== null);
			return saved;
		});
		return () => { stopped = true; };
	}, []);

	function change(field: keyof CreateRoomFormValues, value: string) {
		if (field === "userName") nameTyped.current = true;
		setValues((current) => ({ ...current, [field]: value }));
		if (keeps && field !== "userName") begun = { firstJob: values.firstJob, personalAgentName: values.personalAgentName, [field]: value };
		setError(null);
		setMissing(null);
	}

	function refuse(what: Missing, line: string) {
		setMissing(what);
		setError(line);
	}

	/** How often another door than the one its name gives was asked for. */
	const [turn, setTurn] = useState(0);

	const chosen = trimHumanText(values.personalAgentName), look = startLook && turn === 0 && chosen === startName ? startLook : newRoomLook(chosen || suggestedName, turn);

	/** `temporary`: a chat that goes again. The server names it, so what it is about stands nowhere. */
	async function submit(temporary = false) {
		if (submitting) return;
		const firstJob = values.firstJob.trim();
		const chosenName = trimHumanText(values.personalAgentName);
		// Characters that show as nothing are typed, but no name.
		if (!temporary && !chosenName && !jobName) return refuse("words", "Say what it should do, or give it a name.");
		// Before the wait, so a second press makes no second room.
		setSubmitting(true);
		const userName = values.userName.trim() || (userNameKnown === null ? await lookedUpRef.current : null);
		if (!userName) {
			setSubmitting(false);
			return refuse("userName", "What should it call you?");
		}
		setError(null);
		try {
			// `look` is the door they saw, also when another room took the number meanwhile.
			let created: PersistentAgentCreateResponse | void;
			for (let nth = freeNth; ; nth += 1) {
				try {
					created = await onCreate(temporary ? { displayName: TEMPORARY_CHAT, userName, temporary: true } : { displayName: chosenName || numbered(jobName, nth), userName, look, ...(chosenName ? {} : { nameSuggested: true }), ...(turn > 0 ? { doorChosen: true } : {}) });
					break;
				} catch (err) {
					if (temporary || chosenName || nth >= NAMES_TRIED || !nameTaken(err)) throw err;
				}
			}
			rememberLastUserName(userName);
			if (nameTyped.current && userNameKnown === false) keepTypedName(userName);
			if (keeps) begun = null;
			onCreated?.(created ?? null, firstJob);
		} catch (err) {
			setError((err as Error).message || "Failed to create room.");
			setSubmitting(false);
		}
	}

	return { values, asksUserName: userNameKnown === false, suggestedName, submitting, error, missing, change, submit, look, turnDoor: () => setTurn(turn + 1) };
}

/** Enter sends, Shift+Enter starts a new line, and an Enter that ends a word being composed (Japanese, Chinese) does neither: Safari tells that one only by its key code. */
export function submitsOnEnter(event: KeyboardEvent<HTMLElement>): boolean {
	return event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229;
}

/** Grows a text area with its words, up to `most` pixels. */
export function useGrowingBox(box: RefObject<HTMLTextAreaElement>, words: string, most: number): void {
	useEffect(() => {
		const area = box.current;
		if (!area) return;
		area.style.height = "auto";
		area.style.height = `${Math.min(area.scrollHeight, most)}px`;
	}, [box, words, most]);
}

export interface CreateRoomPanelViewProps {
	values: CreateRoomFormValues;
	/** The name the room takes when none is typed. */
	suggestedName?: string;
	/** Shows Your name: no room and no setting knows it. */
	asksUserName?: boolean;
	submitting?: boolean;
	error?: string | null;
	missing?: Missing | null;
	onClose: () => void;
	onSubmit: () => void;
	/** Makes a temporary chat instead; none where there are none. */
	onTemporary?: () => void;
	onChange: (field: keyof CreateRoomFormValues, value: string) => void;
	/** The door the room gets, and the press that asks for another. */
	look?: RoomLook;
	onTurnDoor?: () => void;
}

export function CreateRoomPanelView({ values, suggestedName = "", asksUserName = true, submitting = false, error = null, missing = null, onClose, onSubmit, onTemporary, onChange, look, onTurnDoor }: CreateRoomPanelViewProps) {
	const doorName = trimHumanText(values.personalAgentName) || suggestedName;
	const jobRef = useRef<HTMLTextAreaElement>(null);
	const userNameRef = useRef<HTMLInputElement>(null);
	// The name from the job stands in the field as a name, not as a grey hint, until the person writes their own.
	// Emptied, it stays empty under their hands and comes back as they leave the field.
	const [emptied, setEmptied] = useState(false);
	// Gone into, the suggested name is picked out whole, so what they type or say takes its place. A press ends with the button let go, which would undo that.
	const pickedOut = useRef(false);
	const suggests = !values.personalAgentName && !emptied && suggestedName !== "";
	useEffect(() => {
		if (missing) (missing === "userName" ? userNameRef : jobRef).current?.focus();
	}, [missing]);
	// What a field misses is said under it, as every other form does; only what is about no field stands above the buttons.
	const lineId = useId();
	const mark = (field: Missing) => (error && missing === field ? { props: { "aria-invalid": true, "aria-describedby": lineId } as const, line: <span id={lineId} className="settings-needed-line create-room-needed" role="alert">{error}</span> } : null);
	const wordsMark = mark("words"), userNameMark = mark("userName");
	// Enter creates the room once the form is complete; with Your name still
	// empty it moves there instead of raising the required-field error.
	function onEnter(e: KeyboardEvent<HTMLElement>) {
		if (!submitsOnEnter(e)) return;
		e.preventDefault();
		if ((values.personalAgentName.trim() || suggestedName) && !values.userName.trim() && userNameRef.current && document.activeElement !== userNameRef.current) userNameRef.current.focus();
		else onSubmit();
	}
	return (
		<form className="create-room-form" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>
			<div className="sched-fields">
				<label className="sched-field create-room-field">
					<strong>First job</strong>
					<textarea ref={jobRef} className="sched-input create-room-job" rows={4} autoFocus placeholder="What should it do first?" value={values.firstJob} onChange={(e) => onChange("firstJob", e.target.value)} onKeyDown={onEnter} {...wordsMark?.props} />
					{wordsMark?.line}
				</label>
				<FieldMicrophone of={jobRef} />
				<div className="create-room-named">
					{/* The door its name gives it; a press shows another. More can be changed once the room is there (door-editor.tsx). */}
					<button type="button" className="create-room-door" aria-label="Another door" title="Another door" disabled={submitting} onClick={onTurnDoor}>
						<RoomDoor id="" name={doorName} look={look ?? newRoomLook(doorName)} size={56} light={submitting ? "answering" : null} />
					</button>
					<label className="sched-field create-room-field">
						<strong>Room name</strong>
						<input className="sched-input create-room-input" type="text" placeholder={suggestedName || "Named after the job"} value={values.personalAgentName || (emptied ? "" : suggestedName)} onChange={(e) => { setEmptied(!e.target.value); onChange("personalAgentName", e.target.value); }} onFocus={(e) => { pickedOut.current = suggests; if (suggests) e.target.select(); }} onMouseUp={(e) => { if (pickedOut.current && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) e.currentTarget.select(); pickedOut.current = false; }} onBlur={() => setEmptied(false)} onKeyDown={onEnter} />
					</label>
				</div>
				{asksUserName && (
					<label className="sched-field create-room-field">
						<strong>Your name</strong>
						<input ref={userNameRef} className="sched-input create-room-input" type="text" autoComplete="name" value={values.userName} onChange={(e) => onChange("userName", e.target.value)} onKeyDown={onEnter} {...userNameMark?.props} />
						{userNameMark?.line}
					</label>
				)}
				{error && !missing && <p className="sched-line is-bad create-room-message error" role="alert">{error}</p>}
				{onTemporary && <div className="create-room-instead">
					<button className="rs-btn rs-btn-sm create-room-temporary" type="button" disabled={submitting} onClick={onTemporary}>{TEMPORARY_CHAT}</button>
					<small>{TEMPORARY_CHAT_SHORT}</small>
				</div>}
			</div>
			<footer className="create-room-actions">
				<button className="rs-btn inline-action" type="button" disabled={submitting} onClick={onClose}>Cancel</button>
				<button className="rs-btn rs-btn-primary landing-action" type="submit" disabled={submitting}>{submitting ? "Creating…" : "Create room"}</button>
			</footer>
		</form>
	);
}

/** The Create a room dialog's form. The dialog closes, or its page goes to the room, once `onCreated` runs. */
export function CreateRoomPanel({ startName, startJob, startLook, roomNames, onCreate, onCreated, onCancel }: { startName?: string; startJob?: string; startLook?: RoomLook; roomNames?: readonly string[]; onCreate: (request: PersistentAgentCreateRequest) => Promise<PersistentAgentCreateResponse | void>; onCreated: (created: PersistentAgentCreateResponse | null, firstJob: string) => void; onCancel: () => void }) {
	const room = useCreateRoom({ startName, startJob, startLook, roomNames, keeps: true, onCreate, onCreated });
	const { sharedServer } = useRemoteClientContext();
	// Read before the first field takes the focus: closed, the window gives it back to what opened it.
	const [from] = useState(() => document.activeElement);
	useEffect(() => () => { if (from instanceof HTMLElement && from.isConnected) from.focus(); }, [from]);
	return (
		<CreateRoomPanelView
			values={room.values}
			suggestedName={room.suggestedName}
			asksUserName={room.asksUserName}
			submitting={room.submitting}
			error={room.error}
			missing={room.missing}
			onClose={() => { begun = null; onCancel(); }}
			onSubmit={() => void room.submit()}
			onTemporary={sharedServer ? undefined : () => void room.submit(true)}
			onChange={room.change}
			look={room.look}
			onTurnDoor={room.turnDoor}
		/>
	);
}
