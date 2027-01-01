// Deleting a message for good (forget-messages.ts): one she typed, with the room's own reply to it, against a real
// server on a scratch home and a synthetic model.
//
// - codes planted in every place a message's words are kept (her message, the answer, a step and its result, an edited
//   message's earlier version, a closed part, an earlier conversation read in place, the safety check that declined it)
//   are in no file under the home after a delete, and every code beside them still is, also in a part whose close a
//   cut left half done, and where an earlier conversation's message has an id the open one's has;
// - the model is sent none of it at the next message, and the room's recall finds none of it;
// - a note made from it stays, in memory and on disk, and so does a change waiting for her pick;
// - a learn that read it meanwhile brings nothing back, nor does a window's old copy saved later, nor an @ question
//   asked before it that was still answering (it stops; another room's goes on);
// - a delete left half done before its close is finished before a message or an @ question reads the chat, and while
//   it can't be, they and an edit are refused;
// - refused, changing nothing: the room not one continuous chat, an answer running (it runs on), a message that can't be
//   tied to its entry, a span of time, a choice about notes, a reply, a scheduled run's message or turn, another room's
//   answer that joined the chat and a message that carried one; a paired phone that may only view.
// - a message taken into a running answer at a step, and the message whose answer took it: no bin, refused, and no Edit,
//   so that answer stays whole and the room still learns; whatever the cause, a delete that would leave the record
//   ending in the middle of an answer is refused, and a message removed before it went in changes nothing.
// - a message taken in at a step the page shows no card for, right after the answer's text: the same; one taken in after
//   the answer's final text keeps its bin; after an allowed delete, every step's result still follows its call.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { classifyRemoteRoute } from "../src/remote-route-policy.js";
import { assert, SizeLimitRoom, SizeLimitRooms, useScratchHome, waitUntil } from "./size-limit-setup.js";

// Starts Remember, Memorize or Review on a server like a person's own, which refuses that to everyone else (memory-by-hand.ts).
process.env.EXXPERTS_TEST_MEMORY_BY_HAND = "1";

const failures: string[] = [];
// chmod has no teeth on Windows or as root (the Linux gate runs as root): a refusal from the file system is only forced where it holds.
const permissionsBite = process.platform !== "win32" && process.getuid?.() !== 0;
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
		failures.push(name);
	}
}

const rooms = new SizeLimitRooms({ settings: {}, introspection: true });
// The smoke reads the server's files in process: its modules load after the home is set.
useScratchHome(rooms.home);
const { CONSULT_TRIGGER_PROMPT } = await import("../src/ai-profile-models.js");
const { ROOM_STATE_HEADING } = await import("../src/room-state-message.js");

// A message with this word gets its answer only once the row lets it go, so the answer runs meanwhile; so does an @
// question asked with CONSULT_HOLD, whose last message is the room's own ask.
const HOLD = "hold-this-answer";
const CONSULT_HOLD = "hold-this-consult";
const heldBack: Array<() => void> = [];
/** Every request the stand-in model was sent, whole, as it came. */
const modelBodies: string[] = [];
{
	const gateway = rooms.gateway as unknown as { answer: (req: any, res: any) => void };
	const answer = gateway.answer.bind(gateway);
	gateway.answer = (req, res) => {
		let body = "";
		req.on("data", (chunk: Buffer) => { body += String(chunk); });
		req.on("end", () => { modelBodies.push(body); });
		const writes: Array<() => void> = [];
		let held: boolean | undefined;
		// Only the request whose newest message asks for it: later requests carry that message too. A request with no
		// messages (not a chat) is never held. The app's own room state may stand after the person's words: it is read past.
		const holding = () => (held ??= (() => {
			try {
				const last = (JSON.parse(body).messages as any[]).map((message) => JSON.stringify(message)).filter((message) => !message.includes(ROOM_STATE_HEADING)).at(-1) ?? "";
				return last.includes(HOLD) || (last.includes(CONSULT_TRIGGER_PROMPT) && body.includes(CONSULT_HOLD));
			} catch {
				return false;
			}
		})());
		for (const name of ["writeHead", "write", "end"] as const) {
			const original = res[name].bind(res);
			res[name] = (...args: unknown[]) => {
				if (!holding()) return original(...args);
				writes.push(() => original(...args));
				if (name === "end") heldBack.push(() => { for (const write of writes) write(); });
				return res;
			};
		}
		answer(req, res);
	};
}
const letAnswersGo = () => { for (const go of heldBack.splice(0)) go(); };

type Json = { status: number; body: any };
// As the page sends it, naming the room the person confirmed in.
const post = (room: SizeLimitRoom, body: object): Promise<Json> => rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/forget-messages`, "POST", { room: room.id, ...body });
const remove = post;
/** Waits until the bin's question on this item is refused because a message is on its way, as the page asks it when the bin is pressed. */
const binRefused = (room: SizeLimitRoom, item: string): Promise<void> => waitUntil(async () => (await post(room, { item, preview: true })).body?.code === "answer_running", "the bin is refused while a message is on its way");
/** Whether the stand-in model has been sent the code since `from`, its count of requests sent. */
const sentSince = (from: number, code: string): boolean => rooms.gateway.sent.slice(from).some((request) => request.messages.some((message) => message.text.includes(code)));
const gone = async (room: SizeLimitRoom, body: Record<string, unknown>): Promise<string[]> => {
	const done = await remove(room, body);
	assert(done.status === 200 && done.body?.removedFrom && typeof done.body.removedFrom === "object", `deleted, got ${done.status} ${JSON.stringify(done.body)}`);
	return Object.values(done.body.removedFrom as Record<string, string[]>).flat();
};
/**
 * Starts Remember on the room's chat as its dialog does, on the server, and runs `during` while its model is still
 * asked: the stand-in holds the request until `during` ends.
 */
const rememberReading = async <T>(room: SizeLimitRoom, during: () => Promise<T>): Promise<T> => {
	const asked = rooms.gateway.requests.length;
	rooms.gateway.holdSummaries = true;
	try {
		const started = await rooms.json(`/api/persistent-agents/${room.id}/checkpoint/propose`, "POST", { conversationId: room.conversationId, density: "standard", background: true });
		assert(started.status === 202, `Remember starts, got ${started.status} ${JSON.stringify(started.body).slice(0, 200)}`);
		await waitUntil(() => rooms.gateway.requests.slice(asked).some((request) => request.summary), "Remember asks its model");
		return await during();
	} finally {
		rooms.gateway.holdSummaries = false;
	}
};
/** Waits until Remember's dialog is answered that it stopped, and that it says `sentence`; returns what it says. */
const rememberSays = async (room: SizeLimitRoom, sentence: string, what: string): Promise<{ error?: string; code?: string }> => {
	let answer: Json | undefined;
	await waitUntil(async () => (answer = await rooms.json(`/api/persistent-agents/${room.id}/checkpoint/result?conversationId=${room.conversationId}`)).body?.code !== "remember_reading", "Remember stops");
	assert(answer?.status === 409 && answer.body?.error === sentence && answer.body?.code === "memory_run_forgotten", `${what}, got ${answer?.status} ${JSON.stringify(answer?.body)}`);
	return answer.body;
};
const recordOf = (room: SizeLimitRoom): any => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
const entriesOf = (room: SizeLimitRoom): any[] => fs.readFileSync(path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath), "utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const shownOf = (room: SizeLimitRoom): string[] => recordOf(room).items.map((item: any) => String(item.id));
/** Every item id the chat's earlier parts show, newest part first. */
const earlierShown = async (room: SizeLimitRoom): Promise<string[]> => {
	const ids: string[] = [];
	for (let before = ""; ;) {
		const { body } = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/earlier${before}`);
		if (!body?.segment) return ids;
		ids.push(...body.segment.items.map((item: any) => String(item.id)));
		before = `?before=${body.segment.seq}`;
	}
};

/** Everything a page that opens the room now is shown: its first frame, the chat and each earlier part, whole. */
const screenOf = async (room: SizeLimitRoom): Promise<string> => {
	room.close();
	await room.connect();
	const shown: unknown[] = [room.framesFrom(0).find((frame) => frame.type === "ready")];
	shown.push((await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`)).body);
	for (let before = ""; ;) {
		const { body } = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/earlier${before}`);
		if (!body?.segment) return JSON.stringify(shown);
		shown.push(body);
		before = `?before=${body.segment.seq}`;
	}
};
/** Every request the model is sent from now until the room's next message has its answer, whole: that message is in some. */
const sentWholeWithNext = async (room: SizeLimitRoom, id: string): Promise<string[]> => {
	const from = modelBodies.length;
	const text = `And now something new ${id}`;
	await say(room, text, id);
	const sent = modelBodies.slice(from);
	assert(sent.some((body) => body.includes(text)), "the next message reaches the model");
	return sent;
};

/** Every file under the home that holds the code, by its path there. */
const holding = (code: string): string[] => (fs.readdirSync(rooms.home, { recursive: true }) as string[])
	.filter((name) => {
		const file = path.join(rooms.home, String(name));
		try {
			return fs.statSync(file).isFile() && fs.readFileSync(file, "latin1").includes(code);
		} catch (error) {
			// A lock or a temporary file the server removed while the walk went on holds nothing.
			if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return false;
			throw error;
		}
	});
function expectCodes(there: readonly string[], not: readonly string[]): void {
	for (const code of not) assert(holding(code).length === 0, `${code} is gone from every file, still in ${holding(code).join(", ")}`);
	for (const code of there) assert(holding(code).length > 0, `${code} stays`);
}

/** Sends a message under a turn key, as the page does, and waits for its answer to end. */
async function say(room: SizeLimitRoom, text: string, id: string, extra: object = {}): Promise<void> {
	const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
	room.send({ type: "prompt", text, id, shown: { text, files: [] }, ...extra });
	await room.ended(from, `"${text}"`);
}

/** A task's card in the chat, as a task the answer started shows it there. */
async function taskCard(room: SizeLimitRoom, taskId: string, id: string): Promise<void> {
	const record = recordOf(room);
	const card = { kind: "task", id, taskId, template: "deck", templateVersion: 1, templateLabel: "Deck", title: "Deck", summary: "", artifacts: [], generatedAt: new Date().toISOString(), transferred: true };
	assert((await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`, "PUT", { ...record, items: [...record.items, card] })).status === 200, "the task's card joins the chat");
}

/** What the model is sent with the next message. */
async function sentNext(room: SizeLimitRoom, id: string, extra: object = {}): Promise<{ role: string; text: string }[]> {
	await say(room, "And now something new", id, extra);
	return rooms.gateway.sent.filter((request) => request.messages.some((message) => message.text.includes("And now something new"))).at(-1)!.messages;
}

const agents = await import("../src/persistent-agents.js");
const { chatLinesOf, notesShownIn, plantLearnStart } = await import("./smoke-learn-model.js");
const { adoptConversationLocked, closeLiveSegmentLocked } = await import("../src/room-segment-close.js");
const { commitIntentPath, DELETE_MESSAGES_WAITS_SENTENCE, withRoomSaveLock } = await import("../src/memory-commit.js");
const { raiseRoomChangeCountLocked } = await import("../src/room-change-count.js");
const { leftOutOfLearning, requestLearn, learnNowState, queueRoomMemoryRun } = await import("../src/memory-learn.js");
const { setMemoryApplyCutForTests } = await import("../src/memory-apply.js");
const { loadMemoryDocument } = await import("../src/memory-entries-store.js");
const { loadRoomCorpus } = await import("../src/memory-search-sources.js");
const { DELETE_NOT_TYPED } = await import("../src/forget-messages.js");
const { deletableMessages } = await import("../src/deletable-message.js");
const { markScheduledPrompt } = await import("../src/memory-off-marks.js");
const { MEMORY_RUN_FORGOTTEN_SENTENCE, MESSAGE_DELETED_RUN_SENTENCE } = await import("../src/forget-note-words.js");
const { MEMORY_CHANGED_OPEN } = await import("../src/cut-answer-note.js");
const { stepBackBeforeRun } = await import("../src/scheduled-run-nothing-new.js");
const { createStreamTrace } = await import("../src/stream-trace.js");
const { consultJoinOf } = await import("../src/consult-handoff.js");
const { joinConsultAnswer } = await import("../src/persistent-agent-threads.js");
/** Whether the room's recall finds it in the earlier chat. */
const found = (room: SizeLimitRoom, code: string): boolean => loadRoomCorpus(room.id).docs.some((doc) => doc.text.includes(code));
const notesOf = (room: SizeLimitRoom) => loadMemoryDocument(room.id, { migrate: false }).doc.topics.flatMap((topic) => topic.entries);

/** The room learns its chat: one note for each "FACT ...". */
async function learn(room: SizeLimitRoom): Promise<void> {
	rooms.gateway.answerLearns = true;
	await waitUntil(() => {
		// A learn asked while another still ends adds nothing: asked again until the chat is learned.
		requestLearn(room.id, room.conversationId, "now");
		return learnNowState(room.id, room.conversationId) === "nothing-left";
	}, "the room learned its chat", 60_000);
	rooms.gateway.answerLearns = false;
}

try {
	await rooms.open();
	const room = await rooms.room("Delete Room");
	await say(room, "Keep PC1001 beside it", "i_one_before");
	await say(room, "Please read PC2001.png", "i_one_step");
	await say(room, "A draft with PC2002", "i_one_draft");
	await say(room, "The final with PC2003", "i_one_final", { edit: { replaces: "i_one_draft", text: "A draft with PC2002" } });
	await say(room, "Keep PC1002 too", "i_one_after");

	await row("the one-chat switch off: the status says so, and a delete is refused", async () => {
		const file = path.join(rooms.roomDir(room.id), "runtime", "one-chat.json");
		const written = fs.readFileSync(file, "utf-8");
		fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, on: false }));
		const refused = await remove(room, { item: "i_one_step" });
		const off = await rooms.json(`/api/persistent-agents/${room.id}/status`);
		fs.writeFileSync(file, written);
		const on = await rooms.json(`/api/persistent-agents/${room.id}/status`);
		assert(refused.status === 409 && refused.body?.code === "delete_messages_off", `refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
		assert(off.body?.oneChat === false && on.body?.oneChat === true, `the status says when it is offered, got ${off.body?.oneChat} and ${on.body?.oneChat}`);
	});

	await row("while an answer runs: refused, and the answer runs on", async () => {
		const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
		room.send({ type: "prompt", text: `Please ${HOLD}`, id: "i_one_held", shown: { text: `Please ${HOLD}`, files: [] } });
		await waitUntil(() => heldBack.length > 0, "the answer is held");
		const refused = await remove(room, { item: "i_one_step" });
		assert(refused.status === 409 && refused.body?.code === "answer_running", `refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
		assert(!room.framesFrom(from.frames).some((frame) => frame.event?.type === "agent_end"), "the answer was not stopped");
		letAnswersGo();
		await room.ended(from, "the held answer");
		expectCodes(["PC2001"], []);
	});

	await row("a new message's entry carries its screen item, right after it", () => {
		const entries = entriesOf(room);
		const mark = entries.find((entry) => entry.customType === "screen-item" && entry.data?.item === "i_one_after");
		const entry = entries.find((each) => each.id === mark?.data.for);
		assert(entry?.message?.role === "user" && JSON.stringify(entry.message.content).includes("PC1002") && mark.parentId === entry.id, `the mark names her message, got ${JSON.stringify(mark)}`);
	});

	const stale: any[] = recordOf(room).items;
	await row("one message: it goes with its answer, its step and its earlier version, and what is beside it stays", async () => {
		expectCodes(["PC1001", "PC1002", "PC2001", "PC2002", "PC2003"], []);
		const step = await gone(room, { item: "i_one_step" });
		assert(step.includes("i_one_step") && step.length > 2 && !step.includes("i_one_draft"), `the message, its step and its answer, got ${JSON.stringify(step)}`);
		expectCodes(["PC1001", "PC1002", "PC2003"], ["PC2001"]);
		await gone(room, { item: "i_one_final" });
		expectCodes(["PC1001", "PC1002"], ["PC2001", "PC2002", "PC2003"]);
		const again = await gone(room, { item: "i_one_final" });
		assert(again.includes("i_one_final") && again.includes("i_one_step"), "sent again after a lost answer, it answers as done");
	});

	await row("the next message sends the model what stayed, and neither an empty message nor a deleted one", async () => {
		const sent = await sentNext(room, "i_one_next");
		assert(sent.some((message) => message.text.includes("PC1001")) && sent.some((message) => message.text.includes("PC1002")), `what stayed is sent, got ${JSON.stringify(sent.map((message) => message.text.slice(0, 40)))}`);
		assert(sent.filter((message) => message.role === "user").every((message) => message.text.trim()), "no empty message is sent");
		assert(!JSON.stringify(sent).includes("PC2"), "nothing deleted is sent");
	});

	await row("a window's old copy, saved after a delete, brings nothing back", async () => {
		const saved = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`, "PUT", { state: "active", origin: "launcher", items: stale });
		assert(saved.status === 200, `the old copy saves, got ${saved.status}`);
		expectCodes(["PC1001", "PC1002"], ["PC2001", "PC2002", "PC2003"]);
	});

	await row("a list of deleted items that can't be read or is torn refuses a window's old copy, and nothing comes back", async () => {
		const list = path.join(rooms.roomDir(room.id), "runtime", "turn-pieces", `${room.conversationId}.deleted.json`);
		const was = fs.readFileSync(list, "utf-8");
		// A folder in the list's place can't be read on any system; chmod only where permissions hold.
		const spoils = [() => fs.writeFileSync(list, was.slice(0, 7)), () => fs.writeFileSync(list, JSON.stringify({ ...JSON.parse(was), value: [null] })), () => { fs.rmSync(list); fs.mkdirSync(list); }];
		if (permissionsBite) spoils.push(() => fs.chmodSync(list, 0o000)); // portability-ok: skipped on Windows and for root, above
		for (const spoil of spoils) {
			spoil();
			try {
				const saved = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`, "PUT", { state: "active", origin: "launcher", items: stale });
				assert(saved.status >= 400, `the old copy is refused, got ${saved.status}`);
			} finally {
				fs.rmSync(list, { recursive: true, force: true });
				fs.writeFileSync(list, was);
			}
			expectCodes(["PC1001", "PC1002"], ["PC2001", "PC2002", "PC2003"]);
		}
	});

	await row("a delete while the list of deleted items can't be read is refused before it changes anything", async () => {
		const list = path.join(rooms.roomDir(room.id), "runtime", "turn-pieces", `${room.conversationId}.deleted.json`);
		const was = fs.readFileSync(list, "utf-8");
		const entries = JSON.stringify(entriesOf(room));
		fs.writeFileSync(list, was.slice(0, 7));
		try {
			const refused = await remove(room, { item: "i_one_before" });
			assert(refused.status >= 400, `refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
		} finally {
			fs.writeFileSync(list, was);
		}
		assert(JSON.stringify(entriesOf(room)) === entries, `the session file is as it was, got ${JSON.stringify(entriesOf(room)).slice(entries.length - 200)}`);
		expectCodes(["PC1001", "PC1002"], ["PC2001", "PC2002", "PC2003"]);
	});

	await row("the last message deleted: the one before stays on the screen's live part", async () => {
		await gone(room, { item: "i_one_next" });
		assert(shownOf(room).includes("i_one_held") && !shownOf(room).includes("i_one_next"), `her newest message left stays live, got ${JSON.stringify(shownOf(room))}`);
	});

	// Another room's answer joins this chat after a message, as an @ question's does when it ends.
	const joinRoom = await rooms.room("Delete Join Room");
	const joined = consultJoinOf({ consultId: "c_join_deleted", targetRoomId: "other-room", displayName: "Other Room", exchanges: [{ question: "Is it a good salary?", answer: "PC1191: yes, it is good.", l1bFingerprint: null, generatedAt: null, asOfCheckpointAt: null, requestedAt: null }], now: new Date() });
	await row("a room's answer that joined after a message, still waiting for the next one: the message goes, the answer's card stays, and her next message still brings the answer to the model", async () => {
		await say(joinRoom, "My salary is PC2101", "i_join_message");
		assert(joinConsultAnswer(joinRoom.id, joinRoom.conversationId, joined).joined, "the answer joins the chat");
		expectCodes(["PC2101", "PC1191"], []);
		const taken = await gone(joinRoom, { item: "i_join_message" });
		assert(taken.includes("i_join_message") && !taken.includes(joined.item.id), `the message goes and the answer's card stays, got ${JSON.stringify(taken)}`);
		assert(shownOf(joinRoom).includes(joined.item.id), `the card stays on the screen, got ${JSON.stringify(shownOf(joinRoom))}`);
		expectCodes(["PC1191"], ["PC2101"]);
		const sent = await sentNext(joinRoom, "i_join_next");
		assert(JSON.stringify(sent).includes("PC1191") && !JSON.stringify(sent).includes("PC2101"), `the answer is sent and her message is not, got ${JSON.stringify(sent.map((message) => message.text.slice(0, 60)))}`);
	});

	const carrying = await rooms.room("Delete Carried Join Room");
	const carried = consultJoinOf({ consultId: "c_join_carried", targetRoomId: "other-room", displayName: "Other Room", exchanges: [{ question: "Is it a good salary?", answer: "PC1112: yes, it is good.", l1bFingerprint: null, generatedAt: null, asOfCheckpointAt: null, requestedAt: null }], now: new Date() });
	await row("a room's answer that joined after a message, already carried to the model by her next message: the message goes, and the answer stays, in its card and in the message that carried it", async () => {
		await say(carrying, "My salary is PC2111", "i_carry_message");
		assert(joinConsultAnswer(carrying.id, carrying.conversationId, carried).joined, "the answer joins the chat");
		await say(carrying, "Thanks, noted PC1111", "i_carry_next");
		assert(entriesOf(carrying).some((entry) => entry.message?.role === "user" && JSON.stringify(entry).includes("PC1111") && JSON.stringify(entry).includes("PC1112")), "her next message carried the answer to the model (the row's setup)");
		const taken = await gone(carrying, { item: "i_carry_message" });
		assert(taken.includes("i_carry_message") && !taken.includes(carried.item.id) && !taken.includes("i_carry_next"), `the message goes, the answer's card and her next message stay, got ${JSON.stringify(taken)}`);
		expectCodes(["PC1111", "PC1112"], ["PC2111"]);
		const sent = await sentNext(carrying, "i_carry_after");
		assert(JSON.stringify(sent).includes("PC1112") && JSON.stringify(sent).includes("PC1111") && !JSON.stringify(sent).includes("PC2111"), `the model is sent her next message with the answer it carried, got ${JSON.stringify(sent.map((message) => message.text.slice(0, 80)))}`);
	});

	await row("another room's answer that joined the chat, and the message of hers that carried it to the model: each is refused with one sentence, and nothing changes", async () => {
		const before = JSON.stringify([recordOf(carrying), entriesOf(carrying)]);
		for (const item of [carried.item.id, "i_carry_next"]) {
			const refused = await post(carrying, { item });
			assert(refused.status === 409 && refused.body?.code === "delete_not_typed" && refused.body?.error === DELETE_NOT_TYPED, `${item} is refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
			const asked = await post(carrying, { item, preview: true });
			assert(asked.status === 409 && asked.body?.code === "delete_not_typed", `${item}'s question is refused too, got ${asked.status} ${JSON.stringify(asked.body)}`);
		}
		assert(JSON.stringify([recordOf(carrying), entriesOf(carrying)]) === before, "nothing changed");
	});

	// An @ question asked before the delete read the chat then; its answer, still coming, would repeat the deleted words.
	const asking = await rooms.room("Delete Asking Room");
	const besideAsking = await rooms.room("Delete Beside Asking Room");
	const askedRoom = await rooms.room("Delete Asked Room");
	/** Asks the room as the page does once the person has named it, again while the last answer winds down; its id. */
	const ask = async (room: SizeLimitRoom, id: string, question: string): Promise<string> => {
		for (let attempt = 0; attempt < 100; attempt++) {
			const consultId = `${id}_${attempt}`;
			const from = room.framesFrom(0).length;
			room.send({ type: "consult", consultId, targetRoomId: askedRoom.id, question, card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] } });
			await waitUntil(() => room.framesFrom(from).some((frame) => (frame.type === "consult_started" || frame.type === "consult_error") && frame.consultId === consultId), `${consultId} starts`);
			const error = room.framesFrom(from).find((frame) => frame.type === "consult_error" && frame.consultId === consultId);
			if (!error) return consultId;
			assert(/answering right now/.test(String(error.message)), `${consultId} only waits for the answer to end, got ${error.message}`);
			await new Promise((resolve) => setTimeout(resolve, 150));
		}
		throw new Error(`${id}: the room never became free to ask`);
	};
	const endOf = (room: SizeLimitRoom, consultId: string) => room.framesFrom(0).find((frame) => (frame.type === "consult_joined" || frame.type === "consult_error") && frame.consultId === consultId);
	await row("an @ question still answering when its message is deleted: it stops, and nothing of it joins the chat or reaches a model; another room's goes on", async () => {
		await say(asking, "My salary is PC3101", "i_asking_message");
		await say(besideAsking, "My salary is PC3201", "i_beside_message");
		// The asked room's answer repeats the salary its chat was sent, as a real answer may.
		rooms.gateway.summaryRepeats = /PC3[12]01/g;
		try {
			const running = await ask(asking, "c_asking", `Is that a good salary? ${CONSULT_HOLD}`);
			const beside = await ask(besideAsking, "c_beside", `Is that a good salary? ${CONSULT_HOLD}`);
			await waitUntil(() => heldBack.length === 2, "both answers are held on their way");
			const sentBefore = rooms.gateway.sent.length;
			const taken = await gone(asking, { item: "i_asking_message" });
			assert(taken.includes("i_asking_message"), `the message goes, got ${JSON.stringify(taken)}`);
			letAnswersGo();
			await waitUntil(() => !!endOf(asking, running) && !!endOf(besideAsking, beside), "both questions end");
			assert(endOf(asking, running)!.type === "consult_error", `the question asked before the delete stops, got ${JSON.stringify(endOf(asking, running))}`);
			assert(endOf(besideAsking, beside)!.type === "consult_joined" && JSON.stringify(recordOf(besideAsking).items).includes("PC3201"), "another room's question joins its own chat");
			assert(!recordOf(asking).items.some((item: any) => item?.kind === "consult") && (recordOf(asking).pendingHandoffs ?? []).length === 0, `nothing of the answer joins the chat, got ${JSON.stringify(recordOf(asking).items)}`);
			expectCodes(["PC3201"], ["PC3101"]);
			const sent = await sentNext(asking, "i_asking_next");
			assert(!JSON.stringify(sent).includes("PC3101"), `nothing of the answer is sent, got ${JSON.stringify(sent.map((message) => message.text.slice(0, 60)))}`);
			assert(!rooms.gateway.sent.slice(sentBefore).some((request) => JSON.stringify(request).includes("PC3101")), "no model is sent the deleted words after the delete");
			expectCodes([], ["PC3101"]);
		} finally {
			rooms.gateway.summaryRepeats = undefined;
		}
	});

	// A delete that closed the live part and then failed, finished by the next one: the open window still holds the old part.
	const untold = await rooms.room("Delete Untold Close Room");
	await row("a delete while a held list can't be read: the message goes, she is told a copy is left, the room takes messages, and the copy goes on the next try; an @ question from the open window reads none of the words", async () => {
		await say(untold, "My salary is PC3301", "i_untold_message");
		await say(untold, "Something else", "i_untold_next");
		const heldList = path.join(rooms.roomDir(untold.id), "runtime", "held-messages", `${untold.conversationId}.json`);
		const heldWhole = JSON.stringify({ schemaVersion: 1, messages: [{ id: "held_untold", text: "Held beside", from: "i_untold_other" }] });
		fs.mkdirSync(path.dirname(heldList), { recursive: true });
		fs.writeFileSync(heldList, heldWhole.slice(0, -1));
		const owing = await post(untold, { item: "i_untold_message" });
		assert(owing.status === 200 && owing.body?.copyLeft === true && !shownOf(untold).includes("i_untold_message"), `the message goes and she is told a copy is left, got ${owing.status} ${JSON.stringify(owing.body)}`);
		const meanwhile = await sentNext(untold, "i_untold_meanwhile");
		assert(!JSON.stringify(meanwhile).includes("PC3301"), `the room takes a message meanwhile, and its model is sent none of the words, got ${JSON.stringify(meanwhile)}`);
		fs.writeFileSync(heldList, heldWhole);
		await gone(untold, { item: "i_untold_message" });
		expectCodes([], ["PC3301"]);
		// The asked room's answer repeats whatever salary its chat was sent.
		rooms.gateway.summaryRepeats = /PC3301/g;
		try {
			const sentBefore = rooms.gateway.sent.length;
			const question = await ask(untold, "c_untold", "What was my salary?");
			await waitUntil(() => !!endOf(untold, question), "the question ends");
			assert(!rooms.gateway.sent.slice(sentBefore).some((request) => JSON.stringify(request).includes("PC3301")), "the asked room is sent none of the deleted words");
			assert(!JSON.stringify(endOf(untold, question)).includes("PC3301"), `its answer holds none of them, got ${JSON.stringify(endOf(untold, question))}`);
			expectCodes([], ["PC3301"]);
		} finally {
			rooms.gateway.summaryRepeats = undefined;
		}
	});

	await row("a delete an earlier run left owing the open chat, settled while a note's Forget can't finish either: once only a copy is left, the room takes messages", async () => {
		const both = await rooms.room("Delete Two Waits Room");
		await say(both, "My badge is PC3351", "i_tw_gone");
		await say(both, "Something else", "i_tw_next");
		const heldList = path.join(rooms.roomDir(both.id), "runtime", "held-messages", `${both.conversationId}.json`);
		fs.mkdirSync(path.dirname(heldList), { recursive: true });
		fs.writeFileSync(heldList, "{");
		const framesBefore = both.framesFrom(0).length;
		const owing = await post(both, { item: "i_tw_gone" });
		assert(owing.status === 200 && owing.body?.copyLeft === true, `the message goes and a copy is left, got ${owing.status} ${JSON.stringify(owing.body)}`);
		// The delete closed the open part, so the open window binds again on the chat's new file, and that bind settles the
		// room (room-socket.ts). The window answers a frame only once its bind is done: the files below are written after it.
		await waitUntil(() => both.framesFrom(framesBefore).some((frame) => frame.type === "segment_closed"), "the open window hears its part closed");
		const asked = both.framesFrom(0).length;
		both.send({ type: "steer_withdraw", id: "i_tw_probe" });
		await waitUntil(() => both.framesFrom(asked).some((frame) => frame.type === "steer_withdraw_refused" && frame.id === "i_tw_probe"), "the open window has bound again");
		// As a run cut before the open chat's file could be rewritten would have left the delete; the Forget's scope holds no note.
		const deleting = commitIntentPath(rooms.roomDir(both.id), "forget-messages");
		const forgetting = commitIntentPath(rooms.roomDir(both.id), "forget-note");
		// Each written whole, as the server writes one: a settle reading a half-written file drops it.
		const writeWhole = (file: string, value: object) => {
			fs.writeFileSync(`${file}.row`, JSON.stringify(value));
			fs.renameSync(`${file}.row`, file);
		};
		const kept = JSON.parse(fs.readFileSync(deleting, "utf-8"));
		// The Forget first: a settle that finds the delete owing the open chat finds the Forget waiting.
		writeWhole(forgetting, { version: 1, ids: ["m-none"], writeId: "w", eventRecordRelPath: "x", scope: { notes: [null] } });
		writeWhole(deleting, { ...kept, owed: { ...kept.owed, live: true } });
		await rooms.json(`/api/persistent-agents/${both.id}/status`);
		assert(fs.existsSync(forgetting), "the Forget still waits (the row's setup)");
		const owed = JSON.parse(fs.readFileSync(deleting, "utf-8")).owed;
		assert(owed?.live === false && owed.copies === true, `the delete owes only its copy now, got ${JSON.stringify(owed)}`);
		const next = await sentNext(both, "i_tw_after");
		assert(!JSON.stringify(next).includes("PC3351"), "the room takes a message, and its model is sent none of the words");
		fs.rmSync(forgetting);
		fs.writeFileSync(heldList, JSON.stringify({ schemaVersion: 1, messages: [] }));
		await gone(both, { item: "i_tw_gone" });
		expectCodes([], ["PC3351"]);
	});

	// A delete that failed before its close, finished by the next message's own start: the open window still holds the old part.
	// The folder of the chat's files takes no new file, so the open conversation's can't be rewritten or closed.
	const unclosed = await rooms.room("Delete Unclosed Room");
	await row("a delete that failed before its close and finished as the next message starts: that message's model is sent none of the words, and it lands in the chat's current file", async () => {
		await say(unclosed, "My salary is PC3401", "i_unclosed_message");
		await say(unclosed, "Something else", "i_unclosed_next");
		if (!permissionsBite) return;
		const pieces = path.join(rooms.roomDir(unclosed.id), "runtime", "pi-sessions");
		fs.chmodSync(pieces, 0o500); // portability-ok: skipped on Windows and for root, above
		let failed: Json;
		try {
			failed = await post(unclosed, { item: "i_unclosed_message" });
		} finally {
			fs.chmodSync(pieces, 0o700); // portability-ok: skipped on Windows and for root, above
		}
		assert(failed.status === 500 && failed.body?.code === "delete_not_finished", `not done while the chat's file can't be rewritten, got ${failed.status} ${JSON.stringify(failed.body)}`);
		const sent = await sentNext(unclosed, "i_unclosed_after");
		assert(!JSON.stringify(sent).includes("PC3401"), `the next message's model is sent none of the deleted words, got ${JSON.stringify(sent)}`);
		assert(entriesOf(unclosed).some((entry) => JSON.stringify(entry).includes("And now something new")), "the next message lands in the file the conversation names");
		expectCodes([], ["PC3401"]);
	});

	// A delete that failed before its close and still can't finish: the open window's session still holds the words.
	const waiting = await rooms.room("Delete Waiting Room");
	await row("a delete that failed before its close and still can't finish: a message, an edit and an @ question from the open window are refused, and no model is sent the words; once it can, the next message goes without them", async () => {
		await say(waiting, "My salary is PC3501", "i_waiting_message");
		await say(waiting, "Something else", "i_waiting_next");
		if (!permissionsBite) return;
		// The folder of the chat's files takes no new file, so the open conversation's can't be rewritten or closed.
		const pieces = path.join(rooms.roomDir(waiting.id), "runtime", "pi-sessions");
		// The asked room's answer repeats whatever salary its chat was sent.
		rooms.gateway.summaryRepeats = /PC3501/g;
		const sentBefore = rooms.gateway.sent.length;
		/** The window's refusal of a message, or the end of the answer it started. */
		const outcome = async (from: number, id: string, refused: (frame: any) => boolean) => {
			await waitUntil(() => waiting.framesFrom(from).some((frame) => refused(frame) || frame.event?.type === "agent_end"), `${id} is answered or refused`);
			await waiting.settled(`${id} settles`);
			return waiting.framesFrom(from).find(refused);
		};
		fs.chmodSync(pieces, 0o500); // portability-ok: skipped on Windows and for root, above
		try {
			const failed = await post(waiting, { item: "i_waiting_message" });
			assert(failed.status === 500 && failed.body?.code === "delete_not_finished", `not done while the chat's file can't be rewritten, got ${failed.status} ${JSON.stringify(failed.body)}`);
			let from = waiting.framesFrom(0).length;
			waiting.send({ type: "prompt", text: "And now something new", id: "i_waiting_after", shown: { text: "And now something new", files: [] } });
			const message = await outcome(from, "the message", (frame) => frame.type === "error" && frame.id === "i_waiting_after");
			assert(message?.code === "room_files_unreadable" && message.message === DELETE_MESSAGES_WAITS_SENTENCE, `the message is refused and put back, got ${JSON.stringify(message)}`);
			from = waiting.framesFrom(0).length;
			waiting.send({ type: "prompt", text: "Something else again", id: "i_waiting_edit", shown: { text: "Something else again", files: [] }, edit: { replaces: "i_waiting_next", text: "Something else" } });
			const edit = await outcome(from, "the edit", (frame) => frame.type === "edit_refused" && frame.replaces === "i_waiting_next");
			assert(!!edit, "the edit is refused");
			waiting.send({ type: "consult", consultId: "c_waiting", targetRoomId: askedRoom.id, question: "What was my salary?", card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] } });
			await waitUntil(() => !!endOf(waiting, "c_waiting"), "the @ question ends");
			const question = endOf(waiting, "c_waiting")!;
			assert(question.type === "consult_error" && question.message === DELETE_MESSAGES_WAITS_SENTENCE, `the @ question is refused, got ${JSON.stringify(question)}`);
			assert(!rooms.gateway.sent.slice(sentBefore).some((request) => JSON.stringify(request).includes("PC3501")), "no model is sent the deleted words while the delete waits");
		} finally {
			fs.chmodSync(pieces, 0o700); // portability-ok: skipped on Windows and for root, above
			rooms.gateway.summaryRepeats = undefined;
		}
		const sent = await sentNext(waiting, "i_waiting_later");
		assert(!JSON.stringify(sent).includes("PC3501"), `the next message's model is sent none of the deleted words, got ${JSON.stringify(sent)}`);
		assert(!recordOf(waiting).items.some((item: any) => item?.kind === "consult"), "no answer joined the chat");
		expectCodes([], ["PC3501"]);
	});

	/** The file a delete that still owes work leaves in the room. */
	const owedIntent = (room: SizeLimitRoom) => commitIntentPath(rooms.roomDir(room.id), "forget-messages");

	// The list of deleted items can't be saved: the delete did not happen.
	const unsaved = await rooms.room("Delete Unsaved List Room");
	await say(unsaved, "Not deleted PC4701", "i_us_message");
	await row("a delete while the list of deleted items can't be saved: refused, nothing changes, and the room takes messages", async () => {
		if (!permissionsBite) return;
		const pieces = path.join(rooms.roomDir(unsaved.id), "runtime", "turn-pieces");
		fs.mkdirSync(pieces, { recursive: true });
		fs.chmodSync(pieces, 0o500); // portability-ok: skipped on Windows and for root, above
		let refused: Json;
		try {
			refused = await post(unsaved, { item: "i_us_message" });
		} finally {
			fs.chmodSync(pieces, 0o700); // portability-ok: skipped on Windows and for root, above
		}
		assert(refused.status >= 400 && refused.body?.code === "delete_failed", `refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
		assert(!fs.existsSync(owedIntent(unsaved)) && shownOf(unsaved).includes("i_us_message"), "nothing is owed, and the message stays");
		const sent = await sentNext(unsaved, "i_us_after");
		assert(JSON.stringify(sent).includes("PC4701"), `the room takes the next message, with the chat as it was, got ${JSON.stringify(sent)}`);
	});

	// A learn in flight whose journal can't be read when the delete runs.
	const journalRoom = await rooms.room("Delete Journal Room");
	await say(journalRoom, "FACT the dock is PC4601. Thanks", "i_jr_gone");
	await say(journalRoom, "FACT the yard is PC3901. Thanks", "i_jr_kept");
	await say(journalRoom, "Also PC4611 here", "i_jr_later");
	await say(journalRoom, "And PC4612 there", "i_jr_stuck");
	const journal = path.join(rooms.roomDir(journalRoom.id), "runtime", "learn", `${journalRoom.conversationId}.json`);
	await row("a delete while a learn's journal can't be read: the journal goes with it and nothing is owed, so the room takes messages, a later delete goes, the room learns again, and nothing of that learn ever lands", async () => {
		if (!permissionsBite) return;
		rooms.gateway.answerLearns = true;
		rooms.gateway.holdLearns = true;
		requestLearn(journalRoom.id, journalRoom.conversationId, "now");
		await waitUntil(() => rooms.gateway.heldLearns.length > 0, "the learn reads the chat");
		assert(fs.existsSync(journal), "the learn keeps its journal (the row's setup)");
		fs.chmodSync(journal, 0o000); // portability-ok: skipped on Windows and for root, above
		try {
			const done = await post(journalRoom, { item: "i_jr_gone" });
			assert(done.status === 200 && done.body?.removedFrom && done.body?.copyLeft === undefined && !shownOf(journalRoom).includes("i_jr_gone"), `the message goes, with no copy left, got ${done.status} ${JSON.stringify(done.body)}`);
			assert(!fs.existsSync(journal) && !fs.existsSync(owedIntent(journalRoom)), "the journal went, and nothing is owed");
		} finally {
			if (fs.existsSync(journal)) fs.chmodSync(journal, 0o600); // portability-ok: skipped on Windows and for root, above
			rooms.gateway.letLearnsGo();
		}
		const meanwhile = await sentNext(journalRoom, "i_jr_meanwhile");
		assert(!JSON.stringify(meanwhile).includes("PC4601"), `the room takes a message, and its model is sent none of the words, got ${JSON.stringify(meanwhile)}`);
		const later = await gone(journalRoom, { item: "i_jr_later" });
		assert(later.includes("i_jr_later"), `a later delete goes, got ${JSON.stringify(later)}`);
		await learn(journalRoom);
		expectCodes(["PC3901", "PC4612"], ["PC4601", "PC4611"]);
		assert(notesOf(journalRoom).some((note) => note.text.includes("PC3901")), "the room learns its chat again");
		assert(!notesOf(journalRoom).some((note) => note.text.includes("PC4601")), "nothing of the deleted message is learned");
	});

	await row("a delete while a learn's journal can be neither read nor removed: the message goes, she is told a copy is left, the room takes messages, and once the journal can go the delete finishes and the room learns again", async () => {
		if (!permissionsBite) return;
		assert(fs.existsSync(journal), "the room's learn left its journal (the row's setup)");
		const folder = path.dirname(journal);
		fs.chmodSync(journal, 0o000); // portability-ok: skipped on Windows and for root, above
		fs.chmodSync(folder, 0o500); // portability-ok: skipped on Windows and for root, above
		try {
			const owing = await post(journalRoom, { item: "i_jr_stuck" });
			assert(owing.status === 200 && owing.body?.copyLeft === true && !shownOf(journalRoom).includes("i_jr_stuck"), `the message goes and she is told a copy is left, got ${owing.status} ${JSON.stringify(owing.body)}`);
			assert(fs.existsSync(owedIntent(journalRoom)), "the journal's step is owed");
			const meanwhile = await sentNext(journalRoom, "i_jr_stuck_meanwhile");
			assert(!JSON.stringify(meanwhile).includes("PC4612"), `the room takes a message meanwhile, and its model is sent none of the words, got ${JSON.stringify(meanwhile)}`);
		} finally {
			fs.chmodSync(folder, 0o700); // portability-ok: skipped on Windows and for root, above
			if (fs.existsSync(journal)) fs.chmodSync(journal, 0o600); // portability-ok: skipped on Windows and for root, above
		}
		await sentNext(journalRoom, "i_jr_stuck_after");
		assert(!fs.existsSync(owedIntent(journalRoom)), "the next settle finishes the delete");
		await learn(journalRoom);
		expectCodes(["PC3901"], ["PC4601", "PC4611", "PC4612"]);
		assert(!notesOf(journalRoom).some((note) => note.text.includes("PC4612")), "nothing of the deleted message is learned");
	});

	// An earlier conversation read in place, whose own file the system won't let go of: macOS's lock on a file (chflags)
	// refuses its rewrite alone.
	const fixedFirst = await rooms.room("Delete Fixed Part Room");
	await say(fixedFirst, "Kept in the earlier chat PC4801", "i_fp_kept");
	await say(fixedFirst, "Gone from the earlier chat PC4802", "i_fp_gone");
	fixedFirst.close();
	const fixedPart = new SizeLimitRoom(rooms, fixedFirst.id, "conv_fixed_second");
	assert((await rooms.json(`/api/persistent-agents/${fixedPart.id}/threads/${fixedPart.conversationId}`, "PUT", { state: "active", origin: "launcher", model: recordOf(fixedFirst).model, items: [] })).status === 200, "a second conversation opens");
	assert(await withRoomSaveLock(fixedPart.id, () => adoptConversationLocked(fixedPart.id, fixedPart.conversationId, fixedFirst.conversationId)), "the earlier one becomes a part of it");
	await fixedPart.connect();
	await say(fixedPart, "Live PC4803", "i_fp_live");
	await row("a message in an earlier part whose file the system won't let go of: it leaves the screen, she is told a copy is left, the room takes messages, recall leaves that part out, and once the file can change the part is rewritten and recall reads it again", async () => {
		if (process.platform !== "darwin" || !permissionsBite) {
			console.log("SKIPPED: an earlier part's locked file (chflags is macOS's)");
			return;
		}
		const partFile = path.join(rooms.roomDir(fixedFirst.id), recordOf(fixedFirst).runtime.sessionFileRelPath);
		assert(found(fixedPart, "PC4801") && found(fixedPart, "PC4802"), "recall reads the part before the delete (the row's setup)");
		execFileSync("chflags", ["uchg", partFile]);
		try {
			const owing = await post(fixedPart, { item: "i_fp_gone", holder: fixedFirst.conversationId });
			assert(owing.status === 200 && owing.body?.copyLeft === true, `the message goes and she is told a copy is left, got ${owing.status} ${JSON.stringify(owing.body)}`);
			const earlier = await earlierShown(fixedPart);
			assert(!earlier.includes("i_fp_gone") && earlier.includes("i_fp_kept"), `the earlier messages leave it out, got ${JSON.stringify(earlier)}`);
			assert(!found(fixedPart, "PC4802") && !found(fixedPart, "PC4801"), "recall leaves that whole part out meanwhile");
			const meanwhile = await sentNext(fixedPart, "i_fp_meanwhile");
			assert(!JSON.stringify(meanwhile).includes("PC4802"), `the room takes a message meanwhile, and its model is sent none of the words, got ${JSON.stringify(meanwhile)}`);
		} finally {
			execFileSync("chflags", ["nouchg", partFile]);
		}
		assert(found(fixedPart, "PC4801") && !found(fixedPart, "PC4802"), "once the file can change, the part is rewritten and recall reads it again");
		assert(!fs.existsSync(owedIntent(fixedPart)), "nothing is owed any more");
		expectCodes(["PC4801", "PC4803"], ["PC4802"]);
	});

	// An earlier conversation read in place, whose own record the system won't let go of: the delete owes its rewrite,
	// and the conversation's answer leaves what went out meanwhile, while it keeps the message beside it.
	const recordFirst = await rooms.room("Delete Fixed Record Room");
	await say(recordFirst, "Kept in the earlier record PC5101", "i_fr_kept");
	await say(recordFirst, "Gone from the earlier record PC5102", "i_fr_gone");
	recordFirst.close();
	const recordPart = new SizeLimitRoom(rooms, recordFirst.id, "conv_fixed_record_second");
	assert((await rooms.json(`/api/persistent-agents/${recordPart.id}/threads/${recordPart.conversationId}`, "PUT", { state: "active", origin: "launcher", model: recordOf(recordFirst).model, items: [] })).status === 200, "a second conversation opens");
	assert(await withRoomSaveLock(recordPart.id, () => adoptConversationLocked(recordPart.id, recordPart.conversationId, recordFirst.conversationId)), "the earlier one becomes a part of it");
	await recordPart.connect();
	await say(recordPart, "Live PC5103", "i_fr_live");
	await row("a message in an earlier part whose record the system won't let go of: it goes, she is told a copy is left, and that conversation's answer holds none of its words but keeps the message beside it; once the record can change it is rewritten", async () => {
		if (process.platform !== "darwin" || !permissionsBite) {
			console.log("SKIPPED: an earlier part's locked record (chflags is macOS's)");
			return;
		}
		const recordFile = path.join(rooms.roomDir(recordFirst.id), "runtime", "threads", `${recordFirst.conversationId}.json`);
		assert(fs.readFileSync(recordFile, "utf-8").includes("PC5102"), "the earlier conversation's record holds the message (the row's setup)");
		const answered = async () => rooms.json(`/api/persistent-agents/${recordFirst.id}/threads/${recordFirst.conversationId}`, "GET");
		execFileSync("chflags", ["uchg", recordFile]);
		try {
			const owing = await post(recordPart, { item: "i_fr_gone", holder: recordFirst.conversationId });
			assert(owing.status === 200 && owing.body?.copyLeft === true, `the message goes and she is told a copy is left, got ${owing.status} ${JSON.stringify(owing.body)}`);
			assert(fs.readFileSync(recordFile, "utf-8").includes("PC5102"), "the record still holds the words while it can't change (the row's case)");
			const meanwhile = await answered();
			assert(meanwhile.status === 200 && !JSON.stringify(meanwhile.body).includes("PC5102"), `the conversation's answer holds none of the deleted words, got ${meanwhile.status} ${JSON.stringify(meanwhile.body).slice(0, 600)}`);
			const ids = ((meanwhile.body?.thread?.items ?? []) as { id?: string }[]).map((item) => item.id);
			assert(ids.includes("i_fr_kept") && !ids.includes("i_fr_gone") && JSON.stringify(meanwhile.body).includes("PC5101"), `the message beside it stays in the answer, got ${JSON.stringify(ids)}`);
		} finally {
			execFileSync("chflags", ["nouchg", recordFile]);
		}
		await sentNext(recordPart, "i_fr_after");
		assert(!fs.existsSync(owedIntent(recordPart)), "the next settle finishes the delete");
		assert(!fs.readFileSync(recordFile, "utf-8").includes("PC5102"), "once the record can change, it is rewritten without the message");
		expectCodes(["PC5101", "PC5103"], ["PC5102"]);
	});

	/**
	 * A delete that can't let go of a copy yet: the message goes and she is told a copy is left, the room takes messages
	 * meanwhile, and the settle before the next message finishes it once the spoil is mended.
	 */
	async function owedWay(title: string, name: string, slug: string, codes: { kept: string; gone: string }, spoil: (room: SizeLimitRoom) => Promise<() => void>): Promise<void> {
		const room = await rooms.room(name);
		await say(room, `Kept ${codes.kept}`, `${slug}_kept`);
		await say(room, `Gone ${codes.gone}`, `${slug}_gone`);
		await row(title, async () => {
			if (!permissionsBite) return;
			const mend = await spoil(room);
			try {
				const owing = await post(room, { item: `${slug}_gone` });
				assert(owing.status === 200 && owing.body?.copyLeft === true && !shownOf(room).includes(`${slug}_gone`), `the message goes and she is told a copy is left, got ${owing.status} ${JSON.stringify(owing.body)}`);
				assert(fs.existsSync(owedIntent(room)), "the delete still owes the copy");
				const meanwhile = await sentNext(room, `${slug}_meanwhile`);
				assert(!JSON.stringify(meanwhile).includes(codes.gone), `the room takes a message meanwhile, and its model is sent none of the words, got ${JSON.stringify(meanwhile)}`);
			} finally {
				mend();
			}
			await sentNext(room, `${slug}_after`);
			assert(!fs.existsSync(owedIntent(room)), "the settle before the next message finishes the delete");
			expectCodes([codes.kept], [codes.gone]);
		});
	}
	await owedWay("a delete while the changes waiting for her pick are torn, a learn in flight: the message goes, she is told a copy is left, and the room takes messages", "Delete Torn Waiting Room", "i_tw2", { kept: "PC3902", gone: "PC4602" }, async (room) => {
		rooms.gateway.answerLearns = true;
		rooms.gateway.holdLearns = true;
		requestLearn(room.id, room.conversationId, "now");
		await waitUntil(() => rooms.gateway.heldLearns.length > 0, "the learn reads the chat");
		const file = path.join(rooms.roomDir(room.id), "runtime", "memory-held.json");
		const before = fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : null;
		fs.writeFileSync(file, "{");
		return () => {
			if (before === null) fs.rmSync(file, { force: true });
			else fs.writeFileSync(file, before);
			rooms.gateway.letLearnsGo();
		};
	});
	await owedWay("a delete while the held messages' folder can't be listed: the message goes, she is told a copy is left, and the room takes messages", "Delete Unlisted Held Room", "i_uh", { kept: "PC3903", gone: "PC4603" }, async (room) => {
		const dir = path.join(rooms.roomDir(room.id), "runtime", "held-messages");
		fs.mkdirSync(dir, { recursive: true });
		fs.chmodSync(dir, 0o300); // portability-ok: skipped on Windows and for root, above
		return () => fs.chmodSync(dir, 0o700); // portability-ok: skipped on Windows and for root, above
	});
	await owedWay("a delete while the system won't let go of the conversation's stream trace: the message goes, she is told a copy is left, and the room takes messages", "Delete Fixed Trace Room", "i_ft", { kept: "PC3904", gone: "PC4604" }, async (room) => {
		const dir = path.join(path.dirname(path.dirname(rooms.roomDir(room.id))), "stream-traces", room.id);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, `${room.conversationId}.jsonl`), `{"text":"Traced PC4604"}\n`);
		fs.chmodSync(dir, 0o500); // portability-ok: skipped on Windows and for root, above
		return () => fs.chmodSync(dir, 0o700); // portability-ok: skipped on Windows and for root, above
	});

	/** What an answer written in process used, as the runtime records it. */
	const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

	// A message the model refused, handed back to the box, and sent again: the refusal's words name PC2722.
	const resent = await rooms.room("Delete Resent Room");
	await say(resent, "Keep PC1801 beside it", "i_rs_before");
	const refusal = rooms.gateway.refusal;
	rooms.gateway.refusal = { status: 400, body: { error: { message: "The request was refused (PC2722)." } } };
	rooms.gateway.refuseChats = 1;
	try {
		await say(resent, "Sent twice PC2721", "i_rs_failed");
	} finally {
		rooms.gateway.refuseChats = 0;
		rooms.gateway.refusal = refusal;
	}
	await waitUntil(() => entriesOf(resent).some((entry) => entry.customType === "failed-prompt-handed"), "the message is handed back");
	// The page takes the handed-back message off the screen and shows it below, not sent; Try again sends its held copy on.
	const resentRecord = recordOf(resent);
	assert((await rooms.json(`/api/persistent-agents/${resent.id}/threads/${resent.conversationId}`, "PUT", { ...resentRecord, items: resentRecord.items.filter((item: any) => !JSON.stringify(item).includes("PC272")) })).status === 200, "the page's copy without the handed-back message is saved");
	const heldCopy = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(resent.id), "runtime", "held-messages", `${resent.conversationId}.json`), "utf-8")).messages.find((message: any) => message.from === "i_rs_failed");
	assert(heldCopy?.text === "Sent twice PC2721", `the message is held, not sent, got ${JSON.stringify(heldCopy)}`);
	await say(resent, "Sent twice PC2721", heldCopy.id);
	await say(resent, "Keep PC1802 too", "i_rs_after");
	await row("a message that failed, was handed back and sent again: its old entry, the step back and the failed try go with it", async () => {
		const entries = JSON.stringify(entriesOf(resent));
		assert(entries.includes("failed-prompt-returned") && entries.includes("PC2722"), "the step back and the failed try are in the session file");
		expectCodes(["PC1801", "PC1802", "PC2721", "PC2722"], []);
		await gone(resent, { item: heldCopy.id });
		expectCodes(["PC1801", "PC1802"], ["PC2721", "PC2722"]);
	});

	/** Sends a message the model refuses with `refused` in its error, as the page does, and waits until it is held: its held copy. */
	const handedBack = async (room: SizeLimitRoom, text: string, id: string, refused: string): Promise<{ id: string }> => {
		const before = rooms.gateway.refusal;
		rooms.gateway.refusal = { status: 400, body: { error: { message: `The request was refused (${refused}).` } } };
		rooms.gateway.refuseChats = 1;
		try {
			await say(room, text, id);
		} finally {
			rooms.gateway.refuseChats = 0;
			rooms.gateway.refusal = before;
		}
		await waitUntil(() => entriesOf(room).some((entry) => entry.customType === "failed-prompt-handed" && JSON.stringify(entriesOf(room)).includes(refused)), "the message is handed back");
		// The page takes the handed-back message off the screen and shows it below, not sent.
		const record = recordOf(room);
		assert((await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`, "PUT", { ...record, items: record.items.filter((item: any) => item.id !== id) })).status === 200, "the page's copy without the handed-back message is saved");
		const copy = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "held-messages", `${room.conversationId}.json`), "utf-8")).messages.find((message: any) => message.from === id);
		assert(copy?.text === text, `the message is held, not sent, got ${JSON.stringify(copy)}`);
		return copy;
	};

	await row("a message handed back, its held copy edited and sent under a new id, then deleted: its first try, the refusal and the step back go with it", async () => {
		const edited = await rooms.room("Delete Edited Held Room");
		await say(edited, "Keep PC1891 beside it", "i_eh_before");
		const held = await handedBack(edited, "First words PC2851", "i_eh_failed", "PC2852");
		await say(edited, "Edited words PC2853", "i_eh_sent", { replacesHeld: held.id });
		await say(edited, "Keep PC1892 too", "i_eh_after");
		expectCodes(["PC1891", "PC1892", "PC2851", "PC2852", "PC2853"], []);
		await gone(edited, { item: "i_eh_sent" });
		expectCodes(["PC1891", "PC1892"], ["PC2851", "PC2852", "PC2853"]);
	});

	await row("a message handed back, then a new one sent in place of its held copy, then deleted: the first try, the refusal and the step back go with it", async () => {
		const instead = await rooms.room("Delete Sent On Room");
		await say(instead, "Keep PC1893 beside it", "i_so_before");
		const held = await handedBack(instead, "First words PC2854", "i_so_failed", "PC2855");
		await say(instead, "Instead PC2856", "i_so_sent", { sendsOn: [held.id] });
		await say(instead, "Keep PC1894 too", "i_so_after");
		await gone(instead, { item: "i_so_sent" });
		expectCodes(["PC1893", "PC1894"], ["PC2854", "PC2855", "PC2856"]);
	});

	await row("a message right after one handed back that still waits, deleted: the waiting one's step back and failed try stay, with its held copy", async () => {
		const beside = await rooms.room("Delete Beside Waiting Room");
		await say(beside, "Keep PC1895 beside it", "i_bw_before");
		const held = await handedBack(beside, "Still waiting PC1896", "i_bw_failed", "PC1897");
		await say(beside, "Next words PC2857", "i_bw_next");
		await gone(beside, { item: "i_bw_next" });
		expectCodes(["PC1895", "PC1896", "PC1897"], ["PC2857"]);
		const still = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(beside.id), "runtime", "held-messages", `${beside.conversationId}.json`), "utf-8")).messages;
		assert(still.some((message: any) => message.id === held.id), "the held copy still waits");
		assert(entriesOf(beside).some((entry) => entry.customType === "failed-prompt-returned"), "its step back stays in the chat's file");
	});

	await row("two messages handed back, then a new one sent in place of both, then deleted: both first tries, both refusals and both step backs go with it", async () => {
		const both = await rooms.room("Delete Sent On Two Room");
		await say(both, "Keep PC1898 beside them", "i_s2_before");
		const first = await handedBack(both, "First held PC2861", "i_s2_first", "PC2862");
		const second = await handedBack(both, "Second held PC2863", "i_s2_second", "PC2864");
		await say(both, "Instead of both PC2865", "i_s2_sent", { sendsOn: [first.id, second.id] });
		await gone(both, { item: "i_s2_sent" });
		expectCodes(["PC1898"], ["PC2861", "PC2862", "PC2863", "PC2864", "PC2865"]);
	});

	// The lead's choice: words she discarded, shown nowhere, are not kept past a delete beside them.
	await row("a message handed back and discarded, then her next message deleted: the discarded words go with it, and every message still shown stays", async () => {
		const discarded = await rooms.room("Delete After Discard Room");
		await say(discarded, "Keep PC1899 beside it", "i_dd_before");
		const held = await handedBack(discarded, "Discarded words PC2866", "i_dd_failed", "PC2867");
		const heldFile = path.join(rooms.roomDir(discarded.id), "runtime", "held-messages", `${discarded.conversationId}.json`);
		discarded.send({ type: "held_drop", id: held.id });
		await waitUntil(() => !fs.existsSync(heldFile) || !fs.readFileSync(heldFile, "utf-8").includes("PC2866"), "the held copy is discarded");
		await say(discarded, "Next words PC2868", "i_dd_next");
		await say(discarded, "Keep PC1900 too", "i_dd_after");
		await gone(discarded, { item: "i_dd_next" });
		expectCodes(["PC1899", "PC1900"], ["PC2866", "PC2867", "PC2868"]);
		const shown = [...shownOf(discarded), ...(await earlierShown(discarded))];
		assert(["i_dd_before", "i_dd_after"].every((id) => shown.includes(id)), `every message still shown stays shown, got ${JSON.stringify(shown)}`);
	});

	// The same, with a close between the failure and the resend: the close carries the step back and the failed try into
	// the next file under the same ids, and the closed file keeps them as they were.
	const resentClosed = await rooms.room("Delete Resent Closed Room");
	await say(resentClosed, "Keep PC1803 beside it", "i_rc_before");
	rooms.gateway.refusal = { status: 400, body: { error: { message: "The request was refused (PC2726)." } } };
	rooms.gateway.refuseChats = 1;
	try {
		await say(resentClosed, "Sent twice PC2725", "i_rc_failed");
	} finally {
		rooms.gateway.refuseChats = 0;
		rooms.gateway.refusal = refusal;
	}
	await waitUntil(() => entriesOf(resentClosed).some((entry) => entry.customType === "failed-prompt-handed"), "the message is handed back");
	const closedRecord = recordOf(resentClosed);
	assert((await rooms.json(`/api/persistent-agents/${resentClosed.id}/threads/${resentClosed.conversationId}`, "PUT", { ...closedRecord, items: closedRecord.items.filter((item: any) => !JSON.stringify(item).includes("PC272")) })).status === 200, "the page's copy without the handed-back message is saved");
	const closedHeld = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(resentClosed.id), "runtime", "held-messages", `${resentClosed.conversationId}.json`), "utf-8")).messages.find((message: any) => message.from === "i_rc_failed");
	assert(closedHeld?.text === "Sent twice PC2725", `the message is held, not sent, got ${JSON.stringify(closedHeld)}`);
	resentClosed.close();
	await withRoomSaveLock(resentClosed.id, () => closeLiveSegmentLocked(resentClosed.id, resentClosed.conversationId, { reason: "items" }));
	await resentClosed.connect();
	await say(resentClosed, "Sent twice PC2725", closedHeld.id);
	await say(resentClosed, "Keep PC1804 too", "i_rc_after");
	await row("a message that failed, was handed back and sent again after a close: its old entry, the step back and the failed try go from every file, the closed one's too", async () => {
		assert(JSON.stringify(entriesOf(resentClosed)).includes("PC2726"), "the failed try is carried into the chat's current file");
		const current = path.basename(recordOf(resentClosed).runtime.sessionFileRelPath);
		assert(holding("PC2726").some((file) => file.endsWith(".jsonl") && path.basename(file) !== current), `the closed part's session file holds the failed try, got ${holding("PC2726").join(", ")}`);
		await gone(resentClosed, { item: closedHeld.id });
		expectCodes(["PC1803", "PC1804"], ["PC2725", "PC2726"]);
	});

	// A summary the runtime wrote of a dropped branch, on the path where the chat went on (its tree move), as an older
	// release's room or the runtime's own edit leaves one. The screen shows only the path the chat went on.
	const branched = await rooms.room("Delete Branch Room");
	await say(branched, "Keep PC1811 beside it", "i_bs_before");
	branched.close();
	const branchedCwd = path.join(rooms.home, "cwd-branched");
	fs.mkdirSync(branchedCwd, { recursive: true });
	const branchedSession = agents.openPersistentAgentPiSessionManager(branched.id, recordOf(branched).runtime, branchedCwd);
	const branchPoint = branchedSession.getLeafId()!;
	branchedSession.appendMessage({ role: "user", content: "The first go PC2731", timestamp: Date.now() } as any);
	branchedSession.appendMessage({ role: "assistant", content: [{ type: "text", text: "Answered the first go PC2731" }], api: "openai-completions", provider: "smoke", model: "smoke", usage, stopReason: "stop", timestamp: Date.now() } as any);
	branchedSession.branchWithSummary(branchPoint, "The dropped branch named PC2732.");
	await branched.connect();
	await say(branched, "The second go PC2733", "i_bs_second");
	await say(branched, "Keep PC1812 too", "i_bs_after");
	await row("a message after the runtime's summary of a dropped branch: the branch and its summary go with it, and stay with the message before", async () => {
		assert(entriesOf(branched).some((entry) => entry.type === "branch_summary" && entry.summary.includes("PC2732")), "the summary is in the session file");
		expectCodes(["PC1811", "PC1812", "PC2731", "PC2732", "PC2733"], []);
		// The dropped branch hangs from the answer to the message before: that message goes alone.
		await gone(branched, { item: "i_bs_before" });
		expectCodes(["PC1812", "PC2731", "PC2732", "PC2733"], ["PC1811"]);
		await gone(branched, { item: "i_bs_second" });
		expectCodes(["PC1812"], ["PC2731", "PC2732", "PC2733"]);
	});

	// The same where the dropped branch was the chat's first message, so it hangs from no entry: an older conversation
	// written in process, its first entry her message.
	const rootMade = await rooms.room("Delete Root Branch Room");
	rootMade.close();
	const rooted = new SizeLimitRoom(rooms, rootMade.id, "conv_rooted_0001");
	const rootedCwd = path.join(rooms.home, "cwd-rooted");
	fs.mkdirSync(rootedCwd, { recursive: true });
	const rootedTurns = [["i_rt_second", "The second go PC2753"], ["i_rt_after", "Keep PC1832 too"]] as const;
	const rootedThread = agents.writePersistentAgentThread(rooted.id, rooted.conversationId, {
		state: "active",
		origin: "home",
		model: { provider: "openai-compatible", model: "room-model" },
		items: rootedTurns.flatMap(([id, text], index) => [{ kind: "user", id, text }, { kind: "assistant", id: `${id}-a1`, text: `Answer ${index}` }]),
	}, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: rooted.id, threadId: rooted.conversationId, model, cwd: rootedCwd }) });
	const rootedSession = agents.openPersistentAgentPiSessionManager(rooted.id, rootedThread.thread.runtime as any, rootedCwd);
	const answered = (text: string) => ({ role: "assistant", content: [{ type: "text", text }], api: "openai-completions", provider: "openai-compatible", model: "room-model", usage, stopReason: "stop", timestamp: Date.now() }) as any;
	rootedSession.appendMessage({ role: "user", content: "The first go PC2751", timestamp: Date.now() } as any);
	rootedSession.appendMessage(answered("Answered the first go PC2751"));
	rootedSession.branchWithSummary(null, "The dropped first go named PC2752.");
	for (const [, text] of rootedTurns) {
		rootedSession.appendMessage({ role: "user", content: text, timestamp: Date.now() } as any);
		rootedSession.appendMessage(answered(`Session answer to ${text.slice(0, 10)}`));
	}
	await row("a message after the runtime's summary of a dropped first message: that branch and its summary go with it", async () => {
		assert(entriesOf(rooted).some((entry) => entry.type === "branch_summary" && entry.parentId === null && entry.fromId === "root"), "the summary hangs from no entry");
		expectCodes(["PC1832", "PC2751", "PC2752", "PC2753"], []);
		await gone(rooted, { item: "i_rt_second" });
		expectCodes(["PC1832"], ["PC2751", "PC2752", "PC2753"]);
	});

	// A task set to tell only what is new, whose run had nothing new: its turn steps back off the path, before the chat
	// started and after an answer, and the chat shows none of it. Two runs started a task with a delegate_task call.
	const runMade = await rooms.room("Delete Quiet Run Room");
	runMade.close();
	const quiet = new SizeLimitRoom(rooms, runMade.id, "conv_quietrun_0001");
	const quietCwd = path.join(rooms.home, "cwd-quiet-run");
	fs.mkdirSync(quietCwd, { recursive: true });
	const quietTurns = [["i_qr_first", "My first message PC2761"], ["i_qr_middle", "The middle one PC2763"], ["i_qr_second", "Second message PC2762"], ["i_qr_counted", "Counted last PC2764"], ["i_qr_after", "Sent after the question PC1846"]] as const;
	const quietThread = agents.writePersistentAgentThread(quiet.id, quiet.conversationId, {
		state: "active",
		origin: "home",
		model: { provider: "openai-compatible", model: "room-model" },
		items: quietTurns.flatMap(([id, text], index) => [{ kind: "user", id, text }, { kind: "assistant", id: `${id}-a1`, text: `Answer ${index}` }]),
	}, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: quiet.id, threadId: quiet.conversationId, model, cwd: quietCwd }) });
	const quietSession = agents.openPersistentAgentPiSessionManager(quiet.id, quietThread.thread.runtime as any, quietCwd);
	const quietRun = (prompt: string, task?: { id: string; title: string }) => {
		const leafBefore = quietSession.getLeafId();
		markScheduledPrompt(quietSession);
		quietSession.appendMessage({ role: "user", content: prompt, timestamp: Date.now() } as any);
		if (task) {
			quietSession.appendMessage({ role: "assistant", content: [{ type: "toolCall", id: `c_${task.id}`, name: "delegate_task", arguments: { template: "deck", brief: "A deck." } }], api: "openai-completions", provider: "openai-compatible", model: "room-model", usage, stopReason: "toolUse", timestamp: Date.now() } as any);
			quietSession.appendMessage({ role: "toolResult", toolCallId: `c_${task.id}`, toolName: "delegate_task", content: [{ type: "text", text: `Specialist started (task ${task.id}, template deck).` }], details: { outcome: "started", taskId: task.id, template: "deck" }, isError: false, timestamp: Date.now() } as any);
			const note = path.join(rooms.roomDir(quiet.id), "runtime", "task-ledger", `${task.id}.json`);
			fs.mkdirSync(path.dirname(note), { recursive: true });
			fs.writeFileSync(note, JSON.stringify({ schemaVersion: 1, taskId: task.id, roomId: quiet.id, conversationId: quiet.conversationId, templateId: "deck", templateVersion: 1, title: task.title, startedAt: new Date().toISOString(), outcome: "ok", artifacts: [] }));
		}
		quietSession.appendMessage(answered(`NOTHING_NEW\nChecked ${prompt}`));
		stepBackBeforeRun(quietSession, leafBefore);
	};
	quietRun("Check the inbox PC1841", { id: "tsk-qr1843", title: "Deck PC1843" });
	for (const [id, text] of quietTurns) {
		quietSession.appendMessage({ role: "user", content: text, timestamp: Date.now() } as any);
		quietSession.appendMessage(answered(`Session answer to ${text.slice(0, 10)}`));
		if (id === "i_qr_middle") quietRun("Check again PC1845");
		if (id === "i_qr_counted") quietRun("Check once more PC1847", { id: "tsk-qr1849", title: "Deck PC1849" });
	}
	const quietNotes = ["tsk-qr1843", "tsk-qr1849"].map((task) => path.join(rooms.roomDir(quiet.id), "runtime", "task-ledger", `${task}.json`));
	const runCodes = ["PC1841", "PC1843", "PC1845", "PC1846", "PC1847", "PC1849"];
	await row("a message after a scheduled run that had nothing new, at the chat's start and after an answer, and one before a run: the run's turn and the task note it started stay", async () => {
		expectCodes([...runCodes, "PC2761", "PC2762", "PC2763", "PC2764"], []);
		await gone(quiet, { item: "i_qr_first" });
		expectCodes([...runCodes, "PC2762", "PC2763", "PC2764"], ["PC2761"]);
		assert(quietNotes.every((note) => fs.existsSync(note)), "the task notes the runs started stay");
		// The second run hangs from the answer to the middle message: it is no failed try at that answer either.
		await gone(quiet, { item: "i_qr_middle" });
		expectCodes([...runCodes, "PC2762", "PC2764"], ["PC2763"]);
		await gone(quiet, { item: "i_qr_second" });
		expectCodes([...runCodes, "PC2764"], ["PC2762"]);
		// The run that hangs from this message's answer came after it, and stays.
		await gone(quiet, { item: "i_qr_counted" });
		expectCodes(runCodes, ["PC2764"]);
		assert(quietNotes.every((note) => fs.existsSync(note)), "the task notes the runs started stay");
	});

	// A scheduled run answered on the path right after her message's answer: its mark, right before its prompt, is the run's.
	const runAfterMade = await rooms.room("Delete Run After Room");
	runAfterMade.close();
	const runAfter = new SizeLimitRoom(rooms, runAfterMade.id, "conv_runafter_0001");
	const runAfterCwd = path.join(rooms.home, "cwd-run-after");
	fs.mkdirSync(runAfterCwd, { recursive: true });
	const runAfterThread = agents.writePersistentAgentThread(runAfter.id, runAfter.conversationId, {
		state: "active",
		origin: "home",
		model: { provider: "openai-compatible", model: "room-model" },
		items: [{ kind: "user", id: "i_ra_first", text: "My message PC2791" }, { kind: "assistant", id: "i_ra_first-a1", text: "Answer 0" }, { kind: "user", id: "i_ra_after", text: "Later PC1862" }, { kind: "assistant", id: "i_ra_after-a1", text: "Answer 1" }],
	}, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: runAfter.id, threadId: runAfter.conversationId, model, cwd: runAfterCwd }) });
	const runAfterSession = agents.openPersistentAgentPiSessionManager(runAfter.id, runAfterThread.thread.runtime as any, runAfterCwd);
	runAfterSession.appendMessage({ role: "user", content: "My message PC2791", timestamp: Date.now() } as any);
	runAfterSession.appendMessage(answered("Session answer to my message"));
	markScheduledPrompt(runAfterSession);
	runAfterSession.appendMessage({ role: "user", content: "Check the inbox PC1861", timestamp: Date.now() } as any);
	runAfterSession.appendMessage(answered("Checked the inbox PC1861"));
	runAfterSession.appendMessage({ role: "user", content: "Later PC1862", timestamp: Date.now() } as any);
	runAfterSession.appendMessage(answered("Session answer to later"));
	await row("a message right before a scheduled run answered on the path: the run keeps its mark, and a learn after the delete still reads the run's prompt as the run's", async () => {
		await gone(runAfter, { item: "i_ra_first" });
		expectCodes(["PC1861", "PC1862"], ["PC2791"]);
		const entries = entriesOf(runAfter);
		const byId = new Map(entries.map((entry) => [entry.id, entry]));
		const pathNow: any[] = [];
		for (let at = entries.at(-1); at; at = at.parentId ? byId.get(at.parentId) : undefined) pathNow.unshift(at);
		const prompt = pathNow.findIndex((entry) => entry.type === "message" && JSON.stringify(entry.message?.content).includes("Check the inbox PC1861"));
		assert(prompt > 0 && pathNow[prompt - 1]?.customType === "scheduled-prompt" && !pathNow[prompt - 1]?.erased, `the run's mark stays right before its prompt, got ${JSON.stringify(pathNow.slice(Math.max(prompt - 2, 0), prompt + 1).map((entry) => entry.customType ?? entry.type))}`);
		assert(leftOutOfLearning(pathNow).has(pathNow[prompt].id), "a learn reads the run's prompt as the run's, not as hers");
	});

	// A message that failed and was handed back, a close, then the message sent again: the step back and the failed try
	// are the resent message's, so a delete of the message before it leaves them whole, for the resent one's delete to find.
	const beforeResent = await rooms.room("Delete Before Resent Room");
	await say(beforeResent, "First PC2792 goes", "i_br_first");
	rooms.gateway.refusal = { status: 400, body: { error: { message: "The request was refused (PC2794)." } } };
	rooms.gateway.refuseChats = 1;
	try {
		await say(beforeResent, "Sent twice PC2793", "i_br_failed");
	} finally {
		rooms.gateway.refuseChats = 0;
		rooms.gateway.refusal = refusal;
	}
	await waitUntil(() => entriesOf(beforeResent).some((entry) => entry.customType === "failed-prompt-handed"), "the message is handed back");
	const beforeRecord = recordOf(beforeResent);
	assert((await rooms.json(`/api/persistent-agents/${beforeResent.id}/threads/${beforeResent.conversationId}`, "PUT", { ...beforeRecord, items: beforeRecord.items.filter((item: any) => !/PC279[34]/.test(JSON.stringify(item))) })).status === 200, "the page's copy without the handed-back message is saved");
	const beforeHeld = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(beforeResent.id), "runtime", "held-messages", `${beforeResent.conversationId}.json`), "utf-8")).messages.find((message: any) => message.from === "i_br_failed");
	assert(beforeHeld?.text === "Sent twice PC2793", `the message is held, not sent, got ${JSON.stringify(beforeHeld)}`);
	beforeResent.close();
	await withRoomSaveLock(beforeResent.id, () => closeLiveSegmentLocked(beforeResent.id, beforeResent.conversationId, { reason: "items" }));
	await beforeResent.connect();
	await say(beforeResent, "Sent twice PC2793", beforeHeld.id);
	await say(beforeResent, "Keep PC1863 too", "i_br_after");
	await row("a message that failed, a close, the message sent again; the message before it deleted first, then that one: no copy of its words in any file", async () => {
		await gone(beforeResent, { item: "i_br_first" });
		expectCodes(["PC1863", "PC2793"], ["PC2792"]);
		await gone(beforeResent, { item: beforeHeld.id });
		expectCodes(["PC1863"], ["PC2792", "PC2793", "PC2794"]);
	});

	// The same with the message before deleted while the handed-back one still waits: its step back and handed mark end
	// the path, with no message after them yet, and are still the waiting message's.
	const beforeWaiting = await rooms.room("Delete Before Waiting Room");
	await say(beforeWaiting, "First PC2795 goes", "i_bw_first");
	rooms.gateway.refusal = { status: 400, body: { error: { message: "The request was refused (PC2796)." } } };
	rooms.gateway.refuseChats = 1;
	try {
		await say(beforeWaiting, "Sent twice PC2797", "i_bw_failed");
	} finally {
		rooms.gateway.refuseChats = 0;
		rooms.gateway.refusal = refusal;
	}
	await waitUntil(() => entriesOf(beforeWaiting).some((entry) => entry.customType === "failed-prompt-handed"), "the message is handed back");
	const waitingRecord = recordOf(beforeWaiting);
	assert((await rooms.json(`/api/persistent-agents/${beforeWaiting.id}/threads/${beforeWaiting.conversationId}`, "PUT", { ...waitingRecord, items: waitingRecord.items.filter((item: any) => !/PC279[67]/.test(JSON.stringify(item))) })).status === 200, "the page's copy without the handed-back message is saved");
	const waitingHeld = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(beforeWaiting.id), "runtime", "held-messages", `${beforeWaiting.conversationId}.json`), "utf-8")).messages.find((message: any) => message.from === "i_bw_failed");
	assert(waitingHeld?.text === "Sent twice PC2797", `the message is held, not sent, got ${JSON.stringify(waitingHeld)}`);
	await row("a message that failed and still waits; the message before it deleted, then that one sent again and deleted: no copy of its words in any file", async () => {
		await gone(beforeWaiting, { item: "i_bw_first" });
		expectCodes(["PC2797"], ["PC2795"]);
		await say(beforeWaiting, "Sent twice PC2797", waitingHeld.id);
		await say(beforeWaiting, "Keep PC1864 too", "i_bw_after");
		await gone(beforeWaiting, { item: waitingHeld.id });
		expectCodes(["PC1864"], ["PC2795", "PC2796", "PC2797"]);
	});

	// A message that failed and was handed back, then a scheduled run answered before she sent it again: the step back and
	// the failed try no longer sit right before the resent message, and its held copy is what leads to them.
	const runBetween = await rooms.room("Delete Run Between Room");
	await say(runBetween, "Keep PC1871 beside it", "i_rb_before");
	rooms.gateway.refusal = { status: 400, body: { error: { message: "The request was refused (PC2812)." } } };
	rooms.gateway.refuseChats = 1;
	try {
		await say(runBetween, "Sent twice PC2811", "i_rb_failed");
	} finally {
		rooms.gateway.refuseChats = 0;
		rooms.gateway.refusal = refusal;
	}
	await waitUntil(() => entriesOf(runBetween).some((entry) => entry.customType === "failed-prompt-handed"), "the message is handed back");
	const betweenRecord = recordOf(runBetween);
	assert((await rooms.json(`/api/persistent-agents/${runBetween.id}/threads/${runBetween.conversationId}`, "PUT", { ...betweenRecord, items: betweenRecord.items.filter((item: any) => !/PC281[12]/.test(JSON.stringify(item))) })).status === 200, "the page's copy without the handed-back message is saved");
	const betweenHeld = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(runBetween.id), "runtime", "held-messages", `${runBetween.conversationId}.json`), "utf-8")).messages.find((message: any) => message.from === "i_rb_failed");
	assert(betweenHeld?.text === "Sent twice PC2811", `the message is held, not sent, got ${JSON.stringify(betweenHeld)}`);
	runBetween.close();
	const betweenCwd = path.join(rooms.home, "cwd-run-between");
	fs.mkdirSync(betweenCwd, { recursive: true });
	const betweenSession = agents.openPersistentAgentPiSessionManager(runBetween.id, recordOf(runBetween).runtime, betweenCwd);
	markScheduledPrompt(betweenSession);
	betweenSession.appendMessage({ role: "user", content: "Check the inbox PC1872", timestamp: Date.now() } as any);
	betweenSession.appendMessage(answered("Checked the inbox PC1872"));
	await runBetween.connect();
	await say(runBetween, "Sent twice PC2811", betweenHeld.id);
	await say(runBetween, "Keep PC1873 too", "i_rb_after");
	await row("a message that failed and was handed back, a scheduled run answered, then the message sent again and deleted: no copy of its words in any file, and the run stays", async () => {
		expectCodes(["PC1871", "PC1872", "PC1873", "PC2811", "PC2812"], []);
		await gone(runBetween, { item: betweenHeld.id });
		expectCodes(["PC1871", "PC1872", "PC1873"], ["PC2811", "PC2812"]);
	});

	/**
	 * The known limit: a handed-back message sent again, as an edit of its held copy or in place of it, after something
	 * else was answered, keeps its first try (her words and the refusal) in the session files when it is deleted, since
	 * nothing ties the new message to that try. What she can rely on is checked first: no screen of the room shows any of
	 * those words, and none of them is in what the model is sent with her next message. Then that the first try is still
	 * in a session file, and in no other file, so a fix of the limit turns the row red on purpose.
	 */
	const limitHolds = async (room: SizeLimitRoom, limit: { deleted: string[]; firstTry: string[]; shown: string[]; sent: string[]; next: string }): Promise<void> => {
		expectCodes([...limit.shown, ...limit.sent], limit.deleted);
		const screen = await screenOf(room);
		for (const code of [...limit.deleted, ...limit.firstTry]) assert(!screen.includes(code), `no screen of the room shows ${code}`);
		for (const code of limit.shown) assert(screen.includes(code), `the chat still shows ${code}`);
		const sent = await sentWholeWithNext(room, limit.next);
		for (const code of [...limit.deleted, ...limit.firstTry]) assert(!sent.some((body) => body.includes(code)), `the model is not sent ${code}`);
		for (const code of limit.sent) assert(sent.some((body) => body.includes(code)), `the model is still sent ${code}`);
		for (const code of limit.firstTry) {
			const files = holding(code);
			assert(files.length > 0, `the first try's ${code} stays in a session file (the known limit), now in none`);
			assert(files.every((file) => /[\\/]runtime[\\/]pi-sessions[\\/][^\\/]+\.jsonl$/.test(file)), `the first try's ${code} stays in the session files alone, also in ${files.join(", ")}`);
		}
	};

	await row("the known limit: a message handed back, another message answered, then its held copy edited and sent under a new id, then deleted: no screen shows its words or its first try's and the model is not sent them, the first try and the refusal stay in the session files, and the message between stays", async () => {
		const room = await rooms.room("Delete Edit After Between Room");
		await say(room, "Keep PC3102 beside it", "i_eb_before");
		const held = await handedBack(room, "First words PC3111", "i_eb_failed", "PC3112");
		await say(room, "Between PC3103", "i_eb_between");
		await say(room, "Edited words PC3113", "i_eb_sent", { replacesHeld: held.id });
		await say(room, "Keep PC3104 too", "i_eb_after");
		expectCodes(["PC3102", "PC3103", "PC3104", "PC3111", "PC3112", "PC3113"], []);
		await gone(room, { item: "i_eb_sent" });
		await limitHolds(room, { deleted: ["PC3113"], firstTry: ["PC3111", "PC3112"], shown: ["PC3102", "PC3103", "PC3104"], sent: ["PC3102", "PC3103", "PC3104"], next: "i_eb_next" });
	});

	await row("the known limit: a message handed back, a scheduled run answered, then its held copy edited and sent under a new id, then deleted: no screen shows its words or its first try's and the model is not sent them, the first try and the refusal stay in the session files, and the run stays", async () => {
		const room = await rooms.room("Delete Edit After Run Room");
		await say(room, "Keep PC3105 beside it", "i_er_before");
		const held = await handedBack(room, "First words PC3114", "i_er_failed", "PC3115");
		room.close();
		const cwd = path.join(rooms.home, "cwd-edit-after-run");
		fs.mkdirSync(cwd, { recursive: true });
		const session = agents.openPersistentAgentPiSessionManager(room.id, recordOf(room).runtime, cwd);
		markScheduledPrompt(session);
		session.appendMessage({ role: "user", content: "Check the inbox PC3106", timestamp: Date.now() } as any);
		session.appendMessage(answered("Checked the inbox PC3106"));
		await room.connect();
		await say(room, "Edited words PC3116", "i_er_sent", { replacesHeld: held.id });
		await say(room, "Keep PC3107 too", "i_er_after");
		expectCodes(["PC3105", "PC3106", "PC3107", "PC3114", "PC3115", "PC3116"], []);
		await gone(room, { item: "i_er_sent" });
		await limitHolds(room, { deleted: ["PC3116"], firstTry: ["PC3114", "PC3115"], shown: ["PC3105", "PC3107"], sent: ["PC3105", "PC3106", "PC3107"], next: "i_er_next" });
	});

	await row("the known limit: two messages handed back with a message answered between them, then a new one sent in place of both, then deleted: no screen shows its words or a first try's and the model is not sent them, the first try before the message between stays in the session files with its refusal, and the message between stays", async () => {
		const room = await rooms.room("Delete Sent On Between Room");
		await say(room, "Keep PC3108 beside them", "i_sb_before");
		const first = await handedBack(room, "First held PC3117", "i_sb_first", "PC3118");
		await say(room, "Between PC3109", "i_sb_between");
		const second = await handedBack(room, "Second held PC3119", "i_sb_second", "PC3120");
		await say(room, "Instead of both PC3121", "i_sb_sent", { sendsOn: [first.id, second.id] });
		expectCodes(["PC3108", "PC3109", "PC3117", "PC3118", "PC3119", "PC3120", "PC3121"], []);
		await gone(room, { item: "i_sb_sent" });
		await limitHolds(room, { deleted: ["PC3119", "PC3120", "PC3121"], firstTry: ["PC3117", "PC3118"], shown: ["PC3108", "PC3109"], sent: ["PC3108", "PC3109"], next: "i_sb_next" });
	});

	// A message sent again right after its step back: the walk up its own line is what leads to the first try, also
	// once the room was opened again before the delete.
	await row("a held copy edited and sent right after its step back, the room opened again, then deleted: the walk up its line takes the first try, the refusal and the step back", async () => {
		const room = await rooms.room("Delete Old Mark Room");
		await say(room, "Keep PC3110 beside it", "i_om_before");
		const held = await handedBack(room, "First words PC3122", "i_om_failed", "PC3123");
		await say(room, "Edited words PC3124", "i_om_sent", { replacesHeld: held.id });
		room.close();
		const mark = entriesOf(room).find((entry) => entry.customType === "screen-item" && entry.data?.item === "i_om_sent");
		assert(mark, "the sent message's screen mark is in the session file (the row's setup)");
		await room.connect();
		await gone(room, { item: "i_om_sent" });
		expectCodes(["PC3110"], ["PC3122", "PC3123", "PC3124"]);
	});

	// A failed message an older release kept in the chat: its tries stay on the path, its step back, with her words and the
	// refusal's, hangs beside it, and the kept mark follows the tries. No screen mark: it is matched by its words.
	const keptMade = await rooms.room("Delete Kept Failed Room");
	keptMade.close();
	const keptFailed = new SizeLimitRoom(rooms, keptMade.id, "conv_keptfail_0001");
	const keptCwd = path.join(rooms.home, "cwd-kept-failed");
	fs.mkdirSync(keptCwd, { recursive: true });
	const keptThread = agents.writePersistentAgentThread(keptFailed.id, keptFailed.conversationId, {
		state: "active",
		origin: "home",
		model: { provider: "openai-compatible", model: "room-model" },
		items: [{ kind: "user", id: "i_kf_before", text: "Keep PC1874 beside it" }, { kind: "assistant", id: "i_kf_before-a1", text: "Answer 0" }, { kind: "user", id: "i_kf_failed", text: "Kept failed PC2813" }, { kind: "user", id: "i_kf_after", text: "Keep PC1875 too" }, { kind: "assistant", id: "i_kf_after-a1", text: "Answer 1" }],
	}, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: keptFailed.id, threadId: keptFailed.conversationId, model, cwd: keptCwd }) });
	const keptSession = agents.openPersistentAgentPiSessionManager(keptFailed.id, keptThread.thread.runtime as any, keptCwd);
	keptSession.appendMessage({ role: "user", content: "Keep PC1874 beside it", timestamp: Date.now() } as any);
	const keptAnswer = keptSession.appendMessage(answered("Session answer to keep"));
	keptSession.appendMessage({ role: "user", content: "Kept failed PC2813", timestamp: Date.now() } as any);
	const keptTry = keptSession.appendMessage({ ...answered(""), content: [], stopReason: "error", errorMessage: "The request was refused (PC2814)." });
	keptSession.branch(keptAnswer);
	keptSession.appendCustomEntry("failed-prompt-returned", { text: "Kept failed PC2813", failure: "refused", words: "The request was refused (PC2814).", from: keptTry });
	keptSession.branch(keptTry);
	keptSession.appendCustomEntry("failed-prompt-kept", {});
	keptSession.appendMessage({ role: "user", content: "Keep PC1875 too", timestamp: Date.now() } as any);
	keptSession.appendMessage(answered("Session answer to keep too"));
	await row("a failed message an older release kept, its step back beside the path: deleted, no copy of its words or the refusal's in any file", async () => {
		assert(entriesOf(keptFailed).some((entry) => entry.customType === "failed-prompt-returned" && entry.parentId === keptAnswer), "the step back hangs beside the kept message");
		expectCodes(["PC1874", "PC1875", "PC2813", "PC2814"], []);
		await gone(keptFailed, { item: "i_kf_failed" });
		expectCodes(["PC1874", "PC1875"], ["PC2813", "PC2814"]);
	});

	// Rooms with no link to follow, written in process. A step back with no `from`: its message is the one person's
	// message beside it. A message sent again under a held id that names nothing here: the step back on its own line leads
	// to its first try.
	const unlinkedMade = await rooms.room("Delete No Link Room");
	unlinkedMade.close();
	const unlinked = new SizeLimitRoom(rooms, unlinkedMade.id, "conv_nolink_0001");
	const unlinkedCwd = path.join(rooms.home, "cwd-no-link");
	fs.mkdirSync(unlinkedCwd, { recursive: true });
	const resentId = "h_0123456789abcdef01234567";
	const unlinkedThread = agents.writePersistentAgentThread(unlinked.id, unlinked.conversationId, {
		state: "active",
		origin: "home",
		model: { provider: "openai-compatible", model: "room-model" },
		items: [{ kind: "user", id: "i_nl_kept", text: "Kept failed PC2821" }, { kind: "user", id: "i_nl_between", text: "Keep PC1877 beside it" }, { kind: "assistant", id: "i_nl_between-a1", text: "Answer 0" }, { kind: "user", id: resentId, text: "Sent twice PC2823" }, { kind: "assistant", id: `${resentId}-a1`, text: "Answer 1" }, { kind: "user", id: "i_nl_after", text: "Keep PC1878 too" }, { kind: "assistant", id: "i_nl_after-a1", text: "Answer 2" }],
	}, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: unlinked.id, threadId: unlinked.conversationId, model, cwd: unlinkedCwd }) });
	const unlinkedSession = agents.openPersistentAgentPiSessionManager(unlinked.id, unlinkedThread.thread.runtime as any, unlinkedCwd);
	const failedTry = (code: string) => ({ ...answered(""), content: [], stopReason: "error", errorMessage: `The request was refused (${code}).` });
	unlinkedSession.appendMessage({ role: "user", content: "Kept failed PC2821", timestamp: Date.now() } as any);
	const noFromTry = unlinkedSession.appendMessage(failedTry("PC2822"));
	unlinkedSession.resetLeaf();
	unlinkedSession.appendCustomEntry("failed-prompt-returned", { text: "Kept failed PC2821", failure: "refused", words: "The request was refused (PC2822)." });
	unlinkedSession.branch(noFromTry);
	unlinkedSession.appendCustomEntry("failed-prompt-kept", {});
	unlinkedSession.appendMessage({ role: "user", content: "Keep PC1877 beside it", timestamp: Date.now() } as any);
	const betweenAnswer = unlinkedSession.appendMessage(answered("Session answer to keep"));
	unlinkedSession.appendMessage({ role: "user", content: "Sent twice PC2823", timestamp: Date.now() } as any);
	const resentTry = unlinkedSession.appendMessage(failedTry("PC2824"));
	unlinkedSession.branch(betweenAnswer);
	unlinkedSession.appendCustomEntry("failed-prompt-returned", { text: "Sent twice PC2823", failure: "refused", words: "The request was refused (PC2824).", from: resentTry });
	unlinkedSession.appendCustomEntry("failed-prompt-handed", {});
	unlinkedSession.appendMessage({ role: "user", content: "Sent twice PC2823", timestamp: Date.now() } as any);
	unlinkedSession.appendMessage(answered("Session answer to the resend"));
	unlinkedSession.appendMessage({ role: "user", content: "Keep PC1878 too", timestamp: Date.now() } as any);
	unlinkedSession.appendMessage(answered("Session answer to keep too"));
	await row("rooms an older release left, with no link to follow: a kept failed message whose step back has no `from`, and a message sent again under a held id that names nothing; each goes with its step back and its failed try", async () => {
		assert(entriesOf(unlinked).some((entry) => entry.customType === "failed-prompt-returned" && entry.parentId === null && entry.data?.from === undefined), "the first step back names no `from`");
		expectCodes(["PC1877", "PC1878", "PC2821", "PC2822", "PC2823", "PC2824"], []);
		await gone(unlinked, { item: "i_nl_kept" });
		expectCodes(["PC1877", "PC1878", "PC2823", "PC2824"], ["PC2821", "PC2822"]);
		await gone(unlinked, { item: resentId });
		expectCodes(["PC1877", "PC1878"], ["PC2821", "PC2822", "PC2823", "PC2824"]);
	});

	// An edited message whose edited send failed and still waits: the earlier version hangs from where the chat was before
	// the edit, the edited one and its failed try beside the step back. The message before it goes first, which closes the
	// part, then the edited one is sent again and deleted.
	const editFailed = await rooms.room("Delete Edit Failed Room");
	await say(editFailed, "First PC2815 goes", "i_ef_first");
	await say(editFailed, "A draft PC2816", "i_ef_draft");
	rooms.gateway.refusal = { status: 400, body: { error: { message: "The request was refused (PC2818)." } } };
	rooms.gateway.refuseChats = 1;
	try {
		await say(editFailed, "The edit PC2817", "i_ef_edit", { edit: { replaces: "i_ef_draft", text: "A draft PC2816" } });
	} finally {
		rooms.gateway.refuseChats = 0;
		rooms.gateway.refusal = refusal;
	}
	await waitUntil(() => entriesOf(editFailed).some((entry) => entry.customType === "failed-prompt-handed"), "the edited message is handed back");
	const editRecord = recordOf(editFailed);
	assert((await rooms.json(`/api/persistent-agents/${editFailed.id}/threads/${editFailed.conversationId}`, "PUT", { ...editRecord, items: editRecord.items.filter((item: any) => !/PC281[678]/.test(JSON.stringify(item))) })).status === 200, "the page's copy without the edited messages is saved");
	const editHeld = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(editFailed.id), "runtime", "held-messages", `${editFailed.conversationId}.json`), "utf-8")).messages.find((message: any) => message.from === "i_ef_edit");
	assert(editHeld?.text === "The edit PC2817", `the edited message is held, not sent, got ${JSON.stringify(editHeld)}`);
	await row("an edited message whose send failed and still waits; the message before it deleted, then the edited one sent again and deleted: no earlier version and no failed try in any file", async () => {
		assert(entriesOf(editFailed).some((entry) => entry.customType === "edit-kept-steps"), "the edit stepped back");
		await gone(editFailed, { item: "i_ef_first" });
		expectCodes(["PC2817"], ["PC2815"]);
		await say(editFailed, "The edit PC2817", editHeld.id);
		await say(editFailed, "Keep PC1876 too", "i_ef_after");
		await gone(editFailed, { item: editHeld.id });
		expectCodes(["PC1876"], ["PC2815", "PC2816", "PC2817", "PC2818"]);
	});

	// The runtime summarised the chat during a scheduled run that then had nothing new: the summary stepped back off the
	// path with the run's turn, and still holds the words of the messages before its kept tail.
	const summedMade = await rooms.room("Delete Quiet Run Summary Room");
	summedMade.close();
	const summed = new SizeLimitRoom(rooms, summedMade.id, "conv_quietsum_0001");
	const summedCwd = path.join(rooms.home, "cwd-quiet-summary");
	fs.mkdirSync(summedCwd, { recursive: true });
	const summedTurns = [["i_qs_gone", "Summarised away PC2771"], ["i_qs_kept", "Keep PC1851 too"]] as const;
	const summedThread = agents.writePersistentAgentThread(summed.id, summed.conversationId, {
		state: "active",
		origin: "home",
		model: { provider: "openai-compatible", model: "room-model" },
		items: summedTurns.flatMap(([id, text], index) => [{ kind: "user", id, text }, { kind: "assistant", id: `${id}-a1`, text: `Answer ${index}` }]),
	}, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: summed.id, threadId: summed.conversationId, model, cwd: summedCwd }) });
	const summedSession = agents.openPersistentAgentPiSessionManager(summed.id, summedThread.thread.runtime as any, summedCwd);
	let keptTail = "";
	for (const [id, text] of summedTurns) {
		const entry = summedSession.appendMessage({ role: "user", content: text, timestamp: Date.now() } as any);
		if (id === "i_qs_kept") keptTail = entry;
		summedSession.appendMessage(answered(`Session answer to ${text.slice(0, 10)}`));
	}
	{
		const leafBefore = summedSession.getLeafId();
		markScheduledPrompt(summedSession);
		summedSession.appendMessage({ role: "user", content: "Check the inbox PC1852", timestamp: Date.now() } as any);
		summedSession.appendCompaction("Summary: the code PC2772 came up.", keptTail, 0);
		summedSession.appendMessage(answered("NOTHING_NEW\nChecked the inbox PC1852"));
		stepBackBeforeRun(summedSession, leafBefore);
	}
	await row("a message the runtime summarised during a scheduled run that had nothing new: the run's summary, off the path, goes with it", async () => {
		assert(entriesOf(summed).some((entry) => entry.type === "compaction" && entry.summary.includes("PC2772")), "the run's summary is in the session file");
		expectCodes(["PC1851", "PC1852", "PC2771", "PC2772"], []);
		// The message in the summary's kept tail is no part of what it summarised.
		await gone(summed, { item: "i_qs_kept" });
		expectCodes(["PC1852", "PC2771", "PC2772"], ["PC1851"]);
		await gone(summed, { item: "i_qs_gone" });
		expectCodes(["PC1852"], ["PC2771", "PC2772"]);
	});

	// The open conversation's own copies kept beside the chat: the stream trace and Remember's proposal.
	const traced = await rooms.room("Delete Traced Room");
	await say(traced, "Keep PC1821 beside it", "i_tr_before");
	await say(traced, "Traced PC2741", "i_tr_gone");
	const tracedFile = path.join(path.dirname(path.dirname(rooms.roomDir(traced.id))), "stream-traces", traced.id, `${traced.conversationId}.jsonl`);
	fs.mkdirSync(path.dirname(tracedFile), { recursive: true });
	fs.appendFileSync(tracedFile, `{"text":"Traced PC2742"}\n`);
	const proposal = path.join(rooms.roomDir(traced.id), "runtime", "remember", traced.conversationId, "proposal.json");
	fs.mkdirSync(path.dirname(proposal), { recursive: true });
	fs.writeFileSync(proposal, `{"page":"Remember the code PC2743"}`);
	await row("the open conversation's stream trace and Remember's proposal go with a message deleted", async () => {
		expectCodes(["PC1821", "PC2741", "PC2742", "PC2743"], []);
		await gone(traced, { item: "i_tr_gone" });
		expectCodes(["PC1821"], ["PC2741", "PC2742", "PC2743"]);
	});

	// With tracing on, the room writes a trace line for the message as it is sent: a write still on its way when the
	// delete runs must not bring the words back after it. The trace is written here, the delete by the server.
	const tracing = await rooms.room("Delete Trace Write Room");
	await say(tracing, "Keep PC1822 beside it", "i_tw_before");
	await say(tracing, "Traced late PC2744", "i_tw_gone");
	await row("a trace line for the message, its write still on its way when the delete runs: the trace keeps none of the words", async () => {
		const onTheirWay: Array<() => Promise<void>> = [];
		const append = fs.appendFile;
		(fs as any).appendFile = (file: string, data: string) => { onTheirWay.push(() => new Promise((landed) => append(file, data, () => landed()))); };
		process.env.EXXETA_STREAM_TRACE = "1";
		try {
			createStreamTrace({ agentId: tracing.id, conversationId: tracing.conversationId, connectionId: "c_trace_row" }).frameIn({ type: "prompt", text: "Traced late PC2744" });
		} finally {
			fs.appendFile = append;
			delete process.env.EXXETA_STREAM_TRACE;
		}
		await gone(tracing, { item: "i_tw_gone" });
		for (const write of onTheirWay.splice(0)) await write();
		expectCodes(["PC1822"], ["PC2744"]);
	});

	const hour = await rooms.room("Delete Hour Room");
	await say(hour, "Earlier PC1101 stays", "i_hr_old");
	await withRoomSaveLock(hour.id, () => closeLiveSegmentLocked(hour.id, hour.conversationId, { reason: "items" }));
	hour.close();
	await hour.connect();
	await say(hour, "Earlier PC1102 stays too", "i_hr_edge");
	await say(hour, "Recent PC2101 goes", "i_hr_one");
	await withRoomSaveLock(hour.id, () => closeLiveSegmentLocked(hour.id, hour.conversationId, { reason: "items" }));
	hour.close();
	await hour.connect();
	await say(hour, "Recent PC2102 goes", "i_hr_two");
	await row("a message in a closed part of the chat: it goes from that part's files, and what came before and after it stays", async () => {
		expectCodes(["PC1101", "PC1102", "PC2101", "PC2102"], []);
		const removed = await gone(hour, { item: "i_hr_one" });
		assert(removed.includes("i_hr_one") && !removed.includes("i_hr_two") && !removed.includes("i_hr_edge"), `the one message, got ${JSON.stringify(removed)}`);
		expectCodes(["PC1101", "PC1102", "PC2102"], ["PC2101"]);
		assert((await remove(hour, { item: "i_hr_one" })).status === 200, "sent again, nothing is left to delete");
		const sent = await sentNext(hour, "i_hr_next");
		assert(sent.some((message) => message.text.includes("PC2102")) && !JSON.stringify(sent).includes("PC2101"), "the model goes on from what stayed");
	});

	const taskOwner = await rooms.room("Delete Task Owner Room");
	const OTHER_TASK = "tsk-to2941";
	await say(taskOwner, `Start the deck ${OTHER_TASK} PC2941`, "i_to_a");
	await taskCard(taskOwner, OTHER_TASK, "k_to_a");
	await say(taskOwner, `The deck ${OTHER_TASK} again PC2942`, "i_to_b");
	await row("a task's note of another conversation, named in the words deleted: one the file system won't hand over refuses the delete, and nothing changes; read, it stays", async () => {
		const note = path.join(rooms.roomDir(taskOwner.id), "runtime", "task-ledger", `${OTHER_TASK}.json`);
		fs.mkdirSync(path.dirname(note), { recursive: true });
		fs.writeFileSync(note, JSON.stringify({ schemaVersion: 1, taskId: OTHER_TASK, roomId: taskOwner.id, conversationId: "conv_elsewhere", templateId: "deck", templateVersion: 1, title: "Deck PC1941", startedAt: new Date().toISOString(), outcome: "ok", artifacts: [] }));
		if (permissionsBite) {
			fs.chmodSync(note, 0o000); // portability-ok: skipped on Windows and for root, above
			try {
				const refused = await post(taskOwner, { item: "i_to_a" });
				assert(refused.status === 500 && refused.body?.code === "delete_failed", `refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
			} finally {
				if (fs.existsSync(note)) fs.chmodSync(note, 0o600); // portability-ok: skipped on Windows and for root, above
			}
			expectCodes(["PC2941", "PC2942", "PC1941"], []);
		}
		await gone(taskOwner, { item: "i_to_a" });
		expectCodes(["PC2942", "PC1941"], ["PC2941"]);
	});

	const mention = await rooms.room("Delete Task Mention Room");
	const MENTIONED_TASK = "tsk-tm2951";
	await say(mention, `Start the deck ${MENTIONED_TASK}`, "i_tm_a");
	await taskCard(mention, MENTIONED_TASK, "k_tm_a");
	const mentionedNote = path.join(rooms.roomDir(mention.id), "runtime", "task-ledger", `${MENTIONED_TASK}.json`);
	fs.mkdirSync(path.dirname(mentionedNote), { recursive: true });
	fs.writeFileSync(mentionedNote, JSON.stringify({ schemaVersion: 1, taskId: MENTIONED_TASK, roomId: mention.id, conversationId: mention.conversationId, templateId: "deck", templateVersion: 1, title: "Deck PC1951", startedAt: new Date().toISOString(), outcome: "ok", artifacts: [] }));
	await say(mention, `Is ${MENTIONED_TASK} done? PC2951`, "i_tm_b");
	await row("a later message that only names a task started earlier: deleted, the task's note stays with the message that started it", async () => {
		await gone(mention, { item: "i_tm_b" });
		expectCodes(["PC1951"], ["PC2951"]);
		assert(fs.existsSync(mentionedNote) && shownOf(mention).includes("k_tm_a"), "the task's note and its card stay");
	});

	// A task an older release's answer started with its delegate_task call, and never added to the chat: no card.
	const delegated = await rooms.room("Delete Delegated Task Room");
	const DELEGATED_TASK = "tsk-dt2961";
	await say(delegated, "Make me a deck PC2962", "i_dt_a");
	delegated.close();
	const delegatedCwd = path.join(rooms.home, "cwd-delegated");
	fs.mkdirSync(delegatedCwd, { recursive: true });
	const delegatedSession = agents.openPersistentAgentPiSessionManager(delegated.id, recordOf(delegated).runtime, delegatedCwd);
	delegatedSession.appendMessage({ role: "assistant", content: [{ type: "toolCall", id: "c_dt", name: "delegate_task", arguments: { template: "deck", brief: "A deck." } }], api: "openai-completions", provider: "smoke", model: "smoke", usage, stopReason: "toolUse", timestamp: Date.now() } as any);
	delegatedSession.appendMessage({ role: "toolResult", toolCallId: "c_dt", toolName: "delegate_task", content: [{ type: "text", text: `Specialist started (task ${DELEGATED_TASK}, template deck).` }], details: { outcome: "started", taskId: DELEGATED_TASK, template: "deck" }, isError: false, timestamp: Date.now() } as any);
	const delegatedNote = path.join(rooms.roomDir(delegated.id), "runtime", "task-ledger", `${DELEGATED_TASK}.json`);
	fs.mkdirSync(path.dirname(delegatedNote), { recursive: true });
	fs.writeFileSync(delegatedNote, JSON.stringify({ schemaVersion: 1, taskId: DELEGATED_TASK, roomId: delegated.id, conversationId: delegated.conversationId, templateId: "deck", templateVersion: 1, title: "Deck PC2961", startedAt: new Date().toISOString(), outcome: "ok", artifacts: [] }));
	// A task's folder: what the chat handed it, and a draft it wrote that never reached the shelf.
	const taskFolderOf = (taskId: string) => path.join(path.dirname(path.dirname(rooms.roomDir(delegated.id))), "artifacts", "tasks", taskId);
	fs.mkdirSync(path.join(taskFolderOf(DELEGATED_TASK), "inputs"), { recursive: true });
	fs.writeFileSync(path.join(taskFolderOf(DELEGATED_TASK), "inputs", "brief.md"), "A deck about PC2963");
	fs.writeFileSync(path.join(taskFolderOf(DELEGATED_TASK), "draft.md"), "Draft PC2964");
	await row("a task the deleted answer started with its delegate_task call, never added to the chat as a card: its note and its folder go with the message", async () => {
		expectCodes(["PC2961", "PC2962", "PC2963", "PC2964"], []);
		await gone(delegated, { item: "i_dt_a" });
		expectCodes([], ["PC2961", "PC2962", "PC2963", "PC2964"]);
	});

	// A later delegate_task call that failed, its error naming a task started earlier: it started nothing.
	const failedDelegation = await rooms.room("Delete Failed Delegation Room");
	const EARLIER_TASK = "tsk-fd2971";
	await say(failedDelegation, `Start the deck PC2971`, "i_fd_a");
	await taskCard(failedDelegation, EARLIER_TASK, "k_fd_a");
	const earlierNote = path.join(rooms.roomDir(failedDelegation.id), "runtime", "task-ledger", `${EARLIER_TASK}.json`);
	fs.mkdirSync(path.dirname(earlierNote), { recursive: true });
	fs.writeFileSync(earlierNote, JSON.stringify({ schemaVersion: 1, taskId: EARLIER_TASK, roomId: failedDelegation.id, conversationId: failedDelegation.conversationId, templateId: "deck", templateVersion: 1, title: "Deck PC1971", startedAt: new Date().toISOString(), outcome: "ok", artifacts: [] }));
	fs.mkdirSync(path.join(taskFolderOf(EARLIER_TASK), "inputs"), { recursive: true });
	fs.writeFileSync(path.join(taskFolderOf(EARLIER_TASK), "inputs", "brief.md"), "A deck about PC1972");
	await say(failedDelegation, "Another deck like it PC2972", "i_fd_b");
	failedDelegation.close();
	const failedCwd = path.join(rooms.home, "cwd-failed-delegation");
	fs.mkdirSync(failedCwd, { recursive: true });
	const failedSession = agents.openPersistentAgentPiSessionManager(failedDelegation.id, recordOf(failedDelegation).runtime, failedCwd);
	failedSession.appendMessage({ role: "assistant", content: [{ type: "toolCall", id: "c_fd", name: "delegate_task", arguments: { template: EARLIER_TASK, brief: "Another deck." } }], api: "openai-completions", provider: "smoke", model: "smoke", usage, stopReason: "toolUse", timestamp: Date.now() } as any);
	failedSession.appendMessage({ role: "toolResult", toolCallId: "c_fd", toolName: "delegate_task", content: [{ type: "text", text: `"${EARLIER_TASK}" is not a specialist template.` }], isError: true, timestamp: Date.now() } as any);
	await row("a later delegate_task call that failed, its error naming a task started earlier: deleted, the earlier task's note and card stay", async () => {
		await gone(failedDelegation, { item: "i_fd_b" });
		expectCodes(["PC1971", "PC1972", "PC2971"], ["PC2972"]);
		assert(fs.existsSync(earlierNote) && shownOf(failedDelegation).includes("k_fd_a"), "the earlier task's note, its folder and its card stay");
	});

	const first = await rooms.room("Delete All Room");
	await say(first, "From the earlier chat PC2201", "i_all_a");
	await say(first, "Also there PC2202", "i_all_b");
	const FIRST_RUN = `bg_${"f".repeat(32)}`;
	const firstRecord = recordOf(first);
	assert((await rooms.json(`/api/persistent-agents/${first.id}/threads/${first.conversationId}`, "PUT", { ...firstRecord, items: [...firstRecord.items, { kind: "user", id: `sched_${FIRST_RUN}`, text: "Scheduled PC2205", ts: Date.now() }, { kind: "assistant", id: `sched_${FIRST_RUN}-a1`, text: "The run's answer names PC2205" }] })).status === 200, "a scheduled message and its answer join the earlier chat");
	first.close();
	const all = new SizeLimitRoom(rooms, first.id, "conv_all_second");
	assert((await rooms.json(`/api/persistent-agents/${all.id}/threads/${all.conversationId}`, "PUT", { state: "active", origin: "launcher", model: recordOf(first).model, items: [] })).status === 200, "a second conversation opens");
	assert(await withRoomSaveLock(all.id, () => adoptConversationLocked(all.id, all.conversationId, first.conversationId)), "the earlier one becomes a part of it");
	await all.connect();
	await say(all, "In the chat now PC2203", "i_all_c");
	await say(all, "And here PC2204", "i_all_d");
	await row("a message in an earlier conversation read in place goes from that conversation's own files, and the room's recall no longer finds it", async () => {
		expectCodes(["PC2201", "PC2202", "PC2203", "PC2204"], []);
		assert(found(all, "PC2201") && found(all, "PC2202"), "recall finds both before");
		await gone(all, { item: "i_all_a" });
		assert(!found(all, "PC2201") && found(all, "PC2202"), "recall finds only what stayed");
		expectCodes(["PC2202", "PC2203", "PC2204"], ["PC2201"]);
	});
	// The earlier conversation's own copies, each kept under its own id: a scheduled run, a held copy, a turn piece, the stream trace and Remember's folder.
	const appState = path.dirname(path.dirname(rooms.roomDir(first.id)));
	const firstRun = path.join(appState, "background-runs", "runs", FIRST_RUN);
	fs.mkdirSync(firstRun, { recursive: true });
	fs.writeFileSync(path.join(firstRun, "run.json"), JSON.stringify({ runId: FIRST_RUN, status: "succeeded", target: { threadId: first.conversationId }, scope: { roomId: first.id } }));
	fs.writeFileSync(path.join(firstRun, "input.md"), "Scheduled PC2205");
	fs.writeFileSync(path.join(firstRun, "output.md"), "The answer names PC2205");
	const firstRuntime = path.join(rooms.roomDir(first.id), "runtime");
	const plant = (file: string, text: string) => {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, text);
	};
	plant(path.join(firstRuntime, "held-messages", `${first.conversationId}.json`), JSON.stringify({ schemaVersion: 1, messages: [{ id: "held_all", text: "Held PC2206", from: "i_all_b" }] }));
	plant(path.join(firstRuntime, "turn-pieces", `${first.conversationId}.kept.json`), JSON.stringify({ schemaVersion: 1, value: { key: "i_all_b", own: [{ kind: "assistant", id: "a_all", text: "Landing PC2207" }] } }));
	plant(path.join(appState, "stream-traces", first.id, `${first.conversationId}.jsonl`), `{"text":"Traced PC2208"}\n`);
	plant(path.join(firstRuntime, "remember", first.conversationId, "parts.json"), `{"parts":[{"text":"Learning PC2209"}]}`);
	// A scheduled run's line right after her message's answer, as a record whose run message went may hold it, its status torn.
	const runLine = await rooms.room("Delete Run Line Room");
	await say(runLine, "Before the run PC1931", "i_rl_message");
	const RUN_LINE = `bg_${"a".repeat(32)}`;
	const runLineRecord = recordOf(runLine);
	assert((await rooms.json(`/api/persistent-agents/${runLine.id}/threads/${runLine.conversationId}`, "PUT", { ...runLineRecord, items: [...runLineRecord.items, { kind: "system", id: `scheduled-failure-${RUN_LINE}`, text: "Scheduled background task failed before an assistant response was saved.", level: "error" }] })).status === 200, "the run's line joins the chat");
	assert(shownOf(runLine).includes(`scheduled-failure-${RUN_LINE}`), `the run's line is on the screen before the delete, got ${JSON.stringify(shownOf(runLine))}`);
	const runLineDir = path.join(path.dirname(path.dirname(rooms.roomDir(runLine.id))), "background-runs", "runs", RUN_LINE);
	fs.mkdirSync(runLineDir, { recursive: true });
	fs.writeFileSync(path.join(runLineDir, "run.json"), "{");
	fs.writeFileSync(path.join(runLineDir, "input.md"), "Scheduled PC1932");
	await row("a scheduled run's line right after her message's answer, its run's status torn: the message goes, and the run's line and words stay", async () => {
		const taken = await gone(runLine, { item: "i_rl_message" });
		assert(taken.includes("i_rl_message") && !taken.some((id) => id.startsWith("scheduled-")), `the message goes and the run's line stays, got ${JSON.stringify(taken)}`);
		const shown = [...(await earlierShown(runLine)), ...shownOf(runLine)];
		assert(shown.includes(`scheduled-failure-${RUN_LINE}`) && !shown.includes("i_rl_message"), `the run's line stays in the chat, got ${JSON.stringify(shown)}`);
		expectCodes(["PC1932"], ["PC1931"]);
	});
	// A message held between its arrival and its turn's start (testPromptStartDelayMs), as a session's bind again holds it.
	const onItsWay = await rooms.room("Delete Message Waiting Room");
	await say(onItsWay, "Before the wait PC1961", "i_ow_old");
	await row("a delete while a message waits for its turn: refused, and that message's answer never reads the deleted words", async () => {
		onItsWay.close();
		await onItsWay.connect("&testPromptStartDelayMs=10000");
		const from = { requests: rooms.gateway.requests.length, frames: onItsWay.framesFrom(0).length };
		const sentFrom = rooms.gateway.sent.length;
		onItsWay.send({ type: "prompt", text: "While it waits PC1962", id: "i_ow_new", shown: { text: "While it waits PC1962", files: [] } });
		await binRefused(onItsWay, "i_ow_old");
		const refused = await remove(onItsWay, { item: "i_ow_old" });
		assert(!sentSince(sentFrom, "PC1962"), "the delete was asked before the message's turn began");
		assert(refused.status === 409 && refused.body?.code === "answer_running", `refused while the message waits, got ${refused.status} ${JSON.stringify(refused.body)}`);
		await onItsWay.ended(from, "the waiting message");
		assert((await gone(onItsWay, { item: "i_ow_old" })).includes("i_ow_old"), "the delete goes once the answer has landed");
		onItsWay.close();
		await onItsWay.connect();
		const sent = await sentNext(onItsWay, "i_ow_next");
		assert(!sent.some((message) => message.text.includes("PC1961")) && sent.some((message) => message.text.includes("PC1962")), `the next message sends the model the one that waited and not the deleted one, got ${JSON.stringify(sent)}`);
	});
	// The same from a second window: the room's live handle is the newest window's, while the message waits in the older one.
	const twoWindows = await rooms.room("Delete Two Windows Room");
	await say(twoWindows, "Before the wait PC1971", "i_tw_old");
	await row("a delete from a second window while a message waits for its turn in the first: refused, and that message's answer never reads the deleted words", async () => {
		twoWindows.close();
		await twoWindows.connect("&testPromptStartDelayMs=10000");
		const from = { requests: rooms.gateway.requests.length, frames: twoWindows.framesFrom(0).length };
		const sentFrom = rooms.gateway.sent.length;
		twoWindows.send({ type: "prompt", text: "While it waits PC1972", id: "i_tw_new", shown: { text: "While it waits PC1972", files: [] } });
		await binRefused(twoWindows, "i_tw_old");
		const second = new SizeLimitRoom(rooms, twoWindows.id, twoWindows.conversationId);
		await second.connect();
		const refused = await remove(second, { item: "i_tw_old" });
		assert(!sentSince(sentFrom, "PC1972"), "the delete was asked before the message's turn began");
		assert(refused.status === 409 && refused.body?.code === "answer_running", `refused while the message waits in the other window, got ${refused.status} ${JSON.stringify(refused.body)}`);
		await twoWindows.ended(from, "the waiting message");
		assert((await gone(second, { item: "i_tw_old" })).includes("i_tw_old"), "the delete goes once the answer has landed");
		second.close();
		twoWindows.close();
		await twoWindows.connect();
		const sent = await sentNext(twoWindows, "i_tw_next");
		assert(!sent.some((message) => message.text.includes("PC1971")) && sent.some((message) => message.text.includes("PC1972")), `the next message sends the model the one that waited and not the deleted one, got ${JSON.stringify(sent)}`);
	});

	// An answer still being written in the older window, while the newer window's handle is the room's live one.
	const olderWriting = await rooms.room("Delete Older Window Answer Room");
	await say(olderWriting, "Before the answer PC1981", "i_ow2_old");
	await row("a delete from a second window while the first window's answer is still being written: refused, and once it lands the delete goes and the first window's next message sends none of the words", async () => {
		const from = { requests: rooms.gateway.requests.length, frames: olderWriting.framesFrom(0).length };
		olderWriting.send({ type: "prompt", text: `Please ${HOLD} PC1982`, id: "i_ow2_held", shown: { text: `Please ${HOLD} PC1982`, files: [] } });
		await waitUntil(() => heldBack.length > 0, "the first window's answer is being written");
		const second = new SizeLimitRoom(rooms, olderWriting.id, olderWriting.conversationId);
		await second.connect();
		try {
			const refused = await remove(second, { item: "i_ow2_old" });
			assert(refused.status === 409 && refused.body?.code === "answer_running", `refused while the other window's answer is written, got ${refused.status} ${JSON.stringify(refused.body)}`);
			assert(shownOf(olderWriting).includes("i_ow2_old"), "nothing changed");
		} finally {
			letAnswersGo();
		}
		await olderWriting.ended(from, "the first window's answer");
		await waitUntil(async () => (await post(second, { item: "i_ow2_old", preview: true })).status === 200, "the delete can go once the answer has landed");
		assert((await gone(second, { item: "i_ow2_old" })).includes("i_ow2_old"), "the delete goes");
		second.close();
		const sent = await sentNext(olderWriting, "i_ow2_next");
		assert(!sent.some((message) => message.text.includes("PC1981")) && sent.some((message) => message.text.includes("PC1982")), `the first window's next message sends the answer it wrote and not the deleted message, got ${JSON.stringify(sent)}`);
	});

	await row("a scheduled run's message and its answer: each is refused with one sentence, and nothing changes", async () => {
		const before = JSON.stringify([recordOf(first), recordOf(all), entriesOf(all)]);
		for (const item of [`sched_${FIRST_RUN}`, `sched_${FIRST_RUN}-a1`]) {
			const refused = await post(all, { item, holder: first.conversationId });
			assert(refused.status === 409 && refused.body?.code === "delete_not_typed" && refused.body?.error === DELETE_NOT_TYPED, `${item} is refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
		}
		assert(JSON.stringify([recordOf(first), recordOf(all), entriesOf(all)]) === before, "nothing changed");
		expectCodes(["PC2205"], []);
	});
	await row("a message of an earlier conversation read in place: its held copy, its kept landing, the conversation's stream trace and Remember's folder there go with it; a scheduled run's words and another room's stay, and the chat goes on", async () => {
		expectCodes(["PC2202", "PC2205", "PC2206", "PC2207", "PC2208", "PC2209"], []);
		await gone(all, { item: "i_all_b", holder: first.conversationId });
		expectCodes(["PC1001", "PC1002", "PC1102", "PC2203", "PC2204", "PC2205"], ["PC2202", "PC2206", "PC2207", "PC2208", "PC2209"]);
		const sent = await sentNext(all, "i_all_next");
		assert(!JSON.stringify(sent).includes("PC2202") && sent.filter((message) => message.role === "user").every((message) => message.text.trim()), "the model is sent none of it, and no empty message");
	});

	// An earlier conversation that had closed parts of its own when it was read in place: the chat shows those too.
	const nestedFirst = await rooms.room("Delete Nested Room");
	await say(nestedFirst, "In its own earlier part PC2301", "i_ns_old");
	await say(nestedFirst, "Also in that part PC2304", "i_ns_old_b");
	await withRoomSaveLock(nestedFirst.id, () => closeLiveSegmentLocked(nestedFirst.id, nestedFirst.conversationId, { reason: "items" }));
	nestedFirst.close();
	await nestedFirst.connect();
	await say(nestedFirst, "Later in that chat PC2302", "i_ns_late");
	nestedFirst.close();
	const nested = new SizeLimitRoom(rooms, nestedFirst.id, "conv_nested_second");
	assert((await rooms.json(`/api/persistent-agents/${nested.id}/threads/${nested.conversationId}`, "PUT", { state: "active", origin: "launcher", model: recordOf(nestedFirst).model, items: [] })).status === 200, "a second conversation opens");
	assert(await withRoomSaveLock(nested.id, () => adoptConversationLocked(nested.id, nested.conversationId, nestedFirst.conversationId)), "the earlier one becomes a part of it");
	await nested.connect();
	await say(nested, "In the chat now PC2303", "i_ns_now");
	await row("a message in an earlier conversation's own closed part, which the chat shows, goes from that part's files", async () => {
		assert((await earlierShown(nested)).includes("i_ns_old"), "the chat shows it");
		expectCodes(["PC2301", "PC2302", "PC2303", "PC2304"], []);
		const removed = await gone(nested, { item: "i_ns_old" });
		assert(removed.includes("i_ns_old"), `it is reported gone, got ${JSON.stringify(removed)}`);
		assert(!(await earlierShown(nested)).includes("i_ns_old"), "the chat no longer shows it");
		expectCodes(["PC2302", "PC2303", "PC2304"], ["PC2301"]);
	});

	// A close a cut left half done: its part's file holds the closed items, while the live record still shows them too.
	const cutRoom = await rooms.room("Delete Cut Close Room");
	await say(cutRoom, "Keep PC3601 before it", "i_cut_before");
	await say(cutRoom, "The cut code PC3602", "i_cut_message");
	await say(cutRoom, "Keep PC3603 after it", "i_cut_after");
	await row("a message in a part whose close a cut left half done: it goes from that part's file too, and no earlier part shows it", async () => {
		const marks = `${path.join(rooms.roomDir(cutRoom.id), recordOf(cutRoom).runtime.sessionFileRelPath)}.marks.json`;
		fs.writeFileSync(marks, "{ not marks");
		let stopped = false;
		try {
			await withRoomSaveLock(cutRoom.id, () => closeLiveSegmentLocked(cutRoom.id, cutRoom.conversationId, { reason: "items" }));
		} catch {
			stopped = true;
		} finally {
			fs.rmSync(marks, { force: true });
		}
		const part = path.join(rooms.roomDir(cutRoom.id), "runtime", "segments", cutRoom.conversationId, "000001.json");
		assert(stopped && fs.existsSync(part) && fs.readFileSync(part, "utf-8").includes("PC3602"), "the close stopped half done, its part holding the message");
		assert(shownOf(cutRoom).includes("i_cut_message"), "the live record still shows it");
		const removed = await gone(cutRoom, { item: "i_cut_message" });
		assert(removed.includes("i_cut_message"), `it is reported gone, got ${JSON.stringify(removed)}`);
		assert(!(await earlierShown(cutRoom)).includes("i_cut_message") && !shownOf(cutRoom).includes("i_cut_message"), "no part of the chat shows it");
		expectCodes(["PC3601", "PC3603"], ["PC3602"]);
	});
	const cutAll = await rooms.room("Delete Cut Close All Room");
	await say(cutAll, "The first cut code PC3611", "i_ca_first");
	await say(cutAll, "The second cut code PC3612", "i_ca_second");
	cutAll.close();
	// A summary whose kept tail starts after her newest message: the close puts every screen item in its part.
	const cutAllEntries = entriesOf(cutAll);
	const cutAllNewest = cutAllEntries.map((entry) => entry.type === "message" && entry.message?.role === "user").lastIndexOf(true);
	const cutAllKept = cutAllEntries.slice(cutAllNewest + 1).find((entry) => entry.type === "message")!.id;
	const cutAllCwd = path.join(rooms.home, "cwd-cut-all");
	fs.mkdirSync(cutAllCwd, { recursive: true });
	agents.openPersistentAgentPiSessionManager(cutAll.id, recordOf(cutAll).runtime, cutAllCwd).appendCompaction("Summary: the code PC3613 came up.", cutAllKept, 0);
	await row("a message of a chat whose close a cut left half done, every message in its part: it is read once, and it goes with the summary covering it", async () => {
		const marks = `${path.join(rooms.roomDir(cutAll.id), recordOf(cutAll).runtime.sessionFileRelPath)}.marks.json`;
		fs.writeFileSync(marks, "{ not marks");
		let stopped = false;
		try {
			await withRoomSaveLock(cutAll.id, () => closeLiveSegmentLocked(cutAll.id, cutAll.conversationId, { reason: "items" }));
		} catch {
			stopped = true;
		} finally {
			fs.rmSync(marks, { force: true });
		}
		const part = path.join(rooms.roomDir(cutAll.id), "runtime", "segments", cutAll.conversationId, "000001.json");
		assert(stopped && fs.existsSync(part) && JSON.parse(fs.readFileSync(part, "utf-8")).items.some((item: any) => item.id === "i_ca_second"), "the close stopped half done, its part holding her newest message");
		assert(shownOf(cutAll).includes("i_ca_second"), "the live record still shows the messages");
		const removed = await gone(cutAll, { item: "i_ca_first" });
		assert(removed.includes("i_ca_first") && !removed.includes("i_ca_second"), `the one message is reported gone, got ${JSON.stringify(removed)}`);
		expectCodes(["PC3612"], ["PC3611", "PC3613"]);
	});

	/** A chat whose earlier conversation, read in place, has a message with the same id as one of the open conversation's. */
	const sameIdRoom = async (name: string, second: string, earlier: Array<[string, string]>, now: string): Promise<{ room: SizeLimitRoom; earlierId: string }> => {
		const before = await rooms.room(name);
		for (const [text, id] of earlier) await say(before, text, id);
		before.close();
		const room = new SizeLimitRoom(rooms, before.id, second);
		assert((await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`, "PUT", { state: "active", origin: "launcher", model: recordOf(before).model, items: [] })).status === 200, "a second conversation opens");
		assert(await withRoomSaveLock(room.id, () => adoptConversationLocked(room.id, room.conversationId, before.conversationId)), "the earlier one becomes a part of it");
		await room.connect();
		await say(room, now, "i_same");
		return { room, earlierId: before.conversationId };
	};
	const sameItem = await sameIdRoom("Delete Same Id Room", "conv_same_item_second", [["The earlier same-id code PC3701", "i_same"]], "The open same-id code PC3702");
	await row("a message in an earlier conversation read in place, with the same id as one in the open conversation: that one goes, and the open one's stays", async () => {
		expectCodes(["PC3701", "PC3702"], []);
		const done = await post(sameItem.room, { item: "i_same", holder: sameItem.earlierId });
		assert(done.status === 200 && done.body?.removedFrom?.[sameItem.earlierId]?.includes("i_same") && !done.body.removedFrom[sameItem.room.conversationId]?.includes("i_same"), `the earlier one is reported gone, got ${done.status} ${JSON.stringify(done.body)}`);
		expectCodes(["PC3702"], ["PC3701"]);
		assert(shownOf(sameItem.room).includes("i_same"), "the open conversation still shows its message");
	});

	const unlisted = await rooms.room("Delete Unlisted Room");
	await say(unlisted, "In a closed part PC1701", "i_ul_old");
	await withRoomSaveLock(unlisted.id, () => closeLiveSegmentLocked(unlisted.id, unlisted.conversationId, { reason: "items" }));
	unlisted.close();
	await unlisted.connect();
	await say(unlisted, "Live PC1702", "i_ul_new");
	await row("closed parts that can't be listed: a delete of a message in one is refused, and nothing changes", async () => {
		const dir = path.join(rooms.roomDir(unlisted.id), "runtime", "segments", unlisted.conversationId);
		// A file in the folder's place can't be listed on any system; a folder that may not be listed only where permissions hold.
		const spoils: Array<[() => void, () => void]> = [[() => { fs.renameSync(dir, `${dir}.aside`); fs.writeFileSync(dir, ""); }, () => { fs.rmSync(dir); fs.renameSync(`${dir}.aside`, dir); }]];
		if (permissionsBite) spoils.push([() => fs.chmodSync(dir, 0o300), () => fs.chmodSync(dir, 0o700)]); // portability-ok: skipped on Windows and for root, above
		for (const [spoil, mend] of spoils) {
			spoil();
			try {
				const refused = await remove(unlisted, { item: "i_ul_old" });
				assert(refused.status >= 400, `refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
			} finally {
				mend();
			}
			expectCodes(["PC1701", "PC1702"], []);
			assert(shownOf(unlisted).includes("i_ul_new"), "the chat is as it was");
		}
	});

	// Copies a kill left before a rename, a held copy and a task's note go with the messages they hold.
	const copies = await rooms.room("Delete Copies Room");
	await say(copies, "In a closed part PC2801", "i_cp_old");
	await withRoomSaveLock(copies.id, () => closeLiveSegmentLocked(copies.id, copies.conversationId, { reason: "items" }));
	copies.close();
	await copies.connect();
	await say(copies, "Live PC2802", "i_cp_new");
	const segmentsOf = path.join(rooms.roomDir(copies.id), "runtime", "segments", copies.conversationId);
	fs.writeFileSync(path.join(segmentsOf, "000001.json.tmp-999-1"), `{"items":[{"text":"In a closed part PC2801"}]}`);
	fs.writeFileSync(path.join(segmentsOf, ".000001.json.tmp-999-2"), `{"items":[{"text":"In a closed part PC2801"}]}`);
	// A held copy of her message in a list a cut left torn, and a task's note with the copy a kill left before its rename.
	const heldList = path.join(rooms.roomDir(copies.id), "runtime", "held-messages", `${copies.conversationId}.json`);
	const heldWhole = JSON.stringify({ schemaVersion: 1, messages: [{ id: "held_cp", text: "Held PC2804", from: "i_cp_new" }] });
	fs.mkdirSync(path.dirname(heldList), { recursive: true });
	fs.writeFileSync(heldList, heldWhole.slice(0, -1));
	const TASK = "tsk-cp2805";
	const ledger = path.join(rooms.roomDir(copies.id), "runtime", "task-ledger");
	const taskNote = JSON.stringify({ schemaVersion: 1, taskId: TASK, roomId: copies.id, conversationId: copies.conversationId, templateId: "deck", templateVersion: 1, title: "Deck PC2805", startedAt: new Date().toISOString(), outcome: "ok", artifacts: [] });
	fs.mkdirSync(ledger, { recursive: true });
	fs.writeFileSync(path.join(ledger, `${TASK}.json`), taskNote);
	fs.writeFileSync(path.join(ledger, `${TASK}.json.tmp-999`), taskNote);
	await say(copies, `Start the deck ${TASK}`, "i_cp_task");
	await taskCard(copies, TASK, "k_cp_task");
	// A task's note a cut left torn, named in the chat, and the running and kept turn pieces torn too, each with words.
	const TORN_TASK = "tsk-cp2806";
	await say(copies, `Start the deck ${TORN_TASK}`, "i_cp_torn_task");
	await taskCard(copies, TORN_TASK, "k_cp_torn_task");
	fs.writeFileSync(path.join(ledger, `${TORN_TASK}.json`), JSON.stringify({ schemaVersion: 1, taskId: TORN_TASK, roomId: copies.id, conversationId: copies.conversationId, title: "Deck PC2806" }).slice(0, -1));
	const pieces = path.join(rooms.roomDir(copies.id), "runtime", "turn-pieces");
	fs.mkdirSync(pieces, { recursive: true });
	fs.writeFileSync(path.join(pieces, `${copies.conversationId}.kept.json`), JSON.stringify({ schemaVersion: 1, value: { key: "i_cp_new", own: [{ kind: "assistant", id: "a_cp", text: "Landing PC2807" }] } }).slice(0, -2));
	fs.writeFileSync(path.join(pieces, `${copies.conversationId}.running.json`), JSON.stringify({ schemaVersion: 1, value: { turnId: "t_cp", key: "i_cp_new", own: [{ kind: "assistant", id: "a_cp", text: "Running PC2808" }] } }).slice(0, -2));
	await row("a part's or a task note's copy a kill left, and a task note or a turn piece that can't be read, go with the messages they hold; a held list that can't be read leaves its copy owed, and the room takes messages, until it can be read", async () => {
		const first = await post(copies, { item: "i_cp_new" });
		assert(first.status === 200 && first.body?.copyLeft === true, `the message goes and she is told a copy is left, got ${first.status} ${JSON.stringify(first.body)}`);
		assert(holding("PC2804").length > 0, "the held copy waits");
		fs.writeFileSync(heldList, heldWhole);
		for (const item of ["i_cp_new", "i_cp_old", "i_cp_task", "i_cp_torn_task"]) await gone(copies, { item });
		expectCodes([], ["PC2801", "PC2802", "PC2804", "PC2805", "PC2806", "PC2807", "PC2808"]);
	});

	const notes = await rooms.room("Delete Notes Room");
	await say(notes, "FACT the locker is PC1302. Thanks", "i_nt_undone");
	await learn(notes);
	// Undo takes the learn's note out of memory; its words stay where Undo keeps them, to bring it back.
	const learnSave = (await import("../src/memory-changes.js")).readChangeSaves(agents.createPersistentAgentInstance(notes.id)).find((save) => save.kind === "chat-learn")?.saveId;
	assert((await rooms.json(`/api/persistent-agents/${notes.id}/memory/undo`, "POST", { saveId: learnSave })).status === 200, "the learn is undone");
	await say(notes, "FACT the badge is PC1301. Thanks", "i_nt_alone");
	await learn(notes);
	await row("a note made only from the message stays in memory and on disk after the delete, and so do the words of one an Undo took out; the question counts no notes", async () => {
		const memoryFile = path.join(rooms.roomDir(notes.id), "L1b", "current.md");
		assert(notesOf(notes).some((note) => note.text.includes("PC1301")) && !notesOf(notes).some((note) => note.text.includes("PC1302")), `one note is in memory and the undone one is not (the row's setup), got ${JSON.stringify(notesOf(notes).map((note) => note.text))}`);
		const asked = await post(notes, { item: "i_nt_alone", preview: true });
		assert(asked.status === 200 && !("notes" in asked.body), `the question counts no notes, got ${asked.status} ${JSON.stringify(asked.body)}`);
		await gone(notes, { item: "i_nt_alone" });
		await gone(notes, { item: "i_nt_undone" });
		assert(notesOf(notes).some((note) => note.text.includes("PC1301")) && holding("PC1301").includes(path.relative(rooms.home, memoryFile)), `the note stays in memory and in its file, got ${JSON.stringify(holding("PC1301"))}`);
		assert(holding("PC1302").length > 0, "the undone note's words stay where Undo keeps them");
		assert(!JSON.stringify(entriesOf(notes)).includes("PC1301") && !JSON.stringify(entriesOf(notes)).includes("PC1302"), "the messages are gone from the chat");
	});
	await row("a delete with a choice about notes is refused, ticked or not, and nothing changes", async () => {
		await say(notes, "FACT the desk is PC1303. Thanks", "i_nt_choice");
		const before = JSON.stringify([recordOf(notes), entriesOf(notes), notesOf(notes)]);
		for (const choice of [true, false]) {
			const refused = await post(notes, { item: "i_nt_choice", notes: choice });
			assert(refused.status === 400, `refused with notes: ${choice}, got ${refused.status} ${JSON.stringify(refused.body)}`);
		}
		assert(JSON.stringify([recordOf(notes), entriesOf(notes), notesOf(notes)]) === before, "nothing changed");
	});
	await row("a delete of a span of time is refused, all of it or since a time, and nothing changes", async () => {
		const before = JSON.stringify([recordOf(notes), entriesOf(notes)]);
		for (const body of [{ since: 0 }, { since: 0, upTo: "i_nt_choice" }, { since: Date.now() - 3_600_000, upTo: "i_nt_choice" }, { since: 0, preview: true }, { item: "i_nt_choice", since: 0 }, { item: "i_nt_choice", upTo: "i_nt_choice" }]) {
			const refused = await post(notes, body);
			assert(refused.status === 400, `refused: ${JSON.stringify(body)}, got ${refused.status} ${JSON.stringify(refused.body)}`);
		}
		assert(JSON.stringify([recordOf(notes), entriesOf(notes)]) === before, "nothing changed");
	});

	await row("a delete while the room learns from the message: nothing of it comes back", async () => {
		const learning = await rooms.room("Delete Learn Room");
		await say(learning, "FACT the gate is PC2401. Thanks", "i_ln_gone");
		await say(learning, "FACT the lobby is PC1401. Thanks", "i_ln_kept");
		rooms.gateway.answerLearns = true;
		rooms.gateway.holdLearns = true;
		requestLearn(learning.id, learning.conversationId, "now");
		await waitUntil(() => rooms.gateway.heldLearns.length > 0, "the learn reads the chat");
		await gone(learning, { item: "i_ln_gone" });
		rooms.gateway.letLearnsGo();
		await learn(learning);
		expectCodes(["PC1401"], ["PC2401"]);
		assert(notesOf(learning).some((note) => note.text.includes("PC1401")), "what stayed is learned");
	});

	await row("a learn's change to a note, held for her because she changed the note while it ran: it stays, waiting for her pick, after the message it came from is deleted", async () => {
		const holding = await rooms.room("Delete Held Room");
		await say(holding, "FACT the porch is PC1591. Thanks", "i_hd_first");
		await learn(holding);
		const porch = () => notesOf(holding).find((note) => note.text.includes("PC1591"));
		assert(porch(), "the note was learned (the row's setup)");
		await say(holding, "The porch moved, it is PC2591 now", "i_hd_gone");
		await heldChange(holding, "PC1591", "PC2591", "chat-learn_earlier_build");
		const held = path.join(rooms.roomDir(holding.id), "runtime", "memory-held.json");
		assert(fs.existsSync(held) && fs.readFileSync(held, "utf-8").includes("PC2591"), "the change waits for her pick (the row's setup)");
		const waitingBefore = fs.readFileSync(held, "utf-8");
		await gone(holding, { item: "i_hd_gone" });
		assert(fs.readFileSync(held, "utf-8") === waitingBefore, "the change still waits for her pick, as it was");
		assert(!JSON.stringify(entriesOf(holding)).includes("PC2591") && JSON.stringify(entriesOf(holding)).includes("PC1591"), "the message is gone from the chat, and the one before stays");
	});

	/**
	 * A learn's change to the note with `kept`, from her message with `goes`, waiting for her pick: she changed the note
	 * while the learn ran. Builds of 2 to 9 December left such changes; a learn now keeps off a note she changed, so the
	 * change is written here as those builds wrote it, for the learn `runId`.
	 */
	async function heldChange(room: SizeLimitRoom, kept: string, goes: string, runId: string): Promise<void> {
		const topic = loadMemoryDocument(room.id, { migrate: false }).doc.topics.find((each) => each.entries.some((entry) => entry.text.includes(kept)))!;
		const entry = topic.entries.find((each) => each.text.includes(kept))!;
		const edited = await rooms.json(`/api/persistent-agents/${room.id}/memory/entries/${entry.id}`, "PUT", { text: `It is ${kept}, as she says.` });
		assert(edited.status === 200, `she changes the note, got ${edited.status}`);
		const side = (text: string) => ({ topic: topic.title, section: topic.section, entry: { ...entry, text } });
		const at = new Date().toISOString();
		const change = { id: `held_${runId}`, runKind: "chat-learn", runId, noteId: entry.id, readAt: at, heldAt: at, unseen: true, hers: side(`It is ${kept}, as she says.`), run: side(`It is ${goes}.`), why: "changed-since" };
		fs.writeFileSync(path.join(rooms.roomDir(room.id), "runtime", "memory-held.json"), JSON.stringify({ schemaVersion: 1, held: [change] }));
	}

	await row("a learn cut right after it left a change waiting for her pick, before it noted what the change came from: deleted with the message", async () => {
		const cutting = await rooms.room("Delete Held Cut Room");
		await say(cutting, "FACT the gate is PC1511. Thanks", "i_hc_first");
		await learn(cutting);
		await say(cutting, "The gate moved, it is PC2511 now", "i_hc_gone");
		// The learn is cut right after the step that held changes, so its journal still names it.
		rooms.gateway.learnExtra = (prompt) => {
			const shown = notesShownIn(prompt).find((each) => each.text.includes("PC1511"));
			const line = chatLinesOf(prompt).find((said) => said.text.includes("PC2511"));
			return shown && line ? [{ op: "change", id: shown.id, text: "It is PC2511.", sources: [line.ref] }] : [];
		};
		rooms.gateway.answerLearns = true;
		setMemoryApplyCutForTests("after-held");
		const journal = path.join(rooms.roomDir(cutting.id), "runtime", "learn", `${cutting.conversationId}.json`);
		const learnId = () => (fs.existsSync(journal) ? JSON.parse(fs.readFileSync(journal, "utf-8")).learn?.learnId : undefined);
		try {
			requestLearn(cutting.id, cutting.conversationId, "now");
			await waitUntil(() => learnId() && learnNowState(cutting.id, cutting.conversationId) !== "cant-run", "the learn is cut");
			// Its record names it before its call: the cut and the answers stay on until it has ended, or it is answered
			// and saves whole, or is refused and never reaches the cut.
			await queueRoomMemoryRun(cutting.id, async () => undefined);
		} finally {
			rooms.gateway.learnExtra = null;
			rooms.gateway.answerLearns = false;
			setMemoryApplyCutForTests(null);
		}
		assert(JSON.parse(fs.readFileSync(journal, "utf-8")).learn?.parts.every((part: { state: string }) => part.state === "done"), "the learn was answered, and cut at its save (the row's setup)");
		await heldChange(cutting, "PC1511", "PC2511", learnId());
		assert(learnNowState(cutting.id, cutting.conversationId) === "ready", "the cut learn noted nothing as learned (the row's setup)");
		await gone(cutting, { item: "i_hc_gone" });
		expectCodes(["PC1511"], ["PC2511"]);
	});

	await row("a change waiting for her pick whose sources an earlier version never noted: it stays after a message of the chat it was learned from is deleted", async () => {
		const older = await rooms.room("Delete Held Older Room");
		await say(older, "FACT the shed key is PC1521. Thanks", "i_ho_first");
		await learn(older);
		await say(older, "The shed key changed, it is PC2521 now", "i_ho_gone");
		await heldChange(older, "PC1521", "PC2521", "chat-learn_earlier_build");
		const journal = path.join(rooms.roomDir(older.id), "runtime", "learn", `${older.conversationId}.json`);
		const goneEntries = entriesOf(older).filter((entry) => JSON.stringify(entry.message?.content ?? "").includes("PC2521")).map((entry) => entry.id);
		fs.writeFileSync(journal, JSON.stringify({ ...(fs.existsSync(journal) ? JSON.parse(fs.readFileSync(journal, "utf-8")) : { schemaVersion: 1 }), learnIds: ["chat-learn_earlier_build"], heldFrom: [{ runId: "chat-learn_earlier_build", noteId: notesOf(older).find((note) => note.text.includes("PC1521"))!.id, entryIds: goneEntries }] }));
		// As an earlier version left the learn's journal: the run named, what its waiting changes rest on not noted.
		const { heldFrom, ...rest } = JSON.parse(fs.readFileSync(journal, "utf-8"));
		assert(Array.isArray(heldFrom) && rest.learnIds?.length > 0, "the learn noted its run and what its change rests on (the row's setup)");
		fs.writeFileSync(journal, JSON.stringify(rest));
		const held = path.join(rooms.roomDir(older.id), "runtime", "memory-held.json");
		const waitingBefore = fs.readFileSync(held, "utf-8");
		await gone(older, { item: "i_ho_gone" });
		assert(fs.readFileSync(held, "utf-8") === waitingBefore, "the change still waits for her pick, as it was");
		assert(!JSON.stringify(entriesOf(older)).includes("PC2521"), "the message is gone from the chat");
	});

	await row("a delete while Remember reads the message: its page is never kept", async () => {
		const reading = await rooms.room("Delete Remember Room");
		await say(reading, "FACT the vault is PC2403. Thanks", "i_rm_gone");
		await say(reading, "FACT the yard is PC1403. Thanks", "i_rm_kept");
		await rememberReading(reading, async () => {
			await gone(reading, { item: "i_rm_gone" });
			await rememberSays(reading, MESSAGE_DELETED_RUN_SENTENCE, "the read is thrown away, for the message deleted");
		});
		expectCodes(["PC1403"], ["PC2403"]);
	});

	await row("a delete while a Memorize reads the message's words: the run waiting on its card is discarded whole, and says why", async () => {
		const memorizing = await rooms.room("Delete Memorize Room");
		await say(memorizing, "FACT the shed is PC2981. Thanks", "i_mz_gone");
		// A page Remember saved from this chat: a Memorize reads her words in the chat behind it, then waits on its card.
		const l1b = path.join(rooms.roomDir(memorizing.id), "L1b", "current.md");
		const page = `### RC-0001 | CLOSED | 2026-12-01 | The shed\n<!-- rc_metadata: conversation_id=${memorizing.conversationId}; checkpoint_id=cp_mz -->\n\n**Session arc:** The shed.\n\n**Body:**\n- The shed came up.\n\n**Parked:**\nNone\n`;
		const text = fs.readFileSync(l1b, "utf-8");
		assert(/^## Recent Context$/m.test(text), "the notes have a Recent Context section");
		fs.writeFileSync(l1b, text.replace(/^## Recent Context$[\s\S]*?(?=^## |(?![\s\S]))/m, `## Recent Context\n\n${page}\n`));
		const started = await rooms.json(`/api/persistent-agents/${memorizing.id}/absorb/propose`, "POST", { assessmentMarkdown: "## Absorb assessment\n\n### What to remember\n\n- The shed.\n" });
		assert(started.status === 202, `Memorize starts, got ${started.status} ${JSON.stringify(started.body).slice(0, 200)}`);
		const runNow = async () => (await rooms.json(`/api/persistent-agents/${memorizing.id}/absorb/runs/${started.body.runId}`)).body;
		let before: any;
		await waitUntil(async () => !["prepass", "folding", "budget"].includes((before = await runNow())?.state), "the Memorize folds the page");
		assert(before?.state === "ready", `the Memorize waits on its card, got ${JSON.stringify(before).slice(0, 600)}`);
		await gone(memorizing, { item: "i_mz_gone" });
		const after = await runNow();
		assert(after?.state === "cancelled" && after.discardedByForget === true, `the Memorize is discarded, got ${JSON.stringify({ state: after?.state, discarded: after?.discardedByForget })}`);
		const journal = path.join(rooms.roomDir(memorizing.id), "runtime", "memorize-run.json");
		assert(!fs.existsSync(journal) || !fs.readFileSync(journal, "utf-8").includes("PC2981"), "the run's journal keeps none of her words");
	});

	await row("a Remember and a Memorize a delete throws away say a message was deleted, never that a note was forgotten", async () => {
		const both = await rooms.room("Delete Says Why Room");
		await say(both, "FACT the attic is PC2831. Thanks", "i_sw_gone");
		const l1b = path.join(rooms.roomDir(both.id), "L1b", "current.md");
		const page = `### RC-0001 | CLOSED | 2026-12-01 | The attic\n<!-- rc_metadata: conversation_id=${both.conversationId}; checkpoint_id=cp_sw -->\n\n**Session arc:** The attic.\n\n**Body:**\n- The attic came up.\n\n**Parked:**\nNone\n`;
		fs.writeFileSync(l1b, fs.readFileSync(l1b, "utf-8").replace(/^## Recent Context$[\s\S]*?(?=^## |(?![\s\S]))/m, `## Recent Context\n\n${page}\n`));
		const started = await rooms.json(`/api/persistent-agents/${both.id}/absorb/propose`, "POST", { assessmentMarkdown: "## Absorb assessment\n\n### What to remember\n\n- The attic.\n" });
		assert(started.status === 202, `Memorize starts, got ${started.status} ${JSON.stringify(started.body).slice(0, 200)}`);
		const runNow = async () => (await rooms.json(`/api/persistent-agents/${both.id}/absorb/runs/${started.body.runId}`)).body;
		await waitUntil(async () => !["prepass", "folding", "budget"].includes((await runNow())?.state), "the Memorize folds the page");
		const remembered = await rememberReading(both, async () => {
			await gone(both, { item: "i_sw_gone" });
			return rememberSays(both, MESSAGE_DELETED_RUN_SENTENCE, "Remember says a message was deleted");
		});
		const memorized = await runNow();
		assert(memorized?.discardedByForget === true && memorized.error === MESSAGE_DELETED_RUN_SENTENCE, `the Memorize says a message was deleted, got ${JSON.stringify({ discarded: memorized?.discardedByForget, error: memorized?.error })}`);
		const saved = await rooms.json(`/api/persistent-agents/${both.id}/absorb/approve`, "POST", { runId: started.body.runId });
		assert(saved.status === 409 && saved.body?.error === MESSAGE_DELETED_RUN_SENTENCE, `its Save says the same, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 300)}`);
		assert(![remembered.error, memorized.error, saved.body?.error].includes(MEMORY_RUN_FORGOTTEN_SENTENCE), "none says a note was forgotten");
	});

	await row("a Memorize started after a delete that still owes a copy goes on to its card through every later settle, and keeps it once the copy has gone", async () => {
		const later = await rooms.room("Delete Later Memorize Room");
		await say(later, "FACT the cellar is PC1995. Thanks", "i_lm_kept");
		await say(later, "Gone PC2995", "i_lm_gone");
		const heldList = path.join(rooms.roomDir(later.id), "runtime", "held-messages", `${later.conversationId}.json`);
		fs.mkdirSync(path.dirname(heldList), { recursive: true });
		fs.writeFileSync(heldList, "{");
		const owing = await post(later, { item: "i_lm_gone" });
		assert(owing.status === 200 && owing.body?.copyLeft === true, `the message goes and a copy is left, got ${owing.status} ${JSON.stringify(owing.body)}`);
		const l1b = path.join(rooms.roomDir(later.id), "L1b", "current.md");
		const page = `### RC-0001 | CLOSED | 2026-12-01 | The cellar\n<!-- rc_metadata: conversation_id=${later.conversationId}; checkpoint_id=cp_lm -->\n\n**Session arc:** The cellar.\n\n**Body:**\n- The cellar came up.\n\n**Parked:**\nNone\n`;
		fs.writeFileSync(l1b, fs.readFileSync(l1b, "utf-8").replace(/^## Recent Context$[\s\S]*?(?=^## |(?![\s\S]))/m, `## Recent Context\n\n${page}\n`));
		const started = await rooms.json(`/api/persistent-agents/${later.id}/absorb/propose`, "POST", { assessmentMarkdown: "## Absorb assessment\n\n### What to remember\n\n- The cellar.\n" });
		assert(started.status === 202, `Memorize starts, got ${started.status} ${JSON.stringify(started.body).slice(0, 200)}`);
		const settledRun = async () => {
			await rooms.json(`/api/persistent-agents/${later.id}/status`);
			return (await rooms.json(`/api/persistent-agents/${later.id}/absorb/runs/${started.body.runId}`)).body;
		};
		let run: any;
		await waitUntil(async () => !["prepass", "folding", "budget"].includes((run = await settledRun())?.state), "the Memorize folds the page");
		assert(run?.state === "ready" && run.discardedByForget !== true, `it waits on its card, got ${JSON.stringify({ state: run?.state, error: run?.error })}`);
		assert(fs.existsSync(owedIntent(later)), "the delete still owes its copy (the row's case)");
		fs.writeFileSync(heldList, JSON.stringify({ schemaVersion: 1, messages: [] }));
		run = await settledRun();
		assert(!fs.existsSync(owedIntent(later)), "the next settle finishes the delete");
		assert(run?.state === "ready" && run.discardedByForget !== true, `the card stays, got ${JSON.stringify({ state: run?.state, error: run?.error })}`);
		expectCodes(["PC1995"], ["PC2995"]);
	});

	// A summary the runtime made of the chat, its kept tail starting at the second message: it covers the first one.
	const coveredMade = await rooms.room("Delete Summary Line Room");
	coveredMade.close();
	const covered = new SizeLimitRoom(rooms, coveredMade.id, "conv_sumline_0001");
	const coveredCwd = path.join(rooms.home, "cwd-summary-line");
	fs.mkdirSync(coveredCwd, { recursive: true });
	const coveredTurns = [["i_sl_covered", "Summarised PC2841"], ["i_sl_tail", "In the tail PC1881"], ["i_sl_after", "After the summary PC1882"]] as const;
	const coveredThread = agents.writePersistentAgentThread(covered.id, covered.conversationId, {
		state: "active",
		origin: "home",
		model: { provider: "openai-compatible", model: "room-model" },
		items: coveredTurns.flatMap(([id, text], index) => [{ kind: "user", id, text }, { kind: "assistant", id: `${id}-a1`, text: `Answer ${index}` }]),
	}, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: covered.id, threadId: covered.conversationId, model, cwd: coveredCwd }) });
	const coveredSession = agents.openPersistentAgentPiSessionManager(covered.id, coveredThread.thread.runtime as any, coveredCwd);
	for (const [id, text] of coveredTurns) {
		const entry = coveredSession.appendMessage({ role: "user", content: text, timestamp: Date.now() } as any);
		coveredSession.appendMessage(answered(`Session answer to ${text.slice(0, 12)}`));
		if (id === "i_sl_tail") coveredSession.appendCompaction("Summary: the code PC2842 came up.", entry, 0);
	}
	await row("the bin's question on a message a summary of the earlier chat covers says the summary goes; on one no summary covers, it says nothing of it; neither changes anything", async () => {
		const before = JSON.stringify([recordOf(covered), entriesOf(covered)]);
		const asked = await post(covered, { item: "i_sl_covered", preview: true });
		assert(asked.status === 200 && asked.body?.ok === true && asked.body?.summaryGoes === true, `the summary goes with it, got ${asked.status} ${JSON.stringify(asked.body)}`);
		const plain = await post(covered, { item: "i_sl_after", preview: true });
		assert(plain.status === 200 && plain.body?.ok === true && plain.body?.summaryGoes === undefined, `no summary goes with it, got ${plain.status} ${JSON.stringify(plain.body)}`);
		assert(JSON.stringify([recordOf(covered), entriesOf(covered)]) === before, "nothing changed");
		await gone(covered, { item: "i_sl_covered" });
		expectCodes(["PC1881", "PC1882"], ["PC2841", "PC2842"]);
	});

	await row("the message learning starts after deleted: chat from before it stays unlearned", async () => {
		const late = await rooms.room("Delete Start Room");
		await say(late, "FACT the cellar is PC1451. Thanks", "i_st_before");
		await say(late, "From here on", "i_st_edge");
		plantLearnStart(rooms.roomDir(late.id), { conversationId: late.conversationId, entryId: entriesOf(late).filter((entry) => entry.type === "message").at(-1).id });
		await say(late, "FACT the attic is PC1452. Thanks", "i_st_after");
		await gone(late, { item: "i_st_edge" });
		await learn(late);
		const learned = JSON.stringify(notesOf(late).map((note) => note.text));
		assert(learned.includes("PC1452") && !learned.includes("PC1451"), `only what came after is learned, got ${learned}`);
	});

	await row("a message sent with Memory off, deleted: what repeated it after, kept out of learning by its own mark or by a turn a kill left unmarked, stays out, before and after a close", async () => {
		const off = await rooms.room("Delete Off Room");
		await say(off, "FACT the safe is PC2701.", "i_off_gone", { memoryOff: true });
		await say(off, "FACT the safe is PC2701 still, PC1701.", "i_off_repeat", { memoryOff: true });
		await say(off, "FACT the hall is PC1702.", "i_off_on");
		// A turn sent with Memory off that a kill cut before its marks: only its note says what it added stays out.
		const marks = `${path.join(rooms.roomDir(off.id), recordOf(off).runtime.sessionFileRelPath)}.marks.json`;
		const leafBefore = entriesOf(off).at(-1).id;
		await say(off, "FACT the roof is PC2701 too, PC1703.", "i_off_cut", { memoryOff: true });
		const cut = new Set(entriesOf(off).slice(entriesOf(off).findIndex((entry) => entry.id === leafBefore) + 1).map((entry) => entry.id));
		const written = JSON.parse(fs.readFileSync(marks, "utf-8"));
		fs.writeFileSync(marks, JSON.stringify({ ...written, learningOff: written.learningOff.filter((id: string) => !cut.has(id)) }));
		fs.writeFileSync(marks.replace(/\.marks\.json$/, ".off-turn.json"), JSON.stringify({ schemaVersion: 1, leafBefore, sentAt: Date.now() - 60_000 }));
		// The message deleted is the first sent with Memory off, and the answer the note starts after goes too.
		await gone(off, { item: "i_off_gone" });
		await gone(off, { item: "i_off_on" });
		await learn(off);
		const learned = JSON.stringify(notesOf(off).map((note) => note.text));
		assert(!/PC1701|PC1703|PC2701/.test(learned), `what was said with Memory off is never learned, got ${learned}`);
		await say(off, "FACT the porch is PC1704.", "i_off_after");
		await withRoomSaveLock(off.id, () => closeLiveSegmentLocked(off.id, off.conversationId, { reason: "items" }));
		await learn(off);
		const after = JSON.stringify(notesOf(off).map((note) => note.text));
		assert(after.includes("PC1704") && !/PC1701|PC1703|PC2701/.test(after), `after a close, what was said with Memory on is learned and nothing said off, got ${after}`);
		assert(!found(off, "PC1701") && !found(off, "PC1703"), "the room's recall finds nothing said with Memory off");
	});

	await row("a message that told the model of a note she changed by hand, deleted: her next message tells it again, once, and the note stays", async () => {
		const hand = await rooms.room("Delete Hand Room");
		await say(hand, "Hello there", "i_hd_before");
		const added = await rooms.json(`/api/persistent-agents/${hand.id}/memory/entries`, "POST", { kind: "fact", topic: "Pumps", newTopic: true, text: "The pump code is PC1761." });
		assert(added.status === 200 && added.body?.entry?.id, `a note is added by hand, got ${added.status} ${JSON.stringify(added.body).slice(0, 200)}`);
		const toldIn = (messages: { role: string; text: string }[]): boolean => {
			// Her newest message: a new copy of the room state may stand after it.
			const text = messages.filter((message) => message.role === "user" && message.text.includes("And now something new")).at(-1)?.text ?? "";
			return text.startsWith(MEMORY_CHANGED_OPEN) && text.includes("PC1761");
		};
		const first = await sentNext(hand, "i_hd_told");
		assert(toldIn(first), `the message after the change tells the model of it, got ${JSON.stringify(first.at(-1)?.text.slice(0, 200))}`);
		await gone(hand, { item: "i_hd_told" });
		const again = await sentNext(hand, "i_hd_again");
		assert(toldIn(again), `after that message is deleted, the next one tells the model again, got ${JSON.stringify(again.at(-1)?.text.slice(0, 200))}`);
		assert(!again.some((message) => message.text.includes("## Earlier in this chat")), "a delete that cuts nothing off is no reason to tell the model that the chat began earlier");
		const after = await sentNext(hand, "i_hd_after");
		assert(!toldIn(after), `told again once: the message after carries no line, got ${JSON.stringify(after.at(-1)?.text.slice(0, 200))}`);
		assert(notesOf(hand).some((note) => note.id === added.body.entry.id), "the note stays");
	});

	// Messages from before the marks: a conversation written in process, in its own room.
	const made = await rooms.room("Delete Older Room");
	made.close();
	const older = new SizeLimitRoom(rooms, made.id, "conv_older_0001");
	const cwd = path.join(rooms.home, "cwd");
	fs.mkdirSync(cwd, { recursive: true });
	const turns = [["i_old_a", "Own words PC2501"], ["i_old_b", "Twice the same"], ["i_old_c", "Twice the same"], ["i_old_declined", "Asked PC2504"], ["i_old_lost", "Shown otherwise"], ["i_old_d", "Last PC1501"]] as const;
	const written = agents.writePersistentAgentThread(older.id, older.conversationId, {
		state: "active",
		origin: "home",
		model: { provider: "openai-compatible", model: "room-model" },
		items: turns.flatMap(([id, text], index) => [{ kind: "user", id, text }, { kind: "assistant", id: `${id}-a1`, text: `Answer ${index}` }]),
	}, { createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: older.id, threadId: older.conversationId, model, cwd }) });
	const session = agents.openPersistentAgentPiSessionManager(older.id, written.thread.runtime as any, cwd);
	session.appendModelChange("openai-compatible", "room-model");
	for (const [index, [id, text]] of turns.entries()) {
		session.appendMessage({ role: "user", content: id === "i_old_lost" ? "Sent in other words" : text, timestamp: Date.now() } as any);
		// The provider's safety check names what it declined, so its error type holds the declined message's code.
		const answer = id === "i_old_declined"
			? { content: [], stopReason: "error", errorMessage: "the model refused to answer this request (safety check: PC2505)", errorType: "PC2505" }
			: { content: [{ type: "text", text: `Session answer ${index}` }], stopReason: "stop" };
		session.appendMessage({ role: "assistant", api: "openai-completions", provider: "openai-compatible", model: "room-model", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, ...answer, timestamp: Date.now() } as any);
	}
	await row("an older message is matched by its words, and one of two with the same words by its place", async () => {
		await gone(older, { item: "i_old_a" });
		expectCodes(["PC1501"], ["PC2501"]);
		await gone(older, { item: "i_old_c" });
		const left = JSON.stringify(entriesOf(older));
		assert(left.includes("Session answer 1") && !left.includes("Session answer 2"), "the second one's answer went, the first one's stays");
	});
	await row("a message the model declined goes with the safety check that declined it", async () => {
		await gone(older, { item: "i_old_declined" });
		expectCodes(["PC1501"], ["PC2504", "PC2505"]);
	});
	await row("an older message that can't be tied to its entry is refused, and nothing changes", async () => {
		const before = JSON.stringify([recordOf(older), entriesOf(older)]);
		const refused = await remove(older, { item: "i_old_lost" });
		assert(refused.status === 409 && refused.body?.code === "delete_unlinked", `refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
		assert(JSON.stringify([recordOf(older), entriesOf(older)]) === before, "nothing changed");
	});

	await row("a reply, the room's own answer to her message: refused with one sentence, and nothing changes", async () => {
		const before = JSON.stringify([recordOf(older), entriesOf(older)]);
		const refused = await post(older, { item: "i_old_b-a1" });
		assert(refused.status === 409 && refused.body?.code === "delete_not_typed" && refused.body?.error === DELETE_NOT_TYPED, `refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
		assert(JSON.stringify([recordOf(older), entriesOf(older)]) === before, "nothing changed");
	});

	await row("a request that names no one thing to delete, or no room it was confirmed in, is refused", async () => {
		for (const body of [{}, { since: "0" }, { since: 0 }, { since: 0, notes: true }, { item: "i_old_b", since: 0 }, { item: "../x" }, { item: "i_old_b", upTo: "i_old_b" }, { since: 0, upTo: "../x" }, { preview: true, upTo: "i_old_b" }, { item: "i_old_b", room: undefined }, { item: "i_old_b", room: "../x" }]) assert((await post(older, body)).status === 400, `refused: ${JSON.stringify(body)}`);
	});

	const filesOnly = await rooms.room("Delete Files Only Room");
	await say(filesOnly, "Keep PC1991 beside it", "i_files_before");
	// As the page sends a message with only a file: the file's note on the wire, and no words shown.
	const filesFrom = { requests: rooms.gateway.requests.length, frames: filesOnly.framesFrom(0).length };
	filesOnly.send({ type: "prompt", text: "[FILE ATTACHED: PC2991-salary.pdf · 1 page · now in this room's Files; read it with read_file when relevant]", id: "i_files_only", shown: { text: "", files: [{ name: "PC2991-salary.pdf", bytes: 10, extension: ".pdf" }] } });
	await filesOnly.ended(filesFrom, "the message with only a file");
	await row("a message she sent with only a file and no words: it goes with its answer, as one she typed does, and no file holds the file's name", async () => {
		const item = recordOf(filesOnly).items.find((each: any) => each.id === "i_files_only");
		assert(item?.kind === "user" && !String(item.text ?? "").trim() && item.attachments?.length === 1, `the chat shows it with its file and no words, got ${JSON.stringify(item)}`);
		expectCodes(["PC1991", "PC2991"], []);
		const taken = await gone(filesOnly, { item: "i_files_only" });
		assert(taken.includes("i_files_only") && taken.length > 1, `the message and its answer, got ${JSON.stringify(taken)}`);
		expectCodes(["PC1991"], ["PC2991"]);
	});

	await row("a paired phone that may only view can't delete messages or clear the screen, and still reads the chat", () => {
		assert(classifyRemoteRoute("POST", "/api/persistent-agents/:id/threads/:threadId/forget-messages") === "write", "the delete is for a phone with full rights only");
		assert(classifyRemoteRoute("PUT", "/api/persistent-agents/:id/cleared-screen") === "write", "Clear screen is for a phone with full rights only");
		assert(classifyRemoteRoute("GET", "/api/persistent-agents/:id/threads/:threadId") === "read", "a phone that may only view still reads the chat");
	});

	// A message sent while an answer runs goes into it at its next step: in the record it is a message of hers right after
	// a step's result, with the rest of that answer after it, which is also the answer to it.
	/** The chat's item for the second message: the room names a message it took in by the page's id (steer-route.ts bubbleIdOf). */
	const SECOND = "out-i_sw_second";
	/** The record's last message, on the path the model reads; an erased one is passed. */
	const recordEnd = (room: SizeLimitRoom): any => {
		const entries = entriesOf(room);
		const byId = new Map(entries.map((entry) => [entry.id, entry]));
		for (let at = entries.at(-1); at; at = at.parentId ? byId.get(at.parentId) : undefined) if (at.type === "message" && !at.erased) return at.message;
		return undefined;
	};
	const endsWithAnswer = (room: SizeLimitRoom): boolean => {
		const end = recordEnd(room);
		return end?.role === "assistant" && end.stopReason === "stop" && !(end.content as any[]).some((part) => part?.type === "toolCall");
	};
	const recordEndOf = (room: SizeLimitRoom): string => JSON.stringify({ role: recordEnd(room)?.role, stopReason: recordEnd(room)?.stopReason, toolName: recordEnd(room)?.toolName });
	/** Whether, on the path the model reads, every step's result follows its call and every call has its result: a record a provider takes. */
	const stepsWhole = (room: SizeLimitRoom): boolean => {
		const entries = entriesOf(room);
		const byId = new Map(entries.map((entry) => [entry.id, entry]));
		const path: any[] = [];
		for (let at = entries.at(-1); at; at = at.parentId ? byId.get(at.parentId) : undefined) if (at.type === "message" && !at.erased) path.unshift(at.message);
		const called = new Set<string>();
		const answered = new Set<string>();
		for (const message of path) {
			if (message.role === "assistant") for (const part of message.content as any[]) if (part?.type === "toolCall") called.add(String(part.id));
			if (message.role === "toolResult") {
				if (!called.has(String(message.toolCallId))) return false;
				answered.add(String(message.toolCallId));
			}
		}
		return [...called].every((id) => answered.has(id));
	};
	/**
	 * A room whose first message asks for a file to be read, its answer held at its first ask; her second message, sent
	 * meanwhile, goes in after that step and asks for another, and the answer ends with text.
	 */
	const sentWhileRunning = async (name: string, code: number): Promise<SizeLimitRoom> => {
		const room = await rooms.room(name);
		await say(room, "Keep the earlier notes beside it", "i_sw_opening");
		const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
		const first = `FACT the report is PC${code}. Please read PC${code + 1}.png ${HOLD}`;
		room.send({ type: "prompt", text: first, id: "i_sw_first", shown: { text: first, files: [] } });
		await waitUntil(() => heldBack.length > 0, "the first answer is held at its first ask");
		room.send({ type: "steer", id: "i_sw_second", text: `And read PC${code + 2}.png too` });
		await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.type === "steer_waiting" && frame.id === "i_sw_second"), "the second message waits for the step");
		letAnswersGo();
		await room.ended(from, "the answer that took the second message in");
		const items: any[] = recordOf(room).items;
		const second = items.findIndex((item) => item.id === SECOND);
		assert(items[second]?.steered === true && items.slice(second + 1).some((item) => item.kind !== "user"), `the chat shows the second message inside the answer, got ${JSON.stringify(items.map((item) => [item.kind, item.id]))}`);
		const entries = entriesOf(room);
		const at = entries.findIndex((entry) => entry.message?.role === "user" && JSON.stringify(entry.message.content).includes(`PC${code + 2}.png`));
		const before = entries.slice(0, at).reverse().find((entry) => entry.type === "message");
		assert(before?.message?.role === "toolResult" && endsWithAnswer(room), `the record holds it right after a step's result and ends with an answer, got ${JSON.stringify(before?.message?.role)} and ${recordEndOf(room)}`);
		return room;
	};
	/** Whether the page shows the bin on this item, by the rule it shows it by. */
	const binOn = (room: SizeLimitRoom, id: string): boolean => [...deletableMessages(recordOf(room).items as any[])].some((item) => item.id === id);
	const unchanged = (room: SizeLimitRoom): (() => void) => {
		const before = JSON.stringify([recordOf(room).items, entriesOf(room)]);
		return () => assert(JSON.stringify([recordOf(room).items, entriesOf(room)]) === before, `nothing changed, the record now ends with ${recordEndOf(room)}`);
	};

	await row("a message sent while the answer ran, taken in at a step: no bin on it, its delete is refused and changes nothing, the earlier answer stays whole, and the room learns from the chat", async () => {
		const room = await sentWhileRunning("Delete Sent While Running Room", 3101);
		assert(!binOn(room, SECOND), "the page shows no bin on it");
		const same = unchanged(room);
		for (const preview of [true, false]) {
			const refused = await post(room, { item: SECOND, ...(preview ? { preview } : {}) });
			assert(refused.status === 409 && refused.body?.code === "delete_not_typed" && refused.body?.error === DELETE_NOT_TYPED, `${preview ? "its question" : "it"} is refused, got ${refused.status} ${JSON.stringify(refused.body)}; the record now ends with ${recordEndOf(room)}`);
		}
		same();
		expectCodes(["PC3101", "PC3102", "PC3103"], []);
		await learn(room);
		assert(notesOf(room).some((note) => note.text.includes("PC3101")), `the room learned from the chat, got ${JSON.stringify(notesOf(room).map((note) => note.text))}`);
	});

	await row("the first message of such an exchange: no bin on it, its delete is refused and leaves neither the second message nor half an answer", async () => {
		const room = await sentWhileRunning("Delete Sent While Running First Room", 3111);
		assert(!binOn(room, "i_sw_first"), "the page shows no bin on it");
		const same = unchanged(room);
		const refused = await post(room, { item: "i_sw_first" });
		assert(refused.status === 409 && refused.body?.code === "delete_not_typed", `refused, got ${refused.status} ${JSON.stringify(refused.body)}; the chat now shows ${JSON.stringify(recordOf(room).items.map((item: any) => item.id))}`);
		same();
	});

	await row("an edit of a message sent while the answer ran: not offered when the room opens, refused, and the earlier answer stays whole", async () => {
		const room = await sentWhileRunning("Delete Sent While Running Edit Room", 3121);
		room.close();
		await room.connect();
		const ready = room.framesFrom(0).find((frame) => frame.type === "ready");
		assert(ready?.notEditable === SECOND, `the room opens with no Edit on it, got ${JSON.stringify(ready?.notEditable)}`);
		const same = unchanged(room);
		const from = room.framesFrom(0).length;
		room.send({ type: "prompt", text: "And read PC3124.png instead", id: "i_sw_edit", shown: { text: "And read PC3124.png instead", files: [] }, edit: { replaces: SECOND, text: "And read PC3123.png too" } });
		await waitUntil(() => room.framesFrom(from).some((frame) => frame.type === "edit_refused" || frame.event?.type === "agent_end"), "the edit is answered");
		const refused = room.framesFrom(from).find((frame) => frame.type === "edit_refused");
		if (!refused) await waitUntil(() => recordOf(room).items.some((item: any) => item.id === "i_sw_edit"), "the edit lands");
		assert(refused?.replaces === SECOND, `the edit is refused, got ${JSON.stringify(refused)}; the chat now shows ${JSON.stringify(recordOf(room).items.map((item: any) => [item.kind, item.id]))}`);
		same();
	});

	await row("whatever the cause, a delete that would leave the record ending in the middle of an answer is refused and changes nothing; a message sent after the answer ended still goes with its answer", async () => {
		const room = await sentWhileRunning("Delete Mid Answer Room", 3131);
		// As if the chat's item had lost its mark: the rule shows a bin, and the server's own reading of the record refuses.
		const file = path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`);
		const record = recordOf(room);
		fs.writeFileSync(file, JSON.stringify({ ...record, items: record.items.map((item: any) => (item.id === SECOND ? { ...item, steered: undefined } : item)) }));
		assert(binOn(room, SECOND), "the rule offers the delete (the row's setup)");
		const same = unchanged(room);
		for (const preview of [true, false]) {
			const refused = await post(room, { item: SECOND, ...(preview ? { preview } : {}) });
			assert(refused.status === 409 && refused.body?.code === "delete_cuts_answer" && refused.body?.error === DELETE_NOT_TYPED, `${preview ? "its question" : "it"} is refused, got ${refused.status} ${JSON.stringify(refused.body)}; the record now ends with ${recordEndOf(room)}`);
		}
		same();
		await say(room, "Keep PC3134 after it", "i_sw_after");
		const taken = await gone(room, { item: "i_sw_after" });
		assert(stepsWhole(room), `no step's result stands without its call, nor a call without its result, got ${recordEndOf(room)}`);
		assert(taken.includes("i_sw_after") && taken.length > 1 && !taken.includes(SECOND), `the message and its answer go, got ${JSON.stringify(taken)}`);
		assert(endsWithAnswer(room), `the record ends with the earlier answer, got ${recordEndOf(room)}`);
		expectCodes(["PC3131", "PC3132", "PC3133"], ["PC3134"]);
	});

	await row("a message taken in right after the answer's final text: it keeps its bin and goes with its own answer, the earlier answer stays whole, and so does the bin on the message before it", async () => {
		const room = await rooms.room("Delete Sent After Text Room");
		await say(room, "Keep the earlier notes beside it", "i_at_opening");
		const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
		const first = `Keep PC3151 in the report ${HOLD}`;
		room.send({ type: "prompt", text: first, id: "i_at_first", shown: { text: first, files: [] } });
		await waitUntil(() => heldBack.length > 0, "the answer is held at its ask");
		room.send({ type: "steer", id: "i_at_second", text: "Keep PC3152 too" });
		await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.type === "steer_waiting" && frame.id === "i_at_second"), "the second message waits for the text");
		letAnswersGo();
		await room.ended(from, "the answer that took the second message in after its text");
		const items: any[] = recordOf(room).items;
		const second = items.findIndex((item) => item.id === "out-i_at_second");
		assert(items[second]?.steered === true && items[second - 1]?.kind === "assistant", `the chat shows it right after the first answer's text, got ${JSON.stringify(items.map((item) => [item.kind, item.id]))}`);
		assert(binOn(room, "out-i_at_second") && binOn(room, "i_at_first"), "the page shows the bin on both messages");
		const withThird = [...items.slice(0, second + 1), { ...items[second], id: "out-i_at_third" }, ...items.slice(second + 1)];
		assert([...deletableMessages(withThird)].filter((item: any) => ["i_at_first", "out-i_at_second", "out-i_at_third"].includes(item.id)).length === 3, "with a second message taken in beside it after the text, the bin stays on all three");
		const taken = await gone(room, { item: "out-i_at_second" });
		assert(stepsWhole(room), `no step's result stands without its call, nor a call without its result, got ${recordEndOf(room)}`);
		assert(taken.includes("out-i_at_second") && taken.length > 1 && !taken.includes("i_at_first"), `the message and its answer go, got ${JSON.stringify(taken)}`);
		assert(endsWithAnswer(room) && shownOf(room).includes("i_at_first") && shownOf(room).some((id) => id.startsWith("i_at_first-")), `the record ends with the first answer, which the chat still shows, got ${recordEndOf(room)} and ${JSON.stringify(shownOf(room))}`);
		expectCodes(["PC3151"], ["PC3152"]);
	});

	await row("two messages taken in at one step: no bin on either, the newest's edit is refused, and with their marks lost the delete is still refused", async () => {
		const room = await rooms.room("Delete Two Sent While Running Room");
		await say(room, "Keep the earlier notes beside it", "i_tw_opening");
		const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
		const first = `Please read PC3161.png ${HOLD}`;
		room.send({ type: "prompt", text: first, id: "i_tw_first", shown: { text: first, files: [] } });
		await waitUntil(() => heldBack.length > 0, "the answer is held at its first ask");
		room.send({ type: "steer", id: "i_tw_second", text: "Keep PC3162 in mind" });
		room.send({ type: "steer", id: "i_tw_third", text: "And read PC3163.png too" });
		await waitUntil(() => ["i_tw_second", "i_tw_third"].every((id) => room.framesFrom(from.frames).some((frame) => frame.type === "steer_waiting" && frame.id === id)), "both wait for the step");
		letAnswersGo();
		await room.ended(from, "the answer that took both in");
		assert(!binOn(room, "out-i_tw_second") && !binOn(room, "out-i_tw_third") && !binOn(room, "i_tw_first"), "the page shows no bin on any of the three");
		room.close();
		await room.connect();
		assert(room.framesFrom(0).find((frame) => frame.type === "ready")?.notEditable === "out-i_tw_third", "the room opens with no Edit on the newest");
		const same = unchanged(room);
		const asked = room.framesFrom(0).length;
		room.send({ type: "prompt", text: "And read PC3164.png instead", id: "i_tw_edit", shown: { text: "And read PC3164.png instead", files: [] }, edit: { replaces: "out-i_tw_third", text: "And read PC3163.png too" } });
		await waitUntil(() => room.framesFrom(asked).some((frame) => frame.type === "edit_refused" || frame.event?.type === "agent_end"), "the edit is answered");
		assert(room.framesFrom(asked).some((frame) => frame.type === "edit_refused" && frame.replaces === "out-i_tw_third"), "the edit is refused");
		same();
		const file = path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`);
		const record = recordOf(room);
		fs.writeFileSync(file, JSON.stringify({ ...record, items: record.items.map((item: any) => (item.steered ? { ...item, steered: undefined } : item)) }));
		const lost = unchanged(room);
		const refused = await post(room, { item: "out-i_tw_third" });
		assert(refused.status === 409 && refused.body?.code === "delete_cuts_answer" && refused.body?.error === DELETE_NOT_TYPED, `refused, got ${refused.status} ${JSON.stringify(refused.body)}; the record now ends with ${recordEndOf(room)}`);
		lost();
	});

	await row("a message taken in at a step the page shows no card for (text, then a learn): no bin on either message, every delete and the edit are refused and change nothing", async () => {
		const room = await rooms.room("Delete Sent At Hidden Step Room");
		await say(room, "Keep the earlier notes beside it", "i_hs_opening");
		const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
		const first = `Remember this: the report is PC3171 ${HOLD}`;
		room.send({ type: "prompt", text: first, id: "i_hs_first", shown: { text: first, files: [] } });
		await waitUntil(() => heldBack.length > 0, "the answer is held before its text and its learn");
		room.send({ type: "steer", id: "i_hs_second", text: "Keep PC3172 in the report too" });
		await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.type === "steer_waiting" && frame.id === "i_hs_second"), "the second message waits for the step");
		letAnswersGo();
		await room.ended(from, "the answer that took the second message in at its learn");
		const items: any[] = recordOf(room).items;
		const second = items.findIndex((item) => item.id === "out-i_hs_second");
		assert(items[second]?.steered === true && items[second - 1]?.kind === "assistant", `the chat shows it right after the answer's text, as a message taken after the text would stand, got ${JSON.stringify(items.map((item) => [item.kind, item.id]))}`);
		const entries = entriesOf(room);
		const at = entries.findIndex((entry) => entry.message?.role === "user" && JSON.stringify(entry.message.content).includes("PC3172"));
		const before = entries.slice(0, at).reverse().find((entry) => entry.type === "message");
		assert(before?.message?.role === "toolResult" && before.message.toolName === "memory_learn_now" && before.message.isError !== true && endsWithAnswer(room), `the record holds it right after the learn's result and ends with an answer, got ${JSON.stringify(before?.message?.role)} ${JSON.stringify(before?.message?.toolName)} and ${recordEndOf(room)}`);
		assert(!binOn(room, "out-i_hs_second") && !binOn(room, "i_hs_first"), "the page shows no bin on either message");
		const same = unchanged(room);
		for (const item of ["i_hs_first", "out-i_hs_second"]) {
			const refused = await post(room, { item });
			assert(refused.status === 409 && refused.body?.error === DELETE_NOT_TYPED, `the delete of ${item} is refused, got ${refused.status} ${JSON.stringify(refused.body)}; the record now ends with ${recordEndOf(room)}`);
		}
		room.close();
		await room.connect();
		assert(room.framesFrom(0).find((frame) => frame.type === "ready")?.notEditable === "out-i_hs_second", "the room opens with no Edit on the newest");
		const asked = room.framesFrom(0).length;
		room.send({ type: "prompt", text: "Keep PC3173 instead", id: "i_hs_edit", shown: { text: "Keep PC3173 instead", files: [] }, edit: { replaces: "out-i_hs_second", text: "Keep PC3172 in the report too" } });
		await waitUntil(() => room.framesFrom(asked).some((frame) => frame.type === "edit_refused" || frame.event?.type === "agent_end"), "the edit is answered");
		assert(room.framesFrom(asked).some((frame) => frame.type === "edit_refused" && frame.replaces === "out-i_hs_second"), "the edit is refused");
		same();
		assert(stepsWhole(room), `the learn's result stands after its call, got ${recordEndOf(room)}`);
	});

	await row("a message removed before it went into the answer: it never joins the chat, and the first message goes with its whole answer as before", async () => {
		const room = await rooms.room("Delete Removed Before Sent Room");
		await say(room, "Keep the earlier notes beside it", "i_rm_opening");
		const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
		const first = `Please read PC3141.png ${HOLD}`;
		room.send({ type: "prompt", text: first, id: "i_rm_first", shown: { text: first, files: [] } });
		await waitUntil(() => heldBack.length > 0, "the answer is held at its first ask");
		room.send({ type: "steer", id: "i_rm_queued", text: "And read PC3142.png too" });
		await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.type === "steer_waiting" && frame.id === "i_rm_queued"), "the message waits for the step");
		room.send({ type: "steer_withdraw", id: "i_rm_queued" });
		await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.type === "steer_withdrawn" && frame.id === "i_rm_queued"), "Remove takes it back");
		letAnswersGo();
		await room.ended(from, "the answer");
		assert(!shownOf(room).includes("i_rm_queued") && !JSON.stringify(entriesOf(room)).includes("PC3142"), "it never joined the chat or the record");
		assert(binOn(room, "i_rm_first"), "the page shows the bin on the first message");
		const taken = await gone(room, { item: "i_rm_first" });
		assert(stepsWhole(room), `no step's result stands without its call, nor a call without its result, got ${recordEndOf(room)}`);
		assert(taken.includes("i_rm_first") && taken.length > 1, `the message and its answer go, got ${JSON.stringify(taken)}`);
		expectCodes([], ["PC3141"]);
	});

	// A Tidy reads notes only, never the chat, and a delete of a message touches no note.
	const tidyRun = (room: SizeLimitRoom, runId: string) => rooms.json(`/api/persistent-agents/${room.id}/review/runs/${runId}`).then((answer) => answer.body);
	const tidyWaiting = async (room: SizeLimitRoom): Promise<string> => {
		const started = await rooms.json(`/api/persistent-agents/${room.id}/review/runs`, "POST", { depth: "tidy", topics: [] });
		assert(started.status === 202, `the Tidy starts, got ${started.status} ${JSON.stringify(started.body).slice(0, 200)}`);
		const runId = String(started.body.runId);
		let run: any;
		await waitUntil(async () => !["prepass", "tidying", "budget"].includes((run = await tidyRun(room, runId))?.state), "the Tidy reads the notes");
		assert(run?.state === "ready", `the Tidy waits on its card, got ${JSON.stringify(run).slice(0, 300)}`);
		return runId;
	};
	const tidySave = (room: SizeLimitRoom, runId: string) => rooms.json(`/api/persistent-agents/${room.id}/review/runs/${runId}/approve`, "POST", {});
	const tidyLands = async (room: SizeLimitRoom, runId: string): Promise<void> => {
		const card = await tidyRun(room, runId);
		assert(card?.state === "ready" && !card.error && card.discardedByForget !== true, `the card still waits, got ${JSON.stringify({ state: card?.state, error: card?.error })}`);
		const saved = await tidySave(room, runId);
		assert(saved.status === 200 && !JSON.stringify(saved.body).includes(MEMORY_RUN_FORGOTTEN_SENTENCE), `its Save lands and speaks of no note, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 300)}`);
		assert((await tidyRun(room, runId))?.state === "saved", "the Tidy is saved");
	};
	const tidyRefused = async (room: SizeLimitRoom, runId: string): Promise<void> => {
		const saved = await tidySave(room, runId);
		assert(saved.status === 409 && saved.body?.error === MEMORY_RUN_FORGOTTEN_SENTENCE, `its Save is refused with its own sentence, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 300)}`);
	};

	await row("a Tidy waiting on its card when a message is deleted still saves, and nothing it says speaks of a note", async () => {
		const tidying = await rooms.room("Delete Tidy Room");
		await say(tidying, "The shed key is PC2841. Thanks", "i_td_gone");
		const runId = await tidyWaiting(tidying);
		await gone(tidying, { item: "i_td_gone" });
		await tidyLands(tidying, runId);
		expectCodes([], ["PC2841"]);
	});

	await row("a Tidy that a note's Forget, or another erase, stopped before a message is deleted stays stopped, with its own sentence", async () => {
		const forgot = await rooms.room("Delete Tidy Forget Room");
		await say(forgot, "The barn key is PC2842. Thanks", "i_tf_gone");
		const added = await rooms.json(`/api/persistent-agents/${forgot.id}/memory/entries`, "POST", { kind: "fact", topic: "Keys", newTopic: true, text: "The barn has a key." });
		assert(added.status === 200 && added.body?.entry?.id, `a note is added, got ${added.status} ${JSON.stringify(added.body).slice(0, 200)}`);
		const forgotRun = await tidyWaiting(forgot);
		const forgotten = await rooms.json(`/api/persistent-agents/${forgot.id}/memory/entries/${added.body.entry.id}/forget`, "POST", {});
		assert(forgotten.status === 200, `the note is forgotten, got ${forgotten.status} ${JSON.stringify(forgotten.body).slice(0, 200)}`);
		await gone(forgot, { item: "i_tf_gone" });
		await tidyRefused(forgot, forgotRun);
		// The count moved by an erase whose discard did not reach the Tidy: the delete after it doesn't carry the Tidy past it.
		const moved = await rooms.room("Delete Tidy Count Room");
		await say(moved, "The loft key is PC2843. Thanks", "i_tc_gone");
		const movedRun = await tidyWaiting(moved);
		await withRoomSaveLock(moved.id, () => raiseRoomChangeCountLocked(moved.id));
		await gone(moved, { item: "i_tc_gone" });
		await tidyRefused(moved, movedRun);
	});

	// Last: the restart closes every room's connection.
	await row("a Tidy waiting on its card, a message deleted, then the app started again: the Tidy still saves", async () => {
		const restarted = await rooms.room("Delete Tidy Restart Room");
		await say(restarted, "The gate key is PC2844. Thanks", "i_tr_gone");
		const runId = await tidyWaiting(restarted);
		await gone(restarted, { item: "i_tr_gone" });
		await rooms.restart();
		await tidyLands(restarted, runId);
		expectCodes([], ["PC2844"]);
	});
} catch (error) {
	console.log(`  FAIL  setup: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
	failures.push("setup");
	console.log(rooms.output.slice(-20).join(""));
} finally {
	letAnswersGo();
	await rooms.close();
}

if (failures.length) {
	console.error(`forget-stretch hard-line smoke: ${failures.length} failed`);
	process.exit(1);
}
console.log("forget-stretch hard-line smoke: ok");
