// A settings form with words in it never drops them unasked, in the browser:
// Escape and a click outside ask in Write a skill, in the connector that runs
// a program, in Add a gateway, and in a saved gateway's Edit gateway and
// Models; Keep editing keeps every word, and an empty form closes at once. And a room made before any AI is connected can be
// entered as soon as that gateway is saved, with no reload.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Locator, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { clickSidebarGear, openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import { keepARoute } from "./smoke-keep-route.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip
// whole, the same way remote-settings-readonly-smoke does.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("settings forms ask smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-forms-ask-"));
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = http.createServer((_req, res) => {
	res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "only-model", object: "model" }] }));
});
let server: ChildProcessWithoutNullStreams | undefined;

const waitUntil = waitEvery(100, 10_000);
const question = (page: Page): Locator => page.locator(".confirm-dialog-backdrop");

/** Escape, then a click outside, over a form holding `words`: each asks, and Keep editing keeps them. */
async function asksBeforeDropping(page: Page, name: string, outside: Locator, kept: () => Promise<boolean>): Promise<void> {
	for (const [how, leave] of [["Escape", () => page.keyboard.press("Escape")], ["a click outside", () => outside.click({ position: { x: 5, y: 5 } })]] as const) {
		await leave();
		await question(page).waitFor({ timeout: 5000 }).catch(() => { throw new Error(`${name}: ${how} closes the form with its words, without asking`); });
		assert((await question(page).innerText()).includes("unsaved changes"), `${name}: ${how} says what would go, got ${JSON.stringify(await question(page).innerText())}`);
		await question(page).getByRole("button", { name: "Keep editing" }).click();
		await question(page).waitFor({ state: "detached", timeout: 5000 });
		assert(await kept(), `${name}: after ${how} and Keep editing, the words are still there`);
	}
}

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const address = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`;
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV }) as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
	await waitForServer(server, baseUrl, { tries: 100 });
	const made = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Early room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(made.ok, `room create failed: ${made.status}`);

	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
		await keepARoute(page.context());
		await openAppHome(page, baseUrl);
		const card = page.locator(".persistent-agent-card").filter({ hasText: "Early room" });
		const door = card.getByRole("link");
		// A door whose room has no AI to answer says it can't open (it does not swing open when pointed at).
		const cantOpen = () => card.evaluate((element) => element.classList.contains("cant-open"));
		const openSettings = async (section: string) => {
			await clickSidebarGear(page);
			await page.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
			await page.locator(".settings-overlay").waitFor({ timeout: 10_000 });
			await page.locator(".settings-dialog-nav button").filter({ hasText: section }).first().click();
		};
		const settings = page.locator(".settings-overlay");
		// An empty library offers its ways to add a skill on the page itself.
		const writeSkill = () => settings.getByRole("button", { name: /^Write it yourself/ }).click();
		const backdrop = page.locator(".settings-dialog-backdrop");

		// --- Write a skill.
		await openSettings("Skills");
		await writeSkill();
		const instructions = settings.locator("textarea.skill-write-instructions");
		await instructions.waitFor({ timeout: 10_000 });
		await instructions.fill("Write offers in three short paragraphs.");
		await asksBeforeDropping(page, "Write a skill", backdrop, async () => (await instructions.inputValue()) === "Write offers in three short paragraphs.");
		await page.keyboard.press("Escape");
		await question(page).getByRole("button", { name: "Close without saving" }).click();
		await settings.waitFor({ state: "detached", timeout: 10_000 });
		console.log("  ok  a skill's words are never dropped unasked");

		// --- An empty form closes at once.
		await openSettings("Skills");
		await writeSkill();
		await instructions.waitFor({ timeout: 10_000 });
		await page.keyboard.press("Escape");
		await settings.waitFor({ state: "detached", timeout: 10_000 });
		assert((await question(page).count()) === 0, "an empty form asks nothing");
		console.log("  ok  an empty form closes at once");

		// --- A connector that runs a program.
		await openSettings("Connectors");
		// With none added, the page's line offers adding one as a program, once the list has come.
		await settings.getByRole("button", { name: "program on this computer", exact: true }).click();
		const command = settings.locator("input.connector-command-input");
		await command.waitFor({ timeout: 10_000 });
		await command.fill("npx some-server /path");
		await asksBeforeDropping(page, "A program connector", backdrop, async () => (await command.inputValue()) === "npx some-server /path");
		await page.keyboard.press("Escape");
		await question(page).getByRole("button", { name: "Close without saving" }).click();
		await settings.waitFor({ state: "detached", timeout: 10_000 });
		console.log("  ok  a program connector's words are never dropped unasked");

		// --- Add a gateway, and the room made before any AI was connected.
		await card.waitFor({ timeout: 10_000 });
		assert(await cantOpen(), "a room with no AI connected can't be entered yet");
		await openSettings("AI models");
		await settings.getByRole("button", { name: "Add provider", exact: true }).first().click();
		await settings.getByRole("button", { name: "Add gateway", exact: true }).filter({ visible: true }).first().click();
		// The window's frame: its name changes with its step, and a click on it outside the window is a click outside.
		const gatewayWindow = page.locator(".configure-profile-overlay");
		const form = page.getByRole("dialog", { name: "Add a gateway" });
		await form.waitFor({ timeout: 10_000 });
		await form.getByPlaceholder("Company gateway").fill("Early gateway");
		await asksBeforeDropping(page, "Add a gateway", form, async () => (await form.getByPlaceholder("Company gateway").inputValue()) === "Early gateway");
		await form.getByPlaceholder("https://litellm.example.com/v1").fill(address);
		await form.locator("input[type=password]").fill("synthetic-gateway-key");
		await form.getByRole("button", { name: "Connect", exact: true }).click();
		const model = gatewayWindow.getByRole("checkbox").first();
		await model.waitFor({ timeout: 10_000 });
		if (!(await model.isChecked())) await model.check();
		await gatewayWindow.locator(".provider-window-foot").getByRole("button", { name: "Add gateway", exact: true }).click();
		await gatewayWindow.waitFor({ state: "detached", timeout: 15_000 });
		assert((await question(page).count()) === 0, "a saved gateway closes without a question");
		console.log("  ok  a gateway's words are never dropped unasked, and a saved one closes at once");

		// --- A saved gateway's two windows: a name typed in Edit gateway, and a model added by its ID in Models, are words too.
		const savedGateway = /\/gateways\/[^/?]+$/;
		for (const item of ["Edit gateway", "Models"] as const) {
			const nameField = gatewayWindow.getByRole("textbox", { name: "Name", exact: true });
			const ready = async (): Promise<void> => {
				if (item === "Edit gateway") await waitUntil(async () => (await nameField.inputValue()) === "Early gateway", `${item}: the window shows the saved name`);
				else await waitUntil(() => gatewayWindow.locator(".provider-window-foot").getByRole("button", { name: "Save", exact: true }).isEnabled(), `${item}: the window lists its models`);
			};
			const openForm = async (): Promise<void> => {
				await page.getByRole("button", { name: "Manage Early gateway", exact: true }).click();
				await page.getByRole("menuitem", { name: item, exact: true }).click();
				await gatewayWindow.waitFor({ timeout: 10_000 });
			};
			await openForm();
			await ready();
			await page.keyboard.press("Escape");
			await gatewayWindow.waitFor({ state: "detached", timeout: 5000 });
			assert((await question(page).count()) === 0, `${item}: a window nobody typed in asks nothing`);
			let kept: () => Promise<boolean>;
			if (item === "Edit gateway") {
				// A name typed before the saved gateway has loaded is never replaced by its load.
				let letLoad = (): void => {};
				const load = new Promise<void>((resolve) => { letLoad = resolve; });
				await page.route(savedGateway, async (route) => { await load; await route.continue(); });
				await openForm();
				await nameField.fill("Typed early");
				const loaded = page.waitForResponse((response) => savedGateway.test(new URL(response.url()).pathname) && response.request().method() === "GET", { timeout: 10_000 });
				letLoad();
				await loaded;
				await page.unroute(savedGateway);
				await waitUntil(async () => (await gatewayWindow.locator(".provider-window-foot").getByRole("button", { name: "Save", exact: true }).isEnabled()), `${item}: the saved gateway has loaded`);
				assert((await nameField.inputValue()) === "Typed early", `${item}: the saved gateway's load replaces the name typed before it, got ${JSON.stringify(await nameField.inputValue())}`);
				kept = async () => (await nameField.inputValue()) === "Typed early";
			} else {
				await openForm();
				await ready();
				await gatewayWindow.getByRole("button", { name: "Add a model by its ID", exact: true }).click();
				await gatewayWindow.getByRole("textbox", { name: "Model ID", exact: true }).fill("another-model");
				await gatewayWindow.locator(".model-add").getByRole("button", { name: "Add", exact: true }).click();
				const names = async () => (await gatewayWindow.locator(".model-tick-name").allInnerTexts()).map((name) => name.trim().toLowerCase());
				await waitUntil(async () => (await names()).some((name) => name.startsWith("another")), `${item}: the model added by its ID is listed`);
				kept = async () => (await names()).some((name) => name.startsWith("another"));
			}
			// Escape in the field for a model's ID closes that field only: the window's own Escape is asked from outside it.
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await asksBeforeDropping(page, item, gatewayWindow, kept);
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await page.keyboard.press("Escape");
			await question(page).getByRole("button", { name: "Close without saving" }).click();
			await gatewayWindow.waitFor({ state: "detached", timeout: 5000 });
		}
		console.log("  ok  words typed for a saved gateway are never dropped unasked");
		await settings.locator(".settings-dialog-close").first().click();
		await settings.waitFor({ state: "detached", timeout: 10_000 });
		await waitUntil(async () => !(await cantOpen()), "the room made before an AI was connected opens once one is");
		await door.click();
		await page.locator('button[title="Send"]').first().waitFor({ timeout: 20_000 });
		console.log("  ok  a room made before any AI was connected can be entered at once, with no reload");
	} finally {
		await browser.close();
	}
	console.log("settings-forms-ask smoke: ok");
} finally {
	gateway.closeAllConnections();
	gateway.close();
	await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
