import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, freePort, type AuthedFetchInit, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { wordFile, wordParagraph } from "./office-fixtures.js";

// Pins the capability + per-room-exposure unit:
//
// - the remote route policy is TOTAL: every registered route carries an
//   explicit class, asserted against the live route table, so a new route
//   cannot ship unclassified (the enforcement hook fails closed on those);
// - "local" routes refuse remote devices of any capability; "write" routes
//   refuse read-only devices (per-device, server-side, re-derived per
//   request; changing the capability on the computer takes effect on the
//   very next request);
// - a hidden room is indistinguishable from a nonexistent one to a remote
//   device: gone from listings, memory aggregations and usage's sums (with
//   totals recomputed), direct access answers with the byte-identical unknown-room
//   body, and its task artifacts answer the artifact route's own not-found;
// - the loopback listener sees everything, exposure writes are loopback
//   only, and a read-only device's WebSocket refuses every inbound frame;
// - hiding a room cuts every paired device's live connections at once: a
//   waiting read gets none of the room's new bytes, an open room connection
//   hears nothing after, the hidden room can't be dialled again, and the
//   device's other rooms work once it reconnects.

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tunnelHostHeader = `[::1]:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-remote-capability-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const productAppRoot = path.join(tempHome, ".exxperts", "app");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });

// Minimal synthetic provider (the detached-turn smoke's pattern, shrunk):
// the room WS below needs a bindable session, so a loopback SSE gateway
// stands in as the model. It only ever needs to answer enough for the
// session to bind; the smoke never runs a real turn through it.
const gateway = http.createServer((req, res) => {
	if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) {
		res.writeHead(404).end();
		return;
	}
	res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
	const base = { id: "cmpl_1", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "room-model" };
	res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null }] })}\n\n`);
	res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
	res.write("data: [DONE]\n\n");
	res.end();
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
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-remote-capability-key" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(productAppRoot, "openai-compatible-ai-profile.json"), JSON.stringify({
		profileId: "openai-compatible",
		providerId: "openai-compatible",
		label: "Synthetic Gateway",
		roomModels: [{ modelId: "room-model", label: "Room Model" }],
		maintenanceModel: "room-model",
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(productAppRoot, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });
}

async function adminJson(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, {
		...init,
		headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
	});
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

// A sample of the white space String.prototype.trim takes off, which is what
// the room routes do to an id before they read the room; the guard refuses
// any id that is not already trimmed, so the rest of trim's set is refused too.
const PADDINGS = [" ", "\t", "\n", "\r", "\v", "\f", "\u00a0", "\ufeff", "\u2028", "\u3000"];

/**
 * A device asks the hidden room by each padded spelling of its id on a
 * file, fold, room and memory route (and the :targetId route when it may
 * write): every answer is the hidden room's own 404, byte for byte. The exposed
 * room is the allowed neighbour: its file serves under its own id, and a
 * padded spelling of it is refused too, since only the plain id passes.
 */
async function assertSpelledIdsRefused(label: string, headers: Record<string, string>, mayWrite: boolean, rooms: { hidden: string; exposed: string }): Promise<void> {
	const { hidden: idB, exposed: idA } = rooms;
	const routes: { name: string; path: (id: string) => string; method?: string }[] = [
		{ name: "file", path: (id) => `/api/persistent-agents/${id}/files/hidden.txt?download=1` },
		{ name: "fold", path: (id) => `/api/persistent-agents/${id}/absorb/status` },
		{ name: "room", path: (id) => `/api/persistent-agents/${id}/status` },
		{ name: "memory", path: (id) => `/api/memory/rooms/${id}` },
		...(mayWrite ? [{ name: "consult", path: (id: string) => `/api/persistent-agents/${id}/consult`, method: "POST" }] : []),
	];
	const ask = (route: (typeof routes)[number], id: string) =>
		remoteRequest(port, route.path(encodeURIComponent(id)), {
			method: route.method ?? "GET",
			headers: { ...headers, ...(route.method ? { "content-type": "application/json" } : {}) },
			...(route.method ? { body: "{}" } : {}),
		});
	const wrong: string[] = [];
	for (const route of routes) {
		const hidden = await ask(route, idB);
		assert(hidden.status === 404, `${label}, ${route.name} route, hidden room: expected 404, got ${hidden.status}`);
		for (const pad of PADDINGS) {
			for (const spelled of [`${idB}${pad}`, `${pad}${idB}`]) {
				const answer = await ask(route, spelled);
				if (answer.status !== 404 || answer.body !== hidden.body) wrong.push(`${route.name} route as ${JSON.stringify(spelled)}: ${answer.status} ${answer.body.slice(0, 80)}`);
			}
		}
	}
	assert(wrong.length === 0, `${label}: ${wrong.length} padded spellings of the hidden room did not get its 404:\n${wrong.join("\n")}`);
	const visible = await remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(idA)}/files/visible.txt?download=1`, { headers });
	assert(visible.status === 200 && visible.body === "visible room's file", `${label}, exposed room's file: expected 200 with its bytes, got ${visible.status} ${visible.body.slice(0, 200)}`);
	const visiblePadded = await remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(`${idA} `)}/files/visible.txt?download=1`, { headers });
	assert(visiblePadded.status === 404, `${label}, exposed room's file by a padded id: expected 404, got ${visiblePadded.status}`);
}

/** A device's live connection to a room: the text messages it has heard, and whether the server has cut it. */
interface DeviceSocket { texts: string[]; closed: Promise<void>; isClosed(): boolean; waitFor(test: (text: string) => boolean, label: string): Promise<void>; close(): void }

/**
 * Opens a room's live connection as a device, from the remote address. Resolves once the server has accepted it, or
 * rejects with the HTTP status (or "cut") the server refused it with.
 */
function openDeviceSocket(roomId: string, cookie: string): Promise<DeviceSocket> {
	return new Promise((resolve, reject) => {
		const req = http.request({
			host: "::1", port, path: `/ws?persistentAgentId=${encodeURIComponent(roomId)}&conversationId=conv-live&modelProvider=openai-compatible&model=room-model`, method: "GET",
			agent: false,
			headers: {
				Host: tunnelHostHeader, Origin: `http://[::1]:${port}`, Connection: "Upgrade", Upgrade: "websocket",
				"Sec-WebSocket-Key": Buffer.from("the sample nonce").toString("base64"), "Sec-WebSocket-Version": "13", Cookie: cookie,
			},
		});
		req.on("response", (res) => { res.resume(); reject(new Error(`refused with HTTP ${res.statusCode}`)); });
		req.on("error", (error) => reject(new Error(`cut: ${error.message}`)));
		req.on("upgrade", (_res, socket) => {
			const texts: string[] = [];
			const waiters: (() => void)[] = [];
			let closed = false;
			let buffered = Buffer.alloc(0);
			const closedPromise = new Promise<void>((done) => socket.on("close", () => { closed = true; done(); for (const wake of waiters.splice(0)) wake(); }));
			socket.on("error", () => {});
			// Server frames are unmasked: read each whole one, keep its text.
			socket.on("data", (chunk: Buffer) => {
				buffered = Buffer.concat([buffered, chunk]);
				for (;;) {
					if (buffered.length < 2) break;
					let length = buffered[1] & 0x7f;
					let start = 2;
					if (length === 126) { if (buffered.length < 4) break; length = buffered.readUInt16BE(2); start = 4; }
					else if (length === 127) { if (buffered.length < 10) break; length = Number(buffered.readBigUInt64BE(2)); start = 10; }
					if (buffered.length < start + length) break;
					if ((buffered[0] & 0x0f) === 1) texts.push(buffered.subarray(start, start + length).toString("utf8"));
					buffered = buffered.subarray(start + length);
				}
				for (const wake of waiters.splice(0)) wake();
			});
			resolve({
				texts,
				closed: closedPromise,
				isClosed: () => closed,
				waitFor: (test, label) => new Promise((done, fail) => {
					const timer = setTimeout(() => fail(new Error(`no ${label} within 10s; heard ${JSON.stringify(texts).slice(0, 400)}`)), 10000);
					const look = () => {
						if (texts.some(test)) { clearTimeout(timer); done(); }
						else if (closed) { clearTimeout(timer); fail(new Error(`the connection was cut before ${label}`)); }
						else waiters.push(look);
					};
					look();
				}),
				close: () => socket.destroy(),
			});
		});
		req.end();
	});
}

/**
 * A device's read of a file it already has, held until the file is another (If-None-Match plus Prefer: wait).
 * `sent` resolves once the request has gone out; `answer` with the status and bytes, or "cut" when the server cut it.
 */
function waitingRead(pathname: string, etag: string, cookie: string): { sent: Promise<void>; answer: Promise<{ status: number; body: string } | "cut"> } {
	let markSent: () => void = () => {};
	const sent = new Promise<void>((done) => { markSent = done; });
	const answer = new Promise<{ status: number; body: string } | "cut">((resolve) => {
		const req = http.request(
			{ host: "::1", port, path: pathname, method: "GET", agent: false, headers: { Host: tunnelHostHeader, Cookie: cookie, "If-None-Match": etag, Prefer: "wait" } },
			(res) => {
				const chunks: Buffer[] = [];
				res.on("data", (chunk) => chunks.push(chunk as Buffer));
				res.on("error", () => resolve("cut"));
				res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
			},
		);
		req.on("error", () => resolve("cut"));
		req.on("finish", () => markSent());
		req.end();
	});
	return { sent, answer };
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	seedSyntheticProvider((gateway.address() as { port: number }).port);
	server = startSmokeServer({
		env: {
			...process.env,
			HOME: tempHome, USERPROFILE: tempHome,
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

	// 1. Policy coverage: every registered route must be classified.
	const inventory = await adminJson("/api/remote/test/routes");
	assert(inventory.status === 200, `route inventory: expected 200, got ${inventory.status}`);
	const unclassified = inventory.body.routes.filter((route: any) => route.class == null);
	assert(unclassified.length === 0, `unclassified routes must not ship: ${JSON.stringify(unclassified)}`);

	const enable = await adminJson("/api/remote/enable", { method: "POST" });
	assert(enable.status === 200, `enable: expected 200, got ${enable.status}`);

	// Two rooms: one stays exposed, one gets hidden.
	const roomA = await adminJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Visible Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	const roomB = await adminJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Hidden Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(roomA.status === 201 && roomB.status === 201, "room creation must succeed");
	const idA = String(roomA.body.agent.agentId);
	const idB = String(roomB.body.agent.agentId);

	const device = await pairDevice(port, "Capability phone");
	const asDevice = { Cookie: device.cookie };

	// 2. Full-capability device: reads and writes pass, "local" refuses.
	const listing = await remoteRequest(port, "/api/persistent-agents", { headers: asDevice });
	assert(listing.status === 200, `tunnel listing: expected 200, got ${listing.status}`);
	assert((JSON.parse(listing.body) as any[]).length === 2, "full device must see both rooms before hiding");
	const rename = await remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(idA)}/rename`, { method: "POST", headers: { ...asDevice, "content-type": "application/json" }, body: JSON.stringify({ displayName: "Visible Room Renamed", dryRun: true }) });
	assert(rename.status === 200, `tunnel write (rename dry-run): expected 200, got ${rename.status}`);
	for (const [label, pathAndMethod] of [
		["capability-widening room setting", { path: `/api/persistent-agents/${encodeURIComponent(idA)}/maintenance-settings`, method: "PUT" }],
		["host folder chooser", { path: "/api/system/choose-folder", method: "POST" }],
		["remote admin", { path: "/api/remote/status", method: "GET" }],
		["keep-awake setter", { path: "/api/remote/keep-awake", method: "POST" }],
		["skills install", { path: "/api/skills/upload", method: "POST" }],
	] as const) {
		const res = await remoteRequest(port, pathAndMethod.path, {
			method: pathAndMethod.method,
			headers: { ...asDevice, ...(pathAndMethod.method === "GET" ? {} : { "content-type": "application/json" }) },
			...(pathAndMethod.method === "GET" ? {} : { body: "{}" }),
		});
		assert(res.status === 403, `${label}: expected 403 for a remote device, got ${res.status}`);
		assert((JSON.parse(res.body) as any).code === "remote_local_only", `${label}: expected remote_local_only`);
	}

	// 3. Exposure writes are loopback-only; hiding roomB makes it vanish.
	const exposureFromPhone = await remoteRequest(port, "/api/remote/rooms/exposure", { method: "POST", headers: { ...asDevice, "content-type": "application/json" }, body: JSON.stringify({ id: idB, exposed: true }) });
	assert(exposureFromPhone.status === 403, `exposure write from the tunnel: expected 403, got ${exposureFromPhone.status}`);
	const hide = await adminJson("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: idB, exposed: false }) });
	assert(hide.status === 200, `hide: expected 200, got ${hide.status}`);

	const afterHide = await remoteRequest(port, "/api/persistent-agents", { headers: asDevice });
	const visibleRooms = JSON.parse(afterHide.body) as any[];
	assert(visibleRooms.length === 1 && visibleRooms[0].id === idA, "hidden room must vanish from the tunnel listing");
	const loopbackListing = await adminJson("/api/persistent-agents");
	assert(loopbackListing.body.length === 2, "loopback must keep seeing both rooms");

	// Hidden must equal nonexistent, byte for byte modulo the id.
	const hiddenDirect = await remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(idB)}/status`, { headers: asDevice });
	const missingDirect = await remoteRequest(port, `/api/persistent-agents/definitely-not-a-room/status`, { headers: asDevice });
	assert(hiddenDirect.status === 404 && missingDirect.status === 404, `hidden and nonexistent must both 404, got ${hiddenDirect.status}/${missingDirect.status}`);
	assert(hiddenDirect.body.replace(idB, "X") === missingDirect.body.replace("definitely-not-a-room", "X"), `hidden and nonexistent bodies must match: ${hiddenDirect.body} vs ${missingDirect.body}`);

	// A Word file's view, the panel's own route: the hidden room's is its 404 by its id and by any padded spelling of
	// it, which the routes would read as the hidden room; the exposed room's file shows.
	const viewDoc = await wordFile(wordParagraph("The quarterly report."));
	for (const id of [idA, idB]) {
		fs.mkdirSync(path.join(agentsRoot, id, "files"), { recursive: true, mode: 0o700 });
		fs.writeFileSync(path.join(agentsRoot, id, "files", "report.docx"), viewDoc, { mode: 0o600 });
	}
	const askView = (id: string) => remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(id)}/files/report.docx/view`, { headers: asDevice });
	const hiddenView = await askView(idB);
	assert(hiddenView.status === 404, `hidden room's file view: expected 404, got ${hiddenView.status}`);
	for (const spelled of [` ${idB}`, `${idB} `, `\t${idB}`, `${idB}\u00a0`, `\ufeff${idB}`]) {
		const padded = await askView(spelled);
		assert(padded.status === 404 && padded.body === hiddenView.body, `hidden room's file view as ${JSON.stringify(spelled)}: expected its 404, got ${padded.status} ${padded.body.slice(0, 80)}`);
	}
	const exposedView = await askView(idA);
	assert(exposedView.status === 200, `exposed room's file view: expected 200, got ${exposedView.status} ${exposedView.body.slice(0, 200)}`);

	// A hidden room's id written another way (padded with any white space the
	// routes trim off) is refused as the hidden room is; the exposed room's
	// file still serves.
	fs.mkdirSync(path.join(agentsRoot, idA, "files"), { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(agentsRoot, idA, "files", "visible.txt"), "visible room's file", { mode: 0o600 });
	fs.mkdirSync(path.join(agentsRoot, idB, "files"), { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(agentsRoot, idB, "files", "hidden.txt"), "hidden room's file", { mode: 0o600 });
	await assertSpelledIdsRefused("full device", asDevice, true, { hidden: idB, exposed: idA });

	// Memory aggregations: the hidden room is out and totals follow.
	const overview = JSON.parse((await remoteRequest(port, "/api/memory/overview", { headers: asDevice })).body) as any;
	assert(overview.rooms.every((room: any) => room.id !== idB), "overview must not list the hidden room");
	assert(overview.totals.rooms === overview.rooms.length, "overview totals must be recomputed from the filtered rooms");
	const loopbackOverview = (await adminJson("/api/memory/overview")).body;
	assert(loopbackOverview.rooms.some((room: any) => room.id === idB), "loopback overview keeps the hidden room");

	// Home: the hidden room's open item and scheduled task are out, the other room's stay.
	for (const id of [idA, idB]) {
		assert((await adminJson(`/api/persistent-agents/${encodeURIComponent(id)}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "item", text: "Synthetic open item" }) })).status < 300, "an open item must be saved");
		assert((await adminJson(`/api/persistent-agents/${encodeURIComponent(id)}/schedules`, { method: "POST", body: JSON.stringify({ name: "Synthetic check", type: "once", schedule: "+30m", prompt: "Synthetic", enabled: true }) })).status < 300, "a scheduled task must be saved");
	}
	const homeRooms = (body: any) => body.open.map((room: any) => room.roomId).sort().join();
	const comingRooms = (body: any) => [...new Set(body.coming.map((task: any) => task.roomId))].sort().join();
	const phoneHome = JSON.parse((await remoteRequest(port, "/api/home", { headers: asDevice })).body);
	const computerHome = (await adminJson("/api/home")).body;
	assert(homeRooms(phoneHome) === idA, "Home on a phone must not show the hidden room's open items");
	assert(comingRooms(phoneHome) === idA, "Home on a phone must not show the hidden room's scheduled tasks");
	assert(homeRooms(computerHome) === [idA, idB].sort().join(), "Home on the computer keeps the hidden room");
	assert(comingRooms(computerHome) === [idA, idB].sort().join(), "Home on the computer keeps the hidden room's scheduled task");
	// Usage's sums: the hidden room's name and use are out, and a phone that saw the room before it was hidden is
	// told again rather than "nothing new".
	const usageRow = (room: string) => JSON.stringify({ ts: Date.now(), agent: room, persona: "business", model: "room-model", provider: "openai-compatible", authType: "api_key", kind: "chat", input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: 0.5 });
	fs.appendFileSync(path.join(productAppRoot, "usage.jsonl"), `${usageRow(idA)}\n${usageRow(idB)}\n${usageRow(idB)}\n`);
	const sumsAs = async (seen = "") => JSON.parse((await remoteRequest(port, `/api/usage/sums?seen=${encodeURIComponent(seen)}`, { headers: asDevice })).body) as any;
	const answersOf = (answer: any) => answer.sums.map((sum: any[]) => [answer.rooms[sum[1]].id, sum[3]]).sort();
	const loopbackSums = (await adminJson("/api/usage/sums")).body;
	assert(JSON.stringify(answersOf(loopbackSums)) === JSON.stringify([[idA, 1], [idB, 2]].sort()) && JSON.stringify(loopbackSums).includes("Hidden Room"), `loopback usage keeps the hidden room: ${JSON.stringify(loopbackSums)}`);
	const phoneSums = await sumsAs();
	assert(!JSON.stringify(phoneSums).includes(idB) && !JSON.stringify(phoneSums).includes("Hidden Room"), `usage must not name the hidden room to a phone: ${JSON.stringify(phoneSums)}`);
	assert(JSON.stringify(answersOf(phoneSums)) === JSON.stringify([[idA, 1]]), `usage must count only the shown room for a phone: ${JSON.stringify(answersOf(phoneSums))}`);
	await adminJson("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: idB, exposed: true }) });
	const shownSums = await sumsAs();
	assert(JSON.stringify(answersOf(shownSums)) === JSON.stringify([[idA, 1], [idB, 2]].sort()), `an exposed room's usage reaches the phone: ${JSON.stringify(shownSums)}`);
	await adminJson("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: idB, exposed: false }) });
	const afterHiding = await sumsAs(shownSums.at);
	assert(Array.isArray(afterHiding.sums) && !JSON.stringify(afterHiding).includes(idB), `a room hidden since the phone's last look must be taken off it: ${JSON.stringify(afterHiding)}`);
	assert(JSON.stringify(await sumsAs(afterHiding.at)) === JSON.stringify({ at: afterHiding.at }), "asked again with what it has, the phone hears nothing new");
	// Use in the hidden room alone: the phone's version is made of what it is told, so nothing tells it the room is busy.
	const desktopBefore = (await adminJson("/api/usage/sums")).body.at;
	fs.appendFileSync(path.join(productAppRoot, "usage.jsonl"), `${usageRow(idB)}\n`);
	assert((await adminJson("/api/usage/sums")).body.at !== desktopBefore, "the desktop's version moves with the hidden room's use, as it counts it");
	assert(JSON.stringify(await sumsAs(afterHiding.at)) === JSON.stringify({ at: afterHiding.at }), "use in a hidden room alone leaves the phone's version as it was");
	// Use in the shown room reaches it.
	fs.appendFileSync(path.join(productAppRoot, "usage.jsonl"), `${usageRow(idA)}\n`);
	const afterShownUse = await sumsAs(afterHiding.at);
	const shownAnswers = Array.isArray(afterShownUse.sums) ? afterShownUse.sums.reduce((all: number, sum: any[]) => all + sum[3], 0) : 0;
	assert(afterShownUse.at !== afterHiding.at && shownAnswers === 2 && !JSON.stringify(afterShownUse).includes(idB), `use in the shown room gives the phone a new version and its count: ${JSON.stringify(afterShownUse)}`);
	// A room hidden before it was ever used: its first use tells the phone nothing either.
	const roomC = await adminJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Unused Hidden Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(roomC.status === 201, "the third room is made");
	const idC = String(roomC.body.agent.agentId);
	assert((await adminJson("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: idC, exposed: false }) })).status === 200, "the third room is hidden");
	const beforeFirstUse = await sumsAs(afterShownUse.at);
	fs.appendFileSync(path.join(productAppRoot, "usage.jsonl"), `${usageRow(idC)}\n`);
	assert(JSON.stringify(await sumsAs(beforeFirstUse.at)) === JSON.stringify({ at: beforeFirstUse.at }), "a hidden room's first use leaves the phone's version as it was");
	// The spreadsheet the Usage page links to: a phone's holds the shown room's rows and none of the hidden one's.
	const phoneCsv = await remoteRequest(port, "/api/usage/export.csv", { headers: asDevice });
	assert(phoneCsv.status === 200 && phoneCsv.body.includes(idA) && !phoneCsv.body.includes(idB), `a phone's spreadsheet must leave out the hidden room: ${phoneCsv.status} ${phoneCsv.body.slice(0, 600)}`);
	// The Scheduled page's list of every room's tasks: a phone's has the shown room's task and nothing of the hidden one's.
	for (const [room, name] of [[idA, "Shown room's task"], [idB, "Hidden room's task"]] as const) {
		const made = await adminJson(`/api/persistent-agents/${encodeURIComponent(room)}/schedules`, { method: "POST", body: JSON.stringify({ name, type: "cron", schedule: "0 0 9 * * *", prompt: `${name}: HIDDEN-OR-NOT-7731`, enabled: true }) });
		assert(made.status === 201, `${name} is made, got ${made.status}`);
	}
	const loopbackTasks = JSON.stringify((await adminJson("/api/scheduled-tasks")).body);
	assert(loopbackTasks.includes(idB) && loopbackTasks.includes("Hidden room's task"), `loopback lists the hidden room's task: ${loopbackTasks.slice(0, 600)}`);
	const phoneTasks = await remoteRequest(port, "/api/scheduled-tasks", { headers: asDevice });
	assert(phoneTasks.status === 200 && phoneTasks.body.includes("Shown room's task"), `a phone lists the shown room's task: ${phoneTasks.status} ${phoneTasks.body.slice(0, 600)}`);
	assert(!phoneTasks.body.includes(idB) && !phoneTasks.body.includes("Hidden Room") && !phoneTasks.body.includes("Hidden room's task"), `a phone's task list must leave out the hidden room: ${phoneTasks.body.slice(0, 600)}`);

	// The artifact side channel: a task in the hidden room's ledger, with real
	// bytes in the store, is not found for the device; unhide and it serves.
	const taskId = "tsk-remote-cap-1";
	const ledgerDir = path.join(agentsRoot, idB, "runtime", "task-ledger");
	fs.mkdirSync(ledgerDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(ledgerDir, `${taskId}.json`), `${JSON.stringify({ schemaVersion: 1, taskId, roomId: idB, conversationId: "conv-x", templateId: "doc", templateVersion: 1, title: "T", startedAt: new Date().toISOString(), outcome: "completed" })}\n`, { mode: 0o600 });
	const artifactDir = path.join(tempHome, ".exxperts", "app", "artifacts", "tasks", taskId);
	fs.mkdirSync(artifactDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(artifactDir, "out.html"), "<!doctype html><p>artifact</p>", { mode: 0o600 });
	const hiddenArtifact = await remoteRequest(port, `/api/artifacts/${taskId}/out.html`, { headers: asDevice });
	assert(hiddenArtifact.status === 404, `hidden room's artifact: expected 404, got ${hiddenArtifact.status}`);
	await adminJson("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: idB, exposed: true }) });
	const exposedArtifact = await remoteRequest(port, `/api/artifacts/${taskId}/out.html`, { headers: asDevice });
	assert(exposedArtifact.status === 200, `exposed room's artifact: expected 200, got ${exposedArtifact.status}`);
	await adminJson("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: idB, exposed: false }) });

	// 4. Read-only capability: flips on the computer, effective on the very
	//    next request; write routes refuse, reads keep working; the WS
	//    refuses every inbound frame.
	const flip = await adminJson("/api/remote/devices/capability", { method: "POST", body: JSON.stringify({ id: device.deviceId, capability: "read-only" }) });
	assert(flip.status === 200, `capability flip: expected 200, got ${flip.status}`);
	const readAfterFlip = await remoteRequest(port, "/api/persistent-agents", { headers: asDevice });
	assert(readAfterFlip.status === 200, "read-only device must keep reading");
	const writeAfterFlip = await remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(idA)}/rename`, { method: "POST", headers: { ...asDevice, "content-type": "application/json" }, body: JSON.stringify({ displayName: "Nope", dryRun: true }) });
	assert(writeAfterFlip.status === 403, `read-only write: expected 403, got ${writeAfterFlip.status}`);
	assert((JSON.parse(writeAfterFlip.body) as any).code === "remote_read_only", "read-only write must carry remote_read_only");
	await assertSpelledIdsRefused("read-only device", asDevice, false, { hidden: idB, exposed: idA });

	// WS: connect to the visible room, send a frame, expect the read-only
	// refusal frame back and no other handling.
	const wsRefusal = await new Promise<any>((resolve, reject) => {
		const req = http.request({
			host: "::1", port, path: `/ws?persistentAgentId=${encodeURIComponent(idA)}&conversationId=conv-ws&modelProvider=openai-compatible&model=room-model`, method: "GET",
			agent: false,
			headers: {
				Host: tunnelHostHeader,
				Origin: `http://[::1]:${port}`,
				Connection: "Upgrade",
				Upgrade: "websocket",
				"Sec-WebSocket-Key": Buffer.from("the sample nonce").toString("base64"),
				"Sec-WebSocket-Version": "13",
				Cookie: device.cookie,
			},
		});
		const timer = setTimeout(() => reject(new Error("no read-only refusal frame within 10s")), 10000);
		req.on("response", (res) => { clearTimeout(timer); reject(new Error(`read-only WS upgrade got HTTP ${res.statusCode} instead of 101`)); });
		req.on("upgrade", (_res, socket) => {
			// Minimal client frame writer: masked text frame per RFC 6455.
			const payload = Buffer.from(JSON.stringify({ type: "effort", level: "high" }));
			const mask = Buffer.from([1, 2, 3, 4]);
			const header = Buffer.from([0x81, 0x80 | payload.length]);
			const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
			socket.write(Buffer.concat([header, mask, masked]));
			let buffered = Buffer.alloc(0);
			socket.on("data", (chunk: Buffer) => {
				buffered = Buffer.concat([buffered, chunk]);
				// Server frames are unmasked; scan for the refusal frame's JSON.
				const text = buffered.toString("utf8");
				const marker = text.indexOf('"remote_read_only"');
				if (marker !== -1) {
					clearTimeout(timer);
					socket.destroy();
					resolve(true);
				}
			});
			socket.on("error", () => {});
		});
		req.on("error", (error) => { clearTimeout(timer); reject(error); });
		req.end();
	});
	assert(wsRefusal === true, "read-only WS must answer inbound frames with the remote_read_only refusal");

	// 5. Sliding expiry: a successful device auth moves expiresAt forward to
	//    a fresh TTL from that request, so a device in regular use never dies
	//    30 days after PAIRING; only an idle device expires. Asserted through
	//    the admin list (the in-memory record is what authorizes; the disk
	//    write is throttled and not what this stage pins).
	const expiryBefore = Date.parse((await adminJson("/api/remote/devices")).body.devices.find((d: any) => d.id === device.deviceId).expiresAt);
	await new Promise((resolve) => setTimeout(resolve, 1100));
	const slideAuth = await remoteRequest(port, "/api/persistent-agents", { headers: asDevice });
	assert(slideAuth.status === 200, `sliding-expiry auth: expected 200, got ${slideAuth.status}`);
	const expiryAfter = Date.parse((await adminJson("/api/remote/devices")).body.devices.find((d: any) => d.id === device.deviceId).expiresAt);
	assert(expiryAfter >= expiryBefore + 1000, `expiresAt must slide forward on successful auth: before ${new Date(expiryBefore).toISOString()}, after ${new Date(expiryAfter).toISOString()}`);
	assert(expiryAfter > Date.now() + 29 * 24 * 60 * 60 * 1000, "the slid expiry must be a full TTL out from the authed request");

	// 6. Hiding a room on the computer cuts every paired device's live connections at once, as removing a device or
	//    changing what it may do does: a read waiting on a file of the room gets none of its new bytes, the room's
	//    open connection is cut and hears nothing after, and dialling the hidden room again is refused. The device's
	//    other rooms work again once it reconnects.
	await adminJson("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: idB, exposed: true }) });
	const shownFile = `/api/persistent-agents/${encodeURIComponent(idB)}/files/hidden.txt`;
	const shown = await new Promise<{ status: number; etag: string }>((resolve, reject) => {
		const req = http.request({ host: "::1", port, path: shownFile, method: "GET", agent: false, headers: { Host: tunnelHostHeader, Cookie: device.cookie } }, (res) => {
			res.resume();
			res.on("end", () => resolve({ status: res.statusCode ?? 0, etag: String(res.headers.etag ?? "") }));
		});
		req.on("error", reject);
		req.end();
	});
	assert(shown.status === 200 && shown.etag, `the shown room's file is read with its version, got ${shown.status} ${shown.etag}`);
	// The allowed neighbour: a waiting read in a room still shown gets the file's new bytes once it is saved again.
	const heldWhileShown = waitingRead(shownFile, shown.etag, device.cookie);
	await heldWhileShown.sent;
	fs.writeFileSync(path.join(agentsRoot, idB, "files", "hidden.txt"), "saved again while shown", { mode: 0o600 });
	const whileShown = await heldWhileShown.answer;
	assert(whileShown !== "cut" && whileShown.status === 200 && whileShown.body === "saved again while shown", `a waiting read in a shown room gets the new bytes, got ${JSON.stringify(whileShown).slice(0, 200)}`);
	const shownAgain = await new Promise<string>((resolve, reject) => {
		const req = http.request({ host: "::1", port, path: shownFile, method: "GET", agent: false, headers: { Host: tunnelHostHeader, Cookie: device.cookie } }, (res) => {
			res.resume();
			res.on("end", () => resolve(String(res.headers.etag ?? "")));
		});
		req.on("error", reject);
		req.end();
	});

	const live = await openDeviceSocket(idB, device.cookie);
	await live.waitFor((text) => JSON.parse(text).type === "ready", "the room's ready message");
	// The allowed neighbour: the open connection hears the room while it is shown.
	const firstNote = await adminJson(`/api/persistent-agents/${encodeURIComponent(idB)}/memory/entries`, { method: "POST", body: JSON.stringify({ topic: "Terms", kind: "fact", text: "- Payment terms are 30 days net." }) });
	assert(firstNote.status < 300, `a note is added on the computer, got ${firstNote.status} ${JSON.stringify(firstNote.body).slice(0, 200)}`);
	await live.waitFor((text) => JSON.parse(text).type === "memory_changed", "the memory_changed message while the room is shown");

	const heldWhenHidden = waitingRead(shownFile, shownAgain, device.cookie);
	await heldWhenHidden.sent;
	// The read went out before this round trip, so the server holds it by the time the room is hidden.
	assert((await remoteRequest(port, "/api/persistent-agents", { headers: asDevice })).status === 200, "the device still reads its rooms");
	const heardBeforeHide = live.texts.length;
	const hideLive = await adminJson("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: idB, exposed: false }) });
	assert(hideLive.status === 200, `hide with the device connected: expected 200, got ${hideLive.status}`);
	fs.writeFileSync(path.join(agentsRoot, idB, "files", "hidden.txt"), "saved again once hidden", { mode: 0o600 });
	const whenHidden = await heldWhenHidden.answer;
	assert(whenHidden === "cut" || (whenHidden.status === 404 && !whenHidden.body.includes("saved again once hidden")), `a read waiting in a room the computer hides gets none of its new bytes, got ${JSON.stringify(whenHidden).slice(0, 200)}`);
	await Promise.race([live.closed, new Promise((_, fail) => setTimeout(() => fail(new Error("the hidden room's open connection was not cut within 10s")), 10000))]);
	const secondNote = await adminJson(`/api/persistent-agents/${encodeURIComponent(idB)}/memory/entries`, { method: "POST", body: JSON.stringify({ topic: "Terms", kind: "fact", text: "- Invoices go out monthly." }) });
	assert(secondNote.status < 300, `a second note is added on the computer, got ${secondNote.status}`);
	assert(live.texts.length === heardBeforeHide, `the cut connection hears nothing of the room after the hide, heard ${JSON.stringify(live.texts.slice(heardBeforeHide)).slice(0, 300)}`);
	// The socket route refuses a hidden room as a missing one: it ends the connection without the room's ready message.
	const redial = await openDeviceSocket(idB, device.cookie).then(async (socket) => {
		await Promise.race([socket.closed, new Promise((_, fail) => setTimeout(() => fail(new Error("dialling the hidden room again was not ended within 10s")), 10000))]);
		return socket.texts.some((text) => JSON.parse(text).type === "ready") ? "the room's ready message" : "refused";
	}, () => "refused");
	assert(redial === "refused", `dialling the hidden room again is refused, got ${redial}`);

	// The device's other room works again once it reconnects: its file reads, and its live connection hears it.
	const otherFile = await remoteRequest(port, `/api/persistent-agents/${encodeURIComponent(idA)}/files/visible.txt?download=1`, { headers: asDevice });
	assert(otherFile.status === 200 && otherFile.body === "visible room's file", `the other room's file after reconnecting, got ${otherFile.status} ${otherFile.body.slice(0, 200)}`);
	const otherLive = await openDeviceSocket(idA, device.cookie);
	try {
		await otherLive.waitFor((text) => JSON.parse(text).type === "ready", "the other room's ready message");
		const otherNote = await adminJson(`/api/persistent-agents/${encodeURIComponent(idA)}/memory/entries`, { method: "POST", body: JSON.stringify({ topic: "Terms", kind: "fact", text: "- Quotes hold for 60 days." }) });
		assert(otherNote.status < 300, `a note in the other room, got ${otherNote.status}`);
		await otherLive.waitFor((text) => JSON.parse(text).type === "memory_changed", "the other room's memory_changed message");
	} finally {
		otherLive.close();
	}

	console.log("remote capability smoke passed");
} catch (error) {
	console.error(serverOutput.join(""));
	throw error;
} finally {
	try { gateway.close(); } catch {}
	await stopSmokeServer(server);
}
