// A payment whose card field is still empty: a yes would pay with nothing, and the room never types a card number. So the
// question says so, and its first answer gives the page to the person. Back from them the room presses again and they are
// asked again. The number never reaches the model.
//
// ROOM_BROWSER_SHOTS=<folder> keeps pictures of each stage.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { startPracticeSites } from "./practice-sites.js";
import { type GatewayCall, modelGateway } from "./smoke-model-gateway.js";
import { closeRoomPanel, openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("browser pay missing ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ROOM_BROWSER_SHOTS;

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-pay-missing-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const shop = await startPracticeSites();
const output: string[] = [];

/** A browser call whose refs are read, when the model is asked, from the page text it was last given. */
const browserCall = (args: Record<string, unknown> | ((ref: (line: RegExp) => string) => Record<string, unknown>)): GatewayCall => ({
	name: "browser",
	arguments: (typeof args !== "function" ? args : {
		toJSON: () => args((line) => {
			// The conversation as sent, newest last: a ref keeps its name while its page stays.
			const texts = (JSON.parse(gateway.said.at(-1) ?? "[]") as Array<{ content?: unknown }>).map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content ?? "").replaceAll("\\n", "\n").replaceAll('\\"', '"')));
			const lines = texts.join("\n").split("\n").reverse();
			return /\[ref=(\w+)\]/.exec(lines.find((each) => line.test(each)) ?? "")?.[1] ?? "missing";
		}),
	}) as Record<string, unknown>,
});

await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Shopping", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) as NodeJS.ProcessEnv });
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

const person = await chromium.launch({ slowMo: shots ? 150 : 0 });
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const page: Page = await (await person.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	const shot = async (name: string) => {
		if (!shots) return;
		await page.screenshot({ path: path.join(shots, `${name}.png`) });
		await page.waitForTimeout(2_000);
	};
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
	const say = async (words: string) => {
		await page.locator("textarea").first().fill(words);
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().click();
	};
	const panel = page.locator(".browser-panel");
	const question = page.locator(".ask-panel");
	const answered = async (words: string) => page.getByText(words, { exact: true }).last().waitFor({ timeout: 40_000 });
	/** Presses an answer once the card has been still for as long as the server wants. */
	const answer = async (label: string) => {
		await page.waitForTimeout(900);
		await question.getByRole("button", { name: label }).click();
	};

	const stage = panel.locator(".browser-stage canvas");
	const orders = () => shop.received.filter((each) => each.includes("/order"));
	/** The page as the panel shows it is a picture: the same page elsewhere, at its size, says where a control is. */
	const press = async (selector: string) => {
		const { size } = (await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser`)).json() as { view: { size: { width: number; height: number } } }).view;
		const same = await person.newPage({ viewport: size });
		await same.goto(`${shop.origin}/checkout`);
		const at = (await same.locator(selector).boundingBox())!;
		await same.close();
		// By the width alone: the height changes as the line under the page comes.
		const box = (await stage.boundingBox())!, scale = box.width / size.width;
		await page.mouse.click(box.x + (at.x + at.width / 2) * scale, box.y + (at.y + at.height / 2) * scale);
	};
	const fill = browserCall((ref) => ({ action: "type", fields: [{ ref: ref(/textbox "Name"/), text: "Robin" }, { ref: ref(/textbox "Street"/), text: "Lake Road 4" }] }));
	const pay = browserCall((ref) => ({ action: "click", ref: ref(/button "Pay/) }));
	const open = browserCall({ action: "open", url: `${shop.origin}/checkout` });
	const missing = question.getByText("“Card number” is still empty, and only you can fill it in.", { exact: false });
	const mine = question.getByRole("button", { name: "Fill it in myself" });

	gateway.legs.push([open], [fill], [pay], [pay]);
	gateway.words.push("The boots are ordered.");
	await say(`Fill in the checkout at ${shop.origin}/checkout for Robin, Lake Road 4`);
	await missing.waitFor({ timeout: 40_000 });
	assert.match(await mine.getAttribute("class") ?? "", /rs-btn-primary/);
	assert.doesNotMatch(await question.getByRole("button", { name: "Allow payment" }).getAttribute("class") ?? "", /rs-btn-primary/, "the yes that would lead nowhere doesn't stand out");
	await shot("1-card-number-empty");
	await closeRoomPanel(page);
	await answer("Fill it in myself");
	await panel.getByText("Your turn: Fill in “Card number”").waitFor({ timeout: 20_000 });
	assert.equal(await question.count(), 0);
	assert.deepEqual(orders(), [], "nothing went");
	await page.locator(".wk-card.waiting").first().waitFor();
	await shot("2-your-turn");
	await press("[name=cardnumber]");
	await page.keyboard.type("4242424242424242");
	await page.waitForTimeout(800);
	await shot("3-typed");
	await panel.getByRole("button", { name: "I'm done" }).click();
	await question.getByText("Card number: (hidden)").waitFor({ timeout: 30_000 });
	assert.equal(await missing.count() + await mine.count(), 0, "filled in, the question is the plain one");
	await question.getByText("street: Lake Road 4").waitFor();
	assert.deepEqual(orders(), [], "it is asked again before anything goes");
	await shot("4-asked-again");
	await answer("Allow payment");
	await answered("The boots are ordered.");
	assert.deepEqual(orders(), ["POST /order name=Robin&street=Lake+Road+4&cardnumber=4242424242424242"]);
	assert.ok(!gateway.said.some((said) => said.includes("4242")), "the room never read the number");
	const card = page.locator(".wk-card").last();
	if ((await card.getAttribute("data-open")) === "0") await card.locator(".wk-head").click();
	await card.getByText(/^You took over to fill in Card number/).waitFor();
	await shot("5-the-steps");
	row("a payment with an empty card field gives the page to the person first, then asks again, and goes once");

	// ── They press the shop's own button too ──
	shop.received.length = 0;
	gateway.legs.push([browserCall({ action: "steps", steps: [{ action: "open", url: `${shop.origin}/checkout` }, { action: "type", fields: [{ target: "textbox Name", text: "Robin" }, { target: "textbox Street", text: "Lake Road 4" }] }, { action: "click", target: "button Pay" }, { action: "open", url: shop.origin }] })]);
	gateway.words.push("You have ordered them yourself.");
	await say(`Order them once more at ${shop.origin}/checkout, for Robin, Lake Road 4`);
	await missing.waitFor({ timeout: 40_000 });
	await answer("Fill it in myself");
	await panel.getByText("Your turn: Fill in “Card number”").waitFor({ timeout: 20_000 });
	await press("[name=cardnumber]");
	await page.keyboard.type("4242424242424242");
	await press("form button");
	await shot("6-their-own-press");
	await waitUntil(() => orders().length === 1, "their own press orders", 15_000);
	await page.waitForTimeout(800);
	await panel.getByRole("button", { name: "I'm done" }).click();
	await answered("You have ordered them yourself.");
	assert.match(gateway.said.at(-1) ?? "", /Thank you for your order/);
	assert.match(gateway.said.at(-1) ?? "", /don't press again/);
	assert.match(gateway.said.at(-1) ?? "", /Step 3 of 4 stopped the list/);
	assert.equal(orders().length, 1);
	row("pressed by the person's own hand it goes once, and the room is told");

	// ── A shop that knows the card ──
	shop.received.length = 0;
	gateway.legs.push([open], [fill], [pay]);
	gateway.words.push("Paid with the card the shop knows.");
	await say(`And again with my saved card at ${shop.origin}/checkout`);
	await missing.waitFor({ timeout: 40_000 });
	await answer("Allow payment");
	await answered("Paid with the card the shop knows.");
	assert.equal(orders().length, 1);
	row("Allow payment still pays, for a shop that knows the card");

	// ── On a phone ──
	shop.received.length = 0;
	gateway.legs.push([open], [fill], [pay]);
	gateway.words.push("I left it.");
	await page.setViewportSize({ width: 390, height: 844 });
	await panel.getByRole("button", { name: "Show me" }).click();
	await say(`Once more at ${shop.origin}/checkout`);
	await missing.waitFor({ timeout: 40_000 });
	await shot("7-phone");
	await answer("Fill it in myself");
	await panel.getByText("Your turn: Fill in “Card number”").waitFor({ timeout: 20_000 });
	await shot("8-phone-your-turn");
	await panel.getByRole("button", { name: "I'm done" }).click();
	await panel.getByText("The room has finished, see the chat").waitFor({ timeout: 30_000 });
	// The same place held "I'm done" just now: a press at once counts as the second of a double one.
	await page.waitForTimeout(1_000);
	await panel.getByRole("button", { name: "Show me" }).click();
	await answered("I left it.");
	assert.deepEqual(orders(), []);
	row("in a narrow window the answer brings the page up, and back without a number nothing goes");
} catch (error) {
	if (shots) await person.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, "failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => /error|warn|browser/i.test(line)).slice(-15).join("\n"));
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
	await shop.close();
}
console.log("browser pay missing ui smoke passed");
process.exit(0);
