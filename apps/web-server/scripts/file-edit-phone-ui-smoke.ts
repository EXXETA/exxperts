// A person changes a file they attached in the chat, on their phone and at the computer, in the page against a real server.
//
// row 1  a phone with full access: Edit opens the file with its tools in one line, what is typed is saved, and Done shows it
// row 2  the computer has the new words by itself, what changed, and the way back, which the phone gets too
// row 2b a list of changes that is out of date takes no newer change away: it says so, is read again, and then goes back
// row 3  both write in the same moment, in different places: both stand in the file
// row 4  a phone that only looks shows no file, so nothing to write in, and gets and saves none past the page either
// row 5  a shared server shows the file without Edit
// Offline: a scripted model. Throwaway HOME. Run: npm run smokes -- file-edit-phone-ui
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { saveFile } from "./file-viewer-smoke-parts.js";
import { assert, openPhoneWorld } from "./phone-smoke-parts.js";
import { closeBrowser } from "./smoke-close-context.js";
import { LINE_END } from "./smoke-keys.js";
import { openRoomPanel, panelStill } from "./smoke-open-app.js";
import { SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);
const failures: string[] = [];
async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

const LIST = "Picnic.md";
const WAS = "# Picnic\n\n* [x] Blanket\n* [ ] Bread\n\n| What | Who |\n|:--|--:|\n| Juice | Ada |\n\nWe meet at the pier.\n";

const world = await openPhoneWorld();
const browser = await chromium.launch();
const viewer = (page: Page) => page.locator(".artifact-viewer");
const editor = (page: Page) => page.locator(".file-edit");
const press = (page: Page, name: string) => viewer(page).getByRole("button", { name, exact: true }).click();
const edit = async (page: Page) => { await press(page, "Edit"); await editor(page).waitFor({ timeout: 10_000 }); };
const done = async (page: Page) => { await press(page, "Done"); await editor(page).waitFor({ state: "detached", timeout: 10_000 }); };
/** Puts the cursor at the end of the words and types there. */
const typeAfter = async (page: Page, words: string, typed: string) => {
	await editor(page).getByText(words, { exact: true }).click();
	await page.keyboard.press(LINE_END);
	await page.keyboard.type(typed);
};
const openFile = async (page: Page) => {
	await page.locator(`.attachments-browser [data-opens-file="file:${LIST}"]`).first().click();
	await viewer(page).getByText("We meet at the pier", { exact: false }).waitFor({ timeout: 15_000 });
};

try {
	const kitchen = await world.room("Kitchen");
	const file = path.join(world.home, ".exxperts", "app", "personalized-agents", kitchen, "files", LIST);
	const words = () => fs.readFileSync(file, "utf-8");
	const holds = (text: string, what: string) => waitUntil(async () => words() === text, what, 10_000).catch(() => { throw new Error(`${what}, got ${JSON.stringify(words())}`); });
	assert((await world.json(`/api/persistent-agents/${kitchen}/files`, { method: "POST", json: { filename: LIST, contentBase64: Buffer.from(WAS).toString("base64") } })).status === 200, "the file is attached");

	const { page: phone } = await world.phone(browser);
	await phone.goto(`${world.phoneUrl}/#/room/${kitchen}`);
	await phone.locator(".composer-box textarea").first().waitFor({ timeout: 20_000 });
	await phone.locator(".room-places").getByRole("tab", { name: "Files", exact: true }).click();
	await openFile(phone);

	const first = WAS.replace("* [ ] Bread", "* [ ] Bread and cheese");
	await row("1  a phone writes in an attached file", async () => {
		await edit(phone);
		const bar = (await viewer(phone).locator(".file-edit-bar").boundingBox())!;
		const outside = await viewer(phone).locator(".file-edit-bar button, .file-edit-saved").evaluateAll((all, right) => all.filter((each) => each.getClientRects().length && each.getBoundingClientRect().right > right + 0.5).length, bar.x + bar.width);
		assert(outside === 0 && bar.height < 64, `the tools stand in one line, ${outside} outside, ${bar.height} high`);
		await typeAfter(phone, "Bread", " and cheese");
		await saveFile(viewer(phone));
		await holds(first, "the file has the new words, the rest as it was");
		await done(phone);
		assert(await viewer(phone).getByText("Bread and cheese").isVisible(), "the page shows it");
	});

	const desk = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
	await desk.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${kitchen}`);
	await desk.locator(".composer-box textarea").first().waitFor({ timeout: 20_000 });
	await openRoomPanel(desk, "Files");
	await panelStill(desk);
	await openFile(desk);
	await row("2  the computer shows it, what changed and the way back", async () => {
		await viewer(desk).getByText("Bread and cheese").waitFor({ timeout: 10_000 });
		await press(desk, "See changes");
		await viewer(desk).getByText("You changed it", { exact: false }).first().waitFor();
		await press(desk, "Undo this change");
		await holds(WAS, "it is as it was");
		await viewer(desk).getByText("Bread", { exact: true }).waitFor();
		await viewer(phone).getByText("Bread", { exact: true }).waitFor({ timeout: 30_000 });
	});

	await row("2b a list that is out of date takes no newer change away", async () => {
		await press(desk, "See changes");
		const changes = viewer(desk).getByRole("list", { name: `Changes to ${LIST}` }).getByRole("listitem");
		await changes.nth(1).waitFor();
		let readAgain = (): void => {};
		const held = new Promise<void>((resolve) => { readAgain = resolve; });
		await desk.route((url) => url.pathname.endsWith("/versions"), async (route) => { await held; await route.continue().catch(() => {}); });
		const text = `/api/persistent-agents/${kitchen}/files/${LIST}/text`, newer = WAS.replace("Bread", "Bread for six");
		const { version } = (await world.json(text)).body as { version: string };
		assert((await world.json(text, { method: "POST", json: { from: version, text: newer, editing: "00112233445566aa" } })).status === 200, "another window saves");
		await press(desk, "Undo this change");
		const said = viewer(desk).getByRole("alert");
		await said.filter({ hasText: "This file was changed again" }).waitFor({ timeout: 10_000 });
		await holds(newer, "the newer change is still in the file");
		if (process.env.SHOTS) await desk.screenshot({ path: path.join(process.env.SHOTS, "out-of-date-list.png") });
		readAgain();
		await changes.nth(2).waitFor({ timeout: 10_000 });
		await press(desk, "Undo this change");
		await holds(WAS, "with the list read again it goes back");
		await viewer(phone).getByText("Bread", { exact: true }).waitFor({ timeout: 30_000 });
	});

	await row("3  the phone and the computer write at the same time", async () => {
		await edit(phone);
		await edit(desk);
		await typeAfter(phone, "Bread", " rolls");
		await typeAfter(desk, "We meet at the pier.", " At noon.");
		await saveFile(viewer(phone));
		await saveFile(viewer(desk));
		await holds(WAS.replace("Bread", "Bread rolls").replace("pier.", "pier. At noon."), "both are in the file");
		await editor(phone).getByText("At noon.", { exact: false }).waitFor({ timeout: 30_000 });
		await editor(desk).getByText("Bread rolls").waitFor({ timeout: 30_000 });
		await done(phone);
		await done(desk);
	});

	await row("4  a phone that only looks", async () => {
		const { page } = await world.phone(browser, { capability: "read-only" });
		await page.goto(`${world.phoneUrl}/#/room/${kitchen}`);
		await page.locator(".room-places, .workbench").first().waitFor({ timeout: 20_000 });
		await page.waitForTimeout(500);
		assert(await page.getByText(LIST).count() === 0 && await page.getByRole("button", { name: "Edit", exact: true }).count() === 0, "no file and no Edit");
		const answer = await page.context().request.get(`${world.phoneUrl}/api/persistent-agents/${kitchen}/files/${LIST}/text`);
		assert(answer.status() === 403, `the text is refused too, got ${answer.status()}`);
		const wrote = await page.context().request.post(`${world.phoneUrl}/api/persistent-agents/${kitchen}/files/${LIST}/text`, { data: { from: "x", text: "x", editing: "00112233445566aa" } });
		assert(wrote.status() === 403, `nor is one taken, got ${wrote.status()}`);
		await page.context().close();
	});
	await browser.contexts().reduce((before, each) => before.then(() => each.close()), Promise.resolve());
} catch (error) {
	failures.push((error as Error).message);
	console.error(error);
} finally {
	await world.close();
}

const shared = await openPhoneWorld({ shared: true });
try {
	const room = await shared.room("Kitchen");
	await shared.json(`/api/persistent-agents/${room}/files`, { method: "POST", json: { filename: LIST, contentBase64: Buffer.from(WAS).toString("base64") } });
	await row("5  a shared server", async () => {
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
		await page.goto(`${shared.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${room}`);
		await page.locator(".composer-box textarea").first().waitFor({ timeout: 20_000 });
		await openRoomPanel(page, "Files");
		await page.locator(`.attachments-browser [data-opens-file="file:${LIST}"]`).first().click();
		await viewer(page).locator("iframe").waitFor({ timeout: 15_000 });
		assert(await viewer(page).getByRole("button", { name: "Edit", exact: true }).count() === 0, "no Edit");
		assert((await shared.json(`/api/persistent-agents/${room}/files/${LIST}/text`)).status === 404, "and no text to write in");
	});
} catch (error) {
	failures.push((error as Error).message);
	console.error(error);
} finally {
	await closeBrowser(browser);
	await shared.close();
}
console.log(failures.length ? `file-edit-phone-ui smoke: ${failures.length} failed` : "file-edit-phone-ui smoke: ok");
process.exit(failures.length ? 1 : 0);
