// The list of AIs follows what the person's key offers (service-models.ts):
// - after a key is saved, after the start and as the list opens, its service is asked; what this version doesn't know
//   joins behind the known ones, marked new, and says where its price isn't known;
// - a list where everything was ticked grows with it; a choice of some stays, and one its service dropped says so;
// - no answer, a refusal, a way to another address, or an answer that isn't a list takes nothing away, and the last list survives a restart;
// - another key brings another list, no key none; the key goes to its own service alone and into no file or line;
// - a model without a price counts like the dearest of its family: the page, the limit and the spreadsheet say one
//   sum, and the right one follows by itself once the price is known;
// - a shared server asks nobody: what may be used there is its admin's word.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { modelNotOffered } from "../src/model-not-offered.js";
import { openPhoneWorld } from "./phone-smoke-parts.js";
import { authedFetch } from "./smoke-server-process.js";
import { claude, madeUpServices, NEW_CLAUDE, NEW_ROUTED, routed } from "./service-models-made-up.js";
import { waitEvery } from "./smoke-wait.js";

const CLAUDE = "anthropic-api-key", ROUTED = "openrouter";
const KEY = "sk-ant-made-up-first", SECOND_KEY = "sk-ant-made-up-second", ROUTED_KEY = "sk-or-made-up";
const KNOWN = ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"];
const row = (text: string) => console.log(`✓ ${text}`);
const waitUntil = waitEvery(100);

for (const [words, gone] of [
	["400 maker/gone-1 is not a valid model ID", true], ["404 No endpoints found for maker/gone-1.", true], ["404 No endpoints found for the requested model.", true],
	["404 No endpoints found that support tool use.", false], ["404 No endpoints found matching your data policy.", false], ["404 No endpoints found for maker/one-2 that support image input", false],
] as const) assert.equal(modelNotOffered(words), gone, words);
row("OpenRouter's words for a model it dropped are read as that, and what one can't do isn't");

const services = await madeUpServices();
services.claude[KEY] = [...KNOWN.map((id) => claude(id)), claude("claude-haiku-4-5-20251001"), claude("claude-haiku-9", { lifecycle: "deprecated" }), claude(NEW_CLAUDE)];
services.claude[SECOND_KEY] = KNOWN.map((id) => claude(id));
services.routed[ROUTED_KEY] = [routed("openai/gpt-6.2-sol"), routed("anthropic/claude-opus-5.6"), routed(NEW_ROUTED), routed("maker/no-tools", { supported_parameters: [] })];

const world = await openPhoneWorld();
try {
	const agentDir = path.join(world.home, ".exxperts", "agent"), kept = path.join(agentDir, "service-models.json");
	services.writeSettings(agentDir);
	const ok = async (pathname: string, init?: Parameters<typeof world.json>[1]) => { const answer = await world.json(pathname, init); assert.equal(answer.status, 200, `${pathname}: ${JSON.stringify(answer.body)}`); return answer.body; };
	const save = (provider: string, key: string) => ok("/api/auth/api-key", { method: "POST", json: { provider, key } });
	const catalog = (provider: string) => ok(`/api/persistent-agent-ai-profiles/model-catalog?provider=${provider}`);
	const tick = (providerId: string, roomModels: string[], more = {}) => ok("/api/persistent-agent-ai-profiles/custom", { method: "PUT", json: { providerId, label: "Claude API key", roomModels, learnModel: roomModels[0], ...more } });
	const menu = async (provider: string): Promise<string[]> => (await ok("/api/persistent-agent-room/model-status")).providers.find((one: any) => one.id === provider)?.conversation.map((one: any) => one.model) ?? [];
	const agedBy = (hours: number) => { const lists = JSON.parse(fs.readFileSync(kept, "utf8")); for (const list of Object.values(lists) as any[]) list.at -= hours * 3_600_000; fs.writeFileSync(kept, JSON.stringify(lists)); };

	// A new key.
	await save(CLAUDE, KEY);
	let list = await catalog(CLAUDE);
	assert.deepEqual(list.models.map((one: any) => one.id).sort(), [...KNOWN, "claude-haiku-4-5", "claude-haiku-4-5-20251001", NEW_CLAUDE].sort());
	assert.deepEqual(list.models.at(-1), { id: NEW_CLAUDE, name: "Claude Opus 9", contextWindow: 1_000_000, maxTokens: 128_000, suggestedDefault: false, new: true, noPrice: true });
	assert.equal(list.models.filter((one: any) => one.new).length, 1);
	row("a saved key's list is its service's: the one this version doesn't know stands last, as new");

	await save(ROUTED, ROUTED_KEY);
	const routedList = await catalog(ROUTED);
	assert.deepEqual(routedList.models.map((one: any) => one.id), ["anthropic/claude-opus-5.6", "openai/gpt-6.2-sol", NEW_ROUTED]);
	assert.equal(routedList.models.at(-1).new, true);
	assert.equal(routedList.models.at(-1).noPrice, undefined, "OpenRouter names its prices");
	row("OpenRouter's holds what this account may use, without a model that takes no tools");

	// Everything ticked, or a choice.
	await tick(CLAUDE, list.models.map((one: any) => one.id).filter((id: string) => id !== NEW_CLAUDE), { everyModel: true });
	assert.equal((await menu(CLAUDE)).at(-1), NEW_CLAUDE);
	await tick(CLAUDE, ["claude-opus-5-6", "claude-sonnet-5-6"], { everyModel: false });
	assert.deepEqual(await menu(CLAUDE), ["claude-opus-5-6", "claude-sonnet-5-6"]);
	row("a list of everything grows by itself, a choice of some stays");

	// No answer.
	const before = fs.readFileSync(kept, "utf8");
	for (const trouble of [{ status: 503, words: "overloaded" }, { status: 200, words: "a page" }, { status: 307, words: "" }, "silent"] as const) {
		services.trouble = trouble;
		agedBy(30);
		await world.restart();
		const from = Date.now(), asked = services.lists.length;
		assert.deepEqual((await catalog(CLAUDE)).models, list.models);
		assert.ok(Date.now() - from < 5_000, "the list doesn't wait for a service that says nothing");
		assert.equal(services.lists.length, asked + 1, "asked once, and a key follows no way to another address");
		await catalog(CLAUDE);
		assert.equal(services.lists.length, asked + 1, "it isn't asked again at every look");
	}
	assert.equal(JSON.parse(fs.readFileSync(kept, "utf8"))[CLAUDE].models[0].id, JSON.parse(before)[CLAUDE].models[0].id);
	row("a service that fails, talks nonsense or says nothing takes nothing away, also after a restart");

	// By itself after the start, and then not before a day is over.
	services.trouble = null;
	services.claude[KEY] = [claude("claude-sonnet-5-6"), claude("claude-haiku-5-5"), claude(NEW_CLAUDE)];
	services.lists.length = 0;
	await world.restart();
	await waitUntil(() => services.lists.length >= 3, "both services are asked shortly after the start", 30_000);
	await waitUntil(() => JSON.parse(fs.readFileSync(kept, "utf8"))[CLAUDE].names.length === 3, "the new list is kept");
	services.lists.length = 0;
	list = await catalog(CLAUDE);
	assert.deepEqual(services.lists, [], "a list of today isn't asked for again");
	assert.deepEqual(list.gone, [{ id: "claude-opus-5-6", name: "Claude Opus 5.6" }]);
	assert.deepEqual(await menu(CLAUDE), ["claude-sonnet-5-6"]);
	row("asked by itself after the start; a ticked model its service dropped says so, and leaves the rooms' menu");
	const profile = async () => (await ok("/api/persistent-agent-ai-profile")).profiles.find((one: any) => one.provider.id === CLAUDE);
	await tick(CLAUDE, ["claude-sonnet-5-6", NEW_CLAUDE], { everyModel: false });
	assert.deepEqual(await menu(CLAUDE), ["claude-sonnet-5-6", NEW_CLAUDE]);
	services.claude[KEY] = [claude("claude-sonnet-5-6"), claude("claude-haiku-5-5")];
	await save(CLAUDE, KEY);
	await waitUntil(async () => (await menu(CLAUDE)).length === 1, "the new model left with its service's word");
	assert.equal((await profile()).ready, true, "the others answer all the same");
	assert.deepEqual((await catalog(CLAUDE)).gone, [{ id: NEW_CLAUDE, name: NEW_CLAUDE }]);
	await tick(CLAUDE, ["claude-sonnet-5-6", NEW_CLAUDE], { everyModel: false });
	row("one only its service knew may go again without breaking the rest");

	// A price nobody has said.
	services.claude[KEY] = [...KNOWN.map((id) => claude(id)), claude(NEW_CLAUDE)];
	await save(CLAUDE, KEY);
	await waitUntil(async () => (await menu(CLAUDE)).includes(NEW_CLAUDE), "it is back");
	const room = await world.room("Prices");
	const used = (model: string, more = {}) => ({ ts: Date.now() - 1000, agent: room, persona: "", kind: "chat", provider: CLAUDE, authType: "api_key", model, input: 1_000_000, output: 100_000, cacheRead: 0, cacheWrite: 0, cost: 0, ...more });
	const log = path.join(world.home, ".exxperts", "app", "usage.jsonl");
	const rows = [used(NEW_CLAUDE), used("claude-haiku-9"), used("claude-lyric-1"), used(NEW_CLAUDE, { authType: "oauth", provider: "anthropic" })];
	fs.writeFileSync(log, rows.map((one) => `${JSON.stringify(one)}\n`).join(""));
	const inLog = fs.readFileSync(log, "utf8");
	const told = async () => {
		const sums = await ok("/api/usage/sums"), spent = (await ok("/api/usage/limit")).all.spent;
		const costs = Object.fromEntries(sums.sums.filter((sum: any) => sum[5] !== null).map((sum: any) => [sums.sources[sum[2]].model, { cost: Math.round(sum[5] * 1000) / 1000, at: sum[6], like: sums.sources[sum[2]].like }]));
		const csv = (await (await authedFetch(`${world.baseUrl}/api/usage/export.csv`)).text()).trim().split("\n").slice(1).map((line) => line.split(",")).filter((cells) => cells[13] !== "");
		const page = Object.values(costs).reduce((sum: number, one: any) => sum + one.cost, 0);
		assert.ok(Math.abs(page - spent.cost) < 1e-6 && Math.abs(csv.reduce((sum, cells) => sum + Number(cells[13]), 0) - page) < 1e-6, `one sum everywhere: ${page}, ${spent.cost}`);
		return { costs, spent, csv: csv.map((cells) => cells[14]) };
	};
	const guessed = await told();
	assert.deepEqual(guessed.costs, { [NEW_CLAUDE]: { cost: 7.5, at: "dearest", like: "Claude Opus" }, "claude-haiku-9": { cost: 1.5, at: "dearest", like: "Claude Haiku" }, "claude-lyric-1": { cost: 15, at: "dearest", like: "Claude model" } });
	assert.deepEqual(guessed.csv, ["dearest", "dearest", "dearest"]);
	assert.deepEqual(guessed.spent.guessed.map((one: any) => one.like), ["Claude Opus", "Claude Haiku", "Claude model"]);
	assert.deepEqual(guessed.spent.unpriced, []);
	row("without a price a model counts like the dearest of its family, on the page, for the limit and in the spreadsheet");
	const settings = path.join(agentDir, "models.json"), models = JSON.parse(fs.readFileSync(settings, "utf8"));
	models.providers[CLAUDE].modelOverrides = { [NEW_CLAUDE]: { cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 } } };
	fs.writeFileSync(settings, JSON.stringify(models));
	assert.deepEqual((await told()).costs[NEW_CLAUDE], { cost: 3, at: "today", like: undefined });
	assert.equal(fs.readFileSync(log, "utf8"), inLog);
	row("once its price is known, the same use costs that, and the log was never touched");

	// Another key, and none.
	await save(CLAUDE, SECOND_KEY);
	await waitUntil(async () => !(await catalog(CLAUDE)).models.some((one: any) => one.id === NEW_CLAUDE), "another key has another list");
	await ok(`/api/auth/api-key/${CLAUDE}`, { method: "DELETE" });
	assert.equal(JSON.parse(fs.readFileSync(kept, "utf8"))[CLAUDE], undefined);
	services.lists.length = 0;
	await catalog(CLAUDE);
	assert.deepEqual(services.lists, [], "without a key nobody is asked");
	row("another key brings another list, and with the key its list goes");

	for (const key of [KEY, SECOND_KEY, ROUTED_KEY]) {
		assert.ok(!world.output.join("").includes(key), "no key in the server's lines");
		assert.ok(!fs.readFileSync(kept, "utf8").includes(key), "no key beside the list");
	}
	row("no key stands in a line or beside the lists");

	const shared = await openPhoneWorld({ shared: true });
	try {
		const agentDir = path.join(shared.home, ".exxperts", "agent"), auth = path.join(agentDir, "auth.json");
		services.writeSettings(agentDir);
		fs.writeFileSync(auth, JSON.stringify({ ...JSON.parse(fs.readFileSync(auth, "utf8")), [CLAUDE]: { type: "api_key", key: KEY } }));
		services.lists.length = 0;
		await shared.restart();
		await shared.json(`/api/persistent-agent-ai-profiles/model-catalog?provider=${CLAUDE}`);
		await new Promise((done) => setTimeout(done, 9_000));
		assert.deepEqual(services.lists, []);
		assert.ok(!fs.existsSync(path.join(agentDir, "service-models.json")));
	} finally {
		await shared.close();
	}
	row("a shared server asks nobody");
	console.log("service models smoke: passed");
} catch (error) {
	console.error(world.output.join("").split("\n").filter((line) => !line.includes('"level":30')).slice(-15).join("\n"));
	throw error;
} finally {
	await world.close();
	await services.close();
}
