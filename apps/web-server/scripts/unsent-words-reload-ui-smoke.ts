// What a person typed and didn't send is still in the box after a reload, in
// the room they were in and in one they had left. Words sent or cleared don't
// come back. On the person's own computer or phone they outlive the window too. On a
// shared server the words come back only to the person who typed them, and not
// once Forget closed the conversation they were typed in.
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
	const temporaryId = String((await (await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Temporary chat", userName: "Synthetic User", temporary: true }) })).json()).agent.agentId);

	const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP exxperts-lan.test 127.0.0.1"] });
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
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
			// Its frame hands the keys and the words over to the room: a box emptied by this check between the two was empty anyway, and got its words after.
			await page.locator(".room-frame").waitFor({ state: "detached" });
		};
		const reload = async () => {
			await page.reload();
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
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
			await page.getByRole("heading", { level: 1, name: /^(All rooms|Welcome to exxperts|What should we do first\?)$/ }).waitFor({ timeout: 30_000 });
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

		// The window is closed, or the app ended without a word: another one has the words again, in both rooms. While a
		// window is open they are its own, and words sent or cleared stay away.
		// The same where a phone opens exxperts over plain http, which has neither locks nor random ids.
		const lan = await browser.newPage();
		await lan.goto(`http://exxperts-lan.test:${port}`);
		assert(await lan.evaluate(() => navigator.locks === undefined && crypto.randomUUID === undefined && typeof BroadcastChannel === "function"), "what plain http takes away, and what it leaves");
		await lan.close();
		for (const plainHttp of [false, true]) {
			const own = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			// Values, not getters: tsx wraps a function here in a helper the page does not have.
			if (plainHttp) await own.addInitScript(() => { Object.defineProperty(Navigator.prototype, "locks", { value: undefined }); Object.defineProperty(Crypto.prototype, "randomUUID", { value: undefined }); });
			const at = async (id: string, first = false) => {
				const window = await own.newPage();
				if (first) await openAppHome(window, baseUrl);
				await window.goto(`${baseUrl}/#/room/${id}`);
				await window.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
				return window;
			};
			const words = (window: typeof page) => window.locator(".workbench:not(.room-frame) textarea").first();
			const holds = (window: typeof page, text: string, what: string) => waitUntil(async () => await words(window).inputValue() === text, what, 5_000);
			const one = await at(agentId, true);
			await words(one).fill("Begun before the window closed");
			await one.goto(`${baseUrl}/#/room/${otherId}`);
			await one.locator(".topbar").getByText("Other Room", { exact: true }).first().waitFor();
			await words(one).fill("And in the other room");
			// Longer than the page takes to keep what is typed: it has no last moment of its own here.
			await one.waitForTimeout(3_000);
			const beside = await at(otherId);
			await beside.waitForTimeout(500);
			assert(await words(beside).inputValue() === "", "a second window doesn't take the words of one still open");
			await beside.close();
			await one.close({ runBeforeUnload: false });
			const two = await at(otherId);
			await holds(two, "And in the other room", "the words are there again in a new window");
			await two.goto(`${baseUrl}/#/room/${agentId}`);
			await holds(two, "Begun before the window closed", "so are the ones in a room left before");
			await words(two).fill("");
			await two.waitForTimeout(3_000);
			await two.close();
			const three = await at(agentId);
			await three.waitForTimeout(500);
			assert(await words(three).inputValue() === "", "cleared words don't come back in a new window");
			await three.goto(`${baseUrl}/#/room/${otherId}`);
			await holds(three, "And in the other room", "the others wait on");
			// Two messages to one room, begun in two windows, both closed since: neither is lost.
			await words(three).fill("approve");
			await three.waitForTimeout(3_000);
			const four = await at(otherId);
			await words(four).fill("Do not approve");
			await four.waitForTimeout(3_000);
			await three.close();
			await four.close();
			const five = await at(otherId);
			await holds(five, "approve\n\nDo not approve", "both are in the box, also where one's words stand inside the other's");
			// A temporary chat goes as exxperts closes: its words outlive a reload, and stand nowhere once the window is closed.
			await five.goto(`${baseUrl}/#/room/${temporaryId}`);
			await five.locator(".topbar").getByText("Temporary chat", { exact: true }).first().waitFor();
			await words(five).fill("My secret is a vixen");
			await five.waitForTimeout(3_000);
			assert(!await five.evaluate(() => JSON.stringify({ ...localStorage }).includes("vixen")), "the words of a temporary chat aren't kept for the next window");
			await five.reload();
			await holds(five, "My secret is a vixen", "they are there after a reload");
			await words(five).fill("");
			await own.close();
		}

		// Sent during an answer on a connection that carries nothing any more, as another window takes the room: once this
		// window has the room back, the message still waits there and the room holds it.
		const takenFrom = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const first = await takenFrom.newPage();
		let lineDead = false;
		let tellTaken = () => {}, cutLine = () => {}, linesOpened = 0;
		await first.routeWebSocket(/\/ws(\?|$)/, (ws) => {
			const toServer = ws.connectToServer();
			ws.onMessage((frame) => { if (!lineDead) toServer.send(frame); });
			toServer.onMessage((frame) => ws.send(frame));
			linesOpened += 1;
			cutLine = () => { void toServer.close(); void ws.close(); };
			tellTaken = () => { ws.send(JSON.stringify({ type: "error", code: "room_displaced", message: "This room is now open in another window." })); void toServer.close(); void ws.close(); };
		});
		await openAppHome(first, baseUrl);
		await first.goto(`${baseUrl}/#/room/${otherId}`);
		await first.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
		const heldFiles = () => fs.readdirSync(tempRoot, { recursive: true, encoding: "utf-8" }).filter((name) => /held-messages.*\.json$/.test(name)).map((name) => fs.readFileSync(path.join(tempRoot, name), "utf-8")).join("");
		// The same when they leave the room instead, and come back to it later.
		for (const [text, way] of [["Written while it answers", "Open here"], ["Written before leaving", "leaving"]] as const) {
			let answerNow = () => {};
			gateway.answers = new Promise<void>((resolve) => { answerNow = resolve; });
			const askedBefore = gateway.asked;
			await first.locator("textarea").first().fill(`A question that takes a while (${way})`);
			await sendFromBox(first);
			await waitUntil(() => gateway.asked > askedBefore, "the answer runs");
			lineDead = true;
			await first.locator("textarea").first().fill(text);
			await sendFromBox(first);
			const waits = first.locator("[data-queued-id]", { hasText: text });
			await waits.waitFor({ timeout: 10_000 });
			tellTaken();
			const openHere = first.getByRole("button", { name: "Open here" });
			await openHere.waitFor({ timeout: 30_000 });
			lineDead = false;
			if (way === "Open here") await openHere.click();
			else {
				await first.locator(".sidebar-home-btn").click();
				await openHere.waitFor({ state: "detached", timeout: 30_000 });
				await first.evaluate((id) => { window.location.hash = `#/room/${id}`; }, otherId);
			}
			await openHere.waitFor({ state: "detached", timeout: 30_000 });
			await waitUntil(() => heldFiles().includes(text), `the room holds the message the connection never carried (${way})`, 10_000);
			await waits.waitFor({ timeout: 10_000 });
			assert(await waits.count() === 1, `the message still waits in the window that wrote it (${way})`);
			answerNow();
			gateway.answers = Promise.resolve();
			await waitForTurnSettled(requestJson, otherId, "the slow answer has ended");
			await waits.hover();
			await waits.getByRole("button", { name: "Remove" }).click();
			await waitUntil(() => !heldFiles().includes(text), "removed, the room holds it no more");
		}
		// Typed on while Open here brings the room back, or as a lost connection comes back by itself, each key is still
		// there: the box is drawn anew in the step that reads it, also where the page is slow to draw (its scheduler's steps
		// come late here).
		for (const way of ["Open here", "a lost connection"]) {
			const words = first.locator("textarea").first(), typed = "abcdefghijklmnopqrstuvwxyz0123456789".repeat(4);
			const openHere = first.getByRole("button", { name: "Open here" });
			await words.fill("");
			const before = linesOpened;
			if (way === "Open here") { tellTaken(); await openHere.waitFor({ timeout: 30_000 }); }
			await first.evaluate(() => {
				const post = MessagePort.prototype.postMessage;
				MessagePort.prototype.postMessage = function (this: MessagePort, ...step: unknown[]) { setTimeout(() => Reflect.apply(post, this, step), 150); };
			});
			if (way === "Open here") await openHere.click(); else cutLine();
			await words.focus();
			await first.keyboard.type(typed, { delay: 25 });
			await waitUntil(() => linesOpened > before, `the room is connected again (${way})`, 30_000);
			await first.waitForTimeout(700);
			assert(await words.inputValue() === typed, `every key typed as the room opens stays in its box (${way}), got ${JSON.stringify(await words.inputValue())}`);
			await words.fill("");
			await first.reload();
			await first.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
		}
		await takenFrom.close();

		// Sent just before a reload or as the window closes, a message may never reach the room: the next page shows it
		// not sent, once, and Try again sends it. One the room took is never shown again as not sent.
		const leaving = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		let carries = true;
		await leaving.routeWebSocket(/\/ws(\?|$)/, (ws) => {
			const toServer = ws.connectToServer();
			ws.onMessage((frame) => { if (carries) toServer.send(frame); });
			toServer.onMessage((frame) => ws.send(frame));
		});
		const roomIn = async (window: typeof page) => window.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
		const shownAs = (window: typeof page, text: string) => ({ sent: window.locator(".bubble-row.user:not(.queued)", { hasText: text }), not: window.locator("[data-queued-id][data-not-sent]", { hasText: text }) });
		let leaver = await leaving.newPage();
		await openAppHome(leaver, baseUrl);
		await leaver.goto(`${baseUrl}/#/room/${agentId}`);
		await roomIn(leaver);
		for (const [text, away] of [["Sent as the page reloads", "a reload"], ["Sent as the window closes", "a closed window"]] as const) {
			carries = false;
			await leaver.locator("textarea").first().fill(text);
			await sendFromBox(leaver);
			await shownAs(leaver, text).sent.waitFor({ timeout: 10_000 });
			// Longer than the page takes to keep what it has.
			await leaver.waitForTimeout(3_000);
			carries = true;
			if (away === "a reload") await leaver.reload();
			else {
				const next = await leaving.newPage();
				await leaver.close({ runBeforeUnload: false });
				leaver = next;
				await openAppHome(leaver, baseUrl);
				await leaver.goto(`${baseUrl}/#/room/${agentId}`);
			}
			await roomIn(leaver);
			const shown = shownAs(leaver, text);
			await shown.not.waitFor({ timeout: 10_000 }).catch(async (error) => { throw new Error(`after ${away} the message shows as not sent; the room reads: ${(await leaver.locator("main").innerText()).slice(-400)}`, { cause: error }); });
			assert(await shown.not.count() === 1 && await shown.sent.count() === 0, `after ${away} the message shows once, not as sent`);
			await waitUntil(() => heldFiles().includes(text), `the room holds it after ${away}`);
			const askedThen = gateway.asked;
			await shown.not.getByRole("button", { name: "Try again" }).click();
			await waitUntil(() => gateway.asked > askedThen, "Try again sends it");
			await waitForTurnSettled(requestJson, agentId, "its answer has ended");
			await leaver.reload();
			await roomIn(leaver);
			await shown.sent.waitFor({ timeout: 10_000 });
			await leaver.waitForTimeout(500);
			assert(await shown.sent.count() === 1 && await shown.not.count() === 0, "sent and answered, it stands there once after a reload");
		}
		await leaving.close();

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
		await full.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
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
		await appPage.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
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
		await unknown.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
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

		// Forget pressed elsewhere closes the conversation the words were typed in, while this page is reloaded on All rooms.
		const home = async () => {
			await tab.goto(`${baseUrl}/#/rooms`);
			await tab.reload();
			await tab.getByRole("heading", { level: 1, name: /^(All rooms|Welcome to exxperts|What should we do first\?)$/ }).waitFor({ timeout: 30_000 });
		};
		const reopened = async () => {
			await tab.goto(`${baseUrl}/#/room/${agentId}`);
			// The room's own box, not its frame's while it opens.
			const box = tab.locator(".workbench:not(.room-frame) textarea").first();
			await box.waitFor({ timeout: 30_000 });
			return box.inputValue();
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
		assert(await tab.evaluate(() => Object.keys(localStorage).every((key) => !key.startsWith("exxperts-left-words"))), "on a shared server no copy outlives the tab");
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
