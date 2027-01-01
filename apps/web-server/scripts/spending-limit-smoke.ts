// The monthly spending limit (spending-limit.ts), from the month's sums to what a person sees:
// - only paid use of this calendar month counts, for all rooms and per room; a subscription never counts and is never stopped;
// - a model with no price is told by name, never counted as free, and stops at a reached limit too;
// - 80 percent warns, 100 percent stops: a room's answer, every call beside an answer (learning), a scheduled run,
//   which goes by itself once the limit is raised;
// - an answer of many steps stops between two of them, keeps what it did, and says so; a scheduled one too;
// - a room made again under a deleted one's id has no limit of its own; a limit or a log that can't be read stops
//   what costs money, and a limit saved meanwhile wipes no other;
// - a phone reads the limit without learning of hidden rooms, and never changes it; a shared server has none;
// - the Usage page sets, raises and removes it, and a room says it above its message box.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import type { UsageRow } from "../src/usage-log.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
function same(actual: unknown, expected: unknown, what: string): void {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}

const waitUntil = waitEvery(100);
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-spending-limit-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
delete process.env.EXXPERTS_DATA_DIR;
delete process.env.EXXPERTS_STATE_HOME;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);
process.env.EXXETA_HOME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const limitFile = path.join(appDir, "spending-limit.json");
const limitCopy = path.join(appDir, "spending-limit-copy.json");
const logFile = path.join(appDir, "usage.jsonl");
const PAID = "openai-compatible";
const SUBSCRIPTION = "openai-codex";

const gateway = modelGateway();
let server: ReturnType<typeof startSmokeServer> | undefined;
const output: string[] = [];

try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	const authFile = path.join(agentDir, "auth.json");
	fs.writeFileSync(authFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(authFile, "utf-8")), [SUBSCRIPTION]: { type: "oauth", access: "synthetic", refresh: "synthetic", expires: Date.now() + 86_400_000 } }), { mode: 0o600 });
	const limits = await import("../src/spending-limit.js");
	const { appendUsage } = await import("../src/usage-log.js");
	const { classifyModelFailure } = await import("../src/model-call-causes.js");
	const agents = await import("../src/persistent-agents.js");
	const makeRoom = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const sales = makeRoom("Sales");
	const legal = makeRoom("Legal");
	const paid = (agent: string, cost: number, over: Partial<UsageRow> = {}) => appendUsage({ ts: Date.now(), agent, persona: "business", model: "room-model", provider: PAID, authType: "api_key", kind: "chat", input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost, ...over });
	const stops = async (room: string, provider = PAID) => {
		const stop = await limits.spendingStop(room, provider);
		return stop && (stop.why === "reached" ? `${stop.scope} ${stop.limit}` : stop.why);
	};

	// The month's sums.
	const now = new Date();
	paid(sales, 7.5);
	paid(sales, 50, { ts: new Date(now.getFullYear(), now.getMonth(), 0, 12).getTime() });
	paid(sales, 90, { provider: SUBSCRIPTION, authType: "oauth", model: "gpt-6" });
	paid(legal, 0.4, { kind: "upkeep" });
	let month = await limits.monthSpending();
	same([month.all.cost, month.rooms.get(sales)?.cost, month.rooms.get(legal)?.cost, month.all.unpriced.length, month.unknownBilling], [7.9, 7.5, 0.4, 0, false], "this month's paid use, learning included");
	same(month.resets, new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime(), "the count starts again on the first");
	paid(legal, 0, { model: "mystery" });
	month = await limits.monthSpending();
	same([month.all.cost, month.all.unpriced.map((source) => source.model), month.rooms.get(sales)?.unpriced.length], [7.9, ["mystery"], 0], "a model with no price is told apart, in its room alone");
	limits.useSpendingPrices((_provider, model) => (model === "mystery" ? { input: 1000, output: 0, cacheRead: 0, cacheWrite: 0 } : undefined));
	month = await limits.monthSpending();
	same([Math.round(month.all.cost * 100) / 100, month.all.about, month.all.unpriced.length], [8, true, 0], "a price found later counts, as an estimate");
	limits.useSpendingPrices(() => undefined);
	console.log("  ok  only this month's paid use counts, and use with no price is named, never counted as free");

	// Levels and stops.
	same([limits.spendingLevel(7.99, 10), limits.spendingLevel(8, 10), limits.spendingLevel(9.99, 10), limits.spendingLevel(0.1 + 0.2, 0.3), limits.spendingLevel(10, 10)], ["under", "near", "near", "reached", "reached"], "80 percent warns, all of it stops");
	same(await stops(sales), null, "no limit stops nothing");
	limits.setSpendingLimit(null, 5);
	same([await stops(sales), await stops(legal), await stops(sales, SUBSCRIPTION)], ["all 5", "all 5", null], "the limit for all rooms stops every room's paid calls, never a subscription's");
	limits.setSpendingLimit(null, 100);
	limits.setSpendingLimit(sales, 7.5);
	same([await stops(sales), await stops(legal)], ["room 7.5", null], "a room's own limit stops that room alone");
	same(JSON.parse(fs.readFileSync(limitFile, "utf-8")).all, 100, "both limits are kept");
	const agentFile = path.join(agentsRoot, sales, "agent.json");
	const agentJson = fs.readFileSync(agentFile, "utf-8");
	fs.writeFileSync(agentFile, JSON.stringify({ ...JSON.parse(agentJson), createdAt: 1 }));
	same(await stops(sales), null, "a room made again under the same id has no limit of its own");
	fs.writeFileSync(agentFile, agentJson);
	fs.writeFileSync(agentFile, "{");
	same(await stops(sales), "room 7.5", "a room whose own file can't be read keeps its limit");
	fs.writeFileSync(agentFile, agentJson);
	const goodLimits = fs.readFileSync(limitFile, "utf-8");
	const damages = ["{", "null", '{"version":1,"all":"5","rooms":{}}', '{"version":2,"all":5,"rooms":{}}'];
	for (const damaged of damages) {
		fs.writeFileSync(limitFile, damaged);
		same(await stops(sales), "room 7.5", `the copy holds while the limit file holds ${damaged}`);
	}
	fs.writeFileSync(limitFile, goodLimits);
	// The disk refuses the file: said, and nothing of it holds, later neither.
	const realRename = fs.renameSync;
	fs.renameSync = ((from: string, to: string) => { if (to === limitFile) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); realRename(from, to); }) as typeof fs.renameSync;
	let said = "saved";
	try { limits.setSpendingLimit(null, 40); } catch (error) { said = String((error as { code?: string }).code); } finally { fs.renameSync = realRename; }
	same(said, "ENOSPC", "the page hears of it");
	same([fs.readFileSync(limitFile, "utf-8"), fs.readFileSync(limitCopy, "utf-8")], [goodLimits, goodLimits], "a limit that couldn't be saved stands nowhere");
	fs.rmSync(limitFile);
	limits.setSpendingLimit(null, 90);
	same(JSON.parse(fs.readFileSync(limitFile, "utf-8")), { ...JSON.parse(goodLimits), all: 90 }, "a limit set while the file is lost leaves the other ones");
	for (const damaged of damages) {
		for (const file of [limitFile, limitCopy]) fs.writeFileSync(file, damaged);
		same([await stops(legal), await stops(legal, SUBSCRIPTION)], ["limit-unreadable", null], `a limit file and a copy that hold ${damaged}`);
	}
	// Saved over limits that can't be read, one would wipe the others; of a room that can't be read, it would never hold.
	const refuses = (room: string | null, limit: number | null) => { try { limits.setSpendingLimit(room, limit); return "saved"; } catch (error) { return (error as { code?: string }).code; } };
	const unread = [refuses(legal, 3), refuses(legal, null), refuses(null, 3)];
	for (const file of [limitFile, limitCopy]) { fs.rmSync(file); fs.mkdirSync(file); }
	unread.push(refuses(legal, 3));
	for (const file of [limitFile, limitCopy]) { fs.rmdirSync(file); fs.writeFileSync(file, goodLimits); }
	fs.writeFileSync(agentFile, "{");
	unread.push(refuses(sales, 20));
	fs.writeFileSync(agentFile, agentJson);
	same([unread, ...[limitFile, limitCopy].map((file) => fs.readFileSync(file, "utf-8"))], [Array(5).fill("limits_unreadable"), goodLimits, goodLimits], "a limit is refused while the others, or its room, can't be read, and the others stay");

	// Money the log doesn't know of: a row the disk didn't take stops what costs money until it is written.
	const goodLog = fs.readFileSync(logFile, "utf-8");
	fs.rmSync(logFile);
	fs.mkdirSync(logFile);
	paid(legal, 95);
	same([await stops(legal), await stops(legal, SUBSCRIPTION)], ["usage-unreadable", null], "a row that can't be written");
	fs.rmdirSync(logFile);
	fs.writeFileSync(logFile, goodLog);
	same([await stops(legal), (await limits.monthSpending()).rooms.get(legal)?.cost], ["all 100", 95.4], "it is written with the next look, and counts");
	fs.writeFileSync(logFile, goodLog);
	paid(legal, 95, { ts: now.getTime(), cost: null as never });
	same([(await limits.monthSpending()).all.cost], [7.9], "a row whose cost is no number never makes the sum none");
	fs.writeFileSync(logFile, goodLog);
	// One check's read is under way when a call is written: the next check still counts it.
	const early = limits.monthSpending();
	paid(legal, 95);
	same(await stops(legal), "all 100", "a check that joins a read under way counts what was written since");
	await early;
	fs.writeFileSync(logFile, goodLog);
	console.log("  ok  a limit stops paid calls for all rooms or for its own; one that can't be read stops them too");

	// Every call beside an answer goes through one place, and is refused before the model is asked.
	const { runIsolatedPersistentAgentWorker } = await import("../src/persistent-agent-worker-runtime.js");
	const { getWebChatModelRegistry } = await import("../src/ai-models.js");
	const registry = getWebChatModelRegistry();
	const before = gateway.asked + gateway.othersAsked;
	const learn = (agent: string) => runIsolatedPersistentAgentWorker({
		cwd: tempRoot, agentDir, modelRegistry: registry, modelLock: { provider: PAID, model: "room-model" },
		resolveExpectedModel: (from, lock) => from.find(lock.provider, lock.model)!,
		workerSystemPrompt: "Say done.", triggerPrompt: "Done?", emptyTextError: "empty", attribution: { agent, kind: "upkeep" },
	});
	const refused = await learn(sales).then(() => null, (error: Error) => error);
	assert(refused instanceof limits.SpendingLimitError && refused.message.startsWith("This room's monthly limit of $7.50 is reached. Raise it on the Usage page, or wait until 1 "), `the refusal says what to do: ${refused?.message}`);
	same(gateway.asked + gateway.othersAsked, before, "the model was not asked");
	const failure = classifyModelFailure(refused);
	same([failure.cause, "detail" in failure && failure.detail], ["unreachable", "spending-limit"], "learning reads it as a model it can't reach, so what it had to learn waits");
	await learn(legal);
	assert(gateway.asked + gateway.othersAsked > before, "a room under its limit goes on");
	console.log("  ok  learning is refused before its model is asked, and goes on in a room under its limit");

	// A scheduled run waits blocked, and goes once the limit is raised.
	const { addPersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const { createScheduledPromptBackgroundRunPreflight } = await import("../src/scheduled-prompt-runs.js");
	const { processScheduledPromptBackgroundRunExecutionOnce } = await import("../src/scheduled-prompt-background-execution.js");
	const { readBackgroundRun, reviveTransientlyBlockedBackgroundRuns } = await import("../src/background-runs.js");
	const minutes = (count: number) => new Date(Date.now() + count * 60_000);
	const job = addPersistentRoomScheduleJob(sales, { name: "Weekly look", type: "once", schedule: "+30m", prompt: "Look at the week.", now: new Date() });
	const { run } = createScheduledPromptBackgroundRunPreflight({ roomId: sales, scheduleJobId: job.id, dueAt: String(job.nextRunAt), now: new Date() });
	let executed = 0;
	const tick = (at: Date) => processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:spending", now: at, limit: 1, leaseMs: 5_000, heartbeatMs: 1_000, executePrompt: (async () => { executed += 1; throw new Error("the smoke's run ends here"); }) as any });
	await tick(minutes(31));
	const held = readBackgroundRun(run.runId);
	same([held.status, held.reason, executed], ["blocked", "spending_limit", 0], "the run waits");
	assert(held.message?.startsWith("This room's monthly limit of $7.50 is reached. This runs once you raise it"), `the run says why it waits: ${held.message}`);
	const { formatFriendlyRunReason } = await import("../../web-ui/src/scheduled-run-reason.js");
	same(formatFriendlyRunReason(held as unknown as Parameters<typeof formatFriendlyRunReason>[0]), held.message, "and the task's page says it so");
	limits.setSpendingLimit(sales, 20);
	same(reviveTransientlyBlockedBackgroundRuns({ now: minutes(33) }).map((one) => one.runId), [run.runId], "it comes back by itself");
	await tick(minutes(34));
	same(executed, 1, "and runs once the limit is raised");
	console.log("  ok  a scheduled run waits at the limit and goes once it is raised");

	// The routes, with a phone's requests marked as the remote door marks them.
	const { app } = await import("../src/server-app.js");
	const { remoteRoomExposure } = await import("../src/request-checks.js");
	app.addHook("onRequest", async (req) => { if (req.headers["x-smoke-phone"]) (req as any).exxRemoteDevice = { id: "phone" }; });
	await import("../src/spending-limit-routes.js");
	const get = async (url: string, phone = false) => (await app.inject({ url, headers: { ...SMOKE_AUTH_HEADERS, ...(phone ? { "x-smoke-phone": "1" } : {}) } })).json();
	const put = async (payload: unknown) => { const answer = await app.inject({ method: "PUT", url: "/api/usage/limit", headers: SMOKE_AUTH_HEADERS, payload: payload as object }); return [answer.statusCode, answer.json().code ?? "saved"]; };
	const shown = await get("/api/usage/limit");
	same([shown.state, shown.payable, shown.all.limit, shown.all.spent.cost, shown.rooms.find((room: any) => room.id === sales).limit], ["ok", true, 100, 7.9, 20], "the page's limits");
	assert(shown.all.spent.unpriced.length === 1 && /mystery/i.test(shown.all.spent.unpriced[0]), `the page names what has no price: ${JSON.stringify(shown.all.spent)}`);
	same([await put({ room: null, limit: 0 }), await put({ room: null, limit: "5" }), await put({ room: null }), await put({ room: "gone", limit: 5 }), await put({ room: null, limit: 9.5 })], [[400, "bad_limit"], [400, "bad_limit"], [400, "bad_limit"], [404, "room_not_found"], [200, "saved"]], "what may be saved");
	const notice = async (room: string, phone = false) => (await get(`/api/persistent-agents/${room}/spending`, phone)).notice;
	same([(await notice(sales))?.level, (await notice(sales))?.text], ["near", "You have used at least 83% of your monthly limit of $9.50."], "80 percent warns in the room, as a least when something has no price");
	limits.setSpendingLimit(sales, 8);
	assert(String((await notice(sales))?.key).includes(sales), "a warning about a room's own limit is told apart from another room's");
	limits.setSpendingLimit(sales, null);
	remoteRoomExposure.setExposed(legal, false);
	const onPhone = await get("/api/usage/limit", true);
	same([onPhone.all, onPhone.rooms.map((room: any) => room.id), JSON.stringify(onPhone).includes("Legal"), await notice(sales, true)], [{ limit: 9.5, spent: null }, [sales], false, null], "a phone learns nothing of a hidden room");
	remoteRoomExposure.setExposed(legal, true);
	const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");
	same([classifyRemoteRoute("GET", "/api/usage/limit"), classifyRemoteRoute("PUT", "/api/usage/limit")], ["read", "local"], "a phone reads the limit and never changes it");
	fs.renameSync(logFile, `${logFile}.kept`);
	fs.mkdirSync(logFile);
	same([(await get("/api/usage/limit")).state, await stops(legal), await stops(legal, SUBSCRIPTION)], ["usage-unreadable", "usage-unreadable", null], "a log that can't be read");
	fs.rmdirSync(logFile);
	fs.renameSync(`${logFile}.kept`, logFile);
	for (const file of [limitFile, limitCopy]) fs.writeFileSync(file, "{");
	same([(await get("/api/usage/limit")).state, (await notice(sales)).level], ["limit-unreadable", "reached"], "a limit that can't be read");
	same([await put({ room: null, limit: 5 }), await put({ room: sales, limit: 5 }), (await get("/api/usage/limit")).state], [[503, "limits_unreadable"], [503, "limits_unreadable"], "limit-unreadable"], "a page that hasn't said that all starts over saves none");
	same([await put({ room: null, limit: null, startOver: true }), (await get("/api/usage/limit")).state], [[200, "saved"], "ok"], "and is put right from the page");
	const { registerServerHooks } = await import("../src/server-hooks.js");
	limits.setSpendingLimit(null, 1);
	registerServerHooks({});
	same([(await app.inject({ url: "/api/usage/limit", headers: SMOKE_AUTH_HEADERS })).statusCode, await put({ room: null, limit: 5 }), await stops(sales)], [404, [404, "spending_limit_off"], null], "a shared server has no limit");
	limits.setSpendingLimit(null, null);
	console.log("  ok  the routes save and tell the limits, a phone learns of no hidden room, and a shared server has none");

	const browserAt = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!browserAt || !fs.existsSync(browserAt)) {
		console.log("  --  the pages were not checked (Chromium not installed)");
	} else {
		const port = await freePort();
		const baseUrl = `http://127.0.0.1:${port}`;
		server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
		server.stdout.on("data", (chunk) => output.push(String(chunk)));
		server.stderr.on("data", (chunk) => output.push(String(chunk)));
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
		const requestJson = async (pathname: string) => { const response = await authedFetch(`${baseUrl}${pathname}`); return { status: response.status, body: await response.json() }; };
		const shots = process.env.SMOKE_SCREENSHOT_DIR;
		const browser = await chromium.launch();
		try {
			const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
			const shoot = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
			await openAppHome(page, baseUrl);
			await page.goto(`${baseUrl}/#/dashboard`);
			const card = page.getByRole("region", { name: "Monthly limit" });
			await card.waitFor({ timeout: 30_000 });
			const says = (text: string | RegExp, what: string) => card.getByText(text).first().waitFor({ timeout: 10_000 }).catch(async () => { throw new Error(`${what}: the card says "${await card.innerText()}"`); });
			await says(/Monthly plans don't count\./, "a plan has no bill");
			await says(/can't see what mystery costs, so it isn't counted here/i, "use with no price is named");
			const bare = await card.innerText();
			assert((bare.match(/set a limit/gi) ?? []).length === 1, `with no limit the page offers one, once: ${JSON.stringify(bare)}`);
			await card.scrollIntoViewIfNeeded();
			await shoot("usage-no-limit");
			const setLimit = async (button: string, amount: string) => {
				await card.getByRole("button", { name: button }).click();
				await card.getByRole("textbox").fill(amount);
				await card.getByRole("button", { name: "Save", exact: true }).click();
			};
			await setLimit("Set a limit for all rooms", "nothing");
			await says("Type an amount above zero, such as 20.", "a wrong amount");
			await card.getByRole("textbox").fill("9.50");
			await card.getByRole("button", { name: "Save", exact: true }).click();
			await says("At least $7.90 of $9.50", "the limit is set");
			await card.getByRole("button", { name: "Limit one room" }).click();
			await card.getByRole("menuitemradio", { name: "Sales" }).click();
			await card.getByRole("textbox").fill("7");
			await card.getByRole("button", { name: "Save", exact: true }).click();
			await says("$7.50 of $7", "the room's limit is set");
			await says("The limit of Sales is reached", "the card names the reached limit");
			await says(/What costs money there waits until 1 /, "the reached limit says what waits");
			await shoot("usage-reached");

			// In the room: the message is refused without the model being asked, and stays to be sent again.
			const openRoom = async (id: string) => {
				await page.goto(`${baseUrl}/#/room/${id}`);
				await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
			};
			await openRoom(legal);
			const above = page.locator(".spending-notice");
			await above.getByText("You have used at least 83% of your monthly limit of $9.50.").waitFor({ timeout: 10_000 });
			await shoot("room-near");
			await above.getByRole("button", { name: "Dismiss" }).click();
			await above.waitFor({ state: "detached", timeout: 5_000 });
			await openRoom(sales);
			await above.getByText("This room's monthly limit of $7 is reached.").waitFor({ timeout: 10_000 });
			const asked = gateway.asked;
			await page.locator("textarea").first().fill("How was the week?");
			await sendFromBox(page);
			await page.getByText("Not sent", { exact: true }).waitFor({ timeout: 15_000 });
			same(await page.getByText(/monthly limit of \$7 is reached/).filter({ visible: true }).count(), 1, "the limit is said once, where it can be raised");
			same(gateway.asked, asked, "a message at the limit asks no model");
			await shoot("room-reached");
			await above.getByRole("link", { name: "Raise the limit" }).click();
			await card.waitFor({ timeout: 10_000 });
			await setLimit("Change the limit for Sales", "50");
			await says("$7.50 of $50", "the limit is raised");
			await openRoom(sales);
			await waitUntil(async () => (await page.getByText("This room's monthly limit of $7 is reached.").filter({ visible: true }).count()) === 0 || (await above.count()) === 0, "the notice is gone");
			await page.locator("textarea").first().fill("And now?");
			await sendFromBox(page);
			await waitUntil(() => gateway.asked > asked, "the message goes once the limit is raised");
			await waitForTurnSettled(requestJson, sales, "the answer has ended");

			// An answer that would take six steps, each told by the gateway to cost a dollar: the third crosses the limit, so a fourth is never asked for.
			const steps = (count: number) => { gateway.legs = Array.from({ length: count }, (_, step) => [{ name: "memory_recall", arguments: { query: `week ${step + 1}` } }]); };
			gateway.cost = 1;
			limits.setSpendingLimit(null, 100);
			limits.setSpendingLimit(sales, 10);
			steps(5);
			gateway.legWords = ["I'll look through the last weeks."];
			await openRoom(sales);
			let before = gateway.asked;
			await page.locator("textarea").first().fill("Compare the last five weeks.");
			await sendFromBox(page);
			const stopped = page.getByText("This answer stopped because your monthly limit is reached.").filter({ visible: true });
			await stopped.first().waitFor({ timeout: 10_000 }).catch(async () => { await shoot("room-not-stopped"); throw new Error(`asked ${gateway.asked - before} times; the page says: ${(await page.locator("body").innerText()).slice(-900)}`); });
			await waitForTurnSettled(requestJson, sales, "the stopped answer has ended");
			same([gateway.asked - before, await stopped.count()], [3, 1], "the step that crosses the limit is the last one asked, and the chat says so once");
			same((await limits.monthSpending()).rooms.get(sales)?.cost, 10.5, "each step counts what the gateway says it cost");
			for (const [as, width, height, colorScheme] of [["desktop-light", 1280, 900, "light"], ["desktop-dark", 1280, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const) {
				await page.emulateMedia({ colorScheme });
				await page.setViewportSize({ width, height });
				await stopped.first().scrollIntoViewIfNeeded();
				if (shots) await page.waitForTimeout(500);
				assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `the stopped answer fits ${as}`);
				await shoot(`room-stopped-${as}`);
			}
			await page.emulateMedia({ colorScheme: "light" });
			await page.setViewportSize({ width: 1280, height: 900 });
			await openRoom(sales);
			await stopped.first().waitFor({ timeout: 10_000 });
			await page.getByText("I'll look through the last weeks.").first().waitFor({ timeout: 10_000 });
			// Raised, the same message goes through to its end.
			limits.setSpendingLimit(sales, 50);
			steps(2);
			before = gateway.asked;
			await page.locator("textarea").first().fill("Go on.");
			await sendFromBox(page);
			await waitUntil(() => gateway.asked === before + 3, "the answer goes to its end once the limit is raised");
			await waitForTurnSettled(requestJson, sales, "the whole answer has ended");

			// A scheduled run's steps count as each one ends. The room is closed, or it would wait.
			await page.goto("about:blank");
			limits.setSpendingLimit(sales, 15);
			steps(5);
			gateway.legWords = ["I'll compare them now."];
			before = gateway.asked;
			const task = addPersistentRoomScheduleJob(sales, { name: "Look back", type: "once", schedule: "+300m", prompt: "Compare the weeks.", now: new Date() });
			const began = await authedFetch(`${baseUrl}/api/persistent-agents/${sales}/schedules/${task.id}/run`, { method: "POST" });
			assert(began.ok, `the task runs now: ${began.status} ${await began.text()}`);
			const { listBackgroundRuns } = await import("../src/background-runs.js");
			const runOf = () => listBackgroundRuns().find((one) => one.source.schedulerJobId === task.id);
			await waitUntil(() => ["failed", "succeeded", "cancelled"].includes(runOf()?.status ?? ""), "the scheduled run has ended", 40_000).catch((error) => { throw new Error(`${error.message}: ${JSON.stringify(runOf())}`); });
			same(gateway.asked - before, 2, `a scheduled run stops at the step that crosses the limit: ${JSON.stringify(runOf())}`);
			assert(JSON.stringify(runOf()).includes("This answer stopped because your monthly limit is reached."), `the run says why it stopped: ${JSON.stringify(runOf())}`);
			same((await limits.monthSpending()).rooms.get(sales)?.cost, 15.5, "what the stopped run spent is counted");
			gateway.cost = undefined;
			gateway.legs = [];

			await page.setViewportSize({ width: 390, height: 844 });
			await page.goto(`${baseUrl}/#/dashboard`);
			await card.waitFor({ timeout: 10_000 });
			assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the card fits a narrow window");
			await card.scrollIntoViewIfNeeded();
			await shoot("usage-narrow");
			await card.getByRole("button", { name: "Change the limit for Sales" }).click();
			await card.getByRole("button", { name: "Remove limit" }).click();
			await waitUntil(async () => (await card.getByRole("button", { name: "Change the limit for Sales" }).count()) === 0, "the room's limit is removed");
			for (const file of [limitFile, limitCopy]) fs.writeFileSync(file, "{");
			await page.reload();
			await page.goto(`${baseUrl}/#/dashboard`);
			await card.getByText("Your limits can't be read").waitFor({ timeout: 10_000 });
			await card.getByRole("button", { name: "Remove limit" }).click();
			await waitUntil(() => { try { return JSON.parse(fs.readFileSync(limitFile, "utf-8")).all === null; } catch { return false; } }, "limits that can't be read start over from the page that says so");
		} finally {
			await browser.close();
		}
		console.log("  ok  the Usage page sets, raises and removes a limit, and a room warns, stops and goes on");
	}
	console.log("  ok  an answer and a scheduled run stop between two steps at the limit, and keep what they did");
	console.log("spending limit smoke passed");
} catch (error) {
	console.error(output.join("").slice(-4_000));
	throw error;
} finally {
	if (server) await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
