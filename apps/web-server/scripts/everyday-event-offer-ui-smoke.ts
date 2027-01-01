// An event for a calendar that can only be read, in the app, with the real calendar program and a scripted model: the card
// under the answer opens Google's or Outlook's own page with everything filled in, or gives a file; it says that nothing is
// added yet, asks no question and is still there after a reload. In a calendar that can be changed the same event is asked
// about, with how it repeats, and what the person read is what is saved.
//
// Google and Outlook never hear of it: a preload answers for them, and the browser's way there is cut.
// OFFER_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday event offer ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.OFFER_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

// A connector program gets no NODE_OPTIONS from the app, so the server's own preload hands it one that answers for the two hosts.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "everyday-offer-"));
const feed = path.join(folder, "feed");
const hosts = path.join(folder, "hosts.mjs");
fs.writeFileSync(hosts, `import fs from "node:fs";
const real = globalThis.fetch;
globalThis.fetch = (address, init) => real(["calendar.google.com", "outlook.live.com"].includes(new URL(address).hostname) ? fs.readFileSync(${JSON.stringify(feed)}, "utf8") : address, init);
`);
const preload = path.join(folder, "server.mjs");
fs.writeFileSync(preload, `import programs from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
for (const name of ["spawn", "execFile"]) {
	const real = programs[name];
	programs[name] = (command, args, options, ...rest) => real(command, args, Array.isArray(args) && String(args[0]).endsWith("calendar-program.mjs") ? { ...options, env: { ...options.env, NODE_OPTIONS: ${JSON.stringify(`--import ${pathToFileURL(hosts).href}`)} } } : options, ...rest);
}
syncBuiltinESMExports();
`);

const world = await startEverydayWorld({ env: { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(preload).href}`.trim() } });
fs.writeFileSync(feed, world.calendar.linkUrl);
const send = async (pathname: string, method: string, body: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 });
const went: URL[] = [];
await context.route(/^https:\/\//, (route) => {
	if (route.request().isNavigationRequest()) went.push(new URL(route.request().url()));
	return route.fulfill({ contentType: "text/html", body: "<title>Calendar</title>" });
});
const page = await context.newPage();
page.setDefaultTimeout(20_000);
try {
	const room = async (name: string, calendar: object) => {
		const id = (await send("/api/persistent-agents", "POST", { displayName: name, userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
		const account = await send("/api/everyday-apps/calendar", "POST", calendar);
		await send(`/api/persistent-agents/${id}/mcp-connectors`, "PUT", { action: "grant", name: account.name });
		return { id, name };
	};
	const google = await room("Garden house", { link: `https://calendar.google.com/calendar/ical/${encodeURIComponent(world.address)}/private-0123456789abcdef/basic.ics` });
	const outlook = await room("Family", { link: "https://outlook.live.com/owa/calendar/private-0123456789abcdef/calendar.ics" });
	const other = await room("Choir", { link: world.calendar.linkUrl });
	const mine = await room("Health", { server: world.calendar.url, user: world.address, password: MAIL_PASSWORD, may: "write" });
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
	const enter = async ({ id, name }: { id: string; name: string }) => {
		await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${id}`);
		await page.getByPlaceholder(`Ask ${name}`).waitFor();
	};
	const say = async (text: string) => {
		await page.locator("textarea").first().fill(text);
		await page.locator("textarea").first().press("Enter");
	};
	const offer = page.locator(".event-offer");
	const question = page.locator(".ask-panel");
	const press = async (name: string) => {
		const opened = context.waitForEvent("page");
		await offer.last().getByRole("link", { name }).click();
		await (await opened).close();
		return went.at(-1)!;
	};

	await enter(google);
	await say("Put the dentist in my calendar");
	await page.getByText("Dentist is filled in.").waitFor();
	for (const shown of ["Dentist", /11:00 to 11:45/, "12 Mill Lane", "Bring the insurance card.", "At the same time", /Workshop: spring catalogue/, /Not in your calendar yet/]) await offer.getByText(shown).first().waitFor();
	assert.equal(await question.count(), 0, "filling in asks nothing");
	assert.equal(went.length, 0, "nothing opens by itself");
	await shot("1-google");
	const there = await press("Open in Google Calendar");
	assert.equal(there.origin + there.pathname, "https://calendar.google.com/calendar/render");
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	assert.deepEqual(["text", "location", "details", "authuser", "ctz"].map((name) => there.searchParams.get(name)), ["Dentist", "12 Mill Lane", "Bring the insurance card.", world.address, zone]);
	assert.match(there.searchParams.get("dates")!, /^\d{8}T110000\/\d{8}T114500$/);
	await offer.getByText("Press Save in Google Calendar to add it.").waitFor();
	row("the card shows the whole event and what else is on then, and one press opens Google Calendar with it");

	await say("Put yoga every Tuesday in the calendar");
	await page.getByText("Yoga is filled in.").waitFor();
	await offer.last().getByText("Every week on Tuesday, 10 times in all").waitFor();
	await shot("2-google-repeats");
	assert.equal((await press("Open in Google Calendar")).searchParams.get("recur"), "RRULE:FREQ=WEEKLY;BYDAY=TU;WKST=MO;COUNT=10");
	await page.reload();
	await offer.nth(1).waitFor();
	assert.equal(await offer.count(), 2, "both are still there after a reload");
	assert.ok(!world.requests.join().includes("private-0123456789abcdef") && !world.requests.join().includes("exxperts/event-to-add"), "the model gets neither the secret address nor the card's own data");
	row("how it repeats goes along, and the cards stay");

	await enter(outlook);
	await say("Put yoga every Tuesday in the calendar");
	await offer.getByText("Outlook's page doesn't take over how it repeats. Set that there.").waitFor();
	await shot("3-outlook");
	const compose = await press("Open in Outlook");
	assert.equal(compose.origin, "https://outlook.live.com");
	assert.match(compose.searchParams.get("startdt")!, /^\d{4}-\d\d-\d\dT\d\d:00:00Z$/);
	row("Outlook's page takes it too, and the card says what has to be set there");

	await enter(other);
	await say("Put the dentist in my calendar");
	const download = page.waitForEvent("download");
	await offer.getByRole("link", { name: "Download for your calendar" }).click();
	const file = await download;
	assert.equal(file.suggestedFilename(), "Dentist.ics");
	const text = fs.readFileSync((await file.path())!, "utf8");
	assert.ok(text.startsWith("BEGIN:VCALENDAR") && text.includes("SUMMARY:Dentist") && text.includes("LOCATION:12 Mill Lane"), text);
	await offer.getByText("Open the file you downloaded to add it.").waitFor();
	await shot("4-file");
	row("any other calendar gets a file");

	await enter(mine);
	const before = world.calendar.events("Home").length;
	await say("Yoga every Tuesday, in my own calendar");
	await question.getByText("Every week on Tuesday, 10 times in all").waitFor();
	await shot("5-question");
	assert.equal(await question.getByText(/repeat_|Also in the call/).count(), 0);
	assert.equal(world.calendar.events("Home").length, before);
	await page.waitForTimeout(1_200);
	await question.getByRole("button", { name: /^Add/ }).click();
	await page.getByText(/^Added to the calendar "Home": Yoga/).first().waitFor();
	assert.equal(world.calendar.events("Home").length, before + 1);
	assert.match(world.calendar.events("Home").at(-1)!, /RRULE:FREQ=WEEKLY;BYDAY=TU;WKST=MO;COUNT=10/);
	assert.equal(await offer.count(), 0);
	row("a calendar that can be changed asks, says how it repeats, and saves just that after a yes");

	assert.deepEqual(broken, []);
	assert.ok(!world.output().includes("private-0123456789abcdef"), "the secret address is in the server's output");
	console.log("everyday event offer ui smoke passed");
} catch (error) {
	if (shots) await page.screenshot({ path: path.join(shots, "failed.png") }).catch(() => {});
	console.error(world.output().slice(-3_000));
	throw error;
} finally {
	await browser.close();
	await world.close();
	fs.rmSync(folder, { recursive: true, force: true });
}
