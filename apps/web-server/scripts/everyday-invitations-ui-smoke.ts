// Inviting people from a room, in the app, with the real calendar program against a stand-in service that mails the
// guests, and a scripted model: everybody and everything they would get stands in the question with the answers in view,
// a no tells nobody, a yes invites each once; then who comes, another time with one guest more, and calling it off.
//
// INVITE_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday invitations ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.INVITE_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const world = await startEverydayWorld();
const send = async (pathname: string, method: string, body: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
const mails = () => world.calendar.mailed.splice(0).map(({ method, to }) => `${method} ${to}`).sort();
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
page.setDefaultTimeout(20_000);
try {
	const roomId = (await send("/api/persistent-agents", "POST", { displayName: "Garden house", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const account = await send("/api/everyday-apps/calendar", "POST", { server: world.calendar.url, user: world.address, password: MAIL_PASSWORD, may: "write" });
	await send(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: account.name });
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

	await say("Invite Tom and Mia to a lunch about the garden house");
	await card.getByText("Send this invitation?").waitFor();
	for (const shown of ["Invites 2 people", "Tom Reiter <tom.reiter@example.org>", "mia.keller@example.org", world.address, "Café Süd, Marktgasse 12", "please bring the samples", "Your calendar service mails it to them at once."]) await card.getByText(shown).first().waitFor();
	assert.equal(await card.getByRole("button", { name: /Always/ }).count(), 0);
	await shot("1-invitation");
	await press(/^Not now/);
	await page.getByRole("main").getByText("Nobody was told, and nothing changed.").waitFor();
	assert.deepEqual(mails(), []);
	row("everybody and the whole invitation are in the question, and a no tells nobody");

	await say("Do invite Tom and Mia after all");
	await card.getByRole("button", { name: "Change", exact: true }).click();
	assert.deepEqual(await card.locator(".mail-edit label > span").allTextContents(), ["Title", "Starts", "Ends", "Place", "Notes"]);
	for (const stays of ["Invites 2 people", world.address]) await card.getByText(stays).first().waitFor();
	assert.ok(await card.getByRole("button", { name: /^Send invitation/ }).isDisabled(), "no yes while it is being written");
	await card.getByLabel("Place").fill("Bistro Nord, Seeweg 3");
	await card.getByLabel("Notes").fill("Hi both,\n\nlunch is on me.\n\nAnna");
	const starts = await card.getByLabel("Starts").inputValue();
	await card.getByLabel("Ends").fill(starts);
	await card.getByRole("button", { name: "Done", exact: true }).click();
	await card.getByText("The event has to end after it starts.").waitFor();
	await card.getByLabel("Ends").fill(starts.replace("12:30", "14:15"));
	await shot("5-writing");
	await card.getByRole("button", { name: "Done", exact: true }).click();
	for (const shown of ["Event, changed by you", "12:30 to 14:15", "Bistro Nord, Seeweg 3", "lunch is on me."]) await card.getByText(shown).first().waitFor();
	assert.equal(await card.getByText("Café Süd").count(), 0);
	assert.deepEqual(mails(), [], "nobody is told before the yes");
	await shot("6-changed");
	row("the place and the notes are changed on the card, with the guests and the time in view");

	await press(/^Send invitation/);
	await page.getByText(/^Invited tom\.reiter@example\.org, mia\.keller@example\.org to Lunch/).waitFor();
	assert.deepEqual(mails(), ["REQUEST mia.keller@example.org", "REQUEST tom.reiter@example.org"]);
	await page.locator(".wk-head").filter({ hasText: /invited/i }).last().click();
	await shot("2-invited");
	const invited = world.calendar.events("Work").join("\n");
	assert.ok(invited.includes("Bistro Nord") && invited.includes("lunch is on me") && !invited.includes("Café Süd"), "what stood on the card is what they got");
	await page.locator(".everyday-step").getByText("You changed it first.").waitFor();
	assert.equal(await page.locator(".everyday-step").getByText("The person changed").count(), 0, "the words for the model stay out of the step");
	row("a yes invites each of them once, to the event as it was changed, and the step says so");

	world.calendar.reply("Work", "tom.reiter@example.org", "ACCEPTED");
	await say("Who comes to the lunch?");
	await page.getByText("Tom Reiter: coming").waitFor();
	await page.getByText("mia.keller@example.org: no answer yet").waitFor();
	await shot("3-who-comes");
	row("the room says who comes");

	// The room gives the day without its time: said to the room, not asked of the person.
	await say("Move the lunch to one with no time, and Jo comes too");
	await page.getByText(/That event has a time on that day: .*12:30 to 14:15/).first().waitFor();
	assert.equal(await card.count(), 0, "a change that doesn't fit asks nobody");
	await page.locator(".wk-head").filter({ hasText: "Nobody was told" }).last().click();
	await page.locator(".everyday-step").last().getByText("Nothing was done.").waitFor();
	assert.equal(await page.locator(".everyday-step").getByText("List the events again").count(), 0, "what the room should do next isn't said to the person");
	assert.deepEqual(mails(), []);
	row("a day the event isn't on, or no time, never reaches a card");

	await say("Move the lunch to one, and Jo comes too");
	await card.getByText("Tell the guests and change this event?").waitFor();
	for (const shown of ["Tells 2 people", "Also invites", "Jo Lang <jo@example.org>", "New start"]) await card.getByText(shown).first().waitFor();
	await shot("4-change");
	const box = page.locator("textarea").first();
	for (const yes of ["yes, send it", "ja", "Yes please, go ahead!"]) {
		await say(yes);
		await page.getByText("A written yes doesn't count. Press the button on the card above.").waitFor();
		assert.equal(await box.inputValue(), yes, "the words stay in the box");
		await card.getByText("Tell the guests and change this event?").waitFor();
	}
	await shot("4b-written-yes");
	// More than a bare yes, as people write it: the card stays and the person reads that nothing has gone out.
	for (const pleased of ["ok, looks good, send it to Tom", "Yes please, that's perfect, off it goes", "passt so, kann raus"]) {
		await say(pleased);
		await page.getByText("Nothing has gone out yet. Press the button on the card above, or Not now to write to the room first.").waitFor();
		assert.equal(await box.inputValue(), pleased, "the words stay in the box");
		await card.getByText("Tell the guests and change this event?").waitFor();
		assert.equal(await page.getByText(/sends it now/).count(), 0, "beside an open mail that would read as the mail");
	}
	await shot("4c-looks-good");
	await box.fill("");
	assert.deepEqual(mails(), []);
	row("a written yes leaves the question open, sends nothing and says where to press");
	await press(/^Change and tell them/);
	await waitUntil(() => world.calendar.mailed.length === 3, "all three hear of it", 30_000);
	assert.deepEqual(mails(), ["REQUEST jo@example.org", "REQUEST mia.keller@example.org", "REQUEST tom.reiter@example.org"]);
	await page.getByPlaceholder("Ask Garden house").waitFor();
	await page.getByText(/and told tom\.reiter@example\.org and 2 more|and told .*Tom Reiter.* and 2 more/).first().waitFor();
	await page.locator(".wk-head").filter({ hasText: /and told/ }).last().click();
	for (const shown of ["Told 2 people", "Also invited"]) await page.locator(".everyday-step").last().getByText(shown).waitFor();
	await shot("4c-told");
	row("another time and one guest more: all three are named before, and hear of it");

	// One a scheduled task wrote while nobody was there: changed in its own card, and only a yes to that one goes.
	await page.goto("about:blank");
	const jobsAt = `/api/persistent-agents/${roomId}/jobs`;
	const { job: task } = await send(`/api/persistent-agents/${roomId}/schedules`, "POST", { name: "Invite them", type: "cron", schedule: "0 0 7 * * *", prompt: "Invite Tom and Mia to a lunch about the garden house" });
	await send(`/api/persistent-agents/${roomId}/schedules/${task.id}/run`, "POST", {});
	const kept = async () => ((await (await authedFetch(`${world.baseUrl}${jobsAt}`)).json()).jobs as any[]).find((job) => job.held);
	await waitUntil(async () => (await kept())?.state === "needs_you", "the invitation is kept", 40_000);
	const first = await kept();
	assert.deepEqual(Object.keys(first.card.words), ["title", "starts", "ends", "place", "notes"]);
	const sameTime = (held: any) => held.card.parts.find((part: any) => part.label === "At the same time")?.value;
	assert.match(sameTime(first), /^Lunch about the garden house, 13:00 to 14:45$/, "the question says what is on then");
	const evening = first.card.words.starts.replace(/T.*/, "T19:00") as string;
	const answer = (card: string, value: unknown) => authedFetch(`${world.baseUrl}${jobsAt}/${first.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "card", card, answer: { value } }) });
	for (const words of [{ ...first.card.words, title: "" }, { title: "Dinner" }, { subject: "Dinner", text: "x" }]) assert.equal((await answer(first.card.id, { words })).status, 400, `not taken: ${JSON.stringify(words)}`);
	assert.equal((await answer(first.card.id, { words: { title: "Dinner", starts: evening, ends: evening.replace("19:00", "21:30"), place: "", notes: "At seven." } })).status, 200);
	assert.notEqual((await answer(first.card.id, "once")).status, 200, "a yes to it as it was counts for nothing");
	assert.deepEqual(mails(), []);
	const second = await kept();
	assert.equal(second.card.changed, true);
	assert.equal(sameTime(second), "Not looked up for the new time", "what is on at another time isn't known");
	assert.match(second.card.parts.find((part: any) => part.label === "When").value, /19:00 to 21:30$/);
	assert.equal((await answer(second.card.id, "once")).status, 200);
	await waitUntil(async () => (await kept()).state === "done", "it is sent", 30_000);
	assert.deepEqual(mails(), ["REQUEST mia.keller@example.org", "REQUEST tom.reiter@example.org"]);
	const dinner = world.calendar.events("Work").find((event) => event.includes("SUMMARY:Dinner"));
	assert.ok(dinner?.includes("At seven.") && dinner.includes("T190000") && !dinner.includes("LOCATION"), dinner);
	row("an invitation a scheduled task wrote can be changed the same way, and goes only as it stands then");

	assert.deepEqual(broken, []);
	assert.ok(!world.output().includes("tom.reiter@example.org"), "no guest is in the server's output");
	console.log("everyday invitations ui smoke passed");
} catch (error) {
	await page.screenshot({ path: path.join(shots ?? "/tmp", "invitations-failed.png") }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await world.close();
}
