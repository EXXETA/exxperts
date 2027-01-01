// What a person's rooms sent and changed, on the connector's page, in the app with the real mail and calendar programs
// against stand-ins and a scripted model: each thing done stands there once, with its room and time, and opens to the
// whole letter; what got a no, what was only read and the other account's changes don't; what was forgotten is gone.
//
// DID_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { chooseInRoomMenu } from "./smoke-open-app.js";
import { classifyRemoteRoute } from "../src/remote-route-policy.js";
import { openSettingsFromPhoneBar } from "./smoke-open-app.js";
import { askForget, authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday rooms did ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.DID_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const world = await startEverydayWorld();
const send = async (pathname: string, method: string, body: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
page.setDefaultTimeout(20_000);
try {
	const roomId = (await send("/api/persistent-agents", "POST", { displayName: "Garden house", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const quiet = (await send("/api/persistent-agents", "POST", { displayName: "Quiet room", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const plain = (port: number) => ({ host: "127.0.0.1", port, security: "none" });
	const mail = await send("/api/everyday-apps/mail", "POST", { address: world.address, password: MAIL_PASSWORD, may: "write", servers: { imap: plain(world.mail.imapPort), smtp: plain(world.mail.smtpPort) } });
	const account = await send("/api/everyday-apps/calendar", "POST", { server: world.calendar.url, user: world.address, password: MAIL_PASSWORD, may: "write" });
	for (const { name } of [mail, account]) await send(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name });
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const shot = async (name: string) => {
		if (!shots) return;
		for (const [look, width, colorScheme] of [["light", 1280, "light"], ["phone-dark", 390, "dark"]] as const) {
			await page.setViewportSize({ width, height: 844 });
			await page.emulateMedia({ colorScheme });
			await page.waitForTimeout(1_300);
			await page.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		}
		await page.setViewportSize({ width: 1280, height: 860 });
		await page.emulateMedia({ colorScheme: "light" });
	};
	const say = async (text: string) => {
		await page.locator("textarea").first().fill(text);
		await page.locator("textarea").first().press("Enter");
	};
	const card = page.locator(".ask-panel");
	const press = async (name: RegExp) => {
		const button = card.getByRole("button", { name });
		for (const height of [860, 700]) {
			await page.setViewportSize({ width: 1280, height });
			const box = await button.boundingBox();
			assert.ok(box && box.y + box.height <= height, `the answer is in view at ${height} px`);
		}
		await page.setViewportSize({ width: 1280, height: 860 });
		await page.waitForTimeout(1_200);
		await button.click();
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();

	const list = async (name: string) => {
		const answer = await authedFetch(`${world.baseUrl}/api/everyday-apps/${encodeURIComponent(name)}/did`);
		return (await answer.json()) as { did: Array<{ room: { id: string; name: string }; step: { tool: string; parts: unknown[] }; action?: string }>; more: boolean };
	};
	const openPage = async (app: string) => {
		await page.keyboard.press("ControlOrMeta+Comma");
		await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first().click();
		await page.locator(`[data-app=${app}] .connector-item-hit`).click();
		await did.waitFor();
	};
	const did = page.getByRole("region", { name: "What your rooms did" });
	assert.deepEqual(await list(mail.name), { did: [], more: false });

	await say("Tell Tom that oak is fine");
	await card.waitFor();
	const asked = () => page.locator(".messages .bubble.user").last().evaluate((words) => {
		const { top, bottom } = words.getBoundingClientRect(), chat = words.closest(".messages")!.getBoundingClientRect();
		return top >= chat.top && bottom <= chat.bottom;
	});
	await waitUntil(asked, "the room's first message is in view over the question it led to");
	await press(/^Not now/);
	await page.getByText(/declined|Nothing was sent|not sent/i).last().waitFor();
	assert.deepEqual((await list(mail.name)).did, [], "a no is not in the list");
	await say("Tell Tom that oak it is");
	await press(/^Send/);
	await page.getByText(/^Sent "Re: /).last().waitFor();

	// The server takes the mail for Tom and turns Lea's address away: she didn't get it, in the chat and in the list.
	world.mail.faults.recipient = "lea";
	await say("Tell Tom and Lea that oak is here");
	await press(/^Send/);
	await page.getByText(/did NOT go there/).last().waitFor();
	delete world.mail.faults.recipient;
	await page.waitForTimeout(1_500);
	const [half] = (await list(mail.name)).did;
	assert.deepEqual(half!.step.parts.slice(0, 2), [{ kind: "who", label: "To", people: ["tom.reiter@example.org"] }, { kind: "line", label: "Refused by the mail server", value: "Lea <lea@example.org>" }], "it stands as sent to somebody who didn't get it");
	assert.match(await page.locator(".messages .wk-head").last().innerText(), /^Sent a mail to tom\.reiter@example\.org/m, "the chat says it went to her");
	await openPage("mail");
	await did.getByRole("button", { name: /^Sent a mail to/ }).first().click();
	await did.getByText("Refused by the mail server").waitFor();
	await did.scrollIntoViewIfNeeded();
	await shot("0-refused");
	await page.keyboard.press("Escape");
	await page.getByPlaceholder("Ask Garden house").waitFor();

	await say("Throw away the shop's mail");
	await press(/^Move to trash/);
	await page.locator(".ask-panel").waitFor({ state: "detached" });
	await say("Say yes to Tom's invitation");
	await press(/^Say yes/);
	await page.getByText(/^Said yes to Choose the wood/).waitFor();
	await page.waitForTimeout(1_500);
	const [mails, dates] = [(await list(mail.name)).did, (await list(account.name)).did];
	assert.deepEqual(mails.map(({ step, action }) => action ?? step.tool), ["move_to_trash", "send_mail", "send_mail"], "newest first, and each once");
	assert.deepEqual(dates.map(({ step }) => step.tool), ["answer_invitation"], "each account's page has its own");
	assert.ok(!JSON.stringify([mails, dates]).includes(MAIL_PASSWORD));

	await openPage("mail");
	await did.getByText(/^Moved to the trash:/).waitFor();
	const letter = did.getByRole("button", { name: /^Sent a mail to/ }).last();
	await letter.click();
	for (const shown of ["tom.reiter@example.org", "oak it is"]) await did.getByText(shown).first().waitFor();
	await did.scrollIntoViewIfNeeded();
	await shot("1-mail");
	assert.equal(await did.getByText("oak is fine").count(), 0);
	const toTheList = page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first();
	await toTheList.click();
	await page.locator("[data-app=mail] .connector-item-hit").click();
	await letter.click();
	await did.getByRole("link", { name: "Open Garden house" }).click();
	await page.getByPlaceholder("Ask Garden house").waitFor();
	await openPage("calendar");
	await did.getByText(/^Said yes to/).waitFor();
	await did.scrollIntoViewIfNeeded();
	await shot("2-calendar");
	row("what was sent, thrown away and answered stands on its account's page once, with the whole letter, and a no doesn't");

	const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	phone.setDefaultTimeout(20_000);
	await phone.route("**/api/remote/client-context", (route) => route.fulfill({ json: { remote: true, sharedServer: false } }));
	await phone.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await openSettingsFromPhoneBar(phone);
	await phone.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors/ }).first().click();
	await phone.locator(".connector-item-hit").filter({ hasText: /Mail/ }).first().click();
	const there = phone.getByRole("region", { name: "What your rooms did" });
	await there.getByRole("button", { name: /^Sent a mail to/ }).last().click();
	await there.getByText("oak it is").first().waitFor();
	if (shots) await phone.screenshot({ path: path.join(shots, "2-phone.png") });
	assert.equal(classifyRemoteRoute("GET", "/api/everyday-apps/:name/did"), "read");
	assert.equal(classifyRemoteRoute("PUT", "/api/everyday-apps/:name"), "local", "what rooms may do is set at the computer");
	await phone.context().close();
	row("a paired phone reads the same list, and changes nothing there");

	const find = async (words: string, line: RegExp) => {
		await page.keyboard.press("ControlOrMeta+k");
		await page.getByRole("combobox", { name: "Find", exact: true }).fill(words);
		const found = page.locator('.finder-group[aria-label="Messages"] .finder-row').filter({ hasText: line });
		await found.waitFor();
		assert.equal(await found.count(), 1, `"${words}" is found once as ${line}`);
		return found;
	};
	const lit = (words: string) => page.waitForFunction((words) => {
		const place = document.querySelector(".messages [data-found]");
		const card = place?.closest(".wk-card"), at = place?.getBoundingClientRect();
		return !!card && !!at && at.width > 0 && at.top >= 0 && at.bottom <= innerHeight && (card as HTMLElement).innerText.includes(words) && card.querySelector(".wk-in")?.scrollTop === 0;
	}, words);
	await page.keyboard.press("Escape");
	await page.goto(`${world.baseUrl}/#/rooms`);
	const mailFound = await find("sent oak it is", /Garden house · Mail sent/);
	await shot("3-found");
	await mailFound.click();
	await lit("oak it is");
	await shot("4-letter");
	await (await find("choose wood answered", /Garden house · Invitation answered/)).click();
	await lit("Choose the wood");
	row("Search finds a sent mail by its words and an answered invitation, and opens each in the chat");

	const before = [(await list(mail.name)).did, (await list(account.name)).did];
	await chooseInRoomMenu(page, "Clear screen");
	await page.locator(".wk-card").first().waitFor({ state: "detached" });
	await waitUntil(async () => /"clearedUpTo":"/.test(await (await authedFetch(`${world.baseUrl}/api/persistent-agents`)).text()), "the clearing is saved");
	assert.deepEqual([(await list(mail.name)).did, (await list(account.name)).did], before, "Clear screen empties the view, not the list");
	row("Clear screen takes nothing from the list");

	const status = await (await authedFetch(`${world.baseUrl}/api/persistent-agents/${roomId}/status`)).json().catch(() => null) as { runtime?: { activeThreadId?: string } } | null;
	const conversation = status?.runtime?.activeThreadId ?? fs.readdirSync(path.join(world.home, ".exxperts", "app", "personalized-agents", roomId, "runtime", "threads")).map((file) => file.replace(/\.json$/, ""))[0]!;
	await page.goto(`${world.baseUrl}/#/rooms`);
	const forgotten = await (await askForget(`${world.baseUrl}/api/persistent-agents/${roomId}/memento`, conversation))();
	assert.equal(forgotten.status, 200, await forgotten.text());
	assert.deepEqual([(await list(mail.name)).did, (await list(account.name)).did, quiet.length > 0], [[], [], true], "what the person forgot is gone here too");
	await openPage("mail");
	await did.getByText("Nothing in your rooms' chats now.").waitFor();
	await did.getByText(/What went out in a conversation you deleted isn't in it, but stays in your Sent folder/).waitFor();
	assert.equal(await did.getByText(/No room has/).count(), 0, "it can't know that nothing was ever sent");
	await did.scrollIntoViewIfNeeded();
	await shot("5-forgotten");
	row("Forget takes it out of the list, and the list says that it can't know what was sent before");

	assert.deepEqual(broken, []);
	console.log("everyday rooms did ui smoke passed");
} catch (error) {
	await page.screenshot({ path: path.join(shots ?? "/tmp", "did-failed.png") }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await world.close();
}
