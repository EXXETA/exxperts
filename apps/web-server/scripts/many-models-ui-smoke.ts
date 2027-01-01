// Many AIs connected at once. The menu under the chat opens on how hard the AI
// thinks, with the model and its account in one row under it. That row opens
// the models: every account, the one in use open, its newest models first and
// the older ones behind a row of their own, with no account's name repeated in
// them, and a search that finds by name and account, says so when it finds
// nothing, and picks nothing by itself. A switch from one way to another says
// the way too. Settings have the same list for new rooms. GPT-6.2 Sol on a ChatGPT plan
// starts at Low, and stays where a person sets it.
//
// MANY_MODELS_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { waysToSay } from "../../web-ui/src/model-way.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { modelButtonShown, openAppHome, openSettingsFromSidebar } from "./smoke-open-app.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, waitEvery, watchRoomReady } from "./smoke-wait.js";

const row = (text: string) => console.log(`✓ ${text}`);
const group = (id: string, label: string, models: Array<[string, string]>) => ({ provider: { id, label }, rows: models.map(([model, name]) => ({ option: { provider: id, model }, name })) });
assert.deepEqual([...waysToSay([
	group("openai-codex", "ChatGPT Plus/Pro", [["gpt-6.2-sol", "GPT-6.2 Sol"], ["gpt-6.2-luna", "GPT-6.2 Luna"]]),
	group("gateway-acme", "Acme gateway", [["openai/gpt-6.2-sol", "Our big one"], ["eu.sonnet", "Sonnet EU"], ["us.sonnet", "Sonnet US"]]),
	group("anthropic", "Claude", [["claude-opus-5-5", "Claude Opus 5.5"]]),
])], [["openai-codex/gpt-6.2-sol", "ChatGPT plan"], ["gateway-acme/openai/gpt-6.2-sol", "Acme gateway"]]);
row("only a model that is there by two ways says its way, also under a name its gateway's owner gave it");

if (!fs.existsSync(chromium.executablePath())) {
	console.log("many models smoke: its page rows are skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-many-models-")));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const edit = (file: string, change: (value: any) => void) => {
	const value = JSON.parse(fs.readFileSync(file, "utf8"));
	change(value);
	fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
};
const COMPANY = "Company gateway";
const theirs: Array<[string, string]> = [["gpt-6.2-sol", "gpt-6.2-sol"], ["claude-sonnet-5-5", "claude-sonnet-5-5"], ["claude-opus-5-5", "claude-opus-5-5"], ["deepseek-v4.1-flash", "deepseek-v4.1-flash"], ...Array.from({ length: 24 }, (_, i): [string, string] => [`mistral-${i + 1}`, `mistral-${i + 1}`])];
edit(path.join(agentDir, "models.json"), (value) => {
	Object.assign(value.providers["openai-compatible"], { name: COMPANY, models: theirs.map(([id, name]) => ({ id, name, reasoning: true, contextWindow: 200000, maxTokens: 4096 })) });
});
edit(path.join(appDir, "openai-compatible-ai-profile.json"), (value) => Object.assign(value, { label: COMPANY, roomModels: theirs.map(([modelId, label]) => ({ modelId, label })), maintenanceModel: "gpt-6.2-sol" }));
const auth = path.join(agentDir, "auth.json");
edit(auth, (value) => Object.assign(value, {
	"openai-codex": { type: "oauth", access: "synthetic", refresh: "synthetic", expires: Date.now() + 9e9, accountId: "synthetic" },
	openai: { type: "api_key", key: "synthetic-smoke-openai" },
	"anthropic-api-key": { type: "api_key", key: "synthetic-smoke-claude" },
	openrouter: { type: "api_key", key: "synthetic-smoke-openrouter" },
}));

Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const { writeCustomAiProfile } = await import("../src/custom-ai-profiles.js");
const { AuthStorage, ModelRegistry } = await import("@exxeta/exxperts-runtime");
const { readPersistentRoomEffortChoice } = await import("../src/persistent-room-effort-settings.js");
const known = ModelRegistry.create(AuthStorage.create()).getAll() as Array<{ provider: string; id: string }>;
for (const [providerId, label, most, learnModel] of [["openai", "OpenAI", 12, "gpt-6.2-sol"], ["anthropic-api-key", "Claude API key", 12, "claude-sonnet-5-5"], ["openrouter", "OpenRouter", 60, "openai/gpt-6.2-sol"]] as const) {
	const ids = known.filter((model) => model.provider === providerId).map(({ id }) => id);
	assert.ok(ids.includes(learnModel), `${label} knows ${learnModel}`);
	writeCustomAiProfile({ providerId, label, roomModels: [learnModel, ...ids].slice(0, most), learnModel });
}

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));
const browser = await chromium.launch();
const shots = process.env.MANY_MODELS_SHOTS;
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
	const api = async (pathname: string, method = "GET", body?: unknown) => (await authedFetch(`${baseUrl}${pathname}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) })).json() as Promise<any>;
	for (const displayName of ["Lisbon trip", "Garden"]) await api("/api/persistent-agents", "POST", { displayName, userName: "Robin" });
	const offered = (await api("/api/persistent-agent-room/model-status")).providers as Array<{ ready: boolean; conversation: unknown[] }>;
	const all = offered.filter(({ ready }) => ready).reduce((sum, { conversation }) => sum + conversation.length, 0);
	assert.ok(all > 100, `the list is long, got ${all}`);
	await api("/api/persistent-agents/lisbon-trip/models", "PUT", { conversation: { provider: "openai-codex", model: "gpt-6.2-sol" } });
	const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 });
	const shot = async (page: Page, name: string) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.waitForTimeout(250); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
	const enter = async (page: Page, id: string) => {
		await watchRoomReady(page);
		await openAppHome(page, baseUrl);
		await page.goto(`${baseUrl}/#/room/${id}`);
		await modelButtonShown(page);
		await roomReady(page);
	};
	const openModels = async (page: Page) => {
		await (await modelButtonShown(page)).click();
		await page.locator(".model-pick-effort-model").click();
		await page.locator(".model-list-fold").first().waitFor();
	};
	const said = async (page: Page) => (await page.locator(".model-pick-trigger").first().getAttribute("aria-label")) ?? "";
	const rows = (page: Page) => page.locator(".model-pick-panel .model-pick-row");
	const texts = async (page: Page) => (await rows(page).allInnerTexts()).map((text) => text.replace(/\s+/g, " "));

	const page = await context.newPage();
	await enter(page, "lisbon-trip");
	await waitUntil(async () => /ChatGPT plan/.test(await said(page)), "the button's name says which way the AI goes");
	assert.match(await said(page), /GPT-6\.2 Sol \(ChatGPT plan\)/);
	assert.equal((await page.locator(".model-pick-trigger").first().innerText()).replace(/\s+/g, " "), "GPT-6.2 Sol Low", "on the button stand the model and how hard it thinks, no more");
	await shot(page, "1-button");
	const effort = (at: Page) => at.locator(".model-pick-trigger-level").first().innerText();
	assert.equal(await effort(page), "Low", "GPT-6.2 Sol on the plan starts at Low where nobody chose a level");
	row("the button under the chat says the model and how hard it thinks, and to a pointer or a screen reader also the way");

	await page.locator(".model-pick-trigger").first().click();
	const dial = page.locator(".model-pick-panel").getByRole("slider");
	await dial.waitFor();
	assert.equal(await rows(page).count(), 0, "no list of models stands beside the dial");
	const nameRow = page.locator(".model-pick-effort-model");
	assert.equal((await nameRow.innerText()).replace(/\s+/g, " "), "GPT-6.2 Sol ChatGPT plan", "one row under it says the model and its account");
	await shot(page, "1-dial");
	await nameRow.focus();
	await page.keyboard.press("Enter");
	await page.locator(".model-list-fold").first().waitFor();
	assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Search models", "a long list opens on its search");
	await page.keyboard.press("Escape");
	await dial.waitFor();
	assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("model-pick-effort-model")), true, "Escape steps back to the dial, on the model's row");
	await page.keyboard.press("Escape");
	assert.equal(await page.locator(".model-pick-panel").count(), 0, "and then closes");
	assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("model-pick-trigger")), true);
	row("the menu opens on how hard the AI thinks, its models only once the row with its name is pressed, and the keyboard reaches both");

	await openModels(page);
	const folds = page.locator(".model-list-fold");
	assert.equal(await folds.count(), 5, "each account has its row");
	const openOnes = async () => (await folds.evaluateAll((all) => all.filter((each) => each.getAttribute("aria-expanded") === "true").map((each) => each.textContent)));
	assert.deepEqual(await openOnes(), ["ChatGPT plan"], "the account in use stands open");
	assert.match((await texts(page))[0]!, /^GPT-6\.2 Sol/, "its newest model first");
	assert.equal(await rows(page).filter({ hasText: "GPT-6.2 Sol" }).first().getAttribute("aria-selected"), "true");
	await shot(page, "2-list");
	const older = page.locator(".model-list-older");
	const newest = await rows(page).count();
	await older.first().focus();
	await page.keyboard.press("Enter");
	await waitUntil(async () => (await rows(page).count()) > newest, "Older models brings them");
	await waitUntil(() => page.evaluate(() => document.activeElement?.getAttribute("role") === "option"), "and the keys go on at the first of them");
	await page.keyboard.press("s");
	assert.equal(await page.getByRole("searchbox", { name: "Search models" }).inputValue(), "s", "a letter begins the search");
	await page.keyboard.press("Escape");
	await folds.filter({ hasText: "ChatGPT plan" }).click();
	assert.deepEqual(await texts(page), [], "a press folds an account away");
	await folds.filter({ hasText: "Company gateway" }).click();
	const ofGateway = await rows(page).count();
	if (await older.count()) await older.first().click();
	await waitUntil(async () => (await rows(page).count()) === 28, "the gateway's 28 models, with the older ones");
	assert.ok(ofGateway < 28, "the older ones waited behind their row");
	assert.ok((await texts(page)).every((text) => !/gateway|ChatGPT|API key/.test(text)), "inside an account no row repeats the account");
	assert.equal(new Set(await texts(page)).size, 28, "and no name stands there twice");
	await shot(page, "3-company-open");
	row("all models stand by account, the one in use open, the older ones behind a row, and no row in an account repeats its name");

	const search = page.getByRole("searchbox", { name: "Search models" });
	await search.fill("sol 6.2");
	const withSol = await page.locator(".model-pick-panel [role=group]").evaluateAll((groups) => groups.filter((group) => [...group.querySelectorAll(".model-pick-row-name")].some((name) => /GPT-6\.2 Sol$/.test(name.textContent!))).map((group) => group.getAttribute("aria-label")));
	assert.deepEqual(withSol.sort(), ["ChatGPT plan", "Company gateway", "OpenAI API key", "OpenRouter"], "the search shows the model under every account that has it");
	assert.deepEqual(await page.locator(".model-pick-row-name").evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth).map((name) => name.textContent)), [], "and no name is cut short by what stands beside it");
	await shot(page, "4-search");
	await search.press("Enter");
	assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("role")), "option", "Enter goes to the finds and picks nothing");
	assert.match(await said(page), /ChatGPT plan/);
	await page.keyboard.press("ArrowUp");
	await search.fill("sonnet 5.5");
	assert.ok((await texts(page)).every((text) => /Sonnet 5\.5/.test(text)), "5.5 finds no 4.5");
	await search.fill("claudeapikey");
	assert.ok((await texts(page)).length > 3 && (await texts(page)).every((text) => /Claude/.test(text)), "it finds by the way too");
	await search.fill("no such thing");
	await page.getByText("No model called “no such thing” here.").waitFor();
	await shot(page, "5-nothing");
	await page.keyboard.press("Escape");
	assert.equal(await search.inputValue(), "", "Escape empties the search first");
	assert.equal(await page.locator(".model-pick-panel").count(), 1);
	row("the search finds by name, company and way, picks nothing by itself, and says when nothing is there");

	await search.fill("6.2 sol gateway");
	await rows(page).first().click();
	await waitUntil(async () => /Company gateway/.test(await said(page)), "the button says the new way");
	await page.locator(".messages").getByText("Continued on GPT-6.2 Sol (Company gateway)", { exact: true }).waitFor({ timeout: 20_000 }).catch(async (error) => { if (await page.locator(".messages").getByText(/Continued on/).count()) throw error; });
	await waitUntil(async () => (await effort(page)) === "Medium", "the same model by the gateway starts at Medium");
	await waitUntil(async () => (await nameRow.innerText()).includes("Company gateway"), "a pick goes back to the dial, now that model's");
	await page.keyboard.press("Escape");
	await enter(page, "garden");
	row("a pick goes the way its row said");

	await openModels(page);
	if (!(await openOnes()).includes("ChatGPT plan")) await folds.filter({ hasText: "ChatGPT plan" }).click();
	await page.getByRole("group", { name: "ChatGPT plan" }).getByRole("option", { name: /GPT-6\.2 Sol/ }).click();
	await waitUntil(async () => (await effort(page)) === "Low" && /ChatGPT plan/.test(await said(page)), "back on the plan it is Low");
	await page.getByRole("slider").press("ArrowRight");
	await waitUntil(async () => (await effort(page)) === "Medium", "a person can set Medium");
	await waitUntil(async () => readPersistentRoomEffortChoice("garden") === "medium", "the level is saved");
	await page.keyboard.press("Escape");
	await enter(page, "garden");
	assert.equal(await effort(page), "Medium", "and it stays");
	row("GPT-6.2 Sol on the plan starts at Low, by the gateway at Medium, and a level a person sets stays");

	// Settings: the list for new rooms.
	await api("/api/ai/defaults", "PUT", { conversation: { provider: "openai-codex", model: "gpt-6.2-sol" } });
	await openSettingsFromSidebar(page);
	await page.locator(".settings-dialog-nav button").filter({ hasText: "AI models" }).first().click();
	const pickButton = page.locator(".room-model-pick").first();
	await waitUntil(async () => /GPT-6\.2 Sol[\s\S]*ChatGPT plan/.test(await pickButton.innerText()), "the row for new rooms says the way");
	await pickButton.click();
	const menu = page.locator(".room-model-menu");
	assert.equal(await menu.locator(".model-list-fold").count(), 5);
	await waitUntil(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Search models"), "Settings' long list opens on its search too");
	await shot(page, "7-settings-list");
	await menu.locator(".model-list-fold").nth(1).click();
	await shot(page, "7-settings-company");
	await menu.getByRole("searchbox").fill("opus 5.5 gateway");
	assert.equal(await menu.getByRole("option").count(), 1);
	await shot(page, "7-settings-search");
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await page.locator(".settings-dialog").waitFor({ state: "detached" });
	row("Settings' list is the same");

	await page.emulateMedia({ colorScheme: "dark" });
	await openModels(page);
	await shot(page, "7-dark");
	const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 3 : 1, hasTouch: true, isMobile: true })).newPage();
	await enter(phone, "lisbon-trip");
	await waitUntil(async () => /Company gateway/.test(await said(phone)), "the phone's button names the way");
	await shot(phone, "8-phone-button");
	await openModels(phone);
	assert.equal(await phone.evaluate(() => document.activeElement?.tagName), "BUTTON", "on a phone the search waits for a tap, so no keyboard covers the list");
	const sheet = await phone.locator(".model-pick-sheet").boundingBox();
	assert.ok(sheet && sheet.y > 80 && sheet.y + sheet.height <= 845 && sheet.width === 390);
	await shot(phone, "9-phone-list");
	await phone.getByRole("searchbox").fill("sonnet 5.5");
	assert.equal(await phone.locator(".model-pick-sheet .model-pick-row").filter({ hasText: "4.5" }).count(), 0);
	await shot(phone, "10-phone-search");
	row("on a phone the button and the sheet say it too, without the keyboard over the list");
	console.log("many models smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	gateway.server.close();
}
process.exit(0);
