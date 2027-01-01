// A person changes a skill of their own on its page in Settings, and goes back to an earlier version, in the page
// against a real server. What the server keeps and refuses is skill-edit-smoke.ts's.
//
// row 0   two lines typed when a skill is written in the app stay two lines on its page
// row 1   Edit, type, change the name, Save: the file has it, nothing else in it moved, and the page says so
// row 2   left without a save: the skill is as it was, the page and the list say it, and the text comes back and goes with Discard
// row 3   the window closed in the moment of typing: the text is there again
// row 4   the earlier versions say what changed; Undo this change, and Undo after it
// row 5   changed somewhere else meanwhile: other lines are put together, the same lines are asked about, and the text not taken is kept
// row 6   deleted meanwhile: the text becomes a new skill
// row 7   a save that fails says so, keeps the text and works the next time; an empty field is marked
// row 8   a damaged top is said, shown mended, and whole after a save
// row 9   a skill the app doesn't own gets a copy; the first one stays as it is
// row 10  a phone and a member of a shared server read a skill, and can't change it; the server's administrator can
// row 11  in a narrow window everything the editor has stands inside it
// row 12  two windows on the same words: the second is asked, stays open until it has an answer, and Discard there leaves nothing behind
// row 13  a save in one window leaves what another one kept since, and it can be saved after it
//
// Throwaway HOME. Run: npm run smokes -- skill-edit-ui
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import * as copy from "../../web-ui/src/skill-edit-copy.js";
import { asSharedServer, assert, desktop, goToPage, lookPages, phone, same } from "./settings-look-smoke-parts.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 15_000);

if (!fs.existsSync(chromium.executablePath())) {
	console.log("skill edit ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-skill-edit-ui-")));
const tempHome = path.join(tempRoot, "home");
const store = path.join(tempHome, ".exxperts", "agent", "skills");
const shared = path.join(tempHome, ".agents", "skills", "minutes", "SKILL.md");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const ROOM = "Monthly reporting";
const { openPage, openWindow } = lookPages({ baseUrl, room: ROOM });

const REPORT = `---\nname: report\ndisplayName: Monthly report\ndescription: Use this for the board.\nlicense: MIT\n---\n\n# How\n\nStart with *three* numbers.\n\n* One page\n* Plain words\n\nClose with a question.\n`;
const file = (name: string) => path.join(store, name, "SKILL.md");
const text = (name: string) => fs.readFileSync(file(name), "utf-8");
/** A skill as somebody puts it there, without the app: what was kept of another one of this name isn't its own. */
function put(name: string, words = REPORT): void {
	fs.rmSync(path.join(store, name), { recursive: true, force: true });
	fs.rmSync(path.join(tempHome, ".exxperts", "app", "skill-versions", name), { recursive: true, force: true });
	fs.mkdirSync(path.join(store, name), { recursive: true });
	fs.writeFileSync(file(name), words);
}

const settings = (page: Page) => page.locator(".settings-dialog");
const button = (page: Page, name: string) => settings(page).getByRole("button", { name, exact: true });
const editor = (page: Page) => page.locator(".skill-edit .file-edit");
const note = (page: Page, words: string) => settings(page).getByText(words, { exact: true });
const field = (page: Page, name: "Name" | "Description") => page.locator(".skill-edit-field", { hasText: new RegExp(`^${name}`) }).locator("input, textarea");
async function openSkill(page: Page, name: string): Promise<void> {
	await page.locator(".skill-table-row").filter({ has: page.locator(".skill-table-name-text", { hasText: new RegExp(`^${name}$`) }) }).click();
	await settings(page).getByRole("heading", { level: 2, name }).waitFor();
}
async function edit(page: Page, how: string = copy.EDIT_SKILL): Promise<void> {
	await button(page, how).click();
	await editor(page).waitFor();
}
/** Puts the cursor at the end of the words and types there. */
async function typeAfter(page: Page, words: string, typed: string): Promise<void> {
	await editor(page).getByText(words, { exact: true }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(typed);
}
const unsavedOf = async (name: string): Promise<string | null> => {
	const open = await (await authedFetch(`${baseUrl}/api/skills/${name}/edit`)).json() as { now: { text: string }; unsavedAt?: number };
	return open.unsavedAt === undefined ? null : open.now.text;
};
const versionsOf = async (name: string) => ((await (await authedFetch(`${baseUrl}/api/skills/${name}/versions`)).json()) as { versions: { id: string; by: string }[] }).versions;

/** One row, on a page of its own with Settings, Skills open. */
async function row(browser: Browser, name: string, run: (page: Page) => Promise<void>, options: BrowserContextOptions = desktop(), before: (page: Page) => Promise<void> = async () => {}): Promise<void> {
	const page = await openPage(browser, options);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.setDefaultTimeout(15_000);
	try {
		await before(page);
		const bar = page.getByRole("navigation").getByRole("button", { name: "More", exact: true });
		// A paired phone has its own bar at the foot instead of the sidebar.
		if (options.isMobile) {
			await bar.click();
			await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Settings", exact: true }).click();
		} else await openWindow(page, "settings");
		await goToPage(page, "Skills");
		await page.locator(".skill-table").waitFor();
		await run(page);
		same(errors, [], "errors on the page");
	} catch (error) {
		throw new Error(`${name}: ${(error as Error).message}`);
	}
	await page.context().close();
	console.log(`  ok  ${name}`);
}

let server: ChildProcessWithoutNullStreams | null = null;
let browser: Browser | null = null;
try {
	for (const name of ["report", "letters", "closing", "clash", "doomed", "fails", "phone", "narrow", "windows"]) put(name, REPORT.replace("name: report", `name: ${name}`).replace("Monthly report", `The ${name}`));
	put("torn", "---\nname: torn\ndescription: Trains before planes.\n\n# Travel\n\nLook at trains first.\n");
	fs.mkdirSync(path.dirname(shared), { recursive: true });
	fs.writeFileSync(shared, "---\nname: minutes\ndescription: Notes into minutes.\n---\n\nBegin with the decisions.\n");
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot }) as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
	await waitForServer(server, baseUrl, { tries: 100 });
	const post = async (route: string, body: unknown, method = "POST") => {
		const answer = await authedFetch(`${baseUrl}${route}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		assert(answer.ok, `${method} ${route}: ${answer.status}`);
		return await answer.json() as any;
	};
	const { agent } = await post("/api/persistent-agents", { displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	await post(`/api/persistent-agents/${agent.id}/skill-settings`, { action: "enable", name: "report" }, "PUT");
	browser = await chromium.launch();
	const was = (name: string) => REPORT.replace("name: report", `name: ${name}`).replace("Monthly report", `The ${name}`);

	await post("/api/skills", { id: "greetings", displayName: "greetings", description: "Signs off.", instructions: "Two sentences at most.\nEnd with a wish." });
	await row(browser, "0  lines typed in Write it yourself stay lines", async (page) => {
		await openSkill(page, "greetings");
		same((await page.locator(".skill-doc p").innerText()).split("\n"), ["Two sentences at most.", "End with a wish."], "the lines");
	});

	const first = was("report").replace("displayName: The report", "displayName: Board report").replace("* Plain words", "* Plain words, no Latin");
	await row(browser, "1  a skill is changed on its page and saved", async (page) => {
		await openSkill(page, "The report");
		await edit(page);
		await note(page, `Used in ${ROOM}. Nothing changes there until you save.`).waitFor();
		assert(await button(page, copy.SAVE_SKILL).isDisabled(), "nothing changed, nothing to save");
		await typeAfter(page, "Plain words", ", no Latin");
		await settings(page).getByText(copy.SKILL_NOT_SAVED_YET).waitFor();
		// The line break nobody sees, as some programs copy it, comes in as a space.
		await field(page, "Name").fill("Board\u2028report");
		await waitUntil(async () => (await unsavedOf("report"))?.startsWith("Board report\n") === true, "what is typed is kept");
		same(text("report"), was("report"), "the skill before the save");
		await button(page, copy.SAVE_SKILL).click();
		await note(page, copy.SKILL_SAVED_LINE).waitFor();
		await settings(page).getByRole("heading", { level: 2, name: "Board report" }).waitFor();
		const saved = text("report");
		assert(/^displayName: "?Board report"?$/m.test(saved) && saved.includes("\nname: report\n") && saved.includes("license: MIT"), `the top keeps its other lines: ${saved}`);
		same(saved.slice(saved.indexOf("\n---\n")), first.slice(first.indexOf("\n---\n")), "the instructions, letter for letter but the words typed");
		same(await unsavedOf("report"), null, "nothing waits any more");
	});

	await row(browser, "2  left without a save, the text waits, and Discard lets it go", async (page) => {
		await openSkill(page, "The letters");
		await edit(page);
		await typeAfter(page, "One page", " at most");
		await page.keyboard.press("Escape");
		await note(page, copy.SKILL_UNSAVED_LINE).waitFor();
		same(text("letters"), was("letters"), "the skill");
		await button(page, "Back to Skills").click();
		await page.locator(".skill-table-row", { hasText: "The letters" }).getByText(copy.SKILL_UNSAVED_ROW).waitFor();
		await openSkill(page, "The letters");
		await edit(page, copy.KEEP_EDITING);
		await editor(page).getByText("One page at most", { exact: true }).waitFor();
		await button(page, copy.DISCARD_SKILL_CHANGES).click();
		await page.getByRole("alertdialog").getByRole("button", { name: copy.DISCARD_SKILL_CHANGES, exact: true }).click();
		await button(page, copy.EDIT_SKILL).waitFor();
		assert(await note(page, copy.SKILL_UNSAVED_LINE).count() === 0 && await unsavedOf("letters") === null, "it is let go");
		await edit(page);
		await editor(page).getByText("One page", { exact: true }).waitFor();
	});

	await row(browser, "3  the window closed in the moment of typing", async (page) => {
		await openSkill(page, "The closing");
		await edit(page);
		await typeAfter(page, "One page", " and a half");
		await page.reload();
		await page.locator(".persistent-agent-card").first().waitFor();
		await openWindow(page, "settings");
		await goToPage(page, "Skills");
		await openSkill(page, "The closing");
		await edit(page, copy.KEEP_EDITING);
		await editor(page).getByText("One page and a half", { exact: true }).waitFor();
		await button(page, copy.SAVE_SKILL).click();
		await note(page, copy.SKILL_SAVED_LINE).waitFor();
		assert(text("closing").includes("* One page and a half\n"), "and it can be saved");
	});

	await row(browser, "4  the earlier versions, there and back", async (page) => {
		const now = text("report");
		await openSkill(page, "Board report");
		await settings(page).getByRole("button", { name: new RegExp(`^${copy.EARLIER_VERSIONS}`) }).click();
		const lines = settings(page).locator(".fv-lines");
		await lines.locator("ins", { hasText: "Latin" }).waitFor();
		assert((await lines.innerText()).includes("Name: "), "the new name is one of the changes");
		await button(page, copy.UNDO_SKILL_CHANGE).click();
		await note(page, copy.SKILL_WENT_BACK_LINE).waitFor();
		same(text("report"), was("report"), "the skill as it was, to the letter");
		await button(page, "Undo").click();
		await settings(page).getByRole("heading", { level: 2, name: "Board report" }).waitFor();
		same(text("report"), now, "and as it was after the change");
	});

	await row(browser, "5  changed somewhere else meanwhile", async (page) => {
		await openSkill(page, "The clash");
		await edit(page);
		await typeAfter(page, "One page", " at most");
		fs.writeFileSync(file("clash"), was("clash").replace("a question.", "two questions."));
		await button(page, copy.SAVE_SKILL).click();
		await note(page, copy.SKILL_SAVED_TOGETHER_LINE).waitFor();
		same(text("clash"), was("clash").replace("One page", "One page at most").replace("a question.", "two questions."), "both changes stand in it");

		await edit(page);
		await typeAfter(page, "Plain words", " only");
		fs.writeFileSync(file("clash"), text("clash").replace("Plain words", "Simple words"));
		await button(page, copy.SAVE_SKILL).click();
		await note(page, copy.SKILL_CLASH_LINE).waitFor();
		assert(text("clash").includes("Simple words"), "nothing is written over before the answer");
		await button(page, copy.KEEP_MINE).click();
		await note(page, copy.SKILL_SAVED_LINE).waitFor();
		assert(text("clash").includes("* Plain words only\n"), "mine is in it");

		await edit(page);
		await typeAfter(page, "Plain words only", ", please");
		fs.writeFileSync(file("clash"), text("clash").replace("Plain words only", "Few words"));
		await button(page, copy.SAVE_SKILL).click();
		await button(page, copy.TAKE_THE_OTHER).click();
		await note(page, copy.SKILL_OTHER_TAKEN_LINE).waitFor();
		assert(text("clash").includes("* Few words\n"), "the other is in it");
		const texts = await Promise.all((await versionsOf("clash")).map(async ({ id }) => ((await (await authedFetch(`${baseUrl}/api/skills/clash/versions/${id}`)).json()) as { text: string }).text));
		for (const kept of ["Simple words", "Plain words only, please"]) assert(texts.some((each) => each.includes(kept)), `“${kept}” is among the versions`);
	});

	await row(browser, "6  deleted meanwhile, the text becomes a new skill", async (page) => {
		await openSkill(page, "The doomed");
		await edit(page);
		assert((await authedFetch(`${baseUrl}/api/skills/doomed`, { method: "DELETE" })).ok, "the skill is deleted");
		await typeAfter(page, "One page", " survives");
		await settings(page).getByText(copy.SKILL_GONE_LINE).waitFor();
		assert(await button(page, copy.SAVE_SKILL).isDisabled(), "there is nothing to save it into");
		await button(page, copy.SAVE_AS_NEW_SKILL).click();
		await note(page, copy.SKILL_SAVED_LINE).waitFor();
		assert(text("doomed").includes("* One page survives\n"), "the text is in the new one");
	});

	await row(browser, "7  a save that fails, and a field left empty", async (page) => {
		await openSkill(page, "The fails");
		await edit(page);
		await typeAfter(page, "One page", " in vain");
		await field(page, "Description").fill("");
		await button(page, copy.SAVE_SKILL).click();
		assert(await field(page, "Description").getAttribute("aria-invalid") === "true", "the empty field is marked");
		await field(page, "Description").fill("Use this often.");
		await page.route("**/api/skills/fails", (route) => route.request().method() === "PUT" ? route.abort() : route.fallback());
		await button(page, copy.SAVE_SKILL).click();
		await settings(page).getByText(copy.SKILL_SAVE_FAILED_LINE).waitFor();
		same(text("fails"), was("fails"), "the skill");
		await editor(page).getByText("One page in vain", { exact: true }).waitFor();
		await page.unroute("**/api/skills/fails");
		await button(page, copy.SAVE_SKILL).click();
		await note(page, copy.SKILL_SAVED_LINE).waitFor();
		assert(text("fails").includes("One page in vain") && text("fails").includes("Use this often."), "the next one is saved");
	});

	await row(browser, "8  a damaged top is mended", async (page) => {
		await openSkill(page, "torn");
		await settings(page).getByText(copy.SKILL_DAMAGED_LINE).waitFor();
		await edit(page);
		await settings(page).getByText(copy.SKILL_DAMAGED_EDIT_LINE).waitFor();
		same(await field(page, "Description").inputValue(), "Trains before planes.", "the description");
		same((await editor(page).innerText()).split(/\n+/), ["Travel", "Look at trains first."], "the instructions, without the torn lines");
		await button(page, copy.SAVE_SKILL).click();
		await note(page, copy.SKILL_SAVED_LINE).waitFor();
		assert(await settings(page).getByText(copy.SKILL_DAMAGED_LINE).count() === 0, "it is whole");
		assert(text("torn").includes("planes.\n---\n"), "in the file too");
	});

	await row(browser, "9  a skill of other programs gets a copy", async (page) => {
		const before = fs.readFileSync(shared, "utf-8");
		await openSkill(page, "minutes");
		await edit(page, copy.EDIT_SKILL_COPY);
		same(await field(page, "Name").inputValue(), "minutes (my copy)", "its name");
		await typeAfter(page, "Begin with the decisions.", " Then the rest.");
		await button(page, copy.SAVE_SKILL).click();
		await note(page, copy.SKILL_SAVED_LINE).waitFor();
		assert(text("minutes-copy").includes("Then the rest."), "the copy is changed");
		same(fs.readFileSync(shared, "utf-8"), before, "the first one");
	});

	const readsOnly = async (page: Page) => {
		await openSkill(page, "The phone");
		await settings(page).getByText("Close with a question.").waitFor();
		for (const name of [copy.EDIT_SKILL, copy.KEEP_EDITING, copy.EDIT_SKILL_COPY]) same(await button(page, name).count(), 0, `buttons “${name}”`);
		same(await settings(page).getByText(copy.EARLIER_VERSIONS).count(), 0, "rows with earlier versions");
	};
	const context = (json: object) => async (page: Page) => { await page.route("**/api/remote/client-context", (route) => route.fulfill({ json })); await page.reload(); await page.locator(".persistent-agent-card").first().waitFor(); };
	await row(browser, "10 a phone only reads", readsOnly, phone(), context({ remote: true, capability: "full", sharedServer: false }));
	await row(browser, "10 so does a member of a shared server", readsOnly, desktop(), context({ remote: false, capability: "full", sharedServer: true, person: { id: "p2", name: "Sample Member", admin: false } }));
	await row(browser, "10 its administrator changes a skill for everybody", async (page) => {
		await openSkill(page, "The phone");
		await edit(page);
		await note(page, "Rooms use what you change once you save it.").waitFor();
	}, desktop(), async (page) => { await asSharedServer(page); await page.reload(); await page.locator(".persistent-agent-card").first().waitFor(); });

	await row(browser, "11 a narrow window", async (page) => {
		await openSkill(page, "The narrow");
		await edit(page);
		await typeAfter(page, "One page", " with a great many more words than one line of a narrow window can hold");
		await waitUntil(() => button(page, copy.SAVE_SKILL).isEnabled(), "the change can be saved");
		await button(page, copy.DISCARD_SKILL_CHANGES).waitFor();
		const outside = await page.locator(".settings-dialog-pane").evaluate((pane) => {
			const right = pane.getBoundingClientRect().right;
			return [...pane.querySelectorAll<HTMLElement>("button, input, textarea, .file-edit, h2")].filter((each) => each.getClientRects().length > 0 && each.getBoundingClientRect().right > right + 0.5).map((each) => each.outerHTML.slice(0, 120));
		});
		same(outside, [], "what stands outside");
		const tops = await Promise.all([copy.DISCARD_SKILL_CHANGES, copy.SAVE_SKILL].map(async (name) => (await button(page, name).boundingBox())!.y));
		same(tops[0], tops[1], "Discard and Save stand on one line");
		assert((await editor(page).boundingBox())!.height > 200, "there is room to write");
	}, { viewport: { width: 420, height: 800 } });

	await row(browser, "12 two windows on the same words", async (page) => {
		await openSkill(page, "The windows");
		await edit(page);
		const open = await (await authedFetch(`${baseUrl}/api/skills/windows/edit`)).json() as { now: { version: string; text: string }; base: object };
		await post("/api/skills/windows/edit", { from: open.now.version, base: open.base, text: open.now.text.replace("One page", "Two pages") });
		await typeAfter(page, "One page", " only");
		await note(page, copy.SKILL_CLASH_LINE).waitFor();
		assert(await button(page, copy.SAVE_SKILL).isDisabled(), "nothing is saved before the answer");
		await page.keyboard.press("Escape");
		await editor(page).getByText("One page only", { exact: true }).waitFor();
		await button(page, copy.DISCARD_SKILL_CHANGES).click();
		await page.getByRole("alertdialog").getByRole("button", { name: copy.DISCARD_SKILL_CHANGES, exact: true }).click();
		await button(page, copy.EDIT_SKILL).waitFor();
		same(await unsavedOf("windows"), null, "what waits beside the skill");
		same(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("skill:windows"))), [], "what the browser holds");
		same(text("windows"), was("windows"), "the skill");
	});

	await row(browser, "13 a save leaves what another window kept since", async (page) => {
		await openSkill(page, "The windows");
		await edit(page);
		await typeAfter(page, "One page", " first");
		await waitUntil(async () => (await unsavedOf("windows"))?.includes("One page first") === true, "what is typed is kept");
		const open = await (await authedFetch(`${baseUrl}/api/skills/windows/edit`)).json() as { now: { version: string; text: string }; base: object };
		await post("/api/skills/windows/edit", { from: open.now.version, base: open.base, text: open.now.text.replace("a question.", "a question, second.") });
		await button(page, copy.SAVE_SKILL).click();
		await note(page, copy.SKILL_UNSAVED_LINE).waitFor();
		assert(text("windows").includes("One page first") && !text("windows").includes("second."), "this window's words are saved");
		await edit(page, copy.KEEP_EDITING);
		await editor(page).getByText("Close with a question, second.", { exact: true }).waitFor();
		await button(page, copy.SAVE_SKILL).click();
		await note(page, copy.SKILL_SAVED_LINE).or(note(page, copy.SKILL_SAVED_TOGETHER_LINE)).waitFor();
		assert(text("windows").includes("One page first") && text("windows").includes("second."), "and the other's after it");
		same(await unsavedOf("windows"), null, "nothing waits any more");
	});

	console.log("skill edit ui smoke passed");
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
