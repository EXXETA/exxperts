// A task that starts when a file arrives, from a paired phone: it reads the folder's name and never its place on the
// computer, may pause and delete it, and may choose no folder, for a new one or for one that is there.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { modelGateway } from "./smoke-model-gateway.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-folder-waits-phone-")));
const home = path.join(root, "home"), appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent"), downloads = path.join(home, "Downloads");
for (const dir of [agentsRoot, agentDir, downloads]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const port = await freePort(), base = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_REMOTE_TEST_ADDRESS: "::1" }) as NodeJS.ProcessEnv });
try {
	await waitForServer(server, base, 60_000);
	const send = async (route: string, method = "GET", body?: unknown): Promise<any> => {
		const answer = await authedFetch(`${base}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
		const read = await answer.json().catch(() => null);
		assert.ok(answer.status < 300, `${method} ${route}: ${answer.status} ${JSON.stringify(read)}`);
		return read;
	};
	const room = (await send("/api/persistent-agents", "POST", { displayName: "Money", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const ask = { name: "Invoices", instructions: "Say what is due.", folder: downloads, kind: "pdf", words: ["invoice"] }, all = `/api/persistent-agents/${room}/folder-waits`;
	const { id } = (await send(all, "POST", ask)).wait as { id: string };
	await send("/api/remote/enable", "POST");
	const device = await pairDevice(port, "Phone", "full");
	const away = (route: string, method = "GET", body?: unknown) => remoteRequest(port, route, { method, headers: { Cookie: device.cookie, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
	for (const route of ["/api/folder-waits", all]) {
		const { status, body } = await away(route);
		assert.ok(status === 200 && body.includes('"folder":"Downloads"') && !body.includes(home), `${route} on a phone: ${status} ${body}`);
	}
	for (const [route, method, body] of [[all, "POST", ask], [`${all}/${id}`, "PUT", { ...ask, folder: home }], ["/api/folder-waits/look", "POST", ask], ["/api/folder-waits/usual", "GET", undefined]] as const) assert.equal((await away(route, method, body)).status, 403, `${method} ${route} from a phone`);
	const waits = async () => (await send(all)).waits as { folder: string; paused?: true }[];
	assert.deepEqual((await waits()).map(({ folder }) => folder), [downloads]);
	assert.equal((await away(`${all}/${id}`, "PATCH", { paused: true, folder: home })).status, 200);
	assert.deepEqual((await waits()).map(({ folder, paused }) => [folder, paused]), [[downloads, true]], "pausing changes nothing else");
	assert.equal((await away(`${all}/${id}`, "DELETE")).status, 200);
	assert.deepEqual(await waits(), []);
	console.log("✓ a phone reads the folder's name, may pause and delete, and chooses no folder");
	console.log("folder waits phone smoke passed");
} finally {
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(root, { recursive: true, force: true });
}
process.exit(0);
