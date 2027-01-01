// Settings, Web search is one choice: each AI's own search, DuckDuckGo, one's own, or none.
//
// Out of the box the AI's own is chosen, also beside a DuckDuckGo saved before. A press saves what the choice stands for,
// and every other choice ends the AI's own search. Who had chosen their own search or none before keeps it, with
// ChatGPT's own search beside it in a line that offers to end that too. A save that is refused moves nothing, and a phone
// reads the choice without changing it.
//
// Set WEB_SEARCH_SHOTS to a folder for pictures.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { answered, closeWindow, DARK, desktop, goToPage, LIGHT, lookPages, phone, same } from "./settings-look-smoke-parts.js";
import { openSettingsFromPhoneBar } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);
if (!fs.existsSync(chromium.executablePath())) {
	console.log("web search choice ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-web-search-choice-"));
const home = path.join(temp, "home"), app = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent");
const agentsRoot = path.join(app, "personalized-agents"), file = path.join(app, "web-search.json");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = process.env.USERPROFILE = home;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
createPersistentAgentFromScaffoldInput({ displayName: "Search Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const env = smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv;
delete env.EXXETA_SEARCH_PROVIDER;
delete env.EXXETA_SEARCH_BASE_URL;
const server = startSmokeServer({ env });
const { openPage, openWindow } = lookPages({ baseUrl, room: "Search Room" });
const saved = (): unknown => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
const save = (settings: object | null): void => (settings ? fs.writeFileSync(file, JSON.stringify(settings)) : fs.rmSync(file, { force: true }));

const group = (page: Page) => page.locator(".settings-dialog-pane").getByRole("radiogroup", { name: "Web search" });
const chosen = async (page: Page): Promise<string> => ((await group(page).locator("label:has(input:checked)").textContent()) ?? "").trim();
const press = (page: Page, name: string) => group(page).locator("label").filter({ hasText: name }).click();
async function open(page: Page): Promise<void> {
	await openWindow(page, "settings");
	await goToPage(page, "Web search");
	await answered(page, "Web search");
	await page.mouse.move(5, 5);
}
async function reopen(page: Page, settings: object | null): Promise<void> {
	await closeWindow(page);
	save(settings);
	await open(page);
}

async function run(browser: Browser): Promise<void> {
	const page = await openPage(browser, desktop(1440, 900, LIGHT));
	const line = (text: string) => page.locator(".settings-dialog-pane").getByText(text);
	await open(page);
	same(await group(page).locator("label").allInnerTexts(), ["The AI's own", "DuckDuckGo", "Your own", "Off"], "the choices");
	same([await chosen(page), saved()], ["The AI's own", null], "out of the box");
	same(await page.locator(".settings-dialog-pane [type=checkbox]").count(), 0, "no second switch");
	await reopen(page, { provider: "duckduckgo" });
	same(await chosen(page), "The AI's own", "beside a DuckDuckGo saved before");

	await press(page, "DuckDuckGo");
	await waitUntil(async () => (await chosen(page)) === "DuckDuckGo", "DuckDuckGo chosen");
	same(saved(), { provider: "duckduckgo", providerSearch: false }, "DuckDuckGo for every room");
	await press(page, "Off");
	await waitUntil(async () => (await chosen(page)) === "Off", "Off chosen");
	same(saved(), { provider: "disabled", providerSearch: false }, "Off turns off every search");
	same(await line("ChatGPT uses its own search").count(), 0, "nothing searches beside it");
	await press(page, "Your own");
	await page.locator("#web-search-base-url").fill("http://127.0.0.1:9");
	same((saved() as { provider: string }).provider, "disabled", "one's own waits for its address");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await waitUntil(async () => (saved() as { provider: string }).provider === "searxng", "one's own saved");
	same(saved(), { provider: "searxng", baseUrl: "http://127.0.0.1:9", providerSearch: false }, "one's own for every room");
	await press(page, "The AI's own");
	await waitUntil(async () => (await chosen(page)) === "The AI's own", "the AI's own chosen");
	same(saved(), { provider: "duckduckgo", baseUrl: "http://127.0.0.1:9", providerSearch: true }, "the AI's own, with the address kept");

	// Saved before this was one choice.
	await reopen(page, { provider: "disabled" });
	same(await chosen(page), "Off", "an Off from before stays");
	await line("ChatGPT uses its own search").waitFor();
	await page.getByRole("button", { name: "Turn off too" }).click();
	await line("ChatGPT uses its own search").waitFor({ state: "detached" });
	same(saved(), { provider: "disabled", providerSearch: false }, "ended with one press");
	await reopen(page, { provider: "searxng", baseUrl: "http://127.0.0.1:9" });
	await page.getByRole("button", { name: "Use your own too" }).waitFor();
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await line("Saved. The next search uses it.").waitFor();
	same((saved() as { providerSearch?: boolean }).providerSearch, undefined, "the address saved again decides nothing about ChatGPT");

	await page.route("**/api/settings/web-search", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Not saved." }) }) : route.fallback()));
	await press(page, "Off");
	await line("Not saved.").waitFor();
	same([await chosen(page), (saved() as { provider: string }).provider], ["Your own", "searxng"], "a refused save moves nothing");
	await page.context().close();

	const away = await openPage(browser, phone(LIGHT));
	save(null);
	await away.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false }) }));
	await away.reload();
	await openSettingsFromPhoneBar(away);
	await goToPage(away, "Web search");
	await away.getByText("The AI's own search. DuckDuckGo steps in for an AI without one.").waitFor();
	same(await group(away).count(), 0, "a phone only reads it");
	await away.context().close();

	for (const [name, options] of Object.entries({ desktop: desktop(1280, 800, LIGHT), "desktop-dark": desktop(1280, 800, DARK), phone: phone(LIGHT), "phone-dark": phone(DARK) })) {
		save(null);
		const each = await openPage(browser, { ...options, deviceScaleFactor: 2 });
		await open(each);
		for (const label of (await group(each).locator("label").all())) {
			const cut = await label.evaluate((element) => element.scrollWidth > element.clientWidth + 1 || element.getBoundingClientRect().right > innerWidth);
			same(cut, false, `${name}: ${await label.textContent()} fits`);
		}
		const shots = process.env.WEB_SEARCH_SHOTS;
		if (shots) {
			fs.mkdirSync(shots, { recursive: true });
			await each.screenshot({ path: path.join(shots, `${name}.png`) });
			if (name === "desktop") {
				await reopen(each, { provider: "disabled" });
				await each.screenshot({ path: path.join(shots, "off-from-before.png") });
			}
		}
		await each.context().close();
	}
}

try {
	await waitForServer(server, baseUrl, { tries: 100 });
	const ok = await authedFetch(`${baseUrl}/api/settings/web-search`);
	same(ok.status, 200, "the server answers");
	const browser = await chromium.launch();
	try {
		await run(browser);
	} finally {
		await browser.close();
	}
	console.log("web search choice ui smoke passed");
} finally {
	await stopSmokeServer(server);
	fs.rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
