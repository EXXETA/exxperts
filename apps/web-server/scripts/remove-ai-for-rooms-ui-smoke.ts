// Removing the AI the rooms use (Settings, AI models): the question names
// what they can use instead, each with its company, and the rooms go where the
// person said. With "None for now", or removed without a word about it, they
// wait: nothing said in them goes to another company unasked. A refused
// removal leaves the rooms where they were, and the last AI's question offers
// nothing. Desktop, a narrow window, and the Models window's Remove provider.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { useScratchHome } from "./size-limit-setup.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import { assert, closeWindow, DARK, desktop, goToPage, LIGHT, lookPages, same } from "./settings-look-smoke-parts.js";

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("remove ai for rooms ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const waitUntil = waitEvery(100);
const pictures = process.env.PICTURES;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-remove-ai-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
useScratchHome(tempHome);
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const ROOM = "Garden";
const look = lookPages({ baseUrl, room: ROOM });
const PROFILES = "/api/persistent-agent-ai-profiles";
const model = (id: string, name: string) => ({ id, name, input: ["text"], contextWindow: 200000, maxTokens: 16000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
let server: ReturnType<typeof startSmokeServer> | undefined;

async function api(pathname: string, method = "GET", body?: unknown): Promise<any> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const text = await response.text();
	assert(response.ok, `${method} ${pathname}: ${response.status} ${text.slice(0, 300)}`);
	return text ? JSON.parse(text) : null;
}
type Row = { stored: { provider: string; model: string } | null; effective: { provider: string; model: string } | null; reason?: string };
const defaults = async (): Promise<Record<"conversation" | "memory", Row>> => (await api("/api/ai/defaults")).defaults;
/** What the rooms and what Ask your rooms run on now. */
const runsOn = async () => { const now = await defaults(); return [now.conversation.effective?.provider ?? null, now.memory.effective?.provider ?? null]; };
async function gateway(label: string, modelId: string): Promise<{ id: string; providerId: string }> {
	return (await api(`${PROFILES}/gateways`, "POST", { label, baseUrl: `http://127.0.0.1:9/${label.split(" ")[0].toLowerCase()}/v1`, key: `synthetic-${label}`, roomModels: [{ modelId, contextWindow: 128000 }], maintenanceModel: modelId })).gateway;
}
const roomsOn = async (provider: string, id: string) => void await api("/api/ai/defaults", "PUT", { conversation: { provider, model: id }, memory: { provider, model: id } });

async function askRemove(page: Page, label: string) {
	await page.getByRole("button", { name: `Manage ${label}`, exact: true }).click();
	await page.getByRole("menuitem", { name: "Remove account…", exact: true }).click();
	const question = page.locator(".ai-profile-menu");
	await question.locator(".rooms-next-line, .ai-profile-menu-confirm").last().waitFor();
	await waitUntil(() => question.getByRole("menuitem", { name: "Remove", exact: true }).isEnabled(), "Remove can be pressed once the question is whole");
	return question;
}
const choices = (page: Page, role: "menuitemradio" | "radio") => page.getByRole(role).evaluateAll((rows) => rows.map((row) => `${row.getAttribute("aria-checked") === "true" ? "✓ " : ""}${row.querySelector("b")!.textContent} · ${row.querySelector("small")!.textContent}`));
const shoot = async (page: Page, name: string) => { if (pictures) await page.screenshot({ path: path.join(pictures, `${name}.png`) }); };

try {
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-claude": { name: "Fake Claude", baseUrl: "http://127.0.0.1:9", api: "anthropic-messages", apiKey: "FAKE_CLAUDE_KEY", models: [model("claude-fake", "Claude Fake")] } } }), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" }] }), { mode: 0o600 });
	const agents = await import("../src/persistent-agents.js");
	const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	await waitForServer(server, baseUrl, 60_000);
	await api("/api/auth/api-key", "POST", { provider: "fake-claude", key: "synthetic-claude" });
	const northwind = await gateway("Northwind gateway", "atlas-large");
	let acme = await gateway("Acme gateway", "acme-reader");

	const browser = await chromium.launch();
	try {
		// The rooms' default was never pressed: it stands only in the saved choice of AI, as after the first start.
		const stateFile = path.join(appDir, "persistent-agent-ai-profile.json");
		fs.writeFileSync(stateFile, JSON.stringify({ profileId: acme.id }), { mode: 0o600 });
		same(await runsOn(), [acme.providerId, acme.providerId], "[setup] the rooms are on Acme");
		await api(`${PROFILES}/gateways/${acme.id}`, "DELETE");
		let left = await defaults();
		same([left.conversation.effective, left.memory.effective, left.conversation.reason], [null, null, "not-offered"], "removed without a word about the rooms: they wait, and no other company answers in them");
		acme = await gateway("Acme gateway", "acme-reader");
		console.log("  ok  an AI removed without saying what the rooms use instead leaves them waiting");

		await roomsOn(acme.providerId, "acme-reader");
		const page = await look.openPage(browser, desktop(1440, 900, LIGHT));
		await look.openWindow(page, "settings");
		await goToPage(page, "AI models");
		await askRemove(page, "Northwind gateway");
		same(await page.locator(".rooms-next-line").count(), 0, "an AI the rooms don't use is removed without that question");
		await page.getByRole("menuitem", { name: "Keep it", exact: true }).click();
		await page.keyboard.press("Escape");

		// Keep it keeps the AI and the rooms on it.
		const question = await askRemove(page, "Acme gateway");
		same(await question.locator(".rooms-next-line").innerText(), "Your rooms use it. What should they use instead?", "the question says that the rooms use it");
		same(await choices(page, "menuitemradio"), ["✓ Atlas Large · Northwind gateway", "Claude Fake · Fake Claude, can cost money", "None for now · They wait until you choose"], "each other AI stands with its company, the one that costs nothing more picked");
		await shoot(page, "question-desktop-light");
		await page.getByRole("menuitemradio", { name: /Claude Fake/ }).click();
		await page.getByRole("menuitem", { name: "Keep it", exact: true }).click();
		same(await runsOn(), [acme.providerId, acme.providerId], "Keep it leaves the rooms where they were");
		await page.keyboard.press("Escape");

		// A removal the server refuses: the rooms are back on the AI that stays.
		await page.route(`**${PROFILES}/gateways/*`, (route) => (route.request().method() === "DELETE" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Could not remove it." }) }) : route.fallback()));
		await askRemove(page, "Acme gateway");
		await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
		await page.getByText("Could not remove it.").waitFor();
		same(await runsOn(), [acme.providerId, acme.providerId], "a refused removal leaves the rooms where they were");
		await page.unroute(`**${PROFILES}/gateways/*`);
		await page.keyboard.press("Escape");
		console.log("  ok  Keep it and a refused removal leave the rooms on their AI");

		// By keyboard, to the one that isn't picked for them.
		await askRemove(page, "Acme gateway");
		await waitUntil(() => page.evaluate(() => document.activeElement?.textContent === "Keep it"), "the question opens on Keep it");
		await page.keyboard.press("Home");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		same((await choices(page, "menuitemradio"))[1], "✓ Claude Fake · Fake Claude, can cost money", "the arrows and Enter pick another");
		await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
		await page.locator(".ai-profile-menu").waitFor({ state: "detached" });
		same(await runsOn(), ["fake-claude", "fake-claude"], "the rooms and Ask your rooms are on the AI the person picked");
		await page.locator(".ai-defaults-group").getByRole("button", { name: /Claude Fake/ }).waitFor();
		await closeWindow(page);
		console.log("  ok  the rooms go to the AI picked in the question");

		// The Models window's Remove provider asks the same, on a dark, narrow window: none for now.
		const narrow = await look.openPage(browser, desktop(390, 844, DARK));
		await look.openWindow(narrow, "settings");
		await goToPage(narrow, "AI models");
		await narrow.getByRole("button", { name: "Manage Fake Claude", exact: true }).click();
		await narrow.getByRole("menuitem", { name: "Models", exact: true }).click();
		await narrow.locator(".provider-window-remove").click();
		await narrow.locator(".provider-window .rooms-next-line").waitFor();
		await narrow.getByRole("radio", { name: /Atlas Large/ }).focus();
		await narrow.keyboard.press("ArrowDown");
		same(await choices(narrow, "radio"), ["Atlas Large · Northwind gateway", "✓ None for now · They wait until you choose"], "the arrows pick in the window too");
		await shoot(narrow, "window-narrow-dark");
		await narrow.locator(".provider-window-foot").getByRole("button", { name: "Remove", exact: true }).click();
		await narrow.locator(".provider-window").waitFor({ state: "detached" });
		left = await defaults();
		same([left.conversation.effective, left.conversation.reason], [null, "not-offered"], "None for now: the rooms wait");
		const says = await narrow.locator(".ai-defaults-group .room-model-unavailable").first().innerText();
		assert(says.includes("Claude Fake") && says.includes("New rooms wait until you choose another here."), `the row says that new rooms wait, got ${says}`);
		await shoot(narrow, "waiting-narrow-dark");
		console.log("  ok  None for now leaves them waiting, and the default says so");

		// A room that waits keeps its place when another AI is chosen for new rooms, and takes that one at a press.
		const again = async () => { await narrow.reload(); await look.openWindow(narrow, "settings"); await goToPage(narrow, "AI models"); };
		await again();
		const group = narrow.locator(".ai-defaults-group");
		await group.locator(".room-model-pick").click();
		await narrow.locator(".room-model-menu .room-model-option").filter({ hasText: "Atlas Large" }).click();
		await group.getByRole("button", { name: "Use it in all rooms too" }).waitFor();
		same((await api(`/api/persistent-agents/${roomId}/models`)).models.conversation.reason, "not-offered", "the room still waits: nothing said in it went to another company by itself");
		await again();
		await group.getByText(`${ROOM} can't answer: its AI isn't connected.`).waitFor();
		await shoot(narrow, "room-waits-narrow-dark");
		await group.getByRole("button", { name: "Use Atlas Large there" }).click();
		await group.getByText(`${ROOM} now uses Atlas Large.`).waitFor();
		same((await api(`/api/persistent-agents/${roomId}/models`)).models.conversation.effective.provider, northwind.providerId, "at the press it has the one for new rooms");
		same(await group.getByRole("button", { name: "Undo", exact: true }).count(), 0, "there is no way back to an AI that isn't connected, so none is offered");
		console.log("  ok  a room whose AI is gone waits, and takes the one for new rooms at a press");

		// The last one: nothing to go to, and new rooms start with the next AI connected.
		await again();
		await askRemove(narrow, "Northwind gateway");
		same(await narrow.locator(".rooms-next-line").innerText(), "Your rooms use it. They wait until you connect another.", "the last AI's question offers nothing");
		await shoot(narrow, "last-narrow-dark");
		await narrow.getByRole("menuitem", { name: "Remove", exact: true }).click();
		await narrow.locator(".ai-profile-menu").waitFor({ state: "detached" });
		same(await runsOn(), [null, null], "no AI is left");
		const next = await gateway("Contoso gateway", "contoso-large");
		same((await defaults()).conversation.effective?.provider, next.providerId, "new rooms start with the next AI the person connects");
		await again();
		await group.getByRole("button", { name: "Use Contoso Large there" }).waitFor();
		console.log("  ok  after the last AI, new rooms start with the next one connected, and the room there is takes it at a press");

		// A key whose models were all ticked, in the alphabet's order: offered is the one the app suggests for it, not the first.
		await api("/api/auth/api-key", "POST", { provider: "openai", key: "synthetic-openai" });
		await api(`${PROFILES}/custom`, "PUT", { providerId: "openai", label: "OpenAI", roomModels: ["gpt-4", "gpt-4o", "gpt-6.2-sol"], learnModel: "gpt-6.2-sol" });
		for (const name of ["Ada", "Bert", "Cleo", "Dora"]) await gateway(`${name} gateway`, `${name.toLowerCase()}-large`);
		await narrow.setViewportSize({ width: 1280, height: 720 });
		await again();
		const many = await askRemove(narrow, "Contoso gateway");
		same((await choices(narrow, "menuitemradio")).filter((row) => row.includes("OpenAI")).map((row) => row.replace("✓ ", "")), ["GPT-6.2 Sol · OpenAI API key, can cost money"], "for a key with all its models the suggested one is offered");
		// The question is taller than its place now: it scrolls, and nothing of it is out of the window.
		await shoot(narrow, "many-short-dark");
		const box = (await many.boundingBox())!;
		assert(box.y >= 0 && box.y + box.height <= 720, `the question stays in the window: ${JSON.stringify(box)}`);
		await many.locator(".ai-profile-menu-confirm").scrollIntoViewIfNeeded();
		assert((await many.locator(".ai-profile-menu-confirm").boundingBox())!.y >= box.y, "what it asks can be read");
		await many.getByRole("menuitemradio", { name: /GPT-6\.2 Sol/ }).click();
		await many.getByRole("menuitem", { name: "Remove", exact: true }).click();
		await many.waitFor({ state: "detached" });
		same((await defaults()).conversation.effective, { ...(await defaults()).conversation.effective, provider: "openai", model: "gpt-6.2-sol" }, "and is what new rooms use");
		console.log("  ok  with many AIs the question stays in the window, and a key with all its models offers the suggested one");
	} finally {
		await browser.close();
	}
	console.log("remove ai for rooms ui smoke passed");
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
