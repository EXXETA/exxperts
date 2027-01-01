// A scheduled task whose window opens sites for it, in-process: where the sites can't be saved, no task is made or changed
// that the window says wasn't saved; where the task can't be, the sites close again, but for one that was open already.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-task-sites-")));
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME", "EXXETA_PERSISTENT_AGENTS_ROOT"]) delete process.env[name];
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_LOGIN_HOME: home }, SMOKE_SERVER_AUTH_ENV);
const agents = await import("../src/persistent-agents.js");
const { addAlsoAllowedSite, readAlsoAllowed } = await import("../src/room-box/also-allowed.js");
const { listPersistentRoomScheduleJobs, persistentRoomScheduleStorePath } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { persistentAgentRootPath } = await import("../src/persistent-room-workspace-policy.js");
await import("../src/room-schedule-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

const row = (text: string) => console.log(`✓ ${text}`);
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Trips", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const opened = ["lisbon.example", "porto.example"];
agents.writePersistentAgentThread(roomId, `thread-${"0".repeat(32)}`, { state: "active", model: { provider: "openai", model: "made-up" }, items: opened.map((site, at) => ({ kind: "tool", id: `seen-${at}`, name: "fetch_url", args: { url: `https://${site}/news` }, status: "done", result: "ok" })) } as never, { allowInactiveProfileModel: true });

const openSites = opened.map((host) => ({ host, port: 443 }));
async function send(method: "POST" | "PATCH", rest: string, payload: object): Promise<{ status: number; job?: { id: string } }> {
	const answer = await app.inject({ method, url: `/api/persistent-agents/${roomId}/schedules${rest}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload });
	return { status: answer.statusCode, job: answer.json().job };
}
const create = (requestId: string) => send("POST", "", { name: "News", type: "cron", schedule: "0 0 8 * * *", prompt: "Say what is new.", openSites, requestId });
const jobs = () => listPersistentRoomScheduleJobs(roomId).map(({ name }) => name);
const sites = () => readAlsoAllowed(roomId).sites.map(({ host }) => host);
const { renameSync } = fs;
/** While it runs, the disk takes no write to this file. */
async function unsaved<T>(file: string, run: () => Promise<T>): Promise<T> {
	fs.renameSync = (from, to) => {
		if (String(to) === file) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
		renameSync(from, to);
	};
	try { return await run(); } finally { fs.renameSync = renameSync; }
}
const siteList = path.join(persistentAgentRootPath(roomId), "runtime", "also-allowed.json"), taskList = persistentRoomScheduleStorePath(roomId);

try {
	assert.ok((await unsaved(siteList, () => create("one"))).status >= 400);
	assert.deepEqual([jobs(), sites()], [[], []], "said not to be saved, no task runs");
	assert.ok((await unsaved(taskList, () => create("one"))).status >= 400);
	assert.deepEqual([jobs(), sites()], [[], []], "and no site stays open for a task that isn't there");
	row("a new task and its sites are saved together, or neither");

	const made = await create("one");
	assert.deepEqual([made.status, jobs(), sites()], [201, ["News"], opened]);
	fs.rmSync(siteList);
	addAlsoAllowedSite(roomId, "lisbon.example", 443);
	const change = () => send("PATCH", `/${made.job!.id}`, { name: "Porto", openSites: [openSites[1]!] });
	assert.ok((await unsaved(siteList, change)).status >= 400);
	assert.deepEqual([jobs(), sites()], [["News"], ["lisbon.example"]]);
	assert.ok((await unsaved(taskList, change)).status >= 400);
	assert.deepEqual([jobs(), sites()], [["News"], ["lisbon.example"]], "one that was open before stays so");
	assert.deepEqual([(await change()).status, jobs(), sites()], [200, ["Porto"], opened]);
	row("the same for a change to one");
	console.log("task sites saved smoke passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
