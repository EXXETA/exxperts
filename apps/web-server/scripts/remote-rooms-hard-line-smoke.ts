import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import JSZip from "jszip";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { remoteRoutePolicyKeys } from "../src/remote-route-policy.js";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { pairDevice, remoteRequest, type RemoteAnswer } from "./smoke-pairing.js";

// Hard line: a paired device reaches no room the person hid from it, however
// its request spells the room, nor learns that it exists: a hidden room's
// exact name answers with the status, body and headers a missing room's gets
// on that route. Room handlers trim the id they are given before they resolve
// the room, so a hidden room's name with spaces (or any other whitespace trim
// takes off) around it must answer exactly as a missing room does too; and a
// room named in a live-connection consult or in a consult's body answers the
// same. Each refused row has an exposed room beside it that
// still works, and the computer's own page is unchanged.
//
// Rows:
// 1. the files download: the hidden room, spelled exactly or padded, answers as a missing room spelled the same,
//    headers included, and none of its file comes down; the exposed room's file does;
// 1b. a file's view for the side panel: the hidden room, spelled exactly or padded, answers as a missing room
//    spelled the same, and none of its workbook comes down; the exposed room's workbook does;
// 2. the memory notes and the review's first read, padded, as a missing room; the exposed room's notes and its
//    memory page open;
// 3. every route of the remote policy that names a room in its path, spelled exactly or padded, as a missing room,
//    headers included;
// 3b. a line given to all rooms from a note of the hidden room reaches the phone without the room's id or name;
// 4. the computer opens its own hidden room's file with a padded name, as before;
// 5. a consult over HTTP naming the hidden room as the asking room, exactly or padded, answers as a missing one and
//    writes nothing into it; an exposed asking room gets its answer;
// 6. a consult on the live connection of the hidden room, exactly or padded, ends as a missing room's does and never
//    starts; an exposed room's consult answers;
// 7. a data folder named in the smoke's own environment is never written: remote access, the paired phone and the
//    hidden room stay in the scratch home.
//
// Run: npx tsx apps/web-server/scripts/remote-rooms-hard-line-smoke.ts

// Starts Remember, Memorize or Review on a server like a person's own, which refuses that to everyone else (memory-by-hand.ts).
process.env.EXXPERTS_TEST_MEMORY_BY_HAND = "1";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-remote-rooms-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const productAppRoot = path.join(tempHome, ".exxperts", "app");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
// Stands for a person's own data folder named in the environment the smoke is run from.
const inheritedDataFolder = path.join(tempRoot, "inherited-data-folder");
fs.mkdirSync(inheritedDataFolder, { mode: 0o700 });
process.env.EXXPERTS_STATE_HOME = inheritedDataFolder;
process.env.EXXPERTS_DATA_DIR = inheritedDataFolder;

// A stand-in model on loopback, so a consult that is let through runs to its end.
const MODEL_ANSWER = "the consulted notes say hello";
const gateway = http.createServer((req, res) => {
	if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) {
		res.writeHead(404).end();
		return;
	}
	req.resume();
	req.on("end", () => {
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: "cmpl_1", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "room-model" };
		res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: MODEL_ANSWER }, finish_reason: null }] })}\n\n`);
		res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`);
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

function seedSyntheticProvider(gatewayPort: number): void {
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: {
			"openai-compatible": {
				name: "Synthetic Gateway",
				baseUrl: `http://127.0.0.1:${gatewayPort}/v1`,
				api: "openai-completions",
				models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }],
			},
		},
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-remote-rooms-key" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(productAppRoot, "openai-compatible-ai-profile.json"), JSON.stringify({
		profileId: "openai-compatible",
		providerId: "openai-compatible",
		label: "Synthetic Gateway",
		roomModels: [{ modelId: "room-model", label: "Room Model" }],
		maintenanceModel: "room-model",
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(productAppRoot, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });
}

async function adminJson(pathname: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { method: init.method ?? "GET", ...(init.body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) }) });
	const text = await response.text();
	let body: any = text;
	try { body = text ? JSON.parse(text) : null; } catch {}
	return { status: response.status, body };
}

/**
 * An answer's body as it came, with each room name in it, as JSON writes it,
 * as it is or as the routes read it (trimmed), replaced by one placeholder.
 */
function withRoomNamed(body: string, room: string): string {
	return [JSON.stringify(room).slice(1, -1), room, room.trim()].reduce((text, name) => text.split(name).join("<room>"), body);
}

/**
 * An answer's headers with each room name replaced, leaving out the ones that
 * differ by the clock or the connection, and the length, which follows the
 * body compared beside it.
 */
function headersWithRoomNamed(answer: RemoteAnswer, room: string): string {
	const varying = new Set(["date", "connection", "keep-alive", "content-length"]);
	return JSON.stringify(Object.entries(answer.headers).filter(([name]) => !varying.has(name)).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => [name, String(value).split(room).join("<room>")]));
}

function assertAnswersAlike(label: string, hidden: RemoteAnswer, hiddenRoom: string, missing: RemoteAnswer, missingRoom: string): void {
	assert(hidden.status === missing.status, `${label}: a hidden room answered ${hidden.status}, a missing room ${missing.status} (${hidden.body.slice(0, 200)} / ${missing.body.slice(0, 200)})`);
	const hiddenBody = withRoomNamed(hidden.body, hiddenRoom);
	const missingBody = withRoomNamed(missing.body, missingRoom);
	assert(hiddenBody === missingBody, `${label}: a hidden room's answer differs from a missing room's: ${hiddenBody.slice(0, 300)} / ${missingBody.slice(0, 300)}`);
	const hiddenHeaders = headersWithRoomNamed(hidden, hiddenRoom);
	const missingHeaders = headersWithRoomNamed(missing, missingRoom);
	assert(hiddenHeaders === missingHeaders, `${label}: a hidden room's headers differ from a missing room's: ${hiddenHeaders} / ${missingHeaders}`);
}

// Every spelling trim reads as the same room: plain spaces, one side only,
// tab, line feed, carriage return, no-break space, byte order mark, an
// ideographic space and the line separator.
const PADDINGS: ReadonlyArray<readonly [string, string]> = [
	[" ", " "], [" ", ""], ["", " "], ["\t", "\t"], ["\n", ""], ["", "\r\n"], [" ", " "], ["﻿", ""], ["　", "　"], ["", " "],
];
const MISSING = "no-such-room";
const FILE_NAME = "report.txt";
const FILE_TEXT = "quarterly numbers only the person may see";
const WORKBOOK_NAME = "report.xlsx";
/** A workbook the view's check passes, stored unpacked so its text shows in the bytes that come down. */
const workbookBytes = () => {
	const zip = new JSZip();
	zip.file("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`);
	zip.file("_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
	zip.file("xl/workbook.xml", `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Numbers" sheetId="1"/></sheets></workbook>`);
	zip.file("xl/notes.txt", FILE_TEXT);
	return zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
};

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	seedSyntheticProvider((gateway.address() as { port: number }).port);
	server = startSmokeServer({
		env: {
			...smokeHomeEnv(tempHome),
			PORT: String(port),
			...SMOKE_SERVER_AUTH_ENV,
			EXXETA_HOME: repoRoot,
			EXXPERTS_CODING_AGENT_DIR: agentDir,
			EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot,
			EXXPERTS_REMOTE_TEST_ADDRESS: "::1",
		},
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 20000);
	assert((await adminJson("/api/remote/enable", { method: "POST" })).status === 200, "remote access turned on");

	// Three rooms: the one the phone works in, one hidden from it, and one it may consult.
	const made: string[] = [];
	for (const displayName of ["Open Room", "Secret", "Other Open Room"]) {
		const room = await adminJson("/api/persistent-agents", { method: "POST", body: { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" } });
		assert(room.status === 201, `room ${displayName} made, got ${room.status}`);
		made.push(String(room.body.agent.agentId));
	}
	const [open, secret, otherOpen] = made;
	for (const room of [open, secret]) {
		const added = await adminJson(`/api/persistent-agents/${room}/files`, { method: "POST", body: { filename: FILE_NAME, contentBase64: Buffer.from(FILE_TEXT).toString("base64") } });
		assert(added.status < 300, `a file added to ${room}, got ${added.status} ${JSON.stringify(added.body)}`);
		const workbook = await adminJson(`/api/persistent-agents/${room}/files`, { method: "POST", body: { filename: WORKBOOK_NAME, contentBase64: (await workbookBytes()).toString("base64") } });
		assert(workbook.status < 300, `a workbook added to ${room}, got ${workbook.status} ${JSON.stringify(workbook.body)}`);
	}
	assert((await adminJson("/api/remote/rooms/exposure", { method: "POST", body: { id: secret, exposed: false } })).status === 200, "the room is hidden from paired devices");

	const device = await pairDevice(port, "Padded phone", "full");
	const asDevice = { Cookie: device.cookie };
	const download = (room: string) => `/api/persistent-agents/${encodeURIComponent(room)}/files/${FILE_NAME}?download=1`;

	// 1. The files download, the hidden room spelled exactly and padded.
	//    Control: the exposed room's file comes down.
	const openFile = await remoteRequest(port, download(open), { headers: asDevice });
	assert(openFile.status === 200 && openFile.body === FILE_TEXT, `an exposed room's file comes down to the phone, got ${openFile.status}`);
	for (const [before, after] of [["", ""] as const, ...PADDINGS]) {
		const label = `files download, room as ${JSON.stringify(before + secret + after)}`;
		const hidden = await remoteRequest(port, download(before + secret + after), { headers: asDevice });
		assert(!hidden.body.includes(FILE_TEXT), `${label}: the hidden room's file reached the phone`);
		const missing = await remoteRequest(port, download(before + MISSING + after), { headers: asDevice });
		assertAnswersAlike(label, hidden, before + secret + after, missing, before + MISSING + after);
	}

	// 1b. A file's view, the side panel's Office bytes, the hidden room spelled exactly and padded.
	//    Control: the exposed room's workbook comes down.
	const view = (room: string) => `/api/persistent-agents/${encodeURIComponent(room)}/files/${WORKBOOK_NAME}/view`;
	const openView = await remoteRequest(port, view(open), { headers: asDevice });
	assert(openView.status === 200 && openView.body.includes(FILE_TEXT), `an exposed room's workbook view comes down to the phone, got ${openView.status}`);
	for (const [before, after] of [["", ""] as const, ...PADDINGS]) {
		const label = `file view, room as ${JSON.stringify(before + secret + after)}`;
		const hidden = await remoteRequest(port, view(before + secret + after), { headers: asDevice });
		assert(!hidden.body.includes(FILE_TEXT), `${label}: the hidden room's workbook reached the phone`);
		const missing = await remoteRequest(port, view(before + MISSING + after), { headers: asDevice });
		assertAnswersAlike(label, hidden, before + secret + after, missing, before + MISSING + after);
	}

	// 2. The memory notes and the review's first read, padded.
	for (const [before, after] of PADDINGS) {
		const hiddenNotes = await remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(before + secret + after)}/memory/entries`, { headers: asDevice });
		const missingNotes = await remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(before + MISSING + after)}/memory/entries`, { headers: asDevice });
		assertAnswersAlike(`memory notes, room as ${JSON.stringify(before + secret + after)}`, hiddenNotes, before + secret + after, missingNotes, before + MISSING + after);
		const assess = (room: string) => remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(room)}/review/assess`, { method: "POST", headers: { ...asDevice, "content-type": "application/json" }, body: "{}" });
		assertAnswersAlike(`review first read, room as ${JSON.stringify(before + secret + after)}`, await assess(before + secret + after), before + secret + after, await assess(before + MISSING + after), before + MISSING + after);
	}
	const openNotes = await remoteRequest(port, `/api/persistent-agents/${open}/memory/entries`, { headers: asDevice });
	assert(openNotes.status === 200, `an exposed room's notes open on the phone, got ${openNotes.status}`);

	// 3. Every route that names a room in its path, in the remote policy:
	//    spelled exactly or padded, the hidden room answers as a missing room
	//    does, with no input and with input a route turns away (a handler that
	//    checks it before it looks for the room must not tell the two apart).
	//    Control: an exposed room is not turned away as a missing one on any
	//    read.
	const roomRoutes = remoteRoutePolicyKeys().filter((key) => /^\S+ \/api\/persistent-agents\/:(id|targetId)(\/|$)/.test(key));
	assert(roomRoutes.length > 50, `the policy's room routes were found, got ${roomRoutes.length}`);
	for (const key of roomRoutes) {
		const [method, pattern] = key.split(" ");
		const pathFor = (room: string) => pattern.replace(/:(id|targetId)(?=\/|$)/, encodeURIComponent(room)).replace(/:[A-Za-z]+/g, "x").replace("*", "x");
		for (const input of [{ query: "", body: "{}" }, { query: "?before=0", body: JSON.stringify({ confirmation: "wrong", before: 0 }) }]) {
			const send = (room: string) => remoteRequest(port, pathFor(room) + input.query, { method, headers: { ...asDevice, ...(method === "GET" ? {} : { "content-type": "application/json" }) }, ...(method === "GET" ? {} : { body: input.body }) });
			for (const [before, after] of [["", ""], [" ", " "], [" ", ""]] as const) {
				assertAnswersAlike(`${key}${input.query}, room as ${JSON.stringify(before + secret + after)}`, await send(before + secret + after), before + secret + after, await send(before + MISSING + after), before + MISSING + after);
			}
			if (method === "GET") {
				const exposed = await send(open);
				assert(!exposed.body.includes(`persistent agent not found: ${open}`) && exposed.body !== JSON.stringify({ error: "Room not found." }), `${key}${input.query}: an exposed room is answered as a missing one: ${exposed.status} ${exposed.body.slice(0, 200)}`);
			}
		}
	}
	assert((await adminJson(`/api/persistent-agents/${secret}/status`)).status === 200, "the hidden room is still there after the phone's tries");

	// 3b. What was given to all rooms from a note of the hidden room: the phone reads the line, as in Settings, and not whose it is.
	assert((await adminJson("/api/settings/instructions", { method: "PUT", body: { text: "- Speaks Portuguese", given: { room: secret, note: "m1", words: "Speaks Portuguese" } } })).status === 200, "a line for all rooms from the hidden room");
	const given = await remoteRequest(port, "/api/settings/instructions/notes", { headers: asDevice });
	assert(given.status === 200 && JSON.stringify(JSON.parse(given.body)) === JSON.stringify({ lines: [{ words: "Speaks Portuguese" }] }), `the phone learns which room a line for all rooms is from: ${given.body.slice(0, 200)}`);
	const atHome = await adminJson("/api/settings/instructions/notes");
	assert(JSON.stringify(atHome.body).includes(secret), `the computer is told the room, got ${JSON.stringify(atHome.body).slice(0, 200)}`);

	// 4. The computer's own page is unchanged: it opens the hidden room, padded too.
	const atComputer = await authedFetch(`${baseUrl}${download(` ${secret} `)}`);
	assert(atComputer.status === 200 && (await atComputer.text()) === FILE_TEXT, `the computer opens its own room with a padded name, got ${atComputer.status}`);

	// 5. A consult over HTTP that names the hidden room as the asking room
	//    answers as one naming a missing room; an exposed asking room works.
	const consult = (fromRoomId: string) => remoteRequest(port, `/api/persistent-agents/${otherOpen}/consult`, { method: "POST", headers: { ...asDevice, "content-type": "application/json" }, body: JSON.stringify({ question: "What do you know?", fromRoomId }) });
	const consultFromOpen = await consult(open);
	assert(consultFromOpen.status === 200 && consultFromOpen.body.includes(MODEL_ANSWER), `a consult from an exposed room answers, got ${consultFromOpen.status} ${consultFromOpen.body.slice(0, 200)}`);
	const eventsBefore = JSON.stringify(fs.readdirSync(path.join(agentsRoot, secret), { recursive: true }).sort());
	for (const [before, after] of [["", ""], [" ", " "]] as const) {
		assertAnswersAlike(`consult from ${JSON.stringify(before + secret + after)}`, await consult(before + secret + after), secret, await consult(before + MISSING + after), MISSING);
	}
	assert(JSON.stringify(fs.readdirSync(path.join(agentsRoot, secret), { recursive: true }).sort()) === eventsBefore, "a consult naming the hidden room wrote nothing into it");

	// 6. A consult sent on the live connection: the hidden room ends as a
	//    missing room does, the exposed one answers.
	const WebSocketImpl: any = (await import("ws")).default;
	const socket = new WebSocketImpl(`ws://[::1]:${port}/ws?persistentAgentId=${open}&conversationId=conv-remote-rooms&modelProvider=openai-compatible&model=room-model`, { headers: { Cookie: device.cookie, Origin: `http://[::1]:${port}` } });
	const frames: any[] = [];
	socket.on("message", (raw: Buffer) => { try { frames.push(JSON.parse(String(raw))); } catch {} });
	await new Promise<void>((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
	const waitFor = async (predicate: (frame: any) => boolean, what: string): Promise<any> => {
		const deadline = Date.now() + 20000;
		while (Date.now() < deadline) {
			const frame = frames.find(predicate);
			if (frame) return frame;
			await new Promise((resolve) => setTimeout(resolve, 25));
		}
		throw new Error(`no ${what} within 20s; frames: ${JSON.stringify(frames).slice(0, 800)}`);
	};
	await waitFor((frame) => frame.type === "ready", "ready frame");
	const consultEnd = async (consultId: string, targetRoomId: string) => {
		socket.send(JSON.stringify({ type: "consult", consultId, targetRoomId, question: "What do you know?" }));
		const end = await waitFor((frame) => (frame.type === "consult_end" || frame.type === "consult_error") && frame.consultId === consultId, `end of ${consultId}`);
		const started = frames.some((frame) => frame.type === "consult_started" && frame.consultId === consultId);
		socket.send(JSON.stringify({ type: "consult_done", consultId }));
		return { started, end };
	};
	const toOpen = await consultEnd("c-open", otherOpen);
	assert(toOpen.started && toOpen.end.type === "consult_end" && String(toOpen.end.text).includes(MODEL_ANSWER), `a consult of an exposed room answers on the phone, got ${JSON.stringify(toOpen.end)}`);
	for (const [index, [before, after]] of [["", ""], [" ", " "]].entries()) {
		const hidden = await consultEnd(`c-hidden-${index}`, before + secret + after);
		const missing = await consultEnd(`c-missing-${index}`, before + MISSING + after);
		const label = `live consult of ${JSON.stringify(before + secret + after)}`;
		assert(!hidden.started && !missing.started, `${label}: neither consult started (${hidden.started}/${missing.started})`);
		assert(withRoomNamed(JSON.stringify({ ...hidden.end, consultId: "" }), secret) === withRoomNamed(JSON.stringify({ ...missing.end, consultId: "" }), MISSING), `${label}: a hidden room's end differs from a missing room's: ${JSON.stringify(hidden.end)} / ${JSON.stringify(missing.end)}`);
	}
	socket.close();

	// 7. Nothing reached the data folder the smoke was started with.
	assert(fs.readdirSync(inheritedDataFolder, { recursive: true }).length === 0, `the inherited data folder stays untouched, found ${JSON.stringify(fs.readdirSync(inheritedDataFolder, { recursive: true }))}`);

	console.log("remote rooms hard-line smoke passed");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { gateway.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
