// Answering an invitation from a room, in the app, with the real calendar program against a stand-in service that passes
// answers on, and a scripted model: what waits is told with what else is on then; the question says the answer and who
// hears it; a no tells nobody, a yes tells whoever invited, once; another can be declined.
//
// ANSWER_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday answers ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ANSWER_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const world = await startEverydayWorld();
const send = async (pathname: string, method: string, body: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
const mails = () => world.calendar.mailed.splice(0).map(({ method, to, answer }) => `${method} ${to} ${answer}`).sort();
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

	await say("Which invitations are still open?");
	await page.getByText(/^Choose the wood at the yard$/).waitFor({ timeout: 40_000 });
	await page.getByRole("main").getByText(/You have Workshop: spring catalogue/).waitFor();
	assert.equal(await card.count(), 0, "looking asks nothing");
	await shot("1-open");
	row("the room says which invitations wait, and what else is on then");

	await say("Say yes to Tom's invitation");
	await card.getByText("Say yes to this invitation?").waitFor();
	for (const shown of ["Tom Reiter <tom.reiter@example.org>", "Your answer", "Choose the wood at the yard", world.address, "Your calendar service tells them at once.", "At the same time", "Workshop: spring catalogue, 10:00 to 12:30"]) await card.getByText(shown).first().waitFor();
	assert.equal(await card.getByRole("button", { name: /Always/ }).count(), 0);
	await shot("2-question");
	await press(/^Not now/);
	await page.getByRole("main").getByText("I sent no answer.").waitFor();
	assert.deepEqual(mails(), []);
	row("the question says the answer and who hears it, and a no tells nobody");

	await say("Do say yes to Tom's invitation");
	await press(/^Say yes/);
	await page.getByText(/^Said yes to Choose the wood at the yard/).waitFor();
	assert.deepEqual(mails(), ["REPLY tom.reiter@example.org ACCEPTED"]);
	await page.locator(".wk-head").filter({ hasText: /said yes to/i }).last().click();
	await shot("3-answered");
	await say("Say no to Mia's invitation");
	await card.getByText("Decline this invitation?").waitFor();
	await press(/^Decline/);
	await page.getByText(/^Declined Neighbours' winter dinner/).waitFor();
	assert.deepEqual(mails(), ["REPLY mia.keller@example.org DECLINED"]);
	row("a yes and a no each tell whoever invited, once");

	assert.deepEqual(broken, []);
	assert.ok(!world.output().includes("tom.reiter@example.org"), "nobody's address is in the server's output");
	console.log("everyday answers ui smoke passed");
} catch (error) {
	await page.screenshot({ path: path.join(shots ?? "/tmp", "answers-failed.png") }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await world.close();
}
