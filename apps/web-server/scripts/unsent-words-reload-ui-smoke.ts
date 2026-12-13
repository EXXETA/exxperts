// What a person typed and didn't send is still in the box after a reload, in
// the room they were in and in one they had left. Words sent or cleared don't
// come back. On a shared server the words come back only to the person who
// typed them, and not once Forget closed the conversation they were typed in.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { useScratchHome } from "./size-limit-setup.js";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("unsent words reload smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-unsent-words-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
useScratchHome(tempHome);

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined;

async function startServer(): Promise<void> {
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
}

const requestJson = async (pathname: string) => {
	const response = await authedFetch(`${baseUrl}${pathname}`);
	return { status: response.status, body: await response.json() };
};

try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	const agents = await import("../src/persistent-agents.js");
	const makeRoom = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const agentId = makeRoom("Draft Room");
	const otherId = makeRoom("Other Room");
	await startServer();

	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await ctx.newPage();
		// Words the tab can keep never make the browser ask anything as the page goes.
		let leaveAsked = 0;
		page.on("dialog", (dialog) => {
			leaveAsked += 1;
			void dialog.dismiss();
		});
		const box = page.locator("textarea").first();
		const openRoom = async (id: string) => {
			await page.goto(`${baseUrl}/#/room/${id}`);
			await page.waitForURL(`**/#/room/${id}`);
			await page.locator('button[title="Send"]').first().waitFor({ timeout: 30_000 });
		};
		const reload = async () => {
			await page.reload();
			await page.locator('button[title="Send"]').first().waitFor({ timeout: 30_000 });
		};
		const boxHas = async (text: string, what: string) => {
			let seen = "";
			await waitUntil(async () => (seen = await box.inputValue()) === text, what, 5_000).catch((error: Error) => { throw new Error(`${error.message}; the box has "${seen}"`, { cause: error }); });
		};

		await openAppHome(page, baseUrl);
		await openRoom(agentId);
		await box.fill("Half a message to the team");
		await reload();
		await boxHas("Half a message to the team", "the words typed are in the box after a reload");

		await openRoom(otherId);
		await boxHas("", "the other room's box is empty");
		await box.fill("Words for the other room");
		await reload();
		await boxHas("Words for the other room", "the other room has its own words after a reload");
		await page.goto(`${baseUrl}/#/rooms`);
		for (let i = 0; i < 2; i++) {
			await page.reload();
			await page.getByRole("heading", { level: 1, name: /^(All rooms|Welcome to exxperts)$/ }).waitFor({ timeout: 30_000 });
		}
		await openRoom(agentId);
		await boxHas("Half a message to the team", "the room left before the reloads still has its words");

		const asked = gateway.asked;
		await sendFromBox(page);
		await waitUntil(() => gateway.asked > asked, "the message is sent");
		await waitForTurnSettled(requestJson, agentId, "the answer has ended");
		await reload();
		await page.locator(".bubble-row.user", { hasText: "Half a message to the team" }).first().waitFor({ timeout: 10_000 });
		await boxHas("", "a message sent is not in the box after a reload");

		await openRoom(otherId);
		await boxHas("Words for the other room", "the other room still has its words");
		await box.fill("");
		await reload();
		await boxHas("", "cleared words do not come back");
		assert(leaveAsked === 0, "a reload with words the tab can keep asks nothing");
		await ctx.close();

		// Words too many for the tab to keep: the browser asks before the page goes, and they are still in the box for
		// the person who stays.
		const crowded = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const full = await crowded.newPage();
		const fullAsked: string[] = [];
		full.on("dialog", (dialog) => {
			fullAsked.push(dialog.type());
			void dialog.dismiss();
		});
		const fullBox = full.locator("textarea").first();
		await openAppHome(full, baseUrl);
		await full.goto(`${baseUrl}/#/room/${otherId}`);
		await full.locator('button[title="Send"]').first().waitFor({ timeout: 30_000 });
		const many = "word ".repeat(1_100_000);
		await fullBox.fill(many);
		await full.reload({ timeout: 5_000 }).catch(() => {});
		assert(fullAsked.includes("beforeunload"), "the browser asks before a reload that would lose words the tab can't keep");
		assert((await fullBox.inputValue()).length === many.length, "the words the tab can't keep are still in the box after staying");
		await crowded.close();

		// The desktop app's window would neither close nor quit on such a prompt, so there it never comes.
		const desktopApp = await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version()} Safari/537.36 ExxpertsDesktop/0.0.0` });
		const appPage = await desktopApp.newPage();
		const appAsked: string[] = [];
		appPage.on("dialog", (dialog) => {
			appAsked.push(dialog.type());
			void dialog.dismiss();
		});
		await openAppHome(appPage, baseUrl);
		await appPage.goto(`${baseUrl}/#/room/${otherId}`);
		await appPage.locator('button[title="Send"]').first().waitFor({ timeout: 30_000 });
		await appPage.locator("textarea").first().fill(many);
		await appPage.reload({ timeout: 10_000 }).catch(() => {});
		assert(appAsked.length === 0, "the desktop app asks nothing before a reload, even with words the tab can't keep");
		await desktopApp.close();

		// Something else in their place keeps no room from opening.
		const damaged = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		await damaged.addInitScript(() => sessionStorage.setItem("exxperts-unsent-words", JSON.stringify({ person: null, drafts: [1, ["draft-room", {}], { 0: "draft-room", 1: { box: { text: "x" } } }] })));
		const opened = await damaged.newPage();
		await openAppHome(opened, baseUrl);
		await opened.goto(`${baseUrl}/#/room/${otherId}`);
		await opened.locator("textarea").first().waitFor({ timeout: 10_000 }).catch(() => { throw new Error("a room opens when the kept words can't be read"); });
		await damaged.close();

		// A page that could not learn who is signed in keeps no words: the browser asks before it goes, and once the
		// person leaves all the same, twice in a row unknown, nobody's words come back.
		const unread = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		await unread.route("**/api/remote/client-context", (route) => route.abort());
		const unknown = await unread.newPage();
		const unknownAsked: string[] = [];
		let leaveAnyway = false;
		unknown.on("dialog", (dialog) => {
			unknownAsked.push(dialog.type());
			void (leaveAnyway ? dialog.accept() : dialog.dismiss());
		});
		await openAppHome(unknown, baseUrl);
		await unknown.goto(`${baseUrl}/#/room/${otherId}`);
		await unknown.locator('button[title="Send"]').first().waitFor({ timeout: 30_000 });
		await unknown.locator("textarea").first().fill("Nobody's words");
		await unknown.reload({ timeout: 5_000 }).catch(() => {});
		assert(unknownAsked.includes("beforeunload"), "the browser asks before a reload that would lose words a page that doesn't know its person can't keep");
		assert(await unknown.locator("textarea").first().inputValue() === "Nobody's words", "those words are still in the box after staying");
		leaveAnyway = true;
		await unknown.reload();
		await unknown.locator("textarea").first().waitFor({ timeout: 30_000 });
		assert(await unknown.locator("textarea").first().inputValue() === "", "words typed on a page that did not know its person do not come back");
		await unread.close();

		// A shared server, as the page is told of one: who is signed in changes between two loads of the same tab.
		const shared = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		let person = "anna";
		await shared.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: person, name: person, admin: false }, signOut: "/oauth2/sign_out?rd=x" }) }));
		const tab = await shared.newPage();
		const tabBox = tab.locator("textarea").first();
		await openAppHome(tab, baseUrl);
		await tab.goto(`${baseUrl}/#/room/${otherId}`);
		await tabBox.fill("Anna's unsent words");
		await tab.reload();
		await tabBox.waitFor({ timeout: 30_000 });
		assert(await tabBox.inputValue() === "Anna's unsent words", "the same person has their words after a reload");
		person = "ben";
		await tab.reload();
		await tabBox.waitFor({ timeout: 30_000 });
		assert(await tabBox.inputValue() === "", "another person signed in to the same tab does not get them");
		person = "anna";
		await tab.reload();
		await tabBox.waitFor({ timeout: 30_000 });
		assert(await tabBox.inputValue() === "", "the words are gone once another person has been there");

		// Forget pressed elsewhere closes the conversation the words were typed in, while this page is reloaded on Home.
		const home = async () => {
			await tab.goto(`${baseUrl}/#/rooms`);
			await tab.reload();
			await tab.getByRole("heading", { level: 1, name: /^(All rooms|Welcome to exxperts)$/ }).waitFor({ timeout: 30_000 });
		};
		const reopened = async () => {
			await tab.goto(`${baseUrl}/#/room/${agentId}`);
			await tabBox.waitFor({ timeout: 30_000 });
			return tabBox.inputValue();
		};
		await home();
		await reopened();
		await tabBox.fill("Words for a conversation that goes");
		await home();
		assert(await reopened() === "Words for a conversation that goes", "the words come back to a conversation still there");
		await home();
		const thread = async () => ((await requestJson("/api/persistent-agents")).body as Array<{ id: string; runtime: { activeThreadId?: string } }>).find((room) => room.id === agentId)?.runtime.activeThreadId;
		const conversationId = await thread();
		await waitUntil(async () => (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/memento`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId }) })).ok, "the conversation is forgotten");
		assert(await reopened() === "", "words typed in a forgotten conversation do not come back");

		// Sign out leaves none of them in the tab.
		const kept = () => tab.evaluate(() => sessionStorage.getItem("exxperts-unsent-words"));
		await shared.route("**/oauth2/sign_out?**", (route) => route.fulfill({ contentType: "text/html", body: "Signed out" }));
		await shared.route("**/api/session/sign-out", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) }));
		await tabBox.fill("Words at the sign-out");
		await tab.evaluate(() => window.dispatchEvent(new Event("pagehide")));
		assert((await kept())?.includes("Words at the sign-out"), "the words are kept as the page goes away");
		await tab.goto(`${baseUrl}/#/rooms`);
		await tab.getByRole("button", { name: "Sign out", exact: true }).click();
		await tab.getByText("Signed out", { exact: true }).waitFor({ timeout: 30_000 });
		assert(await kept() === null, "Sign out leaves no unsent words in the tab");
		await shared.close();
	} finally {
		await browser.close();
	}
	console.log("unsent-words-reload smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-5000));
	throw error;
} finally {
	gateway.server.closeAllConnections?.();
	gateway.server.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
