// A model that came out after this version, in the running app (service-models.ts, spending-limit-steps.ts):
// - the list to tick from shows it last, as new and with no price known, and one its service dropped at the very end;
// - a room answers on it at its first message, at every level its dial offers, on Anthropic and on OpenRouter;
// - an answer on it stops between two steps when what it may cost reaches the limit;
// - Usage says "Up to" with the reason, and "About" where another AI's price is unknown altogether;
// - a room on a model its service dropped says so and what to do;
// - in OpenRouter's list of hundreds the chosen stand first, and the search finds what people write;
// - all of it at a computer and on a phone's width, light and dark.
//
// SERVICE_MODELS_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getModels } from "@exxeta/exxperts-ai";
import { chromium, type Page } from "playwright";
import { newestFirst } from "../../web-ui/src/model-order.js";
import { openPhoneWorld } from "./phone-smoke-parts.js";
import { claude, madeUpServices, NEW_CLAUDE, NEW_ROUTED, routed } from "./service-models-made-up.js";
import { openAppHome } from "./smoke-open-app.js";
import { roomReady, sendFromBox, waitEvery, watchRoomReady } from "./smoke-wait.js";

const inMenu = (models: Array<[string, true?]>) => newestFirst(models.map(([model, fromService]) => ({ name: model.replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-(\d+)$/, " $1").replace("-", " "), option: { provider: "anthropic-api-key", model, label: model, recommended: model === "claude-opus-5-6", ...(fromService ? { fromService } : {}) } }))).map(({ option, older }) => `${option.model}${older ? " older" : ""}`);
assert.deepEqual(inMenu([["claude-haiku-5-5"], ["claude-opus-5-5"], ["claude-opus-5-6"], ["claude-sonnet-5-6"], ["claude-sonnet-9", true], ["claude-sonnet-4-4", true]]), ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-sonnet-9", "claude-opus-5-5 older", "claude-sonnet-4-4 older"]);
console.log("✓ in the menu a model this version doesn't know stands behind the current ones it does, and makes none of them older");

if (!fs.existsSync(chromium.executablePath())) {
	console.log("service models page smoke: skipped (Chromium not installed)");
	process.exit(0);
}
const CLAUDE = "anthropic-api-key", ROUTED = "openrouter";
const row = (text: string) => console.log(`✓ ${text}`);
const waitUntil = waitEvery(100);
const LOOKS = [["desktop-light", 1280, 900, "light"], ["desktop-dark", 1280, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const;

const services = await madeUpServices();
const DATED = "claude-haiku-4-5-20251001";
const KNOWN = ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", DATED].map((id) => claude(id));
services.claude["sk-ant-made-up"] = [...KNOWN, claude("claude-fable-5-2"), claude(NEW_CLAUDE)];
services.routed["sk-or-made-up"] = [routed("openai/gpt-6.2-sol"), routed(NEW_ROUTED)];
const world = await openPhoneWorld();
const browser = await chromium.launch();
const shots = process.env.SERVICE_MODELS_SHOTS;
let page: Page | undefined;
try {
	services.writeSettings(path.join(world.home, ".exxperts", "agent"));
	const ok = async (pathname: string, init?: Parameters<typeof world.json>[1]) => { const answer = await world.json(pathname, init); assert.ok(answer.status < 300, `${pathname}: ${JSON.stringify(answer.body)}`); return answer.body; };
	const save = (provider: string, key: string) => ok("/api/auth/api-key", { method: "POST", json: { provider, key } });
	const offers = async (provider: string) => (await ok(`/api/persistent-agent-ai-profiles/model-catalog?provider=${provider}`)).models.map((one: any) => one.id) as string[];
	for (const [provider, key, label] of [[CLAUDE, "sk-ant-made-up", "Claude API key"], [ROUTED, "sk-or-made-up", "OpenRouter"]] as const) {
		await save(provider, key);
		const roomModels = await offers(provider);
		await ok("/api/persistent-agent-ai-profiles/custom", { method: "PUT", json: { providerId: provider, label, roomModels, learnModel: roomModels[0], everyModel: provider === ROUTED } });
	}
	services.claude["sk-ant-made-up"] = [...KNOWN, claude(NEW_CLAUDE)];
	await save(CLAUDE, "sk-ant-made-up");
	await waitUntil(async () => !(await offers(CLAUDE)).includes("claude-fable-5-2"), "the service's new list is known");

	const roomOn = async (name: string, provider: string, model: string) => {
		const id = await world.room(name);
		await ok(`/api/persistent-agents/${id}/models`, { method: "PUT", json: { conversation: { provider, model } } });
		return id;
	};
	const garden = await roomOn("Garden", CLAUDE, NEW_CLAUDE), travel = await roomOn("Travel", ROUTED, NEW_ROUTED);

	page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	const at = page;
	await watchRoomReady(at);
	await openAppHome(at, world.baseUrl);
	const inEveryLook = async (name: string, fits: () => Promise<void>) => {
		for (const [as, width, height, colorScheme] of LOOKS) {
			await at.emulateMedia({ colorScheme });
			await at.setViewportSize({ width, height });
			await fits();
			assert.ok(await at.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${as}`);
			if (shots) { fs.mkdirSync(shots, { recursive: true }); await at.waitForTimeout(400); await at.screenshot({ path: path.join(shots, `${name}-${as}.png`) }); }
		}
		await at.emulateMedia({ colorScheme: "light" });
		await at.setViewportSize({ width: 1280, height: 900 });
	};

	// The list to tick from.
	await at.keyboard.press("ControlOrMeta+,");
	await at.getByRole("dialog").getByRole("button", { name: "AI models" }).first().click();
	await at.getByRole("button", { name: "Manage Claude API key" }).click();
	await at.getByRole("menuitem", { name: "Models", exact: true }).click();
	const form = at.locator(".configure-profile-modal");
	const rows = form.locator("label").filter({ has: at.getByRole("checkbox") }).filter({ hasText: "Claude" });
	await rows.first().waitFor();
	const words = (await rows.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
	assert.deepEqual(words.slice(-2), ["Claude Opus 9 New, price not known yet", "Claude Fable 5.2 No longer offered"]);
	assert.ok(words.length >= 5 && !words.slice(0, -2).some((text) => /New|No longer/.test(text)), words.join("; "));
	await inEveryLook("models", async () => {
		await rows.last().scrollIntoViewIfNeeded();
		assert.deepEqual(await form.locator(".model-tick-name").evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth).map((name) => name.textContent)), [], "every name stands whole");
	});
	assert.equal(words.filter((text) => text === "Claude Haiku 4.5").length, 1);
	assert.ok(!words.some((text) => text.includes("2025")), `one name from the service is one row: ${words.join("; ")}`);
	row("the list to tick from: the known first, the new one marked, the dropped one last, none twice");

	// Everything ticked: the account's row counts what its window holds, and saving there keeps the dated name a room may be set to.
	const savedClaude = async () => (await ok("/api/persistent-agent-ai-profile")).profiles.find((one: any) => one.provider.id === CLAUDE).processes.persistentRoom.models.map((one: any) => one.model) as string[];
	const haiku = rows.filter({ hasText: "Claude Haiku 4.5" }).getByRole("checkbox"), everyOne = form.locator("label").filter({ hasText: "All models" }).getByRole("checkbox");
	const saveWindow = async () => { await form.getByRole("button", { name: "Save", exact: true }).click(); await form.waitFor({ state: "detached" }); };
	const openWindow = async () => { await at.getByRole("button", { name: "Manage Claude API key" }).click(); await at.getByRole("menuitem", { name: "Models", exact: true }).click(); await rows.first().waitFor(); };
	await everyOne.uncheck();
	assert.equal(await haiku.isChecked(), false);
	await everyOne.check();
	await rows.last().getByRole("checkbox").uncheck();
	await saveWindow();
	assert.ok((await savedClaude()).includes(DATED));
	const inSettings = Number(/(\d+) models/.exec(await at.locator(".ai-profile-row").filter({ hasText: "Claude API key" }).innerText())?.[1]);
	await openWindow();
	assert.equal(await rows.count(), inSettings, "the account's row and its window count the same");
	assert.equal(await everyOne.isChecked(), true);
	await haiku.uncheck();
	await saveWindow();
	assert.ok(!(await savedClaude()).some((id) => id.startsWith("claude-haiku-4-5")), "unticking the one row takes both names out");
	await openWindow();
	await haiku.check();
	await saveWindow();
	row(`Settings and the window both say ${inSettings}, and one row stands for both names`);

	// Its first message, at each level the dial has.
	const enter = async (id: string) => {
		await at.goto(`${world.baseUrl}/#/room/${id}`);
		await at.locator(".model-pick-trigger").first().waitFor({ timeout: 30_000 });
		await roomReady(at);
	};
	const say = async (text: string) => { await at.locator("textarea").first().fill(text); await sendFromBox(at); };
	const answered = at.getByRole("main").getByText("Hello from the new one.").filter({ visible: true });
	const levels: Record<string, string[]> = {};
	for (const [room, model] of [[garden, NEW_CLAUDE], [travel, NEW_ROUTED]] as const) {
		await enter(room);
		await say("Good morning.");
		await answered.first().waitFor({ timeout: 30_000 }).catch(() => { throw new Error(`${model} didn't answer: ${services.refused.join("; ")}`); });
		await at.locator(".model-pick-trigger").first().click();
		const dial = at.getByRole("slider").first();
		await dial.waitFor();
		const said = async () => String(await dial.getAttribute("aria-valuetext"));
		await dial.press("Home");
		const found = [await said()];
		for (;;) {
			const count = await answered.count();
			await at.keyboard.press("Escape");
			await say("And at this level?");
			await waitUntil(async () => (await answered.count()) > count, `${model} answers at ${found.at(-1)}: ${services.refused.join("; ")}`);
			await at.locator(".model-pick-trigger").first().click();
			await dial.waitFor();
			await dial.press("ArrowRight");
			if (await said() === found.at(-1)) break;
			found.push(await said());
		}
		await at.keyboard.press("Escape");
		levels[model] = found;
	}
	assert.deepEqual(services.refused, []);
	assert.deepEqual(Object.values(levels).map((found) => found.length), [3, 2], JSON.stringify(levels));
	row(`a room answers on it at its first message, and at each level it takes: ${levels[NEW_CLAUDE].join(", ")}`);

	// Its limit, inside an answer: $0.50 a step at the dearest Opus's price.
	const spent = async () => (await ok("/api/usage/limit")).all.spent;
	await ok("/api/usage/limit", { method: "PUT", json: { room: null, limit: (await spent()).cost + 1.2 } });
	services.legs = Array.from({ length: 5 }, (_, step) => ({ tool: { name: "memory_recall", input: { query: `week ${step + 1}` } }, output: 20_000 }));
	await enter(garden);
	const before = services.asked.length;
	await say("Compare the last five weeks.");
	await at.getByText("This answer stopped because your monthly limit is reached.").filter({ visible: true }).first().waitFor({ timeout: 20_000 });
	assert.equal(services.asked.length - before, 3, "the step that crosses the limit is the last one asked");
	services.legs = [];
	row("an answer on it stops between two steps at the limit");

	// Usage.
	await at.goto(`${world.baseUrl}/#/dashboard`);
	const limit = at.getByRole("region", { name: "Monthly limit" });
	await limit.getByText(/^Up to \$/).first().waitFor({ timeout: 20_000 });
	const line = "This version doesn't know the price of Claude Opus 9 yet, so it's counted like the dearest Claude Opus.";
	await at.getByText(line).filter({ visible: true }).first().waitFor();
	assert.equal(await at.getByText(line).filter({ visible: true }).count(), 1, "the reason stands there once");
	const sums = [await at.getByText(/^Claude key: up to/).first().innerText(), await limit.innerText()].map((text) => /up to (\$[\d.]+)/i.exec(text)?.[1]);
	assert.ok(sums[0] && sums[0] === sums[1], `the page and the limit say one sum: ${sums.join(", ")}`);
	await inEveryLook("usage", async () => { await at.evaluate(() => scrollTo(0, 0)); });
	await inEveryLook("limit", async () => {
		await limit.scrollIntoViewIfNeeded();
		assert.deepEqual(await limit.locator(".list-row-title, .use-of").evaluateAll((words) => words.filter((one) => one.scrollWidth > one.clientWidth && getComputedStyle(one).display !== "inline").map((one) => one.textContent)), [], "every name and sum stands whole");
	});
	const log = path.join(world.home, ".exxperts", "app", "usage.jsonl");
	assert.ok(fs.readFileSync(log, "utf8").trim().split("\n").map((text) => JSON.parse(text)).filter((one) => one.model === NEW_CLAUDE).every((one) => one.cost === 0), "no guess in the log");
	row("Usage and the limit say up to how much, and why");

	// Its service drops it.
	services.claude["sk-ant-made-up"] = KNOWN;
	await ok("/api/usage/limit", { method: "PUT", json: { room: null, limit: null } });
	await save(CLAUDE, "sk-ant-made-up");
	await waitUntil(async () => !(await offers(CLAUDE)).includes(NEW_CLAUDE), "the service dropped it");
	await enter(garden);
	await at.reload();
	await at.getByRole("main").getByText(/no longer offered/).filter({ visible: true }).first().waitFor({ timeout: 20_000 }).catch(async () => { throw new Error(`the room says: ${(await at.getByRole("main").innerText()).slice(-600)}`); });
	await inEveryLook("room-gone", async () => {});
	row("a room on a model its service dropped says so and what to do");

	// OpenRouter's hundreds: every name this version knows there, and rows as its own list has them.
	const sample = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../../../runtime/packages/ai/test/data/openrouter-models.json"), "utf8")) as Array<{ id: string }>;
	const lastDay = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
	services.routed["sk-or-made-up"] = [...getModels("openrouter").filter(({ id }) => !sample.some((one) => one.id === id)).map(({ id, name }) => routed(id, { name })), ...sample.map((one) => ({ ...one, expiration_date: one.id === "z-ai/glm-5.2" ? lastDay : null }))];
	await save(ROUTED, "sk-or-made-up");
	await waitUntil(async () => (await offers(ROUTED)).includes("prime-intellect/intellect-4"), "the long list is known");
	await ok("/api/persistent-agent-ai-profiles/custom", { method: "PUT", json: { providerId: ROUTED, label: "OpenRouter", roomModels: ["z-ai/glm-5.2"], learnModel: "z-ai/glm-5.2", everyModel: false } });
	await openAppHome(at, world.baseUrl);
	await at.keyboard.press("ControlOrMeta+,");
	await at.getByRole("dialog").getByRole("button", { name: "AI models" }).first().click();
	await at.getByRole("button", { name: "Manage OpenRouter" }).click();
	await at.getByRole("menuitem", { name: "Models", exact: true }).click();
	const names = form.locator(".model-tick-name"), search = form.getByRole("searchbox", { name: "Search models" });
	await names.nth(100).waitFor({ state: "attached" });
	const first = (await form.locator(".model-tick-words").nth(1).innerText()).replace(/\s+/g, " ");
	assert.match(first, /GLM.5\.2.*Until /i, "the one chosen stands first, with its last day");
	const found = async (words: string) => { await search.fill(words); await at.waitForTimeout(100); return names.allInnerTexts(); };
	assert.ok((await found("gpt 6.2")).some((name) => name.endsWith("GPT-6.2 Sol")), "a name is found without its hyphen");
	assert.ok((await found("new")).some((name) => name.endsWith("INTELLECT-4")), "the new ones are found by that word");
	for (const words of ["batch", "ripple 65b"]) assert.deepEqual(await found(words), [], `${words}: none that can't answer in a room`);
	await search.fill("");
	await inEveryLook("long-list", async () => { assert.ok(await search.isVisible()); });
	row("in a list of hundreds the chosen stand first, the search finds a name as people write it, and none is there that can't answer");
	console.log("service models page smoke: passed");
} catch (error) {
	if (page && shots) await page.screenshot({ path: path.join(shots, "failed.png") }).catch(() => undefined);
	console.error(world.output.join("").split("\n").filter((line) => line && !line.includes('"level":30')).slice(-12).join("\n"));
	throw error;
} finally {
	await browser.close();
	await world.close();
	await services.close();
}
