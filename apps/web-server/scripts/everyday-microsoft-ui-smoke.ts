// One Microsoft sign-in for Outlook mail and calendar, OneDrive and Teams, in
// the app with a stand-in for Microsoft and a scripted model:
// - the link a room writes opens the window; a no at Microsoft says so; the
//   sign-in connects, is on in that room, and rooms may only read at first;
// - a change is refused until the person allows it, which takes the sign-in
//   once more, from the account's own page;
// - a mail, an invitation, a file that is kept, shared or deleted, and a
//   message in Teams are asked about in plain words, and a no changes nothing;
// - a mail from a scheduled task waits, also over a restart and a renewed key;
// - what Microsoft signed out says so, and one press signs in again;
// - where a company's IT has to agree first, there is a message to send it.
//
// MICROSOFT_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { MICROSOFT_APP, PRIVATE_ACCOUNT, startMicrosoftStandIn, WORK_ACCOUNT } from "./everyday-microsoft-stand-in.mjs";
import { putStandInBrowser, putStandInKeyStore } from "./everyday-services-stand-in.mjs";
import { startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath()) || process.platform === "win32") {
	console.log("everyday microsoft ui smoke skipped (Chromium not installed, or Windows, where the sign-in's browser opens by its full path)");
	process.exit(0);
}
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.MICROSOFT_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-microsoft-"));
putStandInBrowser(folder);
/** On Linux the sign-in goes into a key store of the smoke's own; elsewhere into the settings, as the computer's own stays untouched. */
const keptKeys = putStandInKeyStore(folder), keyStore = process.platform === "linux";
const microsoft = await startMicrosoftStandIn();
// Not registered at Microsoft at first, as Exxperts is until somebody does it: the person brings an app of their own.
const env: Record<string, string> = { EXXPERTS_OWN_FOLDERS: "on", PATH: `${folder}${path.delimiter}${process.env.PATH}`, EXXPERTS_MICROSOFT_STAND_IN: microsoft.url, EXXPERTS_MICROSOFT_APP: "" };
const world = await startEverydayWorld({ ...(keyStore ? { keyStore: "on" } : {}), env });
const send = async (pathname: string, method: string, body?: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
const connectors = async (): Promise<any[]> => (await send("/api/mcp/status", "GET")).servers;
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1, permissions: ["clipboard-read", "clipboard-write"] })).newPage();
page.setDefaultTimeout(20_000);
// The page speaks of Microsoft only once exxperts is registered there (microsoft-hidden-smoke.ts); this is the way to see it before.
await page.addInitScript(() => localStorage.setItem("exxperts.microsoft", "try"));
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
	const dialog = page.locator(".everyday-window");
	const box = () => page.getByPlaceholder("Ask Garden house");
	const say = async (text: string) => {
		await page.locator("textarea").first().fill(text);
		await page.locator("textarea").first().press("Enter");
	};
	const press = async (name: RegExp) => {
		const button = panel.getByRole("button", { name });
		await button.waitFor();
		await page.waitForTimeout(1_200);
		await button.click();
	};
	const openAccount = async () => {
		await page.keyboard.press("ControlOrMeta+Comma");
		await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first().click();
		await page.locator("[data-app=microsoft] .connector-item-hit").click();
	};
	const backToRoom = async () => {
		await page.goto(`${world.baseUrl}/#/room/${roomId}`);
		await page.reload();
		await box().waitFor();
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
	await box().waitFor();

	const signInAgain = async () => {
		await dialog.getByRole("button", { name: "Sign in again" }).click();
		await dialog.getByRole("button", { name: "Done" }).click();
	};
	microsoft.signIn.refuse = true;
	await say("What does Tom want, with Microsoft?");
	await page.locator('.md a[href="#connect-microsoft"]').click();
	await dialog.getByRole("heading", { name: "Connect Microsoft" }).waitFor();
	const start = dialog.getByRole("button", { name: "Sign in with Microsoft" });
	await dialog.getByLabel("Application ID").waitFor();
	assert.ok(await start.isDisabled(), "it starts without an app");
	assert.equal(await dialog.getByLabel("Directory ID").count(), 0, "a private account has no directory of its own");
	assert.equal(await dialog.getByText("Teams chats").count(), 0, "Teams is offered for a private account");
	await shot("1-connect-own-app");
	await dialog.getByLabel("Application ID").fill(MICROSOFT_APP);
	assert.equal(await dialog.getByRole("checkbox", { checked: true }).count(), 3);
	await start.click();
	await dialog.getByText("You said no on Microsoft's page, so nothing was connected.").waitFor();
	assert.equal((await connectors()).length, 0, "a no left a connector");
	microsoft.signIn.refuse = false;
	await start.click();
	await dialog.getByText("Microsoft is connected").waitFor();
	const [entry] = await connectors();
	assert.deepEqual([(await connectors()).length, entry.everyday.app, [...entry.everyday.also].sort()], [1, "microsoft", ["calendar", "mail"]]);
	assert.ok(microsoft.signIns.every(({ scope }) => !/Write|Send/.test(scope!)), "reading asked Microsoft for more than reading");
	await shot("2-connected");
	await dialog.getByRole("button", { name: "Close" }).click();
	row("the link opens the window, a no at Microsoft says so, and the sign-in connects all of it for reading");

	await say("What does Tom want, with Microsoft?");
	await page.getByText("Tom asks: oak or larch?").waitFor();
	assert.equal(await panel.count(), 0, "reading asked");
	await say("Answer Tom with Microsoft");
	await page.getByText(/Nothing was done/).last().waitFor();
	assert.equal(microsoft.done.length, 0);
	await openAccount();
	await page.getByRole("combobox", { name: "Rooms may" }).waitFor();
	await shot("3-account");
	await page.getByRole("combobox", { name: "Rooms may" }).selectOption("write");
	await dialog.getByRole("heading", { name: "Sign in again" }).waitFor();
	await shot("4-sign-in-again");
	await signInAgain();
	assert.equal(microsoft.signIns.at(-1)!.login_hint, PRIVATE_ACCOUNT);
	assert.equal((await connectors()).length, 1, "a sign-in again added a second connector");
	row("rooms may only read at first, and changes take the sign-in once more, from the account's page");

	await backToRoom();
	const nothing = async (text: string, shown: string[], picture: string) => {
		const [before, said] = [microsoft.done.length, await page.getByText(/Nothing was done/).count()];
		await page.waitForTimeout(1_200);
		await say(text);
		for (const words of shown) await panel.getByText(words).first().waitFor();
		assert.equal(await panel.getByRole("button", { name: /always/i }).count(), 0, "a change can be allowed for good");
		await shot(picture);
		await press(/^Not now/);
		await page.waitForFunction((had) => [...document.querySelectorAll("p")].filter((one) => one.textContent?.includes("Nothing was done")).length > had, said);
		assert.equal(microsoft.done.length, before, `${text}: Microsoft was reached after a no`);
	};
	const yes = async (text: string, shown: string[], button: RegExp, picture = "") => {
		const before = microsoft.done.length;
		await page.waitForTimeout(1_200);
		await say(text);
		for (const words of shown) await panel.getByText(words).first().waitFor();
		if (picture) await shot(picture);
		await press(button);
		for (let at = 0; at < 60 && microsoft.done.length === before; at += 1) await page.waitForTimeout(250);
		assert.ok(microsoft.done.length > before, text);
		await panel.waitFor({ state: "detached" });
	};
	await nothing("Answer Tom with Microsoft", ["tom.reiter@example.org", "larch, please."], "5-mail");
	await yes("Answer Tom with Microsoft", ["larch, please."], /^Send/);
	const sent = microsoft.messages.at(-1);
	assert.deepEqual([sent.parentFolderId, sent.toRecipients.map((one: any) => one.emailAddress.address)], ["f-sent", ["tom.reiter@example.org"]]);
	await nothing("Invite Miriam to yoga with Microsoft", ["Yoga", "miriam@example.org", "Linden School"], "6-invitation");
	await yes("Invite Miriam to yoga with Microsoft", ["Yoga"], /^(Invite|Add|Send|Create)/);
	row("a mail and an invitation are asked about, and a no reaches nobody");

	fs.writeFileSync(path.join(world.home, ".exxperts rooms", "Garden house", "Wood list.txt"), "24 boards of larch\n");
	await say("What does the plan say with Microsoft?");
	await page.getByText("The plan is in this room's Files.").last().waitFor();
	assert.equal(await panel.count(), 0, "opening a file asked");
	await shot("7-opened-file");
	await yes("Keep the list with Microsoft", ["Save this in OneDrive?", "Wood list.txt"], /^Save/, "8-save-file");
	assert.equal(String(microsoft.items.at(-1).bytes), "24 boards of larch\n");
	await nothing("Share the plan with Tom with Microsoft", ["Share this from OneDrive?", "Garden plan.txt", "tom.reiter@example.org", "Here is the plan."], "9-share");
	await yes("Share the plan with Tom with Microsoft", ["Garden plan.txt"], /^Share/);
	assert.equal(microsoft.shared.length, 1);
	await nothing("Throw the note away with Microsoft", ["Notes.txt"], "10-delete-file");
	await yes("Throw the note away with Microsoft", ["Notes.txt"], /^(Delete|Move|Remove)/);
	assert.ok(!microsoft.items.some(({ id }) => id === "i-note"));
	assert.deepEqual(microsoft.wrong, [], "Microsoft got something it doesn't know");
	row("a file is opened without a question; keeping, sharing and deleting one asks by its name");

	// With nobody there the mail waits. The key is renewed meanwhile, and the yes still stands for the same account.
	await page.goto(`${world.baseUrl}/#/rooms`);
	const jobs = async (): Promise<any[]> => (await send(`/api/persistent-agents/${roomId}/jobs`, "GET")).jobs;
	const until = async (test: (job: any) => boolean): Promise<any> => {
		for (let at = 0; at < 240; at += 1) {
			const job = (await jobs()).find(test);
			if (job) return job;
			await page.waitForTimeout(250);
		}
		throw new Error(`no such task: ${JSON.stringify((await jobs()).map(({ name, state, problem }) => ({ name, state, problem })))}`);
	};
	const { job: task } = await send(`/api/persistent-agents/${roomId}/schedules`, "POST", { name: "Answer Tom", type: "cron", schedule: "0 0 7 * * *", prompt: "Answer Tom with Microsoft" });
	const before = microsoft.done.length;
	await send(`/api/persistent-agents/${roomId}/schedules/${task.id}/run`, "POST", {});
	const kept = await until((job) => job.state === "needs_you");
	assert.ok(JSON.stringify(kept.card).includes("larch, please."), "the kept question doesn't hold the mail");
	assert.equal(microsoft.done.length, before, "sent with nobody there");
	const file = path.join(world.home, ".exxperts", "agent", "mcp.json");
	const settings = (): Record<string, any> => JSON.parse(Buffer.from((Object.values(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers)[0] as any).env.EXXPERTS_APP_SETTINGS, "base64url").toString());
	const had = settings(), heldBefore = keptKeys();
	if (keyStore) assert.ok(heldBefore.length === 1 && had.secret && had.password === undefined, "the sign-in isn't in the key store alone");
	const whole = JSON.parse(fs.readFileSync(file, "utf8"));
	for (const one of Object.values(whole.mcpServers) as any[]) one.env.EXXPERTS_APP_SETTINGS = Buffer.from(JSON.stringify({ ...had, keyFrom: Date.now() - 8 * 86_400_000 })).toString("base64url");
	fs.writeFileSync(file, JSON.stringify(whole, null, 2));
	await world.cut();
	const where = ({ secret, password }: Record<string, any>) => JSON.stringify([secret, password]);
	for (let at = 0; at < 60 && (where(settings()) === where(had) || (keyStore && keptKeys().length !== 1)); at += 1) await page.waitForTimeout(250);
	assert.notEqual(where(settings()), where(had), "a key a week old wasn't renewed");
	if (keyStore) assert.ok(keptKeys().length === 1 && keptKeys()[0] !== heldBefore[0] && settings().password === undefined, "the new key isn't alone in the key store, in the old one's place");
	const still = await until((job) => job.id === kept.id && job.state === "needs_you");
	await send(`/api/persistent-agents/${roomId}/jobs/${kept.id}`, "POST", { do: "card", card: still.card.id, answer: { value: "once" } });
	const ended = await until((job) => job.id === kept.id && !["working", "needs_you"].includes(job.state));
	assert.equal(ended.problem ?? "", "");
	assert.ok(microsoft.done.length > before, "the yes sent nothing");
	await send(`/api/persistent-agents/${roomId}/schedules/${task.id}`, "DELETE");
	row("a mail from a scheduled task waits for a yes, over a restart and a renewed key");

	await backToRoom();
	microsoft.revoked = true;
	await world.cut();
	await backToRoom();
	await say("What does Tom want, with Microsoft?");
	await page.getByText("I can't see it.").last().waitFor();
	await openAccount();
	await page.getByRole("button", { name: "Sign in again" }).first().waitFor();
	await page.waitForTimeout(1_500);
	await shot("11-signed-out");
	await page.getByRole("button", { name: "Sign in again" }).first().click();
	await signInAgain();
	await backToRoom();
	await say("What does Tom want, with Microsoft?");
	await page.getByText("Tom asks: oak or larch?").last().waitFor();
	row("what Microsoft signed out is told, and one press signs in again");

	// A work account, once Exxperts is registered at Microsoft.
	await send(`/api/mcp/servers/${encodeURIComponent(entry.name)}`, "DELETE");
	if (keyStore) assert.equal(keptKeys().length, 0, "the sign-in outlived its connector");
	env.EXXPERTS_MICROSOFT_APP = MICROSOFT_APP;
	await world.cut();
	Object.assign(microsoft.signIn, { kind: "work", itFirst: true });
	await backToRoom();
	await say("Tell Jon with Microsoft");
	await page.locator('.md a[href="#connect-microsoft"]').last().click();
	await dialog.getByRole("radio", { name: /From work or school/ }).check();
	await dialog.getByRole("checkbox", { name: "Teams chats" }).check();
	await dialog.getByRole("radio", { name: /^Read, and act/ }).check();
	assert.equal(await dialog.getByLabel("Application ID").count(), 0, "an app of one's own is asked for though Exxperts is registered");
	await shot("12-work-account");
	await start.click();
	await dialog.getByText("Your company's IT has to agree first.").waitFor();
	await dialog.getByRole("button", { name: "Copy message for IT" }).click();
	await shot("13-it-has-to-agree");
	const message = await page.evaluate(() => navigator.clipboard.readText());
	const agree = /^http\S+adminconsent\S+$/m.exec(message)?.[0];
	assert.ok(agree, message);
	for (const right of ["Mail.Send", "Calendars.ReadWrite", "Files.ReadWrite", "ChatMessage.Send"]) assert.ok(message.includes(`- ${right}: `), `${right} isn't explained: ${message}`);
	assert.equal((await connectors()).length, 0);
	await (await fetch(agree!)).text();
	await start.click();
	await dialog.getByText("Microsoft is connected").waitFor();
	await dialog.getByRole("button", { name: "Close" }).click();
	assert.deepEqual((await send("/api/everyday-apps", "GET")).accounts.map(({ account }: any) => account), [WORK_ACCOUNT]);
	assert.equal(microsoft.signIns.at(-1)!.tenant, "organizations");
	await nothing("Tell Jon with Microsoft", ["Jon Falk", "yes, from nine o'clock."], "14-teams-chat");
	await yes("Tell Jon with Microsoft", ["Jon Falk"], /^Send/);
	await yes("Invite Miriam to yoga in Teams with Microsoft", ["It gets a link for a Teams meeting."], /^(Invite|Add|Send|Create)/, "15-teams-meeting");
	await openAccount();
	await shot("16-work-account-page");
	assert.deepEqual(microsoft.wrong, [], "Microsoft got something it doesn't know");
	row("a work account's IT gets a message that says what it agrees to; after that Teams works, asked each time");

	assert.deepEqual(broken, [], "the page has no errors");
	for (const secret of microsoft.secrets) {
		assert.ok(!world.output().includes(secret), "a key is in the server's output");
		assert.ok(!world.requests.some((request) => request.includes(secret)), "a key is in what the model reads");
	}
	console.log("everyday microsoft ui smoke passed");
} catch (error) {
	console.error(JSON.parse(world.requests.at(-1) || "{}").messages?.slice(-2));
	throw error;
} finally {
	if (shots) await page.screenshot({ path: path.join(shots, "last.png") }).catch(() => undefined);
	await browser.close();
	await world.close();
	await microsoft.close();
	fs.rmSync(folder, { recursive: true, force: true });
}
process.exit(0);
