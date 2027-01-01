import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import type { NotesDraft, NotesMark, WaitingNotes } from "../../../web-server/src/call-notes/shapes";
import { inSmallWindow, shell } from "../desktop/shell";
import type { VoiceFailure } from "../voice/microphone";
import { ApiRequestError } from "../api";
import { openForWriting } from "../files-first";
import { prepareVoice, type SetupProgress } from "../voice/setup";
import { pollWhileShown } from "../visible-poll";
import { countPeople, dropNotes, keepDraft, readNotes, saveNotes, writeNotes } from "./notes-api";
import { NotesWays } from "./notes-entry";
import { NotesElsewhere, NotesStrip } from "./notes-strip";
import { NotesWait } from "./notes-wait";
import { ReviewNotes } from "./review-window";
import { notesNow, setNotesNow, useNotesNow } from "./session";
import { failure, openRecording, readRecording, type Recording } from "./recording";
import { StartRecording } from "./recording-window";

/** While the notes are being written, or the last words understood, the room looks this often; and so for notes that can't be read right now. */
const LOOKS_MS = 1200, LOOKS_AGAIN_MS = 5000;
/** A change to the notes is kept once the person pauses; where that fails, it is tried again. */
const KEEPS_MS = 600, TRIES_MS = 3000;
const NOT_KEPT_YET = "Your last changes to the notes aren't kept yet, because exxperts doesn't answer.";

/** Stops the one that is read. It outlives every page of the app. */
let stopReading: AbortController | null = null;

export interface CallNotesHost {
	/** The open room, "" where none is. */
	roomId: string;
	roomName: string;
	/** Notes may be made in it: a room of one's own, at the computer. */
	may: boolean;
	learns: boolean;
	/** The company of its AI, which gets the words; "" where it isn't known. */
	service: string;
	goTo(roomId: string): void;
	/** Adds a file to the message as it is. */
	attach(file: File): void;
	/** Words for the message box, for the person to send. */
	propose(words: string): void;
}

/** In the desktop app's own window: the small ones have no room for it. */
const notesOffered = (): boolean => !!shell() && !inSmallWindow();

/** What understands speech, and what tells voices apart. Without the second the notes are written all the same. */
async function prepare(roomId: string, roomName: string, stop: AbortSignal): Promise<void> {
	const shows = (progress: SetupProgress) => { if (!stop.aborted) setNotesNow({ is: "setup", roomId, roomName, progress }); }, stays = new AbortController().signal;
	await prepareVoice(["speech-in"], shows, stop, stays);
	await prepareVoice(["voices-apart"], shows, stop, stays).catch(() => {});
}

export function useCallNotes(host: CallNotesHost): { /** Takes a sound file or a video that is added, and asks whether its words become notes; false: it is a file like any other. Null where they aren't offered. */ reads: ((file: File) => boolean) | null; panel: ReactNode; windows: ReactNode; ways: ComponentProps<typeof NotesWays.Provider>["value"] } {
	const now = useNotesNow();
	const hostRef = useRef(host);
	hostRef.current = host;
	const [chosen, setChosen] = useState<{ file: File; recording: Recording } | null>(null);
	const [waiting, setWaiting] = useState<{ roomId: string; notes: WaitingNotes[] }>({ roomId: "", notes: [] });
	const [open, setOpen] = useState<string | null>(null);
	const [trouble, setTrouble] = useState<VoiceFailure | null>(null);
	const here = waiting.roomId === host.roomId ? waiting.notes : [];
	/** The server couldn't say which notes wait here. */
	const [missed, setMissed] = useState(false);
	const opensRef = useRef(false);
	/** Changes the server doesn't have yet, by the notes they are of; and notes that are saved or thrown away. */
	const unkept = useRef(new Map<string, { roomId: string; draft: NotesDraft; /** What the server had before them. */ was: NotesDraft; timer: number }>()), sending = useRef<Promise<void>>(Promise.resolve()), goneRef = useRef(new Set<string>());
	/** The open notes with what another window changed. */
	const [other, setOther] = useState<{ id: string; draft: NotesDraft } | null>(null);
	/** Changes to the open notes the server doesn't take: they stand in the window only, which says why. */
	const [refused, setRefused] = useState<{ id: string; message: string } | null>(null);
	/** Just saved in a room whose chat hasn't begun, so no line there says it. */
	const [saved, setSaved] = useState<NotesMark | null>(null);

	const say = (message: string) => setTrouble({ code: "said", message, fix: "" });
	const look = async () => {
		const { roomId } = hostRef.current;
		if (!roomId || !hostRef.current.may) return;
		const read = await readNotes(roomId).catch((error) => (error instanceof ApiRequestError && error.status < 500 ? null : "later" as const));
		if (hostRef.current.roomId !== roomId) return;
		setMissed(read === "later");
		if (!read || read === "later") return;
		// An answer from before they were saved or thrown away, or before a change was kept, brings nothing back.
		const notes = read.filter((one) => !goneRef.current.has(one.id)).map((one) => { const mine = unkept.current.get(one.id); return mine ? { ...one, draft: mine.draft } : one; });
		setWaiting({ roomId, notes });
		const ended = notesNow();
		// Written: the window opens by itself for whoever waited for it in the room.
		if (ended.is === "written" && ended.roomId === roomId) { setNotesNow({ is: "off" }); if (notes.length > 0) setOpen(notes.at(-1)!.id); }
		else if (ended.is === "ending" && ended.id && ended.roomId === roomId) {
			const its = notes.find((one) => one.id === ended.id);
			if (its && !its.away && (its.step === "ready" || its.step === "failed")) { setNotesNow({ is: "off" }); if (opensRef.current) setOpen(its.id); opensRef.current = false; }
			else if (!its) { setNotesNow({ is: "off" }); setTrouble((was) => was ?? { code: "said", message: "Nothing was said, so there are no notes.", fix: "" }); }
		}
	};
	useEffect(() => { setOpen(null); setOther(null); setTrouble(null); setChosen(null); setSaved(null); void look(); }, [host.roomId, host.may]);
	// Quitting or closing the window right after a change waits for it, as with a file on its way. They are kept by themselves, so nobody is asked.
	useEffect(() => {
		const save = () => Promise.all([...unkept.current.keys()].map(settle)), waits = () => unkept.current.size > 0;
		return openForWriting({ key: "call-notes", name: "Notes", state: () => (waits() ? "writing" : "saved"), unsaved: () => false, saving: waits, save, keep: save, mayLeave: async () => true });
	}, []);
	const busy = now.is === "ending" || here.some((one) => one.step === "writing");
	useEffect(() => (busy ? pollWhileShown(() => void look(), LOOKS_MS) : undefined), [busy, host.roomId]);
	const again = !busy && (missed || here.some((one) => one.away));
	useEffect(() => (again ? pollWhileShown(() => void look(), LOOKS_AGAIN_MS) : undefined), [again, host.roomId]);
	// Away from its room, nobody looks after it: the sign goes once the server is through.
	useEffect(() => {
		if (now.is !== "ending" || !now.id || now.roomId === host.roomId) return;
		const timer = window.setInterval(() => void readNotes(now.roomId).then((notes) => {
			const its = notes.find((one) => one.id === now.id);
			if (its?.away || its?.step === "listening" || its?.step === "writing") return;
			setNotesNow(its ? { is: "written", roomId: now.roomId, roomName: now.roomName } : { is: "off" });
			// Its room is gone.
		}, (error) => { if (error instanceof ApiRequestError && error.status === 404) setNotesNow({ is: "off" }); }), 2 * LOOKS_MS);
		return () => window.clearInterval(timer);
	}, [now, host.roomId]);

	/** A recording is read already: that is said, and no other begins. */
	const taken = (): boolean => {
		const is = notesNow();
		if (is.is === "off" || is.is === "written") return false;
		say(`A recording is being read for ${is.roomName}.`);
		return true;
	};
	/** One at a time: a second recording, or one without sound to read, is added as a file. */
	const opening = useRef(false);
	const reads = (file: File): boolean => {
		if (!/^(audio|video)\//.test(file.type) || opening.current || chosen || !["off", "written"].includes(notesNow().is)) return false;
		const { roomId } = hostRef.current;
		opening.current = true;
		setTrouble(null);
		void openRecording(file).then(
			(recording) => { if (hostRef.current.roomId === roomId) setChosen({ file, recording }); else recording.close(); },
			() => { if (hostRef.current.roomId === roomId) hostRef.current.attach(file); },
		).finally(() => { opening.current = false; });
		return true;
	};
	const drop = () => { chosen?.recording.close(); setChosen(null); };
	const read = async (recording: Recording) => {
		// The company as the window names it at the press: the room's AI may be switched while it is read.
		const { roomId, roomName, service: told } = hostRef.current;
		setChosen(null);
		if (taken()) { recording.close(); return; }
		const stop = stopReading = new AbortController();
		setNotesNow({ is: "setup", roomId, roomName, progress: null });
		try {
			await prepare(roomId, roomName, stop.signal);
			if (stop.signal.aborted) throw failure("stopped", "");
			const reading = (at: number) => setNotesNow({ is: "reading", roomId, roomName, file: recording.name, at, length: recording.length });
			reading(0);
			const id = await readRecording({ roomId, told, recording, signal: stop.signal, onAt: reading });
			opensRef.current = true;
			setNotesNow({ is: "ending", roomId, roomName, seconds: Math.round(recording.length), id });
		} catch (error) {
			recording.close();
			setNotesNow({ is: "off" });
			const why = (error as { failure?: VoiceFailure }).failure ?? { code: "recording", message: "The recording couldn't be read.", fix: (error as Error).message };
			if (why.code !== "stopped") setTrouble(why);
		}
	};
	const cancel = () => { stopReading?.abort(); };

	const drawn = (id: string, draft: NotesDraft) => setWaiting((was) => ({ ...was, notes: was.notes.map((one) => (one.id === id ? { ...one, draft } : one)) }));
	const keep = (id: string, draft: NotesDraft, before: NotesDraft) => {
		const { roomId } = hostRef.current, last = unkept.current.get(id);
		if (last) window.clearTimeout(last.timer);
		unkept.current.set(id, { roomId, draft, was: last?.was ?? before, timer: window.setTimeout(() => void settle(id), KEEPS_MS) });
		drawn(id, draft);
	};
	/** The person's changes go to the server, one after the other, and stay here until it has them. */
	const settle = (id: string): Promise<void> => {
		const run = sending.current.then(async () => {
			const last = unkept.current.get(id);
			if (!last) return;
			window.clearTimeout(last.timer);
			let both: NotesDraft | undefined;
			try {
				({ draft: both } = await keepDraft(last.roomId, id, last.draft, last.was));
			} catch (error) {
				if (unkept.current.get(id) !== last) return;
				// Refused, not lost: they are gone, being written anew, or too long, which stays here and is told.
				if (error instanceof ApiRequestError && error.status < 500) { if (error.status === 400) setRefused({ id, message: error.message }); else unkept.current.delete(id); return; }
				last.timer = window.setTimeout(() => void settle(id), TRIES_MS);
				say(NOT_KEPT_YET);
				return;
			}
			setRefused(null);
			const next = unkept.current.get(id);
			// Typed since: that is a change of what was just kept.
			if (next && next !== last) next.was = last.draft;
			else {
				unkept.current.delete(id);
				if (both) { drawn(id, both); setOther({ id, draft: both }); }
			}
			setTrouble((is) => (is?.message === NOT_KEPT_YET ? null : is));
		});
		sending.current = run;
		return run;
	};
	/** Saved or thrown away: nothing of them stays on the page. */
	const gone = (id: string) => {
		goneRef.current.add(id);
		const last = unkept.current.get(id);
		if (last) window.clearTimeout(last.timer);
		unkept.current.delete(id);
		setOpen(null);
		setWaiting((was) => ({ ...was, notes: was.notes.filter((one) => one.id !== id) }));
	};
	const close = () => { if (open) void settle(open); setOpen(null); setOther(null); };
	const shown = here.find((one) => one.id === open);

	const ways = {
		mail: (mark: NotesMark) => { setSaved(null); host.propose(`Draft a short follow-up mail to everyone who was there, from ${mark.file}: what was decided, and who does what by when.`); },
	};
	const inItsRoom = now.is !== "off" && now.is !== "written" && now.roomId === host.roomId;
	const waits = here.filter((one) => one.step !== "listening" && !(now.is === "ending" && inItsRoom));
	const offered = notesOffered() && host.may && !!host.roomId;
	return {
		reads: offered ? reads : null,
		panel: inItsRoom ? <NotesStrip now={now} onCancel={cancel} />
			: trouble || saved || waits.length > 0 ? <NotesWait trouble={trouble} saved={saved && { mark: saved, close: () => setSaved(null) }} waits={waits} onOpen={setOpen} onTrouble={() => setTrouble(null)} /> : null,
		windows: (
			<>
				{chosen && <StartRecording recording={chosen.recording} service={host.service} onStart={() => void read(chosen.recording)} onAttach={() => { drop(); host.attach(chosen.file); }} onClose={drop} />}
				{shown && !chosen && (
					<ReviewNotes
						key={shown.id} notes={shown} roomName={host.roomName} learns={host.learns}
						other={other?.id === shown.id ? other.draft : null}
						refused={refused?.id === shown.id ? refused.message : ""}
						onDraft={(draft, was) => keep(shown.id, draft, was)}
						onSave={async (draft, how) => {
							await settle(shown.id);
							const { mark, inChat } = await saveNotes(host.roomId, shown.id, draft, unkept.current.get(shown.id)?.was ?? draft, how);
							setSaved(inChat ? null : mark);
							gone(shown.id);
							await look();
						}}
						onAgain={() => void settle(shown.id).then(() => { unkept.current.delete(shown.id); return writeNotes(host.roomId, shown.id); }).then(look, (error: Error) => say(error.message))}
						onCount={(count) => countPeople(host.roomId, shown.id, count).then(async (said) => { await look(); return said; })}
						onDiscard={async () => { await dropNotes(host.roomId, shown.id); gone(shown.id); await look(); }}
						onClose={close}
					/>
				)}
				{now.is !== "off" && now.roomId !== host.roomId && <NotesElsewhere now={now} onBack={() => host.goTo(now.roomId)} />}
			</>
		),
		ways,
	};
}
