// A provider's Models window on the desktop (Settings, AI models, a provider's
// ⋯, Models): Remove provider asks first, and its question says it signs out
// only while a key saved on this computer goes with it. A key read from the
// environment stays when the provider goes, so then it says only that the
// models go; Keep it removes nothing. The row's menu works by keyboard inside
// the window that keeps Tab: Enter puts focus on its first item, the arrows
// move it, Tab closes the menu and focus is back on its button. A new
// gateway connected, then Back to another address and key and connected
// again, lists and adds only the second gateway's models, all ticked; one
// whose read fails leaves none of them to add by hand. With one model the
// gateway says can see images and think and one it says can't, the switches
// for all models go off, on and off again, and the arrow of What it can do
// points right while shut and down while open. The Remove question
// by keyboard puts focus on Keep it, and after it the focus stays in the menu.
// The provider windows open with the keyboard in them and keep Tab inside;
// Enter from a new gateway's Name connects, its models step takes the focus on
// its first control, and Back by keyboard puts the focus on Name again;
// while Connect runs, the address and key can't change. A gateway with a key
// saved here offers Sign out, which drops its key and keeps the gateway; its
// Remove gateway… still asks first, and Keep it keeps both.
// Edit gateway's Save renames a gateway and leaves its models as another
// window saved them since it opened: web search off, a model removed. A
// save's late answer, after its window was closed and opened again, leaves
// the new window and what was typed in it alone (Edit gateway and Models).

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { waitEvery } from "./smoke-wait.js";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { assert, closeWindow, desktop, goToPage, LIGHT, lookPages, same } from "./settings-look-smoke-parts.js";

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("provider remove question ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-provider-remove-question-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const waitUntil = waitEvery(100);
const ROOM = "Remove Question Room";
const look = lookPages({ baseUrl, room: ROOM });

let server: ChildProcessWithoutNullStreams | null = null;
// The provider is never asked: nothing here starts a conversation.
const provider = http.createServer((_req, res) => { res.writeHead(500); res.end(); });

/** Opens the provider's Models window, presses Remove provider, reads the question, and keeps the provider. */
async function askedWith(page: Page): Promise<string> {
	await look.openWindow(page, "settings");
	await goToPage(page, "AI models");
	await page.getByRole("button", { name: "Manage Fake Claude", exact: true }).click();
	await page.getByRole("menuitem", { name: "Models", exact: true }).click();
	await page.locator(".provider-window-remove").click();
	const line = await page.locator(".provider-window-line").first().innerText();
	await page.locator(".provider-window-foot").getByRole("button", { name: "Keep it", exact: true }).click();
	await page.locator(".provider-window-foot").getByRole("button", { name: "Cancel", exact: true }).click();
	await page.locator(".provider-window-remove").waitFor({ state: "detached", timeout: 5000 });
	await closeWindow(page);
	return line;
}

try {
	await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
	const providerPort = (provider.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: { "fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", apiKey: "FAKE_CLAUDE_KEY", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 16000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } },
	}), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" }] }), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }), { mode: 0o600 });
	const agents = await import("../src/persistent-agents.js");
	agents.createPersistentAgentFromScaffoldInput({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	server = spawn("npx", ["tsx", "src/index.ts"], {
		shell: process.platform === "win32",
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: webServerDir,
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, FAKE_CLAUDE_KEY: "synthetic-claude" }) as NodeJS.ProcessEnv,
		stdio: ["ignore", "pipe", "pipe"],
	}) as unknown as ChildProcessWithoutNullStreams;
	await waitForServer(server, baseUrl, { tries: 100 });

	const browser = await chromium.launch();
	try {
		const page = await look.openPage(browser, desktop(1440, 900, LIGHT), "on");
		await look.openWindow(page, "settings");
		await goToPage(page, "AI models");
		const trigger = page.getByRole("button", { name: "Manage Fake Claude", exact: true });
		const focused = () => page.evaluate(() => { const active = document.activeElement; return `${active?.getAttribute("role") ?? active?.tagName.toLowerCase()}: ${active?.getAttribute("aria-label") ?? active?.textContent?.trim()}`; });
		await trigger.focus();
		await page.keyboard.press("Enter");
		await page.locator(".ai-profile-menu [role=menuitem]").first().waitFor({ timeout: 5000 });
		const first = await page.locator(".ai-profile-menu [role=menuitem]").first().innerText();
		await waitUntil(async () => (await focused()) === `menuitem: ${first}`, "Enter on the row's ⋯ puts focus on its menu's first item");
		const names = await page.locator(".ai-profile-menu [role=menuitem]").allInnerTexts();
		for (let i = 0; i < names.indexOf("Models"); i++) await page.keyboard.press("ArrowDown");
		same(await focused(), "menuitem: Models", "the arrows reach Models");
		await page.keyboard.press("Tab");
		await page.locator(".ai-profile-menu").waitFor({ state: "detached", timeout: 5000 });
		same(await focused(), "button: Manage Fake Claude", "Tab closes the menu, and focus is back on its button");
		await page.keyboard.press("Enter");
		await waitUntil(async () => (await focused()).startsWith("menuitem: "), "the menu opens by keyboard for Remove");
		await page.keyboard.press("End");
		same(await focused(), "menuitem: Remove provider…", "End reaches Remove provider…");
		await page.keyboard.press("Enter");
		await page.locator(".ai-profile-menu-confirm").waitFor({ timeout: 5000 });
		await waitUntil(async () => (await focused()) === "menuitem: Keep it", "the question puts focus on Keep it");
		await page.keyboard.press("Enter");
		await page.locator(".ai-profile-menu-confirm").waitFor({ state: "detached", timeout: 5000 });
		await waitUntil(async () => (await focused()) === `menuitem: ${first}`, "after Keep it the focus stays in the menu, on its first item");
		await page.keyboard.press("Tab");
		await page.locator(".ai-profile-menu").waitFor({ state: "detached", timeout: 5000 });
		same(await focused(), "button: Manage Fake Claude", "Tab closes it again, focus on its button");
		await page.keyboard.press("Enter");
		await waitUntil(async () => (await focused()).startsWith("menuitem: "), "the menu opens again by keyboard");
		for (let i = 0; i < names.indexOf("Models"); i++) await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await page.locator(".provider-window-remove").waitFor({ timeout: 5000 });
		const insideWindow = () => page.evaluate(() => document.querySelector(".provider-window")?.contains(document.activeElement) ?? false);
		await waitUntil(insideWindow, "the Models window opens with the keyboard in it");
		await page.locator(".provider-window-foot").getByRole("button", { name: "Cancel", exact: true }).click();
		await page.locator(".provider-window-remove").waitFor({ state: "detached", timeout: 5000 });
		await closeWindow(page);
		same(await askedWith(page), "Remove Fake Claude? This deletes its models.", "a key from the environment, which stays: the question");
		const saved = await authedFetch(`${baseUrl}/api/auth/api-key`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "fake-claude", key: "synthetic-claude-saved" }) });
		assert(saved.ok, `saving a key here: ${saved.status}`);
		same(await askedWith(page), "Remove Fake Claude? This signs out and deletes its models.", "a key saved here: the question");
		// A new gateway: Connect, Back, another gateway, Connect again; the gateways' answers and the save are the smoke's.
		let fourthAsked = false;
		let releaseFourth = () => {};
		const fourthReleased = new Promise<void>((done) => { releaseFourth = done; });
		await page.route("**/gateways/discover", async (route) => {
			const address = String(JSON.parse(route.request().postData() ?? "{}").baseUrl);
			if (address.includes("fourth")) {
				fourthAsked = true;
				await fourthReleased;
				return route.fulfill({ contentType: "application/json", body: JSON.stringify({ models: ["both-gateways", "fourth-only"], detected: [] }) });
			}
			if (address.includes("third")) return route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "The gateway didn't answer." }) });
			if (address.includes("mixed")) {
				const said = (id: string, can: boolean) => ({ id, vision: can, webSearch: null, reasoning: can, contextWindow: null });
				return route.fulfill({ contentType: "application/json", body: JSON.stringify({ models: ["can-see", "cannot-see"], detected: [said("can-see", true), said("cannot-see", false)] }) });
			}
			const first = address.includes("first");
			await route.fulfill({ contentType: "application/json", body: JSON.stringify({ models: first ? ["both-gateways", "first-only"] : ["both-gateways", "second-only"], detected: [] }) });
		});
		let added: { roomModels?: Array<{ modelId: string }> } | null = null;
		await page.route("**/api/persistent-agent-ai-profiles/gateways", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			added = JSON.parse(route.request().postData() ?? "{}");
			await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Kept by the smoke." }) });
		});
		await look.openWindow(page, "settings");
		await goToPage(page, "AI models");
		await page.locator(".settings-dialog-pane").getByRole("button", { name: "Add provider", exact: true }).click();
		await page.locator(".settings-dialog-pane").getByRole("button", { name: "Add gateway", exact: true }).filter({ visible: true }).first().click();
		const gateway = page.locator(".provider-window");
		// Inside Settings, the window keeps Tab and Shift+Tab, and opens with the keyboard in it.
		await gateway.waitFor();
		await waitUntil(insideWindow, "Add a gateway opens with the keyboard in it");
		for (const key of ["Tab", "Shift+Tab"]) {
			for (let press = 1; press <= 8; press++) {
				await page.keyboard.press(key);
				assert(await insideWindow(), `${key} ${press}: the keyboard stays in the window`);
			}
		}
		const connectTo = async (address: string, key: string) => {
			await gateway.getByPlaceholder("https://litellm.example.com/v1").fill(address);
			await gateway.locator("input[type=password]").fill(key);
			await gateway.getByRole("button", { name: "Connect", exact: true }).click();
			await gateway.locator(".model-tick-name").first().waitFor({ timeout: 10000 });
		};
		const ticks = async () => (await gateway.locator(".model-tick-name").allInnerTexts()).filter((name) => name !== "All models");
		// By keyboard: Enter from Name connects, the models step takes the focus on its first control, and Back puts it on Name again.
		const newNameField = gateway.getByRole("textbox", { name: "Name", exact: true });
		await gateway.getByPlaceholder("https://litellm.example.com/v1").fill("https://first.example.com/v1");
		await gateway.locator("input[type=password]").fill("first-key");
		await newNameField.press("Enter");
		await gateway.locator(".model-tick-name").first().waitFor({ timeout: 10000 });
		const onFirstControl = () => page.evaluate(() => {
			const body = document.querySelector(".provider-window .room-settings-body");
			const controls = Array.from(body?.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])") ?? []);
			const first = controls.find((control) => control.tabIndex >= 0 && control.getClientRects().length > 0);
			return first !== undefined && first === document.activeElement;
		});
		await waitUntil(onFirstControl, "Enter from Name: the models step takes the focus on its first control");
		same(await ticks(), ["Both Gateways", "First Only"], "the first gateway's models");
		await gateway.getByRole("button", { name: "Back", exact: true }).focus();
		await page.keyboard.press("Enter");
		await newNameField.waitFor({ timeout: 5000 });
		await waitUntil(() => newNameField.evaluate((field) => field === document.activeElement), "Back by keyboard puts the focus on Name again");
		await connectTo("https://second.example.com/v1", "second-key");
		same(await ticks(), ["Both Gateways", "Second Only"], "after Back, another gateway: its models only");
		// Back, a third gateway that doesn't answer: adding its models by hand starts from none of the second's.
		await gateway.getByRole("button", { name: "Back", exact: true }).click();
		await gateway.getByPlaceholder("https://litellm.example.com/v1").fill("https://third.example.com/v1");
		await gateway.locator("input[type=password]").fill("third-key");
		await gateway.getByRole("button", { name: "Connect", exact: true }).click();
		await gateway.getByRole("button", { name: "Add its models yourself", exact: true }).click();
		await gateway.getByRole("button", { name: "Back", exact: true }).waitFor({ timeout: 5000 });
		same(await ticks(), [], "a failed read leaves none of the last gateway's models");
		assert(await gateway.getByRole("button", { name: "Add gateway", exact: true }).isDisabled(), "with no model, nothing to add");
		await gateway.getByRole("button", { name: "Back", exact: true }).click();
		// A fourth gateway whose answer is held: its address and key stay as sent until it answers, and its models are its own.
		const addressField = gateway.getByPlaceholder("https://litellm.example.com/v1");
		const keyField = gateway.locator("input[type=password]");
		await addressField.fill("https://fourth.example.com/v1");
		await keyField.fill("fourth-key");
		await gateway.getByRole("button", { name: "Connect", exact: true }).click();
		await waitUntil(async () => fourthAsked, "the fourth gateway is asked");
		same([await addressField.isEditable(), await keyField.isEditable()], [false, false], "while Connect runs, the address and key can't change");
		releaseFourth();
		await gateway.locator(".model-tick-name").first().waitFor({ timeout: 10000 });
		same(await ticks(), ["Both Gateways", "Fourth Only"], "the held gateway's own models");
		// A gateway that says one model can see images and think and the other can't: the switches for all models
		// go off, come back on for the one that can, and go off again.
		await gateway.getByRole("button", { name: "Back", exact: true }).click();
		await connectTo("https://mixed.example.com/v1", "mixed-key");
		// Its down chevron turned to the shared disclosure's way: right while shut, down while open, at the shared pace.
		const whatCan = gateway.getByRole("button", { name: "What All models can do", exact: true });
		const turn = () => whatCan.evaluate((element) => { const style = getComputedStyle(element.querySelector("svg")!); return `${style.transform} ${style.transitionDuration}`; });
		await waitUntil(async () => await turn() === "matrix(0, -1, 1, 0, 0, 0) 0.12s", "a model's What it can do points right while shut");
		await whatCan.click();
		await waitUntil(async () => await turn() === "none 0.12s", "a model's What it can do points down while open");
		const allSwitch = (name: string) => gateway.locator(".model-tick.open").getByRole("switch", { name, exact: true });
		for (const ability of ["Images", "Thinking"]) {
			const states: boolean[] = [await allSwitch(ability).isChecked()];
			for (let press = 0; press < 3; press++) {
				await allSwitch(ability).click();
				states.push(await allSwitch(ability).isChecked());
			}
			same(states, [true, false, true, false], `all models' ${ability}: on, off, on again, off again`);
		}
		await gateway.getByRole("button", { name: "Back", exact: true }).click();
		await connectTo("https://second.example.com/v1", "second-key");
		same(await ticks(), ["Both Gateways", "Second Only"], "the second gateway again: its models only");
		await gateway.getByRole("button", { name: "Add gateway", exact: true }).click();
		await waitUntil(async () => added !== null, "Add gateway sent");
		same((added!.roomModels ?? []).map((model) => model.modelId).sort(), ["both-gateways", "second-only"], "Add gateway sends the second gateway's models, all ticked");
		// The refused gateway's address and key are still words nobody saved: Escape asks before they go.
		await page.keyboard.press("Escape");
		await page.locator(".confirm-dialog-backdrop").getByRole("button", { name: "Close without saving", exact: true }).click();
		await gateway.waitFor({ state: "detached", timeout: 5000 });
		await closeWindow(page);
		const profiles = JSON.parse(fs.readFileSync(path.join(appDir, "custom-ai-profiles.json"), "utf-8")) as { profiles: Array<{ id: string }> };
		same(profiles.profiles.map((profile) => profile.id), ["custom-fake-claude"], "Keep it: the provider stays");
		// A gateway with a key saved here: Sign out drops the key and keeps the gateway, as on main.
		const made = await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/gateways`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ label: "Kept gateway", baseUrl: "http://127.0.0.1:9/v1", key: "kept-gateway-key", roomModels: [{ modelId: "kept-one" }] }) });
		assert(made.ok, `saving a gateway here: ${made.status}`);
		const keptGateway = ((await made.json()) as { gateway: { id: string; providerId: string } }).gateway;
		// The saved keys, read as they stand: a file that can't be read fails the smoke, never passes for a key gone.
		const storedKeys = () => JSON.parse(fs.readFileSync(path.join(agentDir, "auth.json"), "utf-8")) as Record<string, unknown>;
		const keyStored = () => Boolean(storedKeys()[keptGateway.providerId]);
		const gatewayListed = async () => ((await (await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/gateways`)).json()) as { gateways: Array<{ id: string }> }).gateways.some((listed) => listed.id === keptGateway.id);
		same([keyStored(), await gatewayListed()], [true, true], "[setup] a gateway with a key saved here");
		await look.openWindow(page, "settings");
		await goToPage(page, "AI models");
		await page.getByRole("button", { name: "Manage Kept gateway", exact: true }).click();
		await page.getByRole("menuitem", { name: "Remove gateway…", exact: true }).click();
		await page.locator(".ai-profile-menu-confirm").waitFor({ timeout: 5000 });
		await page.getByRole("menuitem", { name: "Keep it", exact: true }).click();
		await page.locator(".ai-profile-menu-confirm").waitFor({ state: "detached", timeout: 5000 });
		same([keyStored(), await gatewayListed()], [true, true], "gateway control: Remove gateway… asks first, and Keep it keeps the gateway and its key");
		const gatewayItems = await page.locator(".ai-profile-menu [role=menuitem]").allInnerTexts();
		assert(gatewayItems.includes("Sign out"), `a gateway with a key saved here: its row's menu offers no Sign out (${gatewayItems.join(" | ")})`);
		await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
		await waitUntil(() => !keyStored(), "Sign out drops the gateway's saved key");
		same(await gatewayListed(), true, "Sign out keeps the gateway");
		assert(Boolean(storedKeys()["fake-claude"]), "Sign out on the gateway keeps the key saved for another provider");
		await closeWindow(page);
		// Edit gateway shows the address, key and name only, so its Save leaves the models alone:
		// web search switched off and a model removed in another window since it opened stay so.
		const gatewaysApi = `${baseUrl}/api/persistent-agent-ai-profiles/gateways`;
		const editedMade = await authedFetch(gatewaysApi, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ label: "Edited gateway", baseUrl: "http://127.0.0.1:9/v1", key: "edited-gateway-key", roomModels: [{ modelId: "edit-one", webSearch: true }, { modelId: "edit-two", webSearch: true }], maintenanceModel: "edit-one" }) });
		assert(editedMade.ok, `saving the gateway to edit: ${editedMade.status}`);
		const edited = ((await editedMade.json()) as { gateway: { id: string } }).gateway;
		type SavedGateway = { label: string; roomModels: Array<{ modelId: string; webSearch: boolean }> };
		const readEdited = async () => (await (await authedFetch(`${gatewaysApi}/${edited.id}`)).json()) as SavedGateway;
		await look.openWindow(page, "settings");
		await goToPage(page, "AI models");
		await page.getByRole("button", { name: "Manage Edited gateway", exact: true }).click();
		await page.getByRole("menuitem", { name: "Edit gateway", exact: true }).click();
		const editWindow = page.locator(".provider-window");
		const nameField = editWindow.getByRole("textbox", { name: "Name", exact: true });
		await waitUntil(async () => (await nameField.inputValue()) === "Edited gateway", "Edit gateway shows the saved name");
		const otherWindow = await authedFetch(`${gatewaysApi}/${edited.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ label: "Edited gateway", roomModels: [{ modelId: "edit-one", webSearch: false }], maintenanceModel: "edit-one" }) });
		assert(otherWindow.ok, `[setup] another window switches web search off and removes a model: ${otherWindow.status}`);
		await nameField.fill("Renamed gateway");
		await editWindow.getByRole("button", { name: "Save", exact: true }).click();
		await editWindow.waitFor({ state: "detached", timeout: 5000 });
		const afterEdit = await readEdited();
		same([afterEdit.label, afterEdit.roomModels.map((model) => `${model.modelId}:${model.webSearch}`)], ["Renamed gateway", ["edit-one:false"]], "Edit gateway's Save renames it and leaves the models as another window saved them");
		// A save whose answer is held while its window is closed and the window opened again: the late answer
		// leaves the new window and what was typed in it alone, for Edit gateway and for the Models window.
		// The held rename lands in the end, so the gateway's row takes its name.
		let rowName = "Renamed gateway";
		for (const item of ["Edit gateway", "Models"]) {
			let held = false;
			let releaseSave = () => {};
			const saveReleased = new Promise<void>((done) => { releaseSave = done; });
			const holdSave = async (route: import("playwright").Route) => {
				if (route.request().method() !== "PUT") return route.fallback();
				held = true;
				await saveReleased;
				await route.continue();
			};
			await page.route(`**/api/persistent-agent-ai-profiles/gateways/${edited.id}`, holdSave);
			const openItem = async () => {
				await page.getByRole("button", { name: `Manage ${rowName}`, exact: true }).click();
				await page.getByRole("menuitem", { name: item, exact: true }).click();
				await editWindow.waitFor({ timeout: 5000 });
			};
			const saveButton = editWindow.locator(".provider-window-foot").getByRole("button", { name: "Save", exact: true });
			await openItem();
			if (item === "Edit gateway") {
				await waitUntil(async () => (await nameField.inputValue()) === "Renamed gateway", `${item}: the window shows the saved name`);
				await nameField.fill("Renamed in the first window");
			}
			await waitUntil(() => saveButton.isEnabled(), `${item}: Save can be pressed`);
			await saveButton.click();
			await waitUntil(async () => held, `${item}: the save is held`);
			await page.keyboard.press("Escape");
			// A name typed in Edit gateway is words until its save answers: Escape asks first.
			if (item === "Edit gateway") await page.locator(".confirm-dialog-backdrop").getByRole("button", { name: "Close without saving", exact: true }).click();
			await editWindow.waitFor({ state: "detached", timeout: 5000 });
			await openItem();
			if (item === "Edit gateway") {
				await waitUntil(async () => (await nameField.inputValue()) !== "", `${item}: the window opened again shows a name`);
				await nameField.fill("Typed in the second window");
			} else {
				await waitUntil(() => saveButton.isEnabled(), `${item}: the window opened again lists its models`);
			}
			const answered = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/persistent-agent-ai-profiles/gateways/${edited.id}` && response.request().method() === "PUT", { timeout: 10000 });
			releaseSave();
			await answered;
			await page.waitForLoadState("networkidle");
			same(await editWindow.count(), 1, `${item}: the first window's late answer leaves the window opened again open`);
			if (item === "Edit gateway") same(await nameField.inputValue(), "Typed in the second window", `${item}: the first window's late answer leaves what was typed in the second`);
			await page.unroute(`**/api/persistent-agent-ai-profiles/gateways/${edited.id}`, holdSave);
			await editWindow.locator(".provider-window-foot").getByRole("button", { name: "Cancel", exact: true }).click();
			await editWindow.waitFor({ state: "detached", timeout: 5000 });
			if (item === "Edit gateway") {
				rowName = "Renamed in the first window";
				await page.getByRole("button", { name: `Manage ${rowName}`, exact: true }).waitFor({ timeout: 5000 });
			}
		}
		await closeWindow(page);
	} finally {
		await browser.close();
	}
	console.log("  ok  Edit gateway's Save renames it and leaves the models another window saved since; a save's late answer leaves the window opened again and what was typed there alone; a gateway with a key saved here offers Sign out, which drops its key and keeps it; Remove provider in a provider's Models window asks first; it says it signs out only while a key saved here goes with it, not for a key from the environment, and Keep it removes nothing; the row's menu by keyboard: Enter to its first item, the arrows to Models, Tab out to its button, the Remove question's focus on Keep it and back in the menu after it; a new gateway after Back to another lists and adds that one's models only, and a failed one leaves none of them; all models' Images and Thinking go off, on and off again on a list where one model can't; Enter from Name puts the focus on the models step's first control, and Back puts it on Name again");
	console.log("provider remove question ui smoke passed");
} finally {
	provider.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
