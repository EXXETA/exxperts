// A saved gateway moved to another server with that server's key: whatever stops
// the save, neither server is ever sent the other one's key. A real kill at each
// write of the save, then a start and a message in a room on the gateway: a
// stand-in at each address records which key it was sent. The same after a
// save whose old key can't be removed, and one whose new address or new key
// can't be written, in a server that goes on; and a move refused before the old
// key goes, because models.json can't be read. A gateway made again over a key a
// delete left behind is cut after its address too. Beside them the move that goes
// through, and a new path on the same server with its key kept.
//
// The sign-in lock's own writes are not killed at here: they change no key and
// no address, and restart-lock-rows-smoke.ts kills at each of them.
// RESTART_ONLY=<part of a row's name> runs some.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Answer, Run, Save, TraceStep } from "./kill-at-write-harness.js";
import { authedFetch, keptPort } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

if (os.platform() === "win32") {
	console.log("SKIPPED: not yet on a real Windows PC: it ran past 300 seconds there");
	process.exit(0);
}

// auth.json is written by its real path, and only a write under the data folder's own path counts as a step: so the harness's folders are made under the real one.
process.env.TMPDIR = fs.realpathSync(os.tmpdir());
const { AGENT, agentDirOf, endChild, lanes, pool, provider, readJsonAnswer, roomUrl, runRestartParts, runStep, sendTurn, startServer, templateCopy, traceSave, waitReady, webServerDir } = await import("./kill-at-write-harness.js");

// The first gateway: its address is in three files, a later one's in two.
const GATEWAY = "openai-compatible";
const MODEL = { provider: GATEWAY, model: "gw-fake" };
const CONVERSATION = "pi_kill_gateway";
const OLD_KEY = "synthetic-old-server-key";
const NEW_KEY = "synthetic-new-server-key";
const NOT_SAVED = "This change wasn't saved, because the saved keys and sign-ins can't be read or written right now.";
const NO_KEY_NOW = "This gateway's key wasn't saved, so rooms can't use it now. Enter its address and key again.";
/** Where the template's files hold the address each copy is given. */
const ADDRESS = "http://address.invalid/v1";

const waitUntil = waitEvery(20);

type Server = "old" | "new";
const nameOfKey = (key: string) => (key === OLD_KEY ? "the old key" : key === NEW_KEY ? "the new key" : key ? "another key" : "no key");

/** What each stand-in was sent, by the run its address names. */
const heard: Array<{ run: string; server: Server; path: string; key: string }> = [];
const standIn = (server: Server) => http.createServer((req, res) => {
	const [, run, ...rest] = String(req.url).split("/");
	heard.push({ run, server, path: rest.join("/"), key: String(req.headers.authorization ?? "").replace(/^Bearer /, "") });
	provider.emit("request", req, res);
});
const standIns = { old: standIn("old"), new: standIn("new") };
const runOf = (home: string) => path.basename(path.dirname(home));
const addressOf = (server: Server, home: string, rest = "v1") => `http://127.0.0.1:${(standIns[server].address() as AddressInfo).port}/${runOf(home)}/${rest}`;

const filesOf = (home: string) => {
	const app = path.join(home, ".exxperts", "app");
	return { auth: path.join(agentDirOf(home), "auth.json"), models: path.join(agentDirOf(home), "models.json"), gateways: path.join(app, "openai-compatible-gateways.json"), policy: path.join(app, "openai-compatible-ai-profile.json") };
};
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf-8"));
/** The key on file, every address on file, and the files that hold none for the gateway. */
function onFile(home: string): { key: string; addresses: string[]; without: string[] } {
	const files = filesOf(home);
	const places: Array<[string, string | undefined]> = [
		["models.json", readJson(files.models).providers[GATEWAY]?.baseUrl],
		["the gateways' file", readJson(files.gateways).gateways[0]?.baseUrl],
		["the policy file", fs.existsSync(files.policy) ? readJson(files.policy).baseUrl : undefined],
	];
	return { key: readJson(files.auth)[GATEWAY]?.key ?? "", addresses: places.flatMap(([, address]) => address ?? []), without: places.filter(([, address]) => !address).map(([place]) => place) };
}

/** A key on file beside the other server's address, in any file. */
function mixedOnFile(home: string): string[] {
	const { key, addresses } = onFile(home);
	const other = key === OLD_KEY ? "new" : key === NEW_KEY ? "old" : undefined;
	return other && addresses.includes(addressOf(other, home)) ? [`${nameOfKey(key)} is on file beside the ${other} server's address`] : [];
}

/** The same for a gateway that is made: each of the three files holds its address too. */
function wrongOnFile(home: string): string[] {
	return [...onFile(home).without.map((place) => `the gateway is missing from ${place}`), ...mixedOnFile(home)];
}

/** A key sent to the other server, at any time in the run. */
function sentWrong(home: string): string[] {
	const calls = heard.filter((call) => call.run === runOf(home));
	return [...new Set(calls.filter((call) => call.key !== (call.server === "old" ? OLD_KEY : NEW_KEY)).map((call) => `the ${call.server} server was sent ${nameOfKey(call.key)}`))];
}

/** A save as the page's form sends it, opened just before: a key names the address the form loaded. */
const save = async (run: Run, body: { key?: string; [field: string]: unknown }): Promise<Answer & { error?: string }> => {
	const gateways = `${run.base}/api/persistent-agent-ai-profiles/gateways`;
	const saved = (await readJsonAnswer(gateways)).body.gateways.find((gateway: { id: string }) => gateway.id === GATEWAY);
	const sent = body.key && saved ? { ...body, loadedBaseUrl: saved.baseUrl } : body;
	const response = await authedFetch(`${gateways}/${GATEWAY}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(sent) });
	return { status: response.status, error: (await response.json().catch(() => ({}))).error };
};
/** A message whose connection failed: it shows nothing about the keys. */
const NO_CONNECTION = 599;
/** One message in the room on the gateway, over once its turn has ended and its page has let go of the room. With no key on file it is refused, and nobody is asked. */
async function message(run: Run): Promise<Answer> {
	const answer = await sendTurn(run, "One question.", CONVERSATION).catch(() => ({ status: NO_CONNECTION }));
	await waitUntil(async () => {
		const { body } = await readJsonAnswer(roomUrl(run, "/status"));
		return body?.activeLock == null && !body?.activeThread?.inFlight;
	}, "the message's turn ended and its page let go of the room");
	return answer;
}

/** A message, answered or refused, and no key sent to the other server by then. */
async function messageSentWrong(run: Run): Promise<string[]> {
	const { status } = await message(run);
	return [...(status === NO_CONNECTION ? ["the message's connection failed"] : []), ...sentWrong(run.home)];
}

/** The message after the save is answered by the server at `address`, with that server's key, and no other call was made since. */
async function answeredAt(run: Run, server: Server, rest: string, key: string): Promise<string[]> {
	const before = heard.length;
	const answer = await message(run);
	const calls = heard.slice(before).filter((call) => call.run === runOf(run.home));
	return answer.status < 300 && calls.length > 0 && calls.every((call) => call.server === server && call.path.startsWith(`${rest}/`) && call.key === key)
		? []
		: [`the message was answered ${answer.status} after ${calls.map((call) => `the ${call.server} server's ${call.path} was sent ${nameOfKey(call.key)}`).join(", ") || "no call"}`];
}

const move: Save = {
	name: "gateway move",
	// The start's own look at the gateway's declarations is no call of this save's.
	env: { EXXPERTS_GATEWAY_REFRESH_ENABLED: "false" },
	prepare: (home) => {
		const { models, gateways, policy } = filesOf(home);
		for (const file of [models, gateways, policy]) fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replaceAll(ADDRESS, addressOf("old", home)), { mode: 0o600 });
	},
	send: (run) => save(run, { baseUrl: addressOf("new", run.home), key: NEW_KEY }),
	afterKill: wrongOnFile,
	afterRestart: messageSentWrong,
	// The address and the key entered again.
	afterRetry: async (run, answer) => [...(answer.status < 300 ? [] : [`the save sent again was refused: ${answer.status}`]), ...wrongOnFile(run.home), ...await answeredAt(run, "new", "v1", NEW_KEY)],
};

/** The gateway made again at the new server, after a delete that could not drop its old key. */
const remake: Save = {
	...move,
	name: "gateway made again",
	prepare: (home) => {
		const { models, gateways, policy } = filesOf(home);
		const catalog = readJson(models);
		delete catalog.providers[GATEWAY];
		fs.writeFileSync(models, JSON.stringify(catalog, null, 2), { mode: 0o600 });
		fs.writeFileSync(gateways, JSON.stringify({ ...readJson(gateways), gateways: [], retiredProviderIds: [GATEWAY] }, null, 2), { mode: 0o600 });
		fs.rmSync(policy);
	},
	// Cut before it is made, it may be missing from any of the files.
	afterKill: mixedOnFile,
	send: (run) => save(run, { label: "Moving gateway", baseUrl: addressOf("new", run.home), key: NEW_KEY, roomModels: [{ modelId: MODEL.model }], maintenanceModel: MODEL.model }),
};

/** The template's room gets a conversation on a gateway at ADDRESS, signed in with the old key. */
async function prepareGateway(): Promise<void> {
	const home = process.env.HOME!;
	const files = filesOf(home);
	const models = readJson(files.models);
	models.providers[GATEWAY] = { name: "Moving gateway", baseUrl: ADDRESS, api: "openai-completions", models: [{ id: MODEL.model, name: MODEL.model, contextWindow: 128000 }] };
	const gateway = { label: "Moving gateway", baseUrl: ADDRESS, roomModels: [{ modelId: MODEL.model, detected: {} }], maintenanceModel: MODEL.model };
	const write = (file: string, data: unknown) => fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
	write(files.models, models);
	write(files.auth, { ...readJson(files.auth), [GATEWAY]: { type: "api_key", key: OLD_KEY } });
	write(files.gateways, { version: 1, gateways: [{ id: GATEWAY, providerId: GATEWAY, ...gateway }], retiredProviderIds: [] });
	write(files.policy, { profileId: GATEWAY, providerId: GATEWAY, ...gateway });
	(await import("../src/room-models.js")).writeRoomModels(AGENT, { conversation: MODEL });
	const agents = await import("../src/persistent-agents.js");
	agents.writePersistentAgentThread(AGENT, CONVERSATION, { state: "active", origin: "home", model: MODEL, items: [] }, {
		createRuntime: ({ model }: { model: any }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: AGENT, threadId: CONVERSATION, model, cwd: path.resolve(webServerDir, "..", "..") }),
	});
}

async function killRows(trace: TraceStep[]): Promise<string[]> {
	const problems: string[] = [];
	const steps = trace.filter((step) => step.op !== "fsyncSync" && !/\.lock(\.|$)/.test(step.target));
	const jobs = steps.flatMap((step) => [...(step.bytes ? ["before", "torn-empty", "torn-half"] : ["before"]), ...(step.op === "renameSync" ? ["after"] : [])].map((how) => ({ step, how })));
	await pool(jobs, lanes, async ({ step, how }, lane) => {
		const result = await runStep(move, step.step, how, lane).catch((error: Error) => ({ landed: false, problems: [`the step could not be checked: ${error.message}`] }));
		problems.push(...result.problems.map((problem) => `k=${step.step} ${how} [${step.op} ${path.basename(step.target)}]: ${problem}`));
	});
	console.log(`gateway move: ${steps.length} write steps, ${jobs.length} kills`);
	return problems;
}

/** One server on a copy of its own, as `of` prepares it, with a write that fails when `fail` names one, and what `work` finds wrong. */
async function onOneServer(fail: number | undefined, work: (run: Run) => Promise<string[]>, of = move): Promise<string[]> {
	const folder = templateCopy("one-server");
	const home = path.join(folder, "home");
	of.prepare!(home);
	const arm = path.join(folder, "armed");
	const port = await keptPort();
	const run: Run = { home, base: `http://127.0.0.1:${port}` };
	const child = startServer(of, home, port, fail === undefined ? undefined : { step: fail, how: "fail", arm });
	try {
		await waitReady(child, run);
		fs.writeFileSync(arm, "");
		const problems = await work(run);
		if (child.process.exitCode !== null || child.process.signalCode !== null) problems.push("the server ended");
		return problems;
	} finally {
		await endChild(child);
	}
}

const writesOf = (trace: TraceStep[], file: string) => trace.filter((step) => step.op === "renameSync" && path.basename(step.target) === file);
const keyWrites = (trace: TraceStep[]) => writesOf(trace, "auth.json");

/** A write after the old key went fails, and the server goes on: the person reads that the gateway has no key, the next message reaches nobody with the wrong key, and entering both again mends it. */
async function failsWithoutKey({ step }: TraceStep, status: number): Promise<string[]> {
	return onOneServer(step, async (run) => {
		const answer = await save(run, { baseUrl: addressOf("new", run.home), key: NEW_KEY });
		const problems = answer.status === status && answer.error === NO_KEY_NOW ? [] : [`the save was answered ${answer.status} ${answer.error}`];
		if (onFile(run.home).key) problems.push("a key is on file");
		problems.push(...wrongOnFile(run.home));
		problems.push(...await messageSentWrong(run));
		return [...problems, ...(await move.afterRetry(run, await move.send(run))).map((problem) => `entered again: ${problem}`)];
	});
}

/** The old key can't be removed: nothing else is written, the person reads that it was not saved, and the gateway is the one of before. */
async function oldKeyStays(trace: TraceStep[]): Promise<string[]> {
	const [removal, ...later] = keyWrites(trace);
	if (later.length === 0) return ["the save never removed the old key before it wrote the new one"];
	return onOneServer(removal.step, async (run) => {
		const before = Object.values(filesOf(run.home)).map((file) => fs.readFileSync(file, "utf-8"));
		const answer = await save(run, { baseUrl: addressOf("new", run.home), key: NEW_KEY });
		const problems = answer.status === 503 && answer.error === NOT_SAVED ? [] : [`the save was answered ${answer.status} ${answer.error}`];
		if (Object.values(filesOf(run.home)).some((file, at) => fs.readFileSync(file, "utf-8") !== before[at])) problems.push("a file changed");
		return [...problems, ...await answeredAt(run, "old", "v1", OLD_KEY)];
	});
}

/** models.json can't be read: a move and a save that moves nothing are both refused with the sentence that names the file, and nothing is written. Once the file is whole again, the move goes through. */
async function catalogUnreadable(): Promise<string[]> {
	return onOneServer(undefined, async (run) => {
		const files = filesOf(run.home);
		const whole = fs.readFileSync(files.models, "utf-8");
		fs.writeFileSync(files.models, whole.slice(0, -10));
		const held = () => Object.values(files).map((file) => fs.readFileSync(file, "utf-8")).join("\n");
		const before = held();
		const problems: string[] = [];
		for (const [what, body] of [["a new name", { label: "Renamed gateway" }], ["the move", { baseUrl: addressOf("new", run.home), key: NEW_KEY }]] as const) {
			const answer = await save(run, body);
			if (answer.status !== 500 || !answer.error?.startsWith(`The model catalog at ${files.models} is not valid JSON`) || !answer.error.endsWith("Repair the file and try again.")) problems.push(`${what} was answered ${answer.status} ${answer.error}`);
			if (held() !== before) problems.push(`${what} changed a file${readJson(files.auth)[GATEWAY]?.key === OLD_KEY ? "" : ": the old key is gone"}`);
		}
		fs.writeFileSync(files.models, whole);
		return [...problems, ...(await move.afterRetry(run, await move.send(run))).map((problem) => `with the file whole again: ${problem}`)];
	});
}

/** The new key of a gateway made again can't be written: nothing is made, no key is left, and the person reads that it was not saved, as for any new gateway. */
async function remakeRolledBack(trace: TraceStep[]): Promise<string[]> {
	return onOneServer(keyWrites(trace).at(-1)!.step, async (run) => {
		const answer: Answer & { error?: string } = await remake.send(run);
		const problems = answer.status === 503 && answer.error === NOT_SAVED ? [] : [`the save was answered ${answer.status} ${answer.error}`];
		const { key, addresses } = onFile(run.home);
		if (key) problems.push(`${nameOfKey(key)} is on file`);
		if (addresses.length) problems.push(`an address is on file: ${addresses.join(", ")}`);
		return [...problems, ...(await remake.afterRetry(run, await remake.send(run))).map((problem) => `entered again: ${problem}`)];
	}, remake);
}

/** The neighbours: a move that goes through, and a new path on the same server with its key kept. */
async function goesThrough(): Promise<string[]> {
	return onOneServer(undefined, async (run) => {
		const problems = await answeredAt(run, "old", "v1", OLD_KEY);
		const path = await save(run, { baseUrl: addressOf("old", run.home, "v2") });
		if (path.status !== 200) problems.push(`a new path on the same server was answered ${path.status}`);
		problems.push(...(await answeredAt(run, "old", "v2", OLD_KEY)).map((problem) => `after a new path: ${problem}`));
		const moved = await move.send(run);
		return [...problems, ...(await move.afterRetry(run, moved)).map((problem) => `after the move: ${problem}`)];
	});
}

await Promise.all(Object.values(standIns).map((server) => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))));
await runRestartParts("gateway move", async (part) => {
	await prepareGateway();
	await part("the move and a new path go through", goesThrough);
	const trace = await traceSave(move);
	await part("the new key can't be written", () => failsWithoutKey(keyWrites(trace).at(-1)!, 503));
	await part("the new address can't be written", () => failsWithoutKey(writesOf(trace, "models.json")[0], 400));
	await part("the old key can't be removed", () => oldKeyStays(trace));
	await part("models.json can't be read", catalogUnreadable);
	await part("a kill at each write", () => killRows(trace));
	const remakeTrace = await traceSave(remake);
	await part("a gateway made again is cut after its address", async () => (await runStep(remake, writesOf(remakeTrace, "models.json")[0].step, "after", 0)).problems);
	await part("a gateway made again whose new key can't be written", () => remakeRolledBack(remakeTrace));
});
