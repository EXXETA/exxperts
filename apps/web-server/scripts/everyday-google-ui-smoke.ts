// One Google sign-in for Gmail, Calendar, Drive, Docs and Sheets, in the app
// with a stand-in for Google and a scripted model:
// - the link a room writes opens the window; a no at Google says so; the
//   sign-in connects, is on in that room, and rooms may only read at first;
// - a change is refused until the person allows it, which takes the sign-in
//   once more, from the account's own page;
// - a mail, an invitation and a shared file are asked about in plain words,
//   then in Google's own words, and a no at either changes nothing;
// - what Google signed out says so, and one press signs in again;
// - Google Drive added before that stays, and still asks.
//
// GOOGLE_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { GOOGLE_ACCOUNT, GOOGLE_CLIENT, startGoogleStandIn } from "./everyday-google-stand-in.mjs";
import { putStandInBrowser } from "./everyday-services-stand-in.mjs";
import { startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath()) || process.platform === "win32") {
	console.log("everyday google ui smoke skipped (Chromium not installed, or Windows, where the sign-in's browser opens by its full path)");
	process.exit(0);
}
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.GOOGLE_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-google-"));
putStandInBrowser(folder);
const google = await startGoogleStandIn();
const world = await startEverydayWorld({ env: { PATH: `${folder}${path.delimiter}${process.env.PATH}`, EXXPERTS_GOOGLE_STAND_IN: google.url } });
const send = async (pathname: string, method: string, body?: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
const connectors = async (): Promise<any[]> => (await send("/api/mcp/status", "GET")).servers;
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
	const askedFor: string[] = [];
	page.on("request", (request) => { if (request.method() === "GET" && /\/api\/everyday-apps\/google\b/.test(request.url())) askedFor.push(request.url()); });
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
		await page.locator("[data-app=google] .connector-item-hit").click();
	};
	const backToRoom = async () => {
		await page.goto(`${world.baseUrl}/#/room/${roomId}`);
		await page.reload();
		await box().waitFor();
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
	await box().waitFor();

	google.signIn.refuse = true;
	await say("What does Tom want, with Google?");
	await page.locator('.md a[href="#connect-google"]').click();
	await dialog.getByRole("heading", { name: "Connect Google" }).waitFor();
	const start = dialog.getByRole("button", { name: "Sign in with Google" });
	assert.ok(await start.isDisabled(), "it starts without a client");
	await shot("1-connect");
	await dialog.getByLabel("Client ID").fill(GOOGLE_CLIENT.clientId);
	await dialog.getByLabel("Client secret").fill(GOOGLE_CLIENT.clientSecret);
	assert.equal(await dialog.getByRole("checkbox", { checked: true }).count(), 3);
	await start.click();
	await dialog.getByText("You said no on Google's page, so nothing was connected.").waitFor();
	assert.equal((await connectors()).length, 0, "a no left a connector");
	google.signIn.refuse = false;
	await start.click();
	await dialog.getByText("Google is connected").waitFor();
	const [entry] = await connectors();
	assert.deepEqual([(await connectors()).length, entry.everyday.app, [...entry.everyday.also].sort()], [1, "google", ["calendar", "mail"]]);
	await shot("2-connected");
	await dialog.getByRole("button", { name: "Close" }).click();
	assert.ok(askedFor.length > 0 && askedFor.every((url) => /\?attempt=[\w-]{16}$/.test(url)), `the window asks for another one's sign-in: ${askedFor}`);
	row("the link opens the window, a no at Google says so, and the sign-in connects all of it");

	await say("What does Tom want, with Google?");
	await page.getByText("Tom asks: oak or larch?").waitFor();
	assert.equal(await panel.count(), 0, "reading asked");
	await say("Answer Tom with Google");
	await page.getByText(/Nothing was done|can't|only reading/i).last().waitFor();
	assert.equal(google.done.length, 0);
	await openAccount();
	await page.getByRole("combobox", { name: "Rooms may" }).waitFor();
	await shot("3-account");
	await page.getByRole("combobox", { name: "Rooms may" }).selectOption("write");
	await dialog.getByRole("heading", { name: "Sign in again" }).waitFor();
	await shot("4-sign-in-again");
	await dialog.getByRole("button", { name: "Sign in again" }).click();
	await dialog.getByRole("button", { name: "Done" }).click();
	assert.equal(google.signIns.at(-1)!.login_hint, GOOGLE_ACCOUNT);
	assert.equal((await connectors()).length, 1, "a sign-in again added a second connector");
	row("rooms may only read at first, and changes take the sign-in once more, from the account's page");

	await backToRoom();
	await say("Answer Tom with Google");
	for (const words of ["tom.reiter@example.org", "larch, please."]) await panel.getByText(words).first().waitFor();
	assert.equal(await panel.getByRole("button", { name: /always/i }).count(), 0);
	await shot("5-mail");
	await press(/^Not now/);
	await page.getByText(/Nothing was done/).last().waitFor();
	assert.equal(google.asked.length, 0, "Google was reached after a no");
	await say("Answer Tom with Google");
	await press(/^Send/);
	await panel.getByText(/^Allow this app to send an email\?/).waitFor();
	await shot("6-google-asks");
	assert.equal(google.done.length, 0, "sent before Google's question");
	assert.equal(await panel.getByText("Google asks you to choose").count(), 1);
	const allow = async (choice: string) => {
		await panel.getByRole("radio", { name: choice, exact: true }).check();
		await press(/^Answer/);
	};
	await allow("Deny");
	await page.waitForTimeout(3_000);
	assert.equal(google.done.length, 0, "sent after a no at Google");
	await say("Answer Tom with Google");
	await press(/^Send/);
	await panel.getByText("Allow this app to send an email?").waitFor();
	await allow("Allow once");
	await page.getByText("That is done.").last().waitFor();
	assert.deepEqual(google.done.map(({ tool }) => tool), ["send_message"]);
	row("a mail is asked about here first, then by Google, and a no at either sends nothing");

	const asks = async (text: string, shown: string[], yes: RegExp, picture: string, googleToo: boolean) => {
		const before = google.done.length;
		await page.waitForTimeout(1_200);
		await say(text);
		for (const words of shown) await panel.getByText(words).first().waitFor();
		await shot(picture);
		await press(yes);
		if (googleToo) {
			await panel.getByText(/Allow this app to/).waitFor();
			await allow("Allow once");
		}
		for (let at = 0; at < 60 && google.done.length === before; at += 1) await page.waitForTimeout(250);
		assert.equal(google.done.length, before + 1, text);
	};
	await asks("Invite Miriam to yoga with Google", ["Yoga", "miriam@example.org", "Linden School"], /^(Invite|Add|Send|Create)/, "7-invitation", false);
	await asks("Move the choir with Google", ["Choir"], /^(Change|Move)/, "8-change-event", false);
	await asks("Share the plan with Tom in Google", ["Garden plan", "tom.reiter@example.org"], /^Share/, "9-share", true);
	await asks("Write the larch down in Google", ["What the garden house costs", "1210"], /^(Write|Change|Fill)/, "10-sheet", false);
	await asks("Note the wood in Google", ["Garden plan", "Wood: larch, 24 boards"], /^(Change|Write)/, "11-doc", false);
	assert.deepEqual(google.wrong, [], "Google got something it doesn't know");
	row("an invitation, a moved event, a shared file, a sheet and a document are asked about by their names");

	// With nobody there the mail waits for a yes here. Google's own question can't be put then: nothing goes, and it says why.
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
	const { job: task } = await send(`/api/persistent-agents/${roomId}/schedules`, "POST", { name: "Answer Tom", type: "cron", schedule: "0 0 7 * * *", prompt: "Answer Tom with Google" });
	await send(`/api/persistent-agents/${roomId}/schedules/${task.id}/run`, "POST", {});
	const kept = await until((job) => job.state === "needs_you");
	assert.ok(JSON.stringify(kept.card).includes("larch, please."), "the kept question doesn't hold the mail");
	const before = [google.done.length, google.answers.length];
	await page.waitForTimeout(1_200);
	await send(`/api/persistent-agents/${roomId}/jobs/${kept.id}`, "POST", { do: "card", card: kept.card.id, answer: { value: "once" } });
	const ended = await until((job) => job.id === kept.id && !["working", "needs_you"].includes(job.state));
	assert.match(ended.problem, /Google asks for a yes of its own before this/);
	assert.deepEqual([google.done.length, google.answers.length], before, "sent, or answered for the person");
	await send(`/api/persistent-agents/${roomId}/schedules/${task.id}`, "DELETE");
	row("from a scheduled task the mail waits for a yes, and what Google asks itself is never answered for the person");

	await backToRoom();
	google.revoked = true;
	await page.waitForTimeout(1_200);
	await say("What does Tom want, with Google?");
	await page.getByText("I can't see it.").last().waitFor();
	await openAccount();
	await page.getByRole("button", { name: "Sign in again" }).first().waitFor();
	await page.waitForTimeout(1_500);
	await shot("12-signed-out");
	await page.getByRole("button", { name: "Sign in again" }).first().click();
	google.closed = ["drive"];
	await dialog.getByRole("button", { name: "Sign in again" }).click();
	await dialog.getByText("Google keeps Drive, Docs and Sheets shut for this account.").waitFor();
	const { accounts } = await send("/api/everyday-apps", "GET");
	assert.deepEqual(accounts.find(({ app }: { app: string }) => app === "google").parts, ["gmail", "calendar"], "rooms are still offered what Google keeps shut");
	await dialog.getByRole("button", { name: "Done" }).click();
	await backToRoom();
	await say("What does Tom want, with Google?");
	await page.getByText("Tom asks: oak or larch?").last().waitFor();
	row("what Google signed out is told, and one press signs in again; what it keeps shut isn't offered to rooms");

	await send("/api/mcp/servers", "POST", { name: "google-drive", url: "https://drivemcp.googleapis.com/mcp/v1" });
	const drive = (await connectors()).find(({ name }) => name === "google-drive");
	assert.deepEqual([drive.everyday.app, drive.everyday.also], ["drive", ["google"]]);
	await backToRoom();
	await page.keyboard.press("ControlOrMeta+Comma");
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first().click();
	await page.locator(".connector-list [data-app=google]").waitFor();
	await shot("13-connectors");
	row("a Google Drive added before stays beside it");

	assert.deepEqual(broken, [], "the page has no errors");
	for (const secret of google.secrets) {
		assert.ok(!world.output().includes(secret), "a key is in the server's output");
		assert.ok(!world.requests.some((request) => request.includes(secret)), "a key is in what the model reads");
	}
	console.log("everyday google ui smoke passed");
} finally {
	if (shots) await page.screenshot({ path: path.join(shots, "last.png") }).catch(() => undefined);
	await browser.close();
	await world.close();
	await google.close();
	fs.rmSync(folder, { recursive: true, force: true });
}
process.exit(0);
