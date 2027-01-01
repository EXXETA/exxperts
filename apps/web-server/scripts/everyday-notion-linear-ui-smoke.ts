// Notion and Linear among the everyday apps, in the app with a stand-in for
// both services and a scripted model:
// - the link a room writes opens the window; one press signs in, in the
//   browser, and the app is on in that room; a sign-in the person refuses says
//   so, leaves one connector, and the next press goes on with that one;
// - a new page and a change of one are asked about in plain words, with the
//   page's name and what is taken out and put in; a no changes nothing;
// - the same for an issue; no lasting answer is offered;
// - the app's page lists what rooms did, and the finder finds it;
// - the list of connectors names neither, a search for it opens the same
//   window; one added from that list before counts as connected.
//
// SERVICE_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { putStandInBrowser, startServicesStandIn } from "./everyday-services-stand-in.mjs";
import { startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath()) || process.platform === "win32") {
	console.log("everyday notion and linear ui smoke skipped (Chromium not installed, or Windows, where the sign-in's browser opens by its full path)");
	process.exit(0);
}
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.SERVICE_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-notion-linear-"));
putStandInBrowser(folder);
const services = await startServicesStandIn();
const world = await startEverydayWorld({ env: { PATH: `${folder}${path.delimiter}${process.env.PATH}`, EXXPERTS_NOTION_STAND_IN: services.notionUrl, EXXPERTS_LINEAR_STAND_IN: services.linearUrl } });
const send = async (pathname: string, method: string, body?: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
const connectors = async (): Promise<any[]> => (await send("/api/mcp/status", "GET")).servers;
const changes = () => services.calls.filter(({ tool }) => /create|update|save/.test(tool));
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
page.setDefaultTimeout(20_000);
const shot = async (what: string) => {
	if (!shots) return;
	for (const [look, width, colorScheme] of [["light", 1280, "light"], ["phone-dark", 390, "dark"]] as const) {
		await page.setViewportSize({ width, height: 844 });
		await page.emulateMedia({ colorScheme });
		await page.waitForTimeout(1_000);
		await page.screenshot({ path: path.join(shots, `${what}-${look}.png`) });
	}
	await page.setViewportSize({ width: 1280, height: 860 });
	await page.emulateMedia({ colorScheme: "light" });
};
try {
	const roomId = (await send("/api/persistent-agents", "POST", { displayName: "Garden house", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const panel = page.locator(".ask-panel");
	const say = async (text: string) => {
		await page.locator("textarea").first().fill(text);
		await page.locator("textarea").first().press("Enter");
	};
	const press = async (name: RegExp, then: string) => {
		const button = panel.getByRole("button", { name });
		await button.waitFor();
		await page.waitForTimeout(1_200);
		await button.click();
		await page.getByText(then).last().waitFor();
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();

	const dialog = page.locator(".everyday-window");
	services.signIn.refuse = true;
	await say("Write a packing list in Notion");
	await page.locator('.md a[href="#connect-notion"]').click();
	await dialog.getByRole("heading", { name: "Connect Notion" }).waitFor();
	await shot("1-connect");
	await dialog.getByRole("button", { name: "Sign in with Notion" }).click();
	await dialog.getByText("You closed the sign-in without allowing it.").waitFor();
	await dialog.getByRole("button", { name: "Close" }).click();
	assert.equal((await connectors()).length, 1);
	services.signIn.refuse = false;
	await page.locator('.md a[href="#connect-notion"]').click();
	// Added but never signed in to: the window offers it for this room, or goes on with it.
	await dialog.getByRole("button", { name: "Sign in with Notion" }).click();
	await dialog.getByText("Notion is connected").waitFor();
	const [notion] = await connectors();
	assert.equal((await connectors()).length, 1, "a second try added a second connector");
	assert.deepEqual([notion.name, notion.everyday.app, notion.everyday.alwaysAsks], ["notion", "notion", ["notion-create-pages", "notion-update-page"]]);
	assert.ok(services.registered.length > 0, "exxperts didn't register itself");
	await shot("2-connected");
	await dialog.getByRole("button", { name: "Close" }).click();
	row("one press signs in to Notion, a refused sign-in says so, and the next goes on with it");

	await say("Write a packing list in Notion");
	await panel.getByText("Create this page in Notion?").waitFor();
	for (const words of ["Packing list", "Tape measure", "The room names no place for it"]) await panel.getByText(words).first().waitFor();
	assert.equal(await panel.getByRole("button", { name: /always/i }).count(), 0);
	await shot("3-new-page");
	await press(/^Not now/, "Nothing changed in Notion.");
	assert.equal(changes().length, 0, "a no wrote a page");
	await say("Write a packing list in Notion");
	await press(/^Create/, "The packing list is in Notion.");
	assert.deepEqual(changes().map(({ tool }) => tool), ["notion-create-pages"]);
	await page.waitForTimeout(1_500);
	await say("Note the paint in Notion");
	await panel.getByText("Change this page in Notion?").waitFor();
	for (const words of ["Garden house: what to buy", "Paint: not chosen yet", "Paint: linseed oil, dark green"]) await panel.getByText(words).first().waitFor();
	await shot("4-change-page");
	await press(/^Change/, "The page has the paint now.");
	assert.equal(changes().length, 2);
	await page.waitForTimeout(1_500);
	await shot("5-done");
	row("a new page and a change of one are asked about in plain words, and a no changes nothing");

	const linear = await send("/api/everyday-apps/linear", "POST", {});
	assert.deepEqual([linear.name, linear.summary], ["linear", { signIn: true }]);
	await send("/api/mcp/servers/linear/login", "POST", {});
	for (let at = 0; at < 60 && !(await connectors()).find(({ name }) => name === "linear")?.auth.hasStoredTokens; at += 1) await page.waitForTimeout(250);
	await send(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: "linear" });
	await say("Add the wood in Linear");
	await panel.getByText("Create this issue in Linear?").waitFor();
	await panel.getByText("Your team can see it at once.").waitFor();
	await shot("6-new-issue");
	await press(/^Create/, "The issue is saved.");
	await page.waitForTimeout(1_500);
	await say("Make the paint urgent in Linear");
	await panel.getByText("Change this issue in Linear?").waitFor();
	for (const words of ["Choose the paint (GAR-12)", "urgent", "Priority until now", "medium", "Due date"]) await panel.getByText(words).first().waitFor();
	await shot("6-change-issue");
	await press(/^Change/, "The issue is saved.");
	assert.deepEqual(changes().slice(2).map(({ tool, args }) => [tool, args.id ?? null]), [["save_issue", null], ["save_issue", "GAR-12"]]);
	row("an issue is written and changed the same way, by its name");

	await page.keyboard.press("ControlOrMeta+Comma");
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first().click();
	await page.locator(".connector-list [data-app=linear]").waitFor();
	await shot("7-connectors");
	const list = page.getByRole("region", { name: "Connector directory" });
	assert.equal(await list.getByText("Notion", { exact: true }).count() + await list.getByText("Linear", { exact: true }).count(), 0, "what is there is offered again");
	await page.locator("[data-app=notion] .connector-item-hit").click();
	const did = page.getByRole("region", { name: "What your rooms did" });
	await did.getByRole("button", { name: /^Created a page in Notion: “Packing list”/ }).waitFor();
	await did.getByRole("button", { name: /^Changed a page in Notion: “Garden house: what to buy”/ }).waitFor();
	assert.equal(await did.getByRole("listitem").count(), 2, "the one that got a no isn't there");
	await did.scrollIntoViewIfNeeded();
	await shot("8-what-rooms-did");
	await page.goto(`${world.baseUrl}/#/rooms`);
	await page.keyboard.press("ControlOrMeta+k");
	await page.getByRole("combobox", { name: "Find", exact: true }).fill("notion packing");
	await page.locator(".finder-row").filter({ hasText: "Garden house · Created a page in Notion" }).waitFor();
	await page.keyboard.press("Escape");
	row("Notion's page lists what rooms did there, and the finder finds it");

	for (const name of ["notion", "linear"]) await send(`/api/mcp/servers/${name}`, "DELETE");
	await send("/api/mcp/servers", "POST", { name: "notion", url: "https://mcp.notion.com/mcp" });
	assert.equal((await connectors()).find(({ name }) => name === "notion").everyday?.app, "notion", "one added by its web address isn't known as Notion");
	await page.goto(`${world.baseUrl}/#/room/${roomId}`);
	await page.reload();
	await page.getByPlaceholder("Ask Garden house").waitFor();
	await page.keyboard.press("ControlOrMeta+Comma");
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first().click();
	await page.locator(".connector-list [data-app=notion]").waitFor();
	await page.getByRole("button", { name: "More apps" }).click();
	await page.getByRole("button", { name: "Another Notion workspace" }).waitFor();
	await page.getByRole("searchbox", { name: "Search connectors" }).fill("linear");
	await list.getByRole("button", { name: /Linear/ }).click();
	await dialog.getByRole("heading", { name: "Connect Linear" }).waitFor();
	row("one added by its web address counts as Notion, and a search there opens the same window");

	assert.deepEqual(broken, [], "the page has no errors");
	assert.ok(!world.output().includes(services.key), "the key isn't in the server's output");
	assert.ok(!world.requests.some((request) => request.includes(services.key)), "the key isn't in what the model reads");
	console.log("everyday notion and linear ui smoke passed");
} finally {
	await browser.close();
	await world.close();
	await services.close();
	fs.rmSync(folder, { recursive: true, force: true });
}
process.exit(0);
