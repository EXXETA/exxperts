// A phone the person removes is out at once, whatever the disk does. While the disk is full the removal can't be saved, and
// the phone was back after a restart, its connections stayed open, and a second Remove said "No such device". Beside it: a
// phone that may only look. The disk is full where the smoke says so (full-disk-preload.mjs).
//
// Run: node scripts/run-smokes.mjs remote-removal-unsaved
import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { remoteRequest, pairDevice } from "./smoke-pairing.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-removal-unsaved-")));
const home = path.join(root, "home"), full = path.join(root, "full"), agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
const waitUntil = waitEvery(50, 10_000), row = (text: string) => console.log(`✓ ${text}`);

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
let server: ChildProcessWithoutNullStreams;
const start = async () => {
	server = startSmokeServer({
		env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, LOG_LEVEL: "warn", EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_REMOTE_TEST_ADDRESS: "::1", FULL_DISK_FILE: full, FULL_DISK_ROOT: home }),
	}, { imports: [pathToFileURL(path.join(import.meta.dirname, "full-disk-preload.mjs")).href] });
	await waitForServer(server, baseUrl, 60_000);
};
const admin = async (route: string, body?: unknown) => {
	const response = await authedFetch(`${baseUrl}/api/remote/${route}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
	return { status: response.status, body: await response.json() as any };
};
/** Each phone's name, what it may do, and what the row says isn't saved. */
const listed = async (): Promise<Array<[string, string, string | undefined]>> => (await admin("devices")).body.devices.map((each: any) => [each.name, each.capability, each.removed ? "removed" : each.unsaved ? "unsaved" : undefined]);
const reaches = async ({ cookie }: { cookie: string }) => (await remoteRequest(port, "/api/persistent-agents", { headers: { cookie } })).status;

/** A connection the phone keeps open: it asked for the app, and may ask for more on it. */
const holdsOpen = async ({ cookie }: { cookie: string }) => {
	const socket = net.connect({ host: "::1", port });
	let closed = false, heard = "";
	socket.on("close", () => { closed = true; }).on("error", () => {}).on("data", (part) => { heard += String(part); });
	socket.write(`GET /api/persistent-agents HTTP/1.1\r\nHost: [::1]:${port}\r\nCookie: ${cookie}\r\n\r\n`);
	await waitUntil(() => heard.includes("200 OK"), "the phone is answered");
	assert.equal(closed, false);
	return () => waitUntil(() => closed, "its open connection is cut");
};

try {
	await start();
	assert.equal((await admin("enable", {})).status, 200);
	const lost = await pairDevice(port, "Lost phone", "full"), child = await pairDevice(port, "Child's phone", "full"), own = await pairDevice(port, "Own phone", "full");
	assert.deepEqual([await reaches(lost), await reaches(child)], [200, 200]);

	const cut = await holdsOpen(lost), cutToo = await holdsOpen(child);
	fs.writeFileSync(full, "");
	const removed = await admin("devices/revoke", { id: lost.deviceId });
	assert.deepEqual([removed.status, removed.body.code], [507, "remote_removal_unsaved"]);
	assert.match(removed.body.error, /signed out, but that couldn't be saved/);
	await cut();
	assert.equal(await reaches(lost), 401);
	assert.deepEqual((await listed()).find(([name]) => name === "Lost phone"), ["Lost phone", "full", "removed"], "the list says so");
	assert.equal((await admin("devices/revoke", { id: lost.deviceId })).status, 507, "and it can be removed once more, still on a full disk");
	row("removed on a full disk, a phone is out at once, and the person hears that it isn't saved");

	const looks = await admin("devices/capability", { id: child.deviceId, capability: "read-only" });
	assert.deepEqual([looks.status, looks.body.code], [507, "remote_access_unsaved"]);
	await cutToo();
	assert.deepEqual((await listed()).find(([name]) => name === "Child's phone"), ["Child's phone", "read-only", "unsaved"], "the list says that this isn't saved");
	assert.equal((await admin("devices/capability", { id: child.deviceId, capability: "read-only" })).status, 507, "and it can be set once more, still on a full disk");
	const more = await admin("devices/capability", { id: child.deviceId, capability: "full" });
	assert.equal(more.body.code, "disk_full");
	assert.deepEqual((await listed()).find(([name]) => name === "Child's phone"), ["Child's phone", "read-only", "unsaved"], "more access waits for the save");
	row("less access holds at once too, and more isn't given unsaved");

	fs.rmSync(full);
	assert.equal((await admin("devices/revoke", { id: lost.deviceId })).status, 200);
	assert.equal((await admin("devices/capability", { id: child.deviceId, capability: "read-only" })).status, 200);
	const after = [["Child's phone", "read-only", undefined], ["Own phone", "full", undefined]];
	assert.deepEqual(await listed(), after);
	await stopSmokeServer(server!);
	await start();
	await waitUntil(async () => (await admin("status")).body.status?.enabled !== false, "phone access is back");
	assert.deepEqual([await listed(), await reaches(lost), await reaches(own)], [after, 401, 200]);
	row("with room again, Remove once more is saved, and a restart brings nothing back");

	// The phone that may only look pairs again, and the press that gives it full access can't be saved.
	const code = new URL((await admin("enroll-code", {})).body.url).searchParams.get("code");
	const { requestId } = JSON.parse((await remoteRequest(port, "/remote/enroll/exchange", { method: "POST", headers: { "content-type": "application/json", cookie: child.cookie }, body: JSON.stringify({ code, name: "Child's phone" }) })).body);
	fs.writeFileSync(full, "");
	assert.equal((await admin("enroll-approve", { requestId, capability: "full" })).body.code, "disk_full");
	assert.deepEqual([await listed(), await reaches(child)], [after, 200], "it is as it was");
	fs.rmSync(full);
	assert.equal((await admin("devices/rename", { id: own.deviceId, name: "Own phone" })).status, 200);
	assert.deepEqual(await listed(), after, "and no later save gives it more");
	assert.equal((await admin("enroll-approve", { requestId, capability: "read-only" })).status, 200, "the request still waits for its answer");
	assert.deepEqual([await listed(), await reaches(child)], [after, 401], "and its old key ends with that");
	row("paired again on a full disk, a phone keeps the rights it had");

	fs.writeFileSync(full, "");
	assert.equal((await admin("devices/revoke", { id: own.deviceId })).status, 507);
	fs.rmSync(full);
	assert.equal((await admin("devices/rename", { id: child.deviceId, name: "Mia's phone" })).status, 200);
	assert.deepEqual(await listed(), [["Mia's phone", "read-only", undefined]]);
	assert.equal((await admin("devices/revoke", { id: own.deviceId })).status, 200, "a list that still shows it is told that it is done");
	assert.equal((await admin("devices/revoke", { id: "nobody" })).status, 404);
	row("any later save takes the removal along");
} finally {
	await stopSmokeServer(server!);
	fs.rmSync(root, { recursive: true, force: true });
}
console.log("remote-removal-unsaved smoke: OK");
process.exit(0);
