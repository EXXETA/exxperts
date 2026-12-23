// The Claude API key in AI setup, in the browser, against a real spawned server
// and one synthetic Anthropic endpoint (nothing leaves the machine, no real
// key exists), with a Claude sign-in already stored:
//
// - a refused key's line shows, in Add provider and in Replace API key;
// - in Add a provider, the whole line lands inside the dialog's visible area
//   with no scrolling by the person, wherever the row sits: the filter on, the
//   last provider, a short window, phone width, the keyboard open, and a pane
//   scrolled away during the save; a line already in view moves nothing;
// - the form stays in view with it, and the card's rounded end stays clear of
//   the dialog's bottom edge, on the last provider and on one in the middle,
//   where a second press on Save key's old place opens no other row;
// - the Models window shows dated model ids by their names, and the date only
//   where two models would read the same;
// - after the Models window adds a model, the Default models Memory list shows
//   it at once, without a reload;
// - the key's models carry the same Recommended tag as the sign-in's, and
//   the Models window has no Memory model of its own to promise a tag;
// - a chat turn refused because the key is outside a workspace says so, with
//   Replace key, and the message shows once below, not sent, never back in
//   the box;
// - the Usage page says what the key's answers cost.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Locator, type Page } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";
import { clickSidebarGear, openAllRooms } from "./smoke-open-app.js";
import { SETTINGS_LOOK_KEY, SETTINGS_LOOK_OLD } from "../../web-ui/src/settings-look.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function pass(label: string): void {
	console.log(`  ok  ${label}`);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("claude key setup ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-claude-key-ui-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const KEY_PROVIDER = "anthropic-api-key";
const SIGN_IN = { type: "oauth", access: "sk-ant-oat01-synthetic-sign-in", refresh: "synthetic-refresh", expires: Date.now() + 365 * 24 * 3600 * 1000 };
const REFUSED_LINE = /did not accept this key/;

const HIDDEN_CHARACTER = { key: "synthetic\tkey", line: /hidden character/ };
const SIGN_IN_TOKEN = { key: "sk-ant-oat01-synthetic", line: /sign-in token/ };
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const SHORT_WINDOW = { viewport: { width: 1440, height: 560 } };
// At 900 high the settings window's 800 px hold a filtered list whole, so its field can't sit on the pane's bottom
// edge; at 680 the list runs past the pane, as a longer list does at 900.
const FILTERED_DESKTOP = { viewport: { width: 1440, height: 680 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const CLAUDE_KEY_ROW = /^Claude API key$/;
// "end" is where focus leaves the field of a row low in the list: on the pane's
// bottom edge, the line's place just past it. No row means the list's last one.
const REFUSAL_CASES = [
	{ name: "the filter on, hidden character", device: FILTERED_DESKTOP, filter: "claude", row: CLAUDE_KEY_ROW, refusal: HIDDEN_CHARACTER, field: "end" },
	{ name: "the filter on, sign-in token", device: FILTERED_DESKTOP, filter: "claude", row: CLAUDE_KEY_ROW, refusal: SIGN_IN_TOKEN, field: "end" },
	{ name: "the last provider", device: DESKTOP, refusal: HIDDEN_CHARACTER, field: "end" },
	{ name: "a short window", device: SHORT_WINDOW, filter: "claude", row: CLAUDE_KEY_ROW, refusal: SIGN_IN_TOKEN, field: "end" },
	{ name: "phone width, the last provider", device: PHONE, refusal: HIDDEN_CHARACTER, field: "end" },
	{ name: "phone width, sign-in token", device: PHONE, filter: "claude", row: CLAUDE_KEY_ROW, refusal: SIGN_IN_TOKEN, field: "end" },
	{ name: "phone width, the keyboard open on the last provider", device: PHONE, refusal: HIDDEN_CHARACTER, field: "end", keyboard: 320 },
	{ name: "the pane scrolled away during the save", device: DESKTOP, row: CLAUDE_KEY_ROW, refusal: SIGN_IN_TOKEN, field: "center", scrolledAway: true },
	{ name: "a provider in the middle of the list", device: DESKTOP, middle: true, refusal: HIDDEN_CHARACTER, field: "end" },
	{ name: "phone width, a provider in the middle of the list", device: PHONE, middle: true, refusal: HIDDEN_CHARACTER, field: "end" },
] as const satisfies ReadonlyArray<{ name: string; device: object; filter?: string; row?: RegExp; middle?: true; refusal: { key: string; line: RegExp }; field: ScrollLogicalPosition; keyboard?: number; scrolledAway?: boolean }>;
// How far from the dialog's bottom edge the card's end must sit, above it or below it, to read as an end and not as a cut.
const CARD_END_CLEAR = 16;
const REFUSED_LINE_BOX = ".add-provider-key-error";

// The key check at save (GET /v1/models): refused or accepted.
let keyRefused = true;
const endpoint = http.createServer((req, res) => {
	req.resume();
	req.on("end", () => {
		if (req.method === "GET" && req.url?.startsWith("/v1/models")) {
			if (keyRefused) { res.writeHead(401, { "content-type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } })); return; }
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ data: [{ type: "model", id: "claude-opus-5-5" }], has_more: false }));
			return;
		}
		// Every turn meets the 400 Anthropic gives a key made outside a workspace.
		res.writeHead(400, { "content-type": "application/json" });
		res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use. Add the header, or use an API key that is scoped to a workspace." } }));
	});
});

/**
 * The Default models picker's groups, each with its options and which one is tagged.
 * `shown` is an option a save has just added, read for once it is there: the list follows the status read after the save, which lands after the window closes.
 */
async function chatDefaults(page: Page, shown?: { group: string; option: string }): Promise<Record<string, { names: string[]; recommended: string[] }>> {
	const rows = page.locator(".settings-overlay .ai-defaults-group .room-model-row");
	assert(await rows.count() === 1 && !/memory model/i.test(await page.locator(".settings-overlay").innerText()), "the desktop has one default model, and AI models names no Memory model");
	const pick = rows.first().locator(".room-model-pick");
	await pick.click();
	await page.locator(".room-model-menu-group").first().waitFor({ timeout: 10000 });
	if (shown) await page.locator(`.room-model-menu-group[aria-label="${shown.group}"] .room-model-option-name`).filter({ hasText: shown.option }).first().waitFor({ timeout: 10000 });
	const groups = await page.locator(".room-model-menu-group[aria-label]").evaluateAll((nodes) => Object.fromEntries(nodes.map((node) => [
		node.getAttribute("aria-label") ?? "",
		{
			names: [...node.querySelectorAll(".room-model-option-name")].map((name) => name.textContent ?? ""),
			recommended: [...node.querySelectorAll(".room-model-option")].filter((option) => option.querySelector(".room-model-option-tag")).map((option) => option.querySelector(".room-model-option-name")?.textContent ?? ""),
		},
	])));
	await page.keyboard.press("Escape");
	return groups;
}

// Real key providers beside the offered ones, so the list is long enough to scroll and to show its filter.
const MORE_PROVIDERS = ["cerebras", "deepseek", "fireworks", "groq", "huggingface", "minimax", "moonshotai", "opencode", "together", "vercel-ai-gateway", "xai", "xiaomi", "zai"];

/** Settings, AI models, from a page just opened. */
async function openAiModels(page: Page): Promise<void> {
	await page.route("**/api/auth/providers", async (route) => {
		const response = await route.fetch();
		const body = await response.json();
		await route.fulfill({ response, json: { providers: [...body.providers, ...MORE_PROVIDERS.map((id) => ({ id, name: id, authTypes: ["api_key"], configured: false, profileId: null }))] } });
	});
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await page.waitForLoadState("networkidle");
	const dismiss = page.locator(".whats-new-close");
	if (await dismiss.count()) await dismiss.click();
	await clickSidebarGear(page);
	await page.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
	await page.waitForSelector(".settings-overlay", { timeout: 10000 });
	await page.locator(".settings-dialog-nav button").filter({ hasText: "AI models" }).first().click();
}

/** Settings, AI models, Add provider, from a page just opened. */
async function openAddProvider(page: Page): Promise<void> {
	await openAiModels(page);
	await page.getByRole("button", { name: "Add provider" }).click();
}

/** The Models window's names: dated ids read as names, the date only where two would read the same. */
async function checkModelNames(modal: Locator, look: string): Promise<void> {
	await modal.locator(".model-tick-name").first().waitFor({ timeout: 10000 });
	const names = await modal.locator(".model-tick-name").allInnerTexts();
	assert(names.every((name) => !/\d\.\d{8}/.test(name)), `${look}: no model name carries a raw date, got ${JSON.stringify(names)}`);
	assert(names.includes("Claude Haiku 4.5") && names.includes("Claude Haiku 4.5 (1 Oct 2025)"), `${look}: a dated model shows its date only beside a look-alike, got ${JSON.stringify(names)}`);
	assert(new Set(names).size === names.length, `${look}: no two models in the list read the same, got ${JSON.stringify(names)}`);
}

/** The key's models in Default models carry the sign-in's Recommended tag. */
function checkRecommended(groups: Record<string, { names: string[]; recommended: string[] }>, look: string): void {
	assert(groups["Claude API key"] && groups.Claude, `${look}: the list has the sign-in and the key, got ${JSON.stringify(groups)}`);
	assert(groups.Claude.recommended.length === 1 && JSON.stringify(groups["Claude API key"].recommended) === JSON.stringify(groups.Claude.recommended), `${look}: the key tags the sign-in's recommended model, got ${JSON.stringify(groups)}`);
}

/** How many pixels of an element lie outside the dialog's visible area, a keyboard's height included; 0 is all of it in view. */
function outOfView(page: Page, selector: string, keyboard: number): Promise<number> {
	return page.locator(selector).evaluate((element, covered) => {
		const pane = element.closest(".settings-dialog-pane")!.getBoundingClientRect();
		const dialog = element.closest(".settings-dialog")!.getBoundingClientRect();
		const box = element.getBoundingClientRect();
		const top = Math.max(pane.top, dialog.top, 0);
		const bottom = Math.min(pane.bottom, dialog.bottom, window.innerHeight) - covered;
		return Math.max(0, top - box.top, box.bottom - bottom);
	}, keyboard);
}

/** How far the refused row's card ends above the dialog's visible bottom edge, a keyboard's height included; below the edge is negative. */
function cardEndAboveEdge(page: Page, keyboard: number): Promise<number> {
	return page.locator(".add-provider-key-error").evaluate((line, covered) => {
		const pane = line.closest(".settings-dialog-pane")!.getBoundingClientRect();
		return Math.min(pane.bottom, window.innerHeight) - covered - line.closest(".settings-rows")!.getBoundingClientRect().bottom;
	}, keyboard);
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
	const endpointUrl = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { anthropic: { baseUrl: endpointUrl }, [KEY_PROVIDER]: { baseUrl: endpointUrl } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ anthropic: SIGN_IN }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "anthropic" }, null, 2), { mode: 0o600 });
	// Three turns on the key: one wrote the cache, one read it, one did both.
	const turn = (ts: number, input: number, cacheRead: number, cacheWrite: number, output: number, cost: number) => ({ ts, agent: "wallet-room", persona: "wallet-room", model: "claude-opus-5-5", provider: KEY_PROVIDER, authType: "api_key", kind: "chat", input, output, cacheRead, cacheWrite, cost });
	const now = Date.now();
	fs.writeFileSync(path.join(appDir, "usage.jsonl"), [turn(now - 3000, 4, 0, 9409, 44, 0.05), turn(now - 2000, 5, 9455, 0, 50, 0.001), turn(now - 1000, 5, 9000, 455, 6, 0.004)].map((row) => JSON.stringify(row)).join("\n") + "\n", { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const keyRoom = agents.createPersistentAgentFromScaffoldInput({ displayName: "Key Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;

	server = spawn("npx", ["tsx", "src/index.ts"], {
		shell: process.platform === "win32",
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: webServerDir,
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	const browser = await chromium.launch();
	try {
		// Add provider: a refused line lands in view, wherever the row sits.
		for (const refused of REFUSAL_CASES) {
			const ctx = await browser.newContext(refused.device);
			const page = await ctx.newPage();
			await openAddProvider(page);
			if ("filter" in refused) await page.getByRole("textbox", { name: "Filter providers" }).fill(refused.filter);
			const rows = page.locator(".add-provider-row-group").filter({ has: page.getByRole("button", { name: "Add key" }) });
			// The list fills after the panel opens, so its rows are counted once they show.
			await rows.last().waitFor({ timeout: 10000 });
			const middle = Math.floor(await rows.count() / 2);
			if ("middle" in refused) assert(middle > 0 && middle < await rows.count() - 1, `${refused.name}: row ${middle} of ${await rows.count()} is not in the middle`);
			const row = "row" in refused ? rows.filter({ has: page.locator(".settings-row-label", { hasText: refused.row }) }) : "middle" in refused ? rows.nth(middle) : rows.last();
			await row.getByRole("button", { name: "Add key" }).click();
			const form = page.locator(".add-provider-row-key-form");
			const field = form.locator("input");
			await field.fill(refused.refusal.key);
			await field.evaluate((input, block) => input.scrollIntoView({ block }), refused.field);
			const pane = page.locator(".settings-dialog-pane");
			if (refused.field === "end") {
				const gap = await field.evaluate((input) => input.closest(".settings-dialog-pane")!.getBoundingClientRect().bottom - input.getBoundingClientRect().bottom);
				assert(Math.abs(gap) <= 2, `${refused.name}: the field starts on the pane's bottom edge, ${gap}px off it`);
			}
			const keyboard = "keyboard" in refused ? refused.keyboard : 0;
			if (keyboard) await page.evaluate((height) => document.documentElement.style.setProperty("--phone-keyboard-lift", `${height}px`), keyboard);
			if ("scrolledAway" in refused) {
				await page.route("**/api/auth/api-key", async (route) => {
					await pane.evaluate((scroller) => { scroller.scrollTop = scroller.scrollHeight; });
					await route.continue();
				});
			}
			const save = form.getByRole("button", { name: "Save key" });
			await save.scrollIntoViewIfNeeded();
			const saveAt = (await save.boundingBox())!;
			await save.click();
			await page.locator(".add-provider-key-error").waitFor({ timeout: 10000 });
			assert(refused.refusal.line.test(await page.locator(".add-provider-key-error").innerText()), `${refused.name}: the refusal's own line shows`);
			await waitUntil(async () => await outOfView(page, REFUSED_LINE_BOX, keyboard) === 0, "the refused line is in view", 3000).catch(async () => {
				throw new Error(`${refused.name}: ${await outOfView(page, REFUSED_LINE_BOX, keyboard)}px of the refused line is out of view`);
			});
			// A pane scrolled away on purpose comes back only as far as the line.
			if (!("scrolledAway" in refused)) {
				const formOut = await outOfView(page, ".add-provider-row-key-form", keyboard);
				assert(formOut === 0, `${refused.name}: ${formOut}px of the key form is out of view`);
				const cardEnd = await cardEndAboveEdge(page, keyboard);
				assert(Math.abs(cardEnd) >= CARD_END_CLEAR, `${refused.name}: the card ends ${cardEnd}px above the dialog's bottom edge`);
			}
			// A quick second press lands where Save key was: the scroll must not have slid the next row's button there.
			if ("middle" in refused) {
				const pressAt = { x: saveAt.x + saveAt.width / 2, y: saveAt.y + saveAt.height / 2 };
				assert(await pane.evaluate((scroller, point) => { const box = scroller.getBoundingClientRect(); return point.y > box.top && point.y < box.bottom; }, pressAt), `${refused.name}: Save key's old place is inside the pane`);
				await page.mouse.click(pressAt.x, pressAt.y);
				assert(await page.locator(".add-provider-key-error").count() === 1, `${refused.name}: a second press where Save key was leaves the form and its sentence`);
			}
			pass(`a refused key's whole line is in view: ${refused.name}`);
			await ctx.close();
		}

		// The allowed neighbour: a line that lands in view moves nothing.
		{
			const ctx = await browser.newContext(DESKTOP);
			const page = await ctx.newPage();
			await openAddProvider(page);
			const row = page.locator(".add-provider-row-group").filter({ has: page.locator(".settings-row-label", { hasText: CLAUDE_KEY_ROW }) });
			await row.getByRole("button", { name: "Add key" }).click();
			const form = page.locator(".add-provider-row-key-form");
			await form.locator("input").fill(SIGN_IN_TOKEN.key);
			await form.locator("input").evaluate((input) => input.scrollIntoView({ block: "center" }));
			const pane = page.locator(".settings-dialog-pane");
			const before = await pane.evaluate((scroller) => scroller.scrollTop);
			await form.getByRole("button", { name: "Save key" }).click();
			await page.locator(".add-provider-key-error").waitFor({ timeout: 10000 });
			assert(await outOfView(page, REFUSED_LINE_BOX, 0) === 0, "a line landing mid-pane is in view");
			const after = await pane.evaluate((scroller) => scroller.scrollTop);
			assert(after === before, `a line already in view leaves the pane where it was, moved from ${before} to ${after}`);
			pass("a refused line already in view moves nothing");
			await ctx.close();
		}

		// This part runs in the old look; its Models window and Default models checks run in the new look after it.
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		await ctx.addInitScript(([key, old]) => localStorage.setItem(key, old), [SETTINGS_LOOK_KEY, SETTINGS_LOOK_OLD]);
		const page = await ctx.newPage();
		await openAddProvider(page);

		// Add provider: a refused key's line shows.
		const keyRow = page.locator(".add-provider-row-group").filter({ has: page.locator(".settings-row-label", { hasText: /^Claude API key$/ }) });
		await keyRow.getByRole("button", { name: "Add key" }).click();
		const addForm = keyRow.locator(".add-provider-row-key-form");
		await addForm.locator("input").fill("synthetic-refused-key");
		await addForm.getByRole("button", { name: "Save key" }).click();
		await waitUntil(async () => REFUSED_LINE.test(await page.locator(".add-provider-block").innerText()), "the refused line shows");
		pass("Add provider shows a refused key's line");

		// The Models window: dated ids read as names, the date only where two would read the same.
		keyRefused = false;
		await addForm.locator("input").fill("synthetic-key");
		await addForm.getByRole("button", { name: "Save key" }).click();
		const modal = page.locator(".configure-profile-modal");
		await checkModelNames(modal, "the old look");
		pass("the Models window names dated models plainly, and dates only look-alikes");
		// On this computer the window holds the room models alone: no Memory model, so nothing to call Recommended there.
		assert(await modal.getByText(/Memory model/i).count() === 0 && await modal.getByRole("combobox").count() === 0 && !/Recommended/.test(await modal.innerText()), "the desktop's Models window offers no Memory model and calls nothing Recommended");
		pass("the Models window on the desktop offers no Memory model and promises no Recommended tag");
		await modal.getByRole("button", { name: "Save", exact: true }).click();
		await modal.waitFor({ state: "detached", timeout: 10000 });

		// The key's models carry the sign-in's Recommended tag.
		let groups = await chatDefaults(page, { group: "Claude API key", option: "Claude" });
		checkRecommended(groups, "the old look");
		assert(groups["Claude API key"].names.join() === "Claude Opus 5.6", `a key saved with nothing changed in its Models window offers Opus 5.6 alone, got ${JSON.stringify(groups["Claude API key"])}`);
		pass(`the key's list tags ${groups.Claude.recommended[0]}, as the sign-in does`);

		// A second Models window that adds a model shows at once.
		assert(!groups["Claude API key"].names.includes("Claude Haiku 5.5"), `before: the key offers no Haiku 5.5, got ${JSON.stringify(groups["Claude API key"])}`);
		await page.getByRole("button", { name: "Manage Claude API key" }).click();
		await page.getByRole("menuitem", { name: "Models", exact: true }).click();
		await modal.locator(".model-tick-name").first().waitFor({ timeout: 10000 });
		await modal.locator(".model-tick-row label").filter({ has: page.locator(".model-tick-name", { hasText: /^Claude Haiku 5\.5$/ }) }).click();
		await modal.getByRole("button", { name: "Save", exact: true }).click();
		await modal.waitFor({ state: "detached", timeout: 10000 });
		groups = await chatDefaults(page, { group: "Claude API key", option: "Claude Haiku 5.5" });
		assert(groups["Claude API key"].names.includes("Claude Haiku 5.5"), `after the Models window, the Default models list shows the added model without a reload, got ${JSON.stringify(groups["Claude API key"])}`);
		pass("the Default models list follows the Models window at once");

		// The same three in the new look, on the key just added: the Models window's names, the Recommended tag, and
		// Default models following a Models window without a reload.
		{
			const nextCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			const next = await nextCtx.newPage();
			await openAiModels(next);
			assert(await next.locator(".settings-dialog.settings-look-next").count() === 1, "the new look opens by default");
			const nextGroups = await chatDefaults(next, { group: "Claude API key", option: "Claude Haiku 5.5" });
			checkRecommended(nextGroups, "the new look");
			await next.getByRole("button", { name: "Manage Claude API key" }).click();
			await next.getByRole("menuitem", { name: "Models", exact: true }).click();
			const nextModal = next.locator(".configure-profile-modal");
			await checkModelNames(nextModal, "the new look");
			// Tick a model the key does not offer yet; Default models shows it at once.
			const unticked = nextModal.locator(".model-tick-row label").filter({ has: next.locator("input:not(:checked)") }).filter({ hasNot: next.locator(".model-tick-name", { hasText: /^All models$/ }) }).first();
			const added = await unticked.locator(".model-tick-name").innerText();
			assert(!nextGroups["Claude API key"].names.includes(added), `before: the key offers no ${added}, got ${JSON.stringify(nextGroups["Claude API key"])}`);
			await unticked.click();
			await nextModal.getByRole("button", { name: "Save", exact: true }).click();
			await nextModal.waitFor({ state: "detached", timeout: 10000 });
			const after = await chatDefaults(next, { group: "Claude API key", option: added });
			assert(after["Claude API key"].names.includes(added), `the new look: after the Models window, Default models shows ${added} without a reload, got ${JSON.stringify(after["Claude API key"])}`);
			await nextCtx.close();
			pass(`the new look: the Models window names dated models plainly, the key tags the sign-in's recommended model, and Default models shows ${added} at once`);
		}

		// Replace API key: a refused key's line shows.
		keyRefused = true;
		await page.getByRole("button", { name: "Manage Claude API key" }).click();
		await page.getByRole("menuitem", { name: "Replace API key" }).click();
		const replaceForm = page.locator(".ai-profile-key-form");
		await replaceForm.locator("input").waitFor({ timeout: 10000 });
		await replaceForm.locator("input").fill("synthetic-refused-key");
		await replaceForm.getByRole("button", { name: "Save key" }).click();
		await waitUntil(async () => REFUSED_LINE.test(await page.locator(".settings-overlay").innerText()), "the refused line shows after Replace");
		pass("Replace API key shows a refused key's line");

		// A chat turn refused because the key is outside a workspace: the workspace line, with Replace key.
		await page.keyboard.press("Escape");
		const picked = await authedFetch(`${baseUrl}/api/persistent-agents/${keyRoom}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: { provider: KEY_PROVIDER, model: "claude-opus-5-6" } }) });
		assert(picked.ok, `the key room picks Opus 5.6 on the key, got ${picked.status}`);
		await openAllRooms(page, baseUrl);
		await page.reload();
		await page.waitForLoadState("networkidle");
		await page.locator(".persistent-agent-card").filter({ hasText: "Key Room" }).getByRole("link").click();
		const composer = page.locator("textarea").first();
		await composer.waitFor({ timeout: 15000 });
		await page.locator('button[title="Send"]').first().waitFor({ timeout: 15000 });
		await page.waitForLoadState("networkidle");
		await composer.fill("A question on a key outside a workspace.");
		await page.getByRole("button", { name: "Send" }).click();
		// The notice says why; the message shows once below, not sent, its bubble gone, and the box stays empty.
		const workspaceLine = page.getByText("Claude Opus 5.6 cannot answer because its key isn't tied to a workspace.", { exact: true });
		await workspaceLine.waitFor({ timeout: 20000 });
		const notSent = page.locator("[data-queued-id][data-not-sent]").filter({ has: page.locator(".bubble.user.queued", { hasText: "A question on a key outside a workspace." }) });
		await waitUntil(async () => (await notSent.count()) === 1 && (await page.locator(".bubble-row.user:not(.queued)", { hasText: "A question on a key outside a workspace." }).count()) === 0, `the refused message shows once below, not sent, its bubble gone`);
		assert(await composer.inputValue() === "", `the refused message is never put back in the box, got ${JSON.stringify(await composer.inputValue())}`);
		assert(await page.getByRole("button", { name: "Replace key" }).count() >= 1, "the workspace line offers Replace key");
		assert(await page.getByText(/did not accept the saved key|check the model and its sign-in/).count() === 0, "the chat names the workspace, not a refused key or the raw words");
		pass("a chat turn refused for a key outside a workspace says so, with Replace key, and the message shows below, not sent");

		// The Usage page: what the key's answers cost, its own account.
		await page.goto(`${baseUrl}/#/dashboard`);
		await page.reload();
		const account = page.locator(".usage-account").filter({ hasText: "Claude" });
		await account.waitFor({ timeout: 10000 });
		assert(/\$0\.0[56]/.test((await account.textContent()) ?? ""), `the Usage page says what the key's answers cost, got ${JSON.stringify(await account.allTextContents())}`);
		pass("the Usage page says what the key's answers cost");
		await ctx.close();
	} finally {
		await browser.close();
	}
	console.log("claude-key-setup-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	await stopSmokeServer(server);
	endpoint.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
