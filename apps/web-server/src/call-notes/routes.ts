import type { FastifyReply, FastifyRequest } from "fastify";
import { errorForLog } from "../memory-learn.js";
import { listedRoomsFor } from "../room-routes.js";
import { holdStopForLastWords } from "../server-stop.js";
import { app } from "../server-app.js";
import { isSharedServer } from "../server-hooks.js";
import { createEars, samplesFromPcm16, VoiceModelMissingError, VoiceUnavailableError, whenNobodyTalks } from "../voice.js";
import { endModels } from "../voice-models.js";
import { beginLive, endLive, liveNotes, type LiveNotes } from "./live.js";
import { FRAME, RecordingListener } from "./listening.js";
import { saveNotes } from "./save.js";
import type { NotesDraft, WaitingNotes } from "./shapes.js";
import { withBoth } from "./two-windows.js";
import { WhoSpoke } from "./who-spoke.js";
import { addSaid, beginNotes, changeNotes, dropNotes, isRead, listNotes, readNotes, tellPeople, wasReadLately } from "./store.js";
import { companyOfRoom, draftTooLong, readDraft, TOO_LONG, writeUp } from "./write-up.js";

/** How often a recording's page hears how far it is, which keeps it from sending faster than this computer understands. */
const TELLS_MS = 500;
/** What understands speech is started anew when it is silent about one piece for so long: a slow computer needs a few seconds. */
const ANSWERS_WITHIN_MS = 120_000;

/**
 * Notes from a recording the person has: the page takes its sound out of the file and sends only that, the words are found
 * on this computer, the room's AI writes the notes from them, and the person corrects and saves them.
 *
 * It begins with a press at the computer and with nothing else. No route is open to a phone (remote-route-policy.ts), and
 * a shared server, which is nobody's own computer, has none of them.
 */

const GONE = "This room isn't there any more.", NOT_THERE = "These notes aren't there any more.";
export const CUT_SHORT = "exxperts was closed before these notes were written. What was said until then is here.";

const NOT_KEPT = "What was said can't be written to this computer's disk, so the recording wasn't read to its end.", ROOM_AWAY = "The room was put away, so the recording wasn't read to its end.";

const SAID_UNREADABLE = "What was said can't be read right now. Try again.", NOT_SAVED = "What was said can't be read right now, so nothing was saved. Try again, or save the notes without it.";

/** Notes the AI is writing, each with its stop. */
const writing = new Map<string, AbortController>();

const roomOf = async (req: FastifyRequest): Promise<string | null> => {
	const id = String((req.params as { id?: string }).id ?? "").trim();
	return !isSharedServer() && (await listedRoomsFor(req)).some((room) => room.id === id) ? id : null;
};

/** What a full disk refuses is told in the log, and nothing breaks off over it. */
function calmly<T>(work: () => T): T | null {
	try { return work(); } catch (error) { app.log.warn(`[call-notes] couldn't be written: ${errorForLog(error)}`); return null; }
}

async function write(roomId: string, id: string): Promise<void> {
	if (writing.has(id)) return;
	const notes = calmly(() => changeNotes(roomId, id, { step: "writing", trouble: undefined }));
	if (!notes) return;
	const stop = new AbortController();
	writing.set(id, stop);
	try {
		if (notes.unread) throw new Error(SAID_UNREADABLE);
		if (notes.said.every((line) => line.lost)) throw new Error("Nothing that was said could be understood.");
		// Another company than the window named gets nothing until the person says so.
		const to = companyOfRoom(roomId);
		if (notes.told && !notes.told.includes(to)) {
			changeNotes(roomId, id, { step: "failed", told: [...notes.told, to], trouble: `You were told that the text goes to ${notes.told[0]}. This room's AI was switched since, so it would go to ${to}. Try again if that is fine, or switch back first.` });
			return;
		}
		const draft = await writeUp(roomId, notes, stop.signal);
		if (stop.signal.aborted) return;
		// What somebody put right in another window meanwhile stays, in the new notes too.
		const now = readNotes(roomId, id)?.draft;
		changeNotes(roomId, id, { step: "ready", draft: withBoth(readDraft(notes.draft), readDraft(now), draft), trouble: undefined });
	} catch (error) {
		if (stop.signal.aborted) return;
		app.log.warn(`[call-notes] notes weren't written: ${errorForLog(error)}`);
		calmly(() => changeNotes(roomId, id, { step: "failed", trouble: (error as Error).message }));
	} finally {
		writing.delete(id);
	}
}

/** The voices of the notes that wait: what they are told apart by is in memory only, and goes with the notes. */
const apart = new Map<string, WhoSpoke>();
const forget = (roomId: string, id: string): void => { apart.delete(id); dropNotes(roomId, id); };
/** More than so many people nobody counts in a recording. */
const MOST_PEOPLE = 20;

/** What stood on "listening" or "writing" when the app went away is told as it is now. Of a recording that wasn't read to its end nothing stays, once no other exxperts on this data reads it: the person has it still. */
const asItIs = (roomId: string, notes: WaitingNotes): WaitingNotes | null => {
	const goesOn = notes.step === "listening" ? liveNotes()?.id === notes.id : notes.step !== "writing" || writing.has(notes.id);
	if (goesOn) return notes;
	if (notes.from === "recording" && notes.step === "listening") { if (!wasReadLately(roomId, notes.id)) forget(roomId, notes.id); return null; }
	const now = { step: "failed" as const, trouble: CUT_SHORT, seconds: notes.seconds || (notes.said.at(-1)?.at ?? 0) };
	return (notes.unread ? null : calmly(() => changeNotes(roomId, notes.id, now))) ?? { ...notes, ...now };
};

const refused = (reply: FastifyReply, error: unknown) => reply.code((error as { statusCode?: number }).statusCode ?? 500).send({ error: (error as Error).message });

app.get("/api/persistent-agents/:id/call-notes", async (req, reply) => {
	const roomId = await roomOf(req);
	if (!roomId) return reply.code(404).send({ error: GONE });
	try {
		return { notes: listNotes(roomId).flatMap((notes) => asItIs(roomId, notes) ?? []).map((notes) => ({ ...notes, canCount: apart.has(notes.id) })) };
	} catch (error) {
		return refused(reply, error);
	}
});

/** The room and its waiting notes, answered for where they aren't there or are still listened to. */
async function waiting(req: FastifyRequest, reply: FastifyReply): Promise<{ roomId: string; notes: WaitingNotes } | null> {
	const roomId = await roomOf(req);
	let notes: WaitingNotes | null;
	try { notes = roomId ? readNotes(roomId, String((req.params as { nid?: string }).nid ?? "")) : null; } catch (error) { refused(reply, error); return null; }
	if (!roomId || !notes) { reply.code(404).send({ error: roomId ? NOT_THERE : GONE }); return null; }
	if (liveNotes()?.id === notes.id) { reply.code(409).send({ error: "The recording is still being read." }); return null; }
	return { roomId, notes };
}

app.post("/api/persistent-agents/:id/call-notes/:nid/write", async (req, reply) => {
	const found = await waiting(req, reply);
	if (!found) return reply;
	void write(found.roomId, found.notes.id);
	return { ok: true };
});

// How many spoke, where the voices were counted wrongly. The notes stay as they are: the person sees who
// said what now, and has them written again if that matters.
app.post("/api/persistent-agents/:id/call-notes/:nid/people", async (req, reply) => {
	const found = await waiting(req, reply);
	if (!found) return reply;
	const count = (req.body as { count?: unknown } | null)?.count, voices = apart.get(found.notes.id);
	if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MOST_PEOPLE) return reply.code(400).send({ error: `From 1 to ${MOST_PEOPLE} people.` });
	if (!voices) return reply.code(409).send({ error: "The voices can't be told apart any more: exxperts was closed since." });
	if (writing.has(found.notes.id)) return reply.code(409).send({ error: "The notes are still being written." });
	const said = voices.tell(count);
	tellPeople(found.roomId, found.notes.id, said);
	return { said };
});

/** What the page sends as the notes, together with what another window changed since this one read them; `other`: it did. */
function drafted({ draft, was }: { draft?: unknown; was?: unknown }, notes: WaitingNotes): { draft: NotesDraft; other: boolean } {
	const mine = readDraft(draft), before = readDraft(was ?? draft), kept = readDraft(notes.draft);
	return { draft: readDraft(withBoth(before, mine, kept)), other: JSON.stringify(before) !== JSON.stringify(kept) };
}

// Every change the person makes is kept, so nothing is lost when they look away from it, also while the notes are written
// anew from another window. `was`: what they changed.
app.put("/api/persistent-agents/:id/call-notes/:nid", async (req, reply) => {
	const found = await waiting(req, reply);
	if (!found) return reply;
	const sent = (req.body ?? {}) as { draft?: unknown; was?: unknown };
	if (draftTooLong(sent.draft)) return reply.code(400).send({ error: TOO_LONG });
	const { draft, other } = drafted(sent, found.notes);
	changeNotes(found.roomId, found.notes.id, { draft });
	return { ok: true, ...(other && { draft }) };
});

/** Notes on their way into the room, so a second press doesn't save them twice. */
const saving = new Set<string>();

app.post("/api/persistent-agents/:id/call-notes/:nid/save", async (req, reply) => {
	const found = await waiting(req, reply);
	if (!found) return reply;
	const { roomId, notes } = found, { draft, was, remember, words } = (req.body ?? {}) as { draft?: unknown; was?: unknown; remember?: unknown; words?: unknown };
	if (saving.has(notes.id)) return reply.code(409).send({ error: "The notes are being saved." });
	if (draftTooLong(draft)) return reply.code(400).send({ error: TOO_LONG });
	// Saved, they are gone from here, and with them the only copy of what was said.
	if (words === true && notes.unread) return reply.code(503).send({ error: NOT_SAVED });
	saving.add(notes.id);
	try {
		const saved = await saveNotes(roomId, notes, drafted({ draft, was }, notes).draft, { remember: remember === true, words: words === true });
		writing.get(notes.id)?.abort();
		forget(roomId, notes.id);
		return saved;
	} catch (error) {
		return refused(reply, error);
	} finally {
		saving.delete(notes.id);
	}
});

app.delete("/api/persistent-agents/:id/call-notes/:nid", async (req, reply) => {
	const found = await waiting(req, reply);
	if (!found) return reply;
	writing.get(found.notes.id)?.abort();
	forget(found.roomId, found.notes.id);
	return { ok: true };
});

// Sound in, words out. A frame holds 100 ms of the recording, 16 bits at 16 kHz. The page waits for {type:"ready", id} and
// sends them as fast as {type:"at", seconds} says that they were understood, then {type:"stop"}, or {type:"drop"} when
// nothing is to be kept. A recording that wasn't read to its end leaves nothing: the person has it still.
//
// `recording` is the name of its file. `told` is the company the window named: no other gets the words before the person
// says so.
app.get("/ws/call-notes", { websocket: true, exposeHeadRoute: false }, async (socket, req) => {
	const asked = new URLSearchParams(String(req.url ?? "").split("?")[1] ?? ""), roomId = asked.get("room") ?? "";
	const nameIn = (key: string) => asked.get(key)?.replace(/\s+/g, " ").trim().slice(0, 200);
	const send = (payload: unknown) => { try { socket.send(JSON.stringify(payload)); } catch { /* the page is gone */ } };
	const fail = (code: string, message: string) => { send({ type: "error", code, message }); socket.close(); };
	let gone = false;
	socket.on("close", () => { gone = true; });
	if (isSharedServer() || !(await listedRoomsFor(req)).some((room) => room.id === roomId)) return fail("room", GONE);
	if (liveNotes()) return fail("busy", "Another recording is being read.");
	const mine: LiveNotes = { roomId, id: "", roomGoes: () => { gone = true; fail("room", ROOM_AWAY); } };
	beginLive(mine);
	// Quitting waits a moment for the last words.
	const letStop = holdStopForLastWords();
	const over = () => { endLive(mine); letStop(); };
	let ears: Awaited<ReturnType<typeof createEars>>;
	try {
		ears = await createEars();
	} catch (error) {
		over();
		return fail(error instanceof VoiceModelMissingError ? "model_missing" : error instanceof VoiceUnavailableError ? "voice_unavailable" : "error", (error as Error).message);
	}
	if (gone) { ears.release(); return over(); }
	let id: string, ended = false, done = false;
	try {
		// As the window named it: the room's AI may have been switched since the press.
		const to = nameIn("told") || calmly(() => companyOfRoom(roomId));
		id = mine.id = beginNotes(roomId, { from: "recording", file: nameIn("recording") || undefined, told: to ? [to] : undefined });
	} catch (error) {
		ears.release();
		over();
		return fail("error", (error as Error).message);
	}
	/** Whose voice is whose. */
	const voices = new WhoSpoke();
	const { hear, voiced, apart: tellApart } = ears;
	/** It can wait for a person who talks with a room or dictates meanwhile. */
	const inTurn = <T>(work: (samples: Float32Array) => Promise<T>, none: T) => async (samples: Float32Array): Promise<T> => {
		await whenNobodyTalks();
		if (done) return none;
		let late: NodeJS.Timeout | undefined;
		try {
			return await Promise.race([work(samples), new Promise<never>((_, reject) => { late = setTimeout(() => { endModels(); reject(new Error("no answer in time")); }, ANSWERS_WITHIN_MS); })]);
		} finally {
			clearTimeout(late);
		}
	};
	const listener = new RecordingListener({
		hear: inTurn(hear, ""),
		apart: tellApart && inTurn(tellApart, []),
		voiced,
		onLine: (line, voice, whole) => {
			voices.add(line, voice, whole);
			// All of it is written once more at the end, this line too.
			if (calmly(() => { addSaid(roomId, id, line); return true; }) === null) breakOff("disk", NOT_KEPT);
		},
		onError: (error) => { app.log.warn(`[call-notes] a piece wasn't understood: ${errorForLog(error)}`); },
	});
	const tells = setInterval(() => { isRead(roomId, id); send({ type: "at", seconds: listener.seconds - listener.behind }); }, TELLS_MS);
	/** It ends before the end of the recording, which the person is told. */
	const breakOff = (code: string, message: string) => {
		if (ended) return;
		void end(false);
		fail(code, message);
	};
	mine.roomGoes = () => breakOff("room", ROOM_AWAY);
	async function end(keep: boolean): Promise<void> {
		if (ended) return;
		ended = true;
		if (keep) await listener.finish().catch(() => {});
		done = true;
		clearInterval(tells);
		listener.close();
		ears.release();
		const said = keep ? voices.tell() : [];
		if (said.length === 0) { calmly(() => forget(roomId, id)); return over(); }
		calmly(() => tellPeople(roomId, id, said));
		if (tellApart) apart.set(id, voices);
		calmly(() => changeNotes(roomId, id, { seconds: Math.round(listener.seconds) }));
		over();
		void write(roomId, id);
	}
	socket.on("close", () => { void end(false); });
	socket.on("message", (raw: Buffer, isBinary: boolean) => {
		if (ended) return;
		if (isBinary) {
			if (raw.length === FRAME * 2) listener.push(samplesFromPcm16(raw));
			return;
		}
		let said: { type?: string } | null = null;
		try { said = JSON.parse(raw.toString()); } catch { return; }
		if (said?.type === "stop") void end(true).then(() => socket.close());
		else if (said?.type === "drop") void end(false).then(() => socket.close());
	});
	send({ type: "ready", id });
});
