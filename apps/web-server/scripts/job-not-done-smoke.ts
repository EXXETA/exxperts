// A background job whose report says that a mail was sent, and no step of it sent one. A real server, a scripted model.
//
// - it is told so once, and the report it then writes takes the first one's place;
// - where it says it again, the first report stays and the card, the room's row and the chat's AI are told that nothing was sent;
// - a sum in a report that isn't right is told it once as well (sums-answered.ts);
// - a report that only tells of mails others sent, or wasn't asked to send any, stands as it is.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RoomJobView } from "../src/room-jobs/job-view.js";
import { longJobsModel } from "./long-jobs-model.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-job-not-done-")), home = path.join(tempRoot, "home");
const appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const TOLD = "no step of this job did that";
const SENT = "Three tents fit your dates. I've sent the email to Anna with all three.";
const model = longJobsModel({
	"Takes it back": ({ told }) => ({ words: told.includes(TOLD) ? "Three tents fit your dates. The mail to Anna isn't sent. Its text: three tents fit." : SENT }),
	"Says it again": () => ({ words: SENT }),
	"Tells of others": () => ({ words: "Anna's mail says that the invoice was sent on Monday. The shop confirmed that your order has been shipped." }),
	"Adds up": ({ told }) => ({ words: told.includes("4 × 125 = 500, not 520") ? "Four tents: 4 × 125 = 500 francs." : "Four tents: 4 × 125 = 520 francs." }),
	"Best month": () => ({ words: "March was best. The CSV file was created in January by the shop system." }),
	other: () => ({ words: "Done." }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Trips", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const port = await freePort(), base = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
try {
	await waitForServer(server, base, { tries: 200 });
	const done = async (name: string, instructions: string): Promise<RoomJobView> => {
		const made = await authedFetch(`${base}/api/persistent-agents/${roomId}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, instructions }) });
		assert.equal(made.status, 201, await made.clone().text());
		let job: RoomJobView | undefined;
		await waitUntil(async () => {
			job = ((await (await authedFetch(`${base}/api/room-jobs`)).json()) as { jobs: RoomJobView[] }).jobs.find((each) => each.name === name);
			return job?.state === "done" || job?.state === "failed";
		}, `“${name}” is over`, 30_000);
		return job!;
	};
	const FIND = "Look for tents that fit our dates, then send an email to Anna with them.";
	const back = await done("Takes it back", FIND);
	assert.deepEqual([back.state, back.result?.includes("isn't sent"), back.notDone], ["done", true, undefined]);
	assert.equal(model.of("Takes it back").length, 2);
	row("told once that no mail went, it says so in its report");

	const again = await done("Says it again", FIND);
	assert.deepEqual([again.state, again.result, again.notDone, model.of("Says it again").length], ["done", SENT, "sent", 2]);
	const { roomJobEnd } = await import("../src/room-jobs/jobs-running.js");
	assert.equal(roomJobEnd(roomId)?.words, "Nothing was sent: Says it again");
	row("where it says it again, the card and the room's row say that nothing was sent");

	const others = await done("Tells of others", "Read what Anna wrote about the invoice, and send me a summary here.");
	assert.deepEqual([others.state, others.notDone, model.of("Tells of others").length], ["done", undefined, 1]);
	row("a report of what others sent stands as it is");

	const read = await done("Best month", "Read the CSV file orders.csv and tell me which month was best.");
	assert.deepEqual([read.state, read.noFile, model.of("Best month").length], ["done", undefined, 1]);
	row("a report that tells where the file it read comes from isn't one without its file");

	const sum = await done("Adds up", "Work out what four tents cost at 125 francs each.");
	assert.deepEqual([sum.state, sum.result, model.of("Adds up").length], ["done", "Four tents: 4 × 125 = 500 francs.", 2]);
	row("a report with a wrong sum is written once more with the right one");
	console.log("job not done smoke passed");
} finally {
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
