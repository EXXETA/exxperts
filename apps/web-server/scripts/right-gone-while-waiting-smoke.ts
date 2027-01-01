// A change a paired phone sent waits until the room is free: for the room's save lock, or for its answer to end. By then
// the phone may be unpaired, set to viewing only, or have the room hidden from it. So the right is asked for again
// before anything is written: the change is refused in the words of the door, and no file of the app is different. A
// phone that kept its right gets through, and so does the person at the computer.
//
// Each row holds the save lock, sends the change, takes the right away, lets the lock go:
// 1. deleting a conversation, whose running answer is stopped before the wait;
// 2. undoing a memory change;
// 3. forgetting a note;
// 4. answering a change that waits for the person's pick;
// 5. moving to another conversation;
// 6. a new room made from this one, and undoing it; the same request sent again after one of the two was hidden;
// 7. approving what Remember, Memorize and Review propose, which also wait for an answer to end: refused before what they
//    would save is looked at, while the computer gets that far.
// 8. A new room, which waits for no lock: a phone unpaired between the door and the making of it makes none.
// Deleting messages and a note for good: memory-entries-api-smoke.ts.
// Run: npx tsx apps/web-server/scripts/right-gone-while-waiting-smoke.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { modelGateway } from "./smoke-model-gateway.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-right-gone-")));
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// Never asked: the rooms only need a model that is offered.
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
// Settled before a module that reads it loads.
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXETA_HOME: path.resolve(webServerDir, "..", ".."), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
delete process.env.EXXPERTS_SHARED_SERVER;

await import("../src/server-load-order.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
const { remoteDevices, remoteRoomExposure } = await import("../src/request-checks.js");
/** Runs between the door and the route's own code, once. */
let afterTheDoor: (() => void) | undefined;
app.addHook("onRequest", async (req) => {
	// The mark the tunnel's check leaves on a paired phone's request.
	const phone = req.headers["x-smoke-phone"];
	if (typeof phone === "string") (req as any).exxRemoteDevice = remoteDevices.list().find((device) => device.id === phone);
});
app.addHook("preHandler", async () => {
	afterTheDoor?.();
	afterTheDoor = undefined;
});
for (const routes of ["room-routes", "room-runtime-routes", "room-thread-routes", "room-settings-routes", "room-fold-routes", "room-remember-routes"]) await import(`../src/${routes}.js`);
const agents = await import("../src/persistent-agents.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { applyNoteChangesLocked, runChangeRowsOf } = await import("../src/memory-apply.js");
const { applyUserEdit, localDay, parseMemoryDocument, renderMemoryDocument } = await import("../src/memory-entries.js");

type Answer = { status: number; body: any };
const send = async (method: "GET" | "POST" | "PUT" | "PATCH", url: string, body?: unknown, phone?: string): Promise<Answer> => {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, ...(phone ? { "x-smoke-phone": phone } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
};
const well = async (what: string, sent: Promise<Answer>): Promise<any> => {
	const answer = await sent;
	assert(answer.status < 300, `${what}: ${answer.status} ${JSON.stringify(answer.body).slice(0, 300)}`);
	return answer.body;
};
const pairPhone = (): string => {
	const begun = remoteDevices.beginExchange(remoteDevices.mintEnrollCode().code, "Phone");
	const id = begun.ok ? remoteDevices.approve(begun.requestId, "full") : null;
	assert(id, "a phone is paired");
	return id;
};

const MODEL = { provider: "openai-compatible", model: "room-model" };
let rooms = 0;
const newRoom = async (): Promise<string> => String((await well("a room", send("POST", "/api/persistent-agents", { displayName: `Waiting ${String(rooms += 1).padStart(2, "0")}`, userName: "Robin", preferredUserAddress: "Robin" }))).agent.id);
const room = (id: string) => `/api/persistent-agents/${id}`;
const withConversation = (id: string, conversation: string, open = true): void => {
	const items = [{ kind: "user", id: "u1", text: "Keep the yard keys." }, { kind: "assistant", id: "u1-a1", text: "Kept." }];
	agents.writePersistentAgentThread(id, conversation, { state: "active", origin: "home", model: MODEL, items } as any, { createRuntime: ({ model }: { model: any }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: id, threadId: conversation, model, cwd: webServerDir }) } as any);
	if (open) agents.writePersistentAgentRuntimeState(id, { state: "active", activeThreadId: conversation });
};
const addNote = async (id: string, text: string): Promise<string> => String((await well("a note", send("POST", `${room(id)}/memory/entries`, { topic: "Yard", kind: "fact", text }))).entry.id);

/** Every file of the app but what pairing and hiding write, by its path, with its bytes. */
const appFiles = (): Map<string, string> => new Map((fs.readdirSync(appDir, { recursive: true, encoding: "utf-8" }) as string[])
	.filter((name) => !/^remote-|\.lock$/.test(name) && fs.statSync(path.join(appDir, name)).isFile())
	.map((name) => [name, fs.readFileSync(path.join(appDir, name), "latin1")]));
const changed = (before: Map<string, string>, after: Map<string, string>): string[] => [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name));

type Change = { id: string; method?: "POST" | "PATCH"; url: string; body: unknown; /** what the change does before it waits, looked at once it waits */ waits?: () => boolean };
const refusals = {
	unpaired: { take: (phone: string) => { remoteDevices.revoke(phone); }, status: 401, code: "remote_device_auth_required" },
	"viewing only": { take: (phone: string) => { remoteDevices.setCapability(phone, "read-only"); }, status: 403, code: "remote_read_only" },
	"room hidden": { take: (_phone: string, id: string) => { remoteRoomExposure.setExposed(id, false); }, status: 404, code: undefined },
} as const;

const failures: string[] = [];
const wrong = (text: string) => { failures.push(text); };
/** Sends the change while the smoke holds the room's save lock, and lets it go once `meanwhile` ran. */
async function whileItWaits(change: Change, phone: string | undefined, meanwhile: () => void): Promise<{ answer: Answer; changed: string[] }> {
	let letGo = () => {};
	const held = withRoomSaveLock(change.id, () => new Promise<void>((resolve) => { letGo = resolve; }));
	let answered = false;
	const sent = send(change.method ?? "POST", change.url, change.body, phone).finally(() => { answered = true; });
	// A change that waits for nothing but the lock is in its queue within a few turns of the event loop.
	for (let turns = 0; turns < 200 && !answered; turns += 1) await new Promise((resolve) => setImmediate(resolve));
	for (const until = Date.now() + 5_000; change.waits && !change.waits() && !answered && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 10));
	const early = answered;
	meanwhile();
	const before = appFiles();
	letGo();
	await held;
	const answer = await sent;
	assert(!early, `${change.url} was answered while the save lock was held: ${answer.status} ${JSON.stringify(answer.body).slice(0, 300)}`);
	return { answer, changed: changed(before, appFiles()) };
}
/** A fresh change for each case: refused for each right that goes, landed for a phone that keeps it and for the computer. */
async function row(name: string, make: () => Promise<Change>, lands: boolean | ((answer: Answer) => boolean) = true): Promise<void> {
	const before = failures.length;
	for (const [what, gone] of Object.entries(refusals)) {
		const change = await make(), phone = pairPhone();
		const { answer, changed: files } = await whileItWaits(change, phone, () => gone.take(phone, change.id));
		remoteRoomExposure.setExposed(change.id, true);
		if (answer.status !== gone.status || answer.body?.code !== gone.code) wrong(`${name}, ${what}: answered ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`);
		if (files.length > 0) wrong(`${name}, ${what}: changed ${files.slice(0, 6).join(", ")}`);
	}
	for (const [who, phone] of [["a phone still paired", pairPhone()], ["the computer", undefined]] as const) {
		const { answer, changed: files } = await whileItWaits(await make(), phone, () => {});
		if (typeof lands === "function" ? !lands(answer) : answer.status >= 300 || files.length === 0) wrong(`${name}, ${who}: did not get through: ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`);
	}
	console.log([`${failures.length === before ? "ok" : "not ok"} - ${name}`, ...failures.slice(before)].join("\n    "));
}

try {
	await row("1. deleting a conversation", async () => {
		const id = await newRoom(), conversation = "conversation_one";
		withConversation(id, conversation);
		const { questionKey } = await well("the question", send("POST", `${room(id)}/memento`, { conversationId: conversation, preview: true }));
		return { id, url: `${room(id)}/memento`, body: { conversationId: conversation, clears: questionKey } };
	});
	await row("2. undoing a memory change", async () => {
		const id = await newRoom(), note = await addNote(id, "- The yard opens at seven.");
		await well("a rewording", send("PUT", `${room(id)}/memory/entries/${note}`, { text: "- The yard opens at eight." }));
		const { history } = await well("the history", send("GET", `${room(id)}/memory/history`));
		return { id, url: `${room(id)}/memory/undo`, body: { saveId: history[0].id, note } };
	});
	await row("3. forgetting a note", async () => {
		const id = await newRoom(), note = await addNote(id, "- The side gate closes at six.");
		return { id, url: `${room(id)}/memory/entries/${note}/forget`, body: {} };
	});
	await row("4. answering a change that waits for a pick", async () => {
		const id = await newRoom(), note = await addNote(id, "- The canteen opens at noon.");
		const readAt = new Date().toISOString(), asRead = fs.readFileSync(path.join(agentsRoot, id, "L1b", "current.md"), "utf8");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await well("her rewording", send("PUT", `${room(id)}/memory/entries/${note}`, { text: "- The canteen opens at one." }));
		const theirs = applyUserEdit(parseMemoryDocument(asRead), { op: "edit", id: note, text: "- The canteen opens at two.", today: localDay() }).doc;
		const saved = await withRoomSaveLock(id, async () => applyNoteChangesLocked(id, { runKind: "chat-learn", runId: `learn_${id}`, readAt, rows: runChangeRowsOf(asRead, renderMemoryDocument(theirs, "storage")) }, { why: "chat-learn", snapshotLabel: "chat-learn", unseen: true, whileAnswering: "land" }));
		assert(saved.held.length === 1, `a change waits for the pick: ${JSON.stringify(saved).slice(0, 300)}`);
		return { id, url: `${room(id)}/memory/held/${saved.held[0]!}`, body: { pick: "run" } };
	});
	await row("5. moving to another conversation", async () => {
		const id = await newRoom();
		withConversation(id, "conversation_one");
		withConversation(id, "conversation_two", false);
		return { id, method: "PATCH", url: `${room(id)}/runtime`, body: { state: "active", activeThreadId: "conversation_two" } };
	});
	await row("6. a new room from this one", async () => {
		const id = await newRoom();
		await addNote(id, "- The crane comes on Monday.");
		return { id, url: `${room(id)}/new-room`, body: { name: `From ${id}`, folder: { kind: "later" }, bring: { notes: true }, requestId: `request_${id.replace(/\W/g, "_")}` } };
	});
	await row("6. undoing a new room from this one", async () => {
		const id = await newRoom();
		const made = await well("the new room", send("POST", `${room(id)}/new-room`, { name: `Undone ${id}`, folder: { kind: "later" }, bring: {}, requestId: `request_undo_${id.replace(/\W/g, "_")}` }));
		return { id, url: `${room(id)}/new-room/undo`, body: { room: made.roomId } };
	});
	{
		const before = failures.length, id = await newRoom(), phone = pairPhone();
		const body = { name: "The crane", folder: { kind: "later" }, bring: {}, requestId: "request_sent_twice" };
		const again = () => send("POST", `${room(id)}/new-room`, body, phone);
		const made = await well("the new room", again());
		if ((await again()).body?.roomId !== made.roomId) wrong("6. sent again, a request finds the room it made");
		remoteRoomExposure.setExposed(made.roomId, false);
		await well("a new name", send("POST", `${room(made.roomId)}/rename`, { displayName: "Kept from phones" }));
		const files = appFiles(), hidden = await again();
		if (changed(files, appFiles()).length > 0) wrong(`6. sent again once the new room is hidden, it changed ${changed(files, appFiles()).slice(0, 4).join(", ")}`);
		if (hidden.status !== 404 || JSON.stringify(hidden.body).includes("Kept from phones") || JSON.stringify(hidden.body).includes(made.roomId)) wrong(`6. sent again once the new room is hidden from phones: ${hidden.status} ${JSON.stringify(hidden.body).slice(0, 200)}`);
		if ((await send("POST", `${room(id)}/new-room`, body)).body?.name !== "Kept from phones") wrong("6. the computer still finds the room a request made");
		remoteRoomExposure.setExposed(made.roomId, true);
		remoteRoomExposure.setExposed(id, false);
		const then = appFiles(), source = await again();
		if (source.status !== 404 || changed(then, appFiles()).length > 0) wrong(`6. sent again once the old room is hidden: ${source.status}, changed ${changed(then, appFiles()).slice(0, 4).join(", ")}`);
		remoteRoomExposure.setExposed(id, true);
		console.log([`${failures.length === before ? "ok" : "not ok"} - 6. a request for a new room sent again after one of the two was hidden`, ...failures.slice(before)].join("\n    "));
	}
	const looksAtTheProposal = (answer: Answer) => answer.status >= 400 && !/^remote_/.test(String(answer.body?.code));
	await row("7. approving what Remember proposes", async () => {
		const id = await newRoom(), conversationId = "conversation_one";
		withConversation(id, conversationId);
		const page = "### RC-DRAFT | CLOSED | 2026-06-14 | Yard keys\n\n**Session arc:** The yard keys were kept.\n\n**Body:**\n- The yard keys are kept.\n\n**Parked:**\nNone\n";
		const fingerprint = { algorithm: "sha256", value: "a".repeat(64) };
		return { id, url: `${room(id)}/checkpoint/approve`, body: { conversationId, model: MODEL, density: "standard", approvedRecentContext: page, proposal: { agentId: id, conversationId, density: "standard", writesMemory: false, proposedRecentContext: page, process: { model: MODEL }, source: { activeThreadId: conversationId, runtimeKind: "transcript-recap-v1", l1bFingerprint: fingerprint, transcriptFingerprint: fingerprint, transcriptItemCount: 2 } } } };
	}, looksAtTheProposal);
	await row("7. approving what Memorize proposes", async () => {
		const id = await newRoom();
		return { id, url: `${room(id)}/absorb/approve`, body: { runId: "run_of_no_room" } };
	}, looksAtTheProposal);
	await row("7. approving what Review proposes", async () => {
		const id = await newRoom();
		return { id, url: `${room(id)}/review/runs/run_of_no_room/approve`, body: {} };
	}, looksAtTheProposal);
	{
		const phone = pairPhone(), before = appFiles();
		const make = (displayName: string) => send("POST", "/api/persistent-agents", { displayName, userName: "Robin", preferredUserAddress: "Robin" }, phone);
		assert((await make("Made while paired")).status === 201, "a paired phone makes a room");
		const paired = appFiles();
		assert(changed(before, paired).length > 0, "the room is on the disk");
		afterTheDoor = () => { remoteDevices.revoke(phone); };
		const answer = await make("Made after"), files = changed(paired, appFiles());
		if (answer.status !== 401 || files.length > 0) wrong(`8. a new room of an unpaired phone: ${answer.status}, changed ${files.slice(0, 4).join(", ")}`);
		console.log(`${answer.status === 401 && files.length === 0 ? "ok" : "not ok"} - 8. a new room`);
	}
	assert(failures.length === 0, `${failures.length} wrong`);
	console.log("right gone while waiting smoke passed");
} finally {
	await app.close();
	gateway.server.close();
	fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
