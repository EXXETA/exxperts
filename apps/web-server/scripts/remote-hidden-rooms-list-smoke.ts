// The list of rooms hidden from phones, when it can't be read and when a hidden room is gone.
//
//   H1 a list that is no list (cut short, empty, another shape, a folder in its place): after the start a phone gets no
//      room that was there, and the computer's Phone access page says why, in its own words
//   H2 the first room switched on is shown to the phone and the other stays hidden, also after the next start, and the
//      page no longer says anything
//   H3 control: no file at all is every room shown
//   H4 a hidden room deleted for good, and a new one made under its id: the phone lists and opens it, also after the
//      next start; the hidden room beside it stays hidden
//   H5 a hide the disk refuses still keeps the room from the phone, and a switch back on it refuses leaves it hidden
//
// Run: npx tsx apps/web-server/scripts/remote-hidden-rooms-list-smoke.ts
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { assert, desktop, goToPage, lookPages, same } from "./settings-look-smoke-parts.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-hidden-rooms-list-")));
const home = path.join(tempRoot, "home");
const appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const listFile = path.join(appDir, "remote-room-exposure.json");
const LOST = "Your choice of rooms got damaged, so your phone shows none for now. Switch on the ones it may show.";
const OPEN = "Garden", SECRET = "Diary", AGAIN = "Letters";

let server: ChildProcessWithoutNullStreams | undefined;
let phone = "";

async function admin(route: string, body?: unknown): Promise<{ status: number; body: any }> {
	const answer = await authedFetch(`${baseUrl}${route}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const text = await answer.text();
	return { status: answer.status, body: text ? JSON.parse(text) : null };
}

async function start(): Promise<void> {
	if (server) await stopSmokeServer(server);
	server = startSmokeServer({
		env: smokeHomeEnv(home, {
			PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_CODING_AGENT_DIR: agentDir,
			EXXPERTS_REMOTE_TEST_ADDRESS: "::1", EXXPERTS_REMOTE_TEST_TLS_DIR: path.join(tempRoot, "no certificate"),
		}) as NodeJS.ProcessEnv,
	});
	await waitForServer(server, baseUrl, 30_000);
	assert((await admin("/api/remote/enable", {})).status === 200, "phone access is on");
}

async function newRoom(displayName: string): Promise<string> {
	const made = await admin("/api/persistent-agents", { displayName, userName: "Alex", preferredUserAddress: "Alex" });
	assert(made.status === 201, `${displayName} is made, got ${made.status} ${JSON.stringify(made.body)}`);
	return String(made.body.agent.agentId);
}

/** The rooms the phone lists, each of which it can also open; a room it doesn't list answers as one that isn't there. */
async function onPhone(ids: string[]): Promise<string[]> {
	const list = await remoteRequest(port, "/api/persistent-agents", { headers: { Cookie: phone } });
	assert(list.status === 200, `the phone reads its rooms, got ${list.status} ${list.body.slice(0, 200)}`);
	const shown: string[] = [];
	for (const id of ids) {
		const opened = (await remoteRequest(port, `/api/persistent-agents/${id}/status`, { headers: { Cookie: phone } })).status;
		const listed = list.body.includes(`"${id}"`);
		same(opened, listed ? 200 : 404, `${id}: listed ${listed}, opened`);
		if (listed) shown.push(id);
	}
	return shown;
}

const allow = (id: string, exposed: boolean) => admin("/api/remote/rooms/exposure", { id, exposed });
const storedHides = () => JSON.parse(fs.readFileSync(listFile, "utf-8")).hidden;
const browser = await chromium.launch();
try {
	await start();
	const open = await newRoom(OPEN), secret = await newRoom(SECRET);
	phone = (await pairDevice(port, "Alex's phone", "full")).cookie;
	const { openPage, openWindow } = lookPages({ baseUrl, room: OPEN });
	const page = await openPage(browser, desktop());
	/** What the Phone access page says of its rooms. */
	async function pageSays(): Promise<{ lost: number; count: string }> {
		await page.reload();
		await openWindow(page, "settings");
		await goToPage(page, "Phone access");
		const count = page.locator(".remote-rooms-count");
		await count.waitFor();
		return { lost: await page.getByText(LOST, { exact: true }).count(), count: (await count.innerText()).trim() };
	}

	// --- H3
	same(await onPhone([open, secret]), [open, secret], "H3 with no list, the phone's rooms");
	assert(!fs.existsSync(listFile) && (await admin("/api/remote/status")).body.roomListLost === undefined, "H3 control: there is no list, and none is missed");

	// --- H1
	assert((await allow(secret, false)).status === 200, "one room is hidden");
	same(await onPhone([open, secret]), [open], "H1 control: the phone's rooms with the list whole");
	const whole = fs.readFileSync(listFile, "utf-8");
	for (const [what, damage] of [
		["cut short", () => fs.writeFileSync(listFile, whole.slice(0, whole.length / 2))],
		["empty", () => fs.writeFileSync(listFile, "")],
		["another shape", () => fs.writeFileSync(listFile, JSON.stringify([secret]))],
		["a folder in its place", () => { fs.rmSync(listFile); fs.mkdirSync(listFile); }],
	] as const) {
		damage();
		await start();
		same(await onPhone([open, secret]), [], `H1 ${what}: the phone's rooms`);
		assert((await admin("/api/remote/status")).body.roomListLost === true, `H1 ${what}: the computer is told`);
		if (fs.statSync(listFile).isDirectory()) fs.rmdirSync(listFile);
	}
	same(await pageSays(), { lost: 1, count: "0 of 2" }, "H1 the Phone access page");
	console.log("H1 ok: a list that can't be read hides every room from the phone, and Phone access says so");

	// --- H2
	const later = await newRoom("Made since");
	await page.getByRole("button", { name: "Choose", exact: true }).click();
	await page.getByLabel(`${OPEN} on your phone`).click();
	await page.getByText(LOST, { exact: true }).waitFor({ state: "detached" });
	same(await onPhone([open, secret, later]), [open, later], "H2 the phone's rooms once one is switched on");
	await start();
	same(await onPhone([open, secret, later]), [open, later], "H2 the phone's rooms after the next start");
	same(await pageSays(), { lost: 0, count: "2 of 3" }, "H2 the Phone access page after the next start");
	console.log("H2 ok: the first choice is kept, the rooms not chosen stay hidden");

	// --- H4
	const again = await newRoom(AGAIN);
	assert((await allow(again, false)).status === 200, "another room is hidden");
	const gone = await admin(`/api/persistent-agents/${again}/purge`, { confirmation: `DELETE ${again} FOREVER` });
	assert(gone.status === 200, `it is deleted for good, got ${gone.status} ${JSON.stringify(gone.body)}`);
	assert(storedHides().includes(again), "H4 control: its hide is still there, for its use in Usage");
	same(await newRoom(AGAIN), again, "H4 control: the new room's id");
	same(await onPhone([open, secret, again]), [open, again], "H4 the phone's rooms with the new one");
	await start();
	same(await onPhone([open, secret, again]), [open, again], "H4 the same after the next start");
	console.log("H4 ok: a new room under a deleted hidden room's id starts shown, as every new room");

	// --- H5
	const kept = fs.readFileSync(listFile, "utf-8");
	fs.rmSync(listFile);
	fs.mkdirSync(path.join(listFile, "in the way"), { recursive: true });
	assert((await allow(open, false)).status === 500, "H5 control: the disk refuses the list");
	same(await onPhone([open, secret, again]), [again], "H5 a hide the disk refused");
	assert((await allow(secret, true)).status === 500, "H5 control: it refuses the switch back on too");
	same(await onPhone([open, secret, again]), [again], "H5 a room whose switch on was refused");
	fs.rmSync(listFile, { recursive: true });
	fs.writeFileSync(listFile, kept);
	console.log("H5 ok: a room is hidden as long as the disk says no");
	console.log("remote hidden rooms list smoke passed");
} finally {
	await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
