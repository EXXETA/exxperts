// A person changes a text of the room's folder themselves, beside the chat, in the page against a real server.
//
// row 1  Edit stands on a Markdown file, and the page only moves down by the line of tools: every part of it at the same place on it
// row 2  what is typed is in the file once Save is pressed and not before; the other lines stay letter for letter; Done shows the new words at once
// row 2b Save is there only with something to save, the keys save too, and the head says how the file stands
// row 2c Done, the cross, Back to Files, Escape and another file ask first: Cancel stays, Don't save lets go, Save saves
// row 2d its card in the chat shows what changed in the same file: Don't save ends the writing all the same
// row 2e another file opened over it from the chat, and the first one again: it is read anew, and what was saved is there
// row 3  the room hears at its next message that the file is another
// row 3b a message waits for a save on its way: the room reads the file with it; with changes nobody saved it goes, and the line at the box says so
// row 3c another room, a page loaded anew: what wasn't saved is kept, said, and back with the next Edit, where Discard lets it go
// row 6b the other text can't be kept: nothing is written before the person says so once more
// row 4  the tools, the keys and signs typed at a line's start: bold, a list, a box, a table's row, a link, undo
// row 5  another program saves another place meanwhile: both are in the editor and in the file, and Undo still works
// row 5b another program puts something there that can't be shown as a page: the text is shown as it is written, and nothing of it is lost
// row 6  both changed the same line: nothing is written until the person chooses, either way, and the other is kept
// row 6c the file is deleted: words that are being written stay and are saved once it is back; one on show says so, with no Edit
// row 7  the app can't save: it says so, tries again, and the words come back after the page is closed and opened
// row 7b the page is closed in the middle of a save, with words typed since: all of them are back, and no tick stood there meanwhile
// row 7c the browser has no room to keep the words either: it says so, Done doesn't close over them, and they can be copied
// row 8  a text file with Windows line ends keeps them
// row 9  Escape closes the menu that is open, then ends the writing; the editor loads only with the first Edit
// row 10 only Markdown and plain text have Edit, and the server takes no other text; Edit in dark and in a narrow window
// row 10b in a narrow panel a wide table scrolls while it is written in
// Offline: a synthetic model. Throwaway HOME. Run: npm run smokes -- file-edit-ui
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { wordFile, wordParagraph } from "./office-fixtures.js";
import { baseUrl, openRoom, requestJson, requests, startRoomStateServer, stopRoomStateServer, tempHome } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { shownFileName } from "../../web-ui/src/components/file-line.js";
import { answerUnsaved, saveFile, toolsTall } from "./file-viewer-smoke-parts.js";
import { LINE_END } from "./smoke-keys.js";
import { openAppHome, openRoomPanel, withPanelClosed } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("SKIPPED: file-edit-ui-smoke (Chromium not installed)");
		process.exit(0);
	}
}

const waitUntil = waitEvery(50);
const failures: string[] = [];
// ONLY="5" runs the rows that begin so, and the first, which opens the file.
async function row(name: string, body: () => Promise<void>): Promise<void> {
	if (process.env.ONLY && !name.startsWith(process.env.ONLY) && !name.startsWith("1 ")) return;
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const ROOM = "Harbour Plans";
const PLAN = `# Harbour festival

We open on **Saturday**.   See [their rules](https://example.org/rules).

* [x] Permit
* [ ] Rain plan

| Task | Who |
|:-----|----:|
| Stage | Lena |
| Food stalls | Marco |

1) The boats leave.
2) Music ends at 23:00.

> One phone number.

\`\`\`js
const quay = 1;
\`\`\`

<div>kept as written</div>

Thank you all!
`;

await startRoomStateServer();
const folder = path.join(tempHome, "Harbour"), archive = path.join(tempHome, "Archive");
for (const each of [folder, archive]) fs.mkdirSync(each);
const at = (name: string) => path.join(folder, name);
const words = (name: string) => fs.readFileSync(at(name), "utf-8");
const put = (name: string, text: string) => fs.writeFileSync(at(name), text);
put("Notes.txt", "one\r\ntwo\r\n");
put("quay.js", "const a = 1;\nconst b = 2;\n");
put("Sums.csv", "Name;Amount\nBoat;50\n");
fs.writeFileSync(at("Old.txt"), Buffer.from("J\xfcrg\n", "latin1"));
put("Page.html", "<p>hi</p>");
fs.writeFileSync(at("Letter.docx"), await wordFile(wordParagraph("Dear all")));
fs.writeFileSync(at("Quay.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
fs.writeFileSync(path.join(archive, "Old plan.md"), "# Old\n");
const { roomId } = await openRoom(ROOM, async (id) => {
	const saved = await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
	assert(saved.status === 200, `the room takes its folder, got ${saved.status}`);
});
const browser = withPanelClosed(await chromium.launch());

const viewer = (page: Page) => page.locator(".artifact-viewer");
const editor = (page: Page) => page.locator(".file-edit");
const press = (page: Page, name: string) => viewer(page).getByRole("button", { name, exact: true }).click();
const edit = async (page: Page) => { await press(page, "Edit"); await editor(page).waitFor({ timeout: 10_000 }); };
const done = async (page: Page) => { await press(page, "Done"); await editor(page).waitFor({ state: "detached", timeout: 10_000 }); };
const holds = (name: string, text: string | ((now: string) => boolean), what: string) => waitUntil(async () => (typeof text === "string" ? words(name) === text : text(words(name))), what, 10_000).catch(() => { throw new Error(`${what}, got ${JSON.stringify(words(name))}`); });
/** Saved, the file holds it. */
const saves = async (page: Page, name: string, text: string | ((now: string) => boolean), what: string) => { await saveFile(viewer(page)); await holds(name, text, what); };
const stands = (page: Page, words: string | RegExp) => viewer(page).locator(".file-head-line").getByText(words).waitFor({ timeout: 10_000 });
/** Longer than any pause after which something is kept. */
const PAUSED_MS = 1_200;
const enter = async (page: Page) => {
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
	await page.locator(".composer-box textarea").first().waitFor({ timeout: 15_000 });
};
const open = async (page: Page, name: string) => {
	if (await viewer(page).count()) await press(page, "Back to Files"); else await openRoomPanel(page, "Files");
	await page.locator(".attachments-browser").getByText(shownFileName(name), { exact: true }).click();
	await viewer(page).getByText(name, { exact: true }).waitFor({ timeout: 15_000 });
};
const send = async (page: Page, text: string) => {
	const answers = await page.getByRole("main").getByText("Noted.", { exact: true }).count();
	await page.locator(".composer-box textarea").first().fill(text);
	await page.locator("button.send-btn:not([disabled])").click({ timeout: 15_000 });
	await waitUntil(async () => (await page.getByRole("main").getByText("Noted.", { exact: true }).count()) > answers && (await page.locator("button.send-btn").count()) === 1, `"${text}" is answered`, 30_000);
};
/** Where each part of the page stands. */
const places = (page: Page) => page.evaluate(() => {
	const root = document.querySelector(".file-markdown-page")!;
	return [...root.querySelectorAll("h1, li, tr, td, blockquote, pre, input, .code-block, p:not(li p)")].map((each) => { const box = each.getBoundingClientRect(); return [each.tagName, ...[box.left, box.top, box.width, box.height].map(Math.round)].join(" "); });
});

try {
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	page.setDefaultTimeout(10_000);
	const wrong: string[] = [], loaded: string[] = [];
	page.on("pageerror", (error) => wrong.push(error.message));
	page.on("request", (request) => { if (/FileEditor/.test(request.url())) loaded.push(request.url()); });
	await enter(page);
	await send(page, `CALL write ${JSON.stringify({ path: "Plan.md", content: PLAN })}`);
	await open(page, "Plan.md");
	await viewer(page).getByText("Thank you all!").waitFor();

	await row("1  the page stays as it was as Edit is pressed", async () => {
		assert(loaded.length === 0, "the editor isn't loaded to read a file");
		await waitUntil(async () => (await places(page)).length > 10, "the page is drawn", 5_000);
		const before = await places(page);
		await edit(page);
		const after = await places(page);
		// HTML shows as its words while a file is read, and as a box of its own to write in.
		const down = Number(after[0]!.split(" ")[2]) - Number(before[0]!.split(" ")[2]), tools = await toolsTall(viewer(page));
		assert(Math.abs(down - tools) <= 1, `the page moves down by the line of tools, ${tools}, got ${down}`);
		const moved = (each: string) => { const [tag, left, top, ...size] = each.split(" "); return [tag, left, Number(top) + down, ...size].join(" "); };
		const upTo = before.findIndex((each, i) => moved(each) !== after[i]);
		const same = upTo < 0 ? before.length : upTo;
		assert(same >= 19, `the parts above the HTML stand still, but part ${same} went from ${before[same]} to ${after[same]}`);
		await waitUntil(async () => page.evaluate(() => document.activeElement?.classList.contains("file-edit") ?? false), "the keys are in the page", 5_000);
	});

	await row("2  typed, saved, the rest as it was, shown at once after Done", async () => {
		await editor(page).getByText("Thank you all!").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" See you there.");
		await page.waitForTimeout(PAUSED_MS);
		assert(words("Plan.md") === PLAN, "nothing is written before Save");
		await saves(page, "Plan.md", PLAN.replace("Thank you all!", "Thank you all! See you there."), "only the line typed in is another");
		await editor(page).getByText("Rain plan").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" B");
		await press(page, "Done");
		await answerUnsaved(viewer(page), "Plan.md", "Save");
		await editor(page).waitFor({ state: "detached" });
		assert((await viewer(page).innerText()).includes("Rain plan B"), "the new words show the moment the editor goes");
		assert(words("Plan.md") === PLAN.replace("Thank you all!", "Thank you all! See you there.").replace("Rain plan", "Rain plan B"), `Save in the question waits for the file, got ${JSON.stringify(words("Plan.md"))}`);
		await viewer(page).getByRole("button", { name: "See changes", exact: true }).waitFor({ timeout: 10_000 });
	});

	await row("2b what Save says", async () => {
		put("States.md", "Before\n");
		await open(page, "States.md");
		await edit(page);
		const save = viewer(page).getByRole("button", { name: "Save", exact: true });
		await stands(page, "Saved");
		assert(await save.getAttribute("aria-disabled") === "true", "there is nothing to save yet");
		await editor(page).getByText("Before").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" and after");
		await stands(page, "Unsaved changes");
		assert(await save.getAttribute("aria-disabled") === null, "now there is");
		await page.keyboard.press("ControlOrMeta+s");
		await stands(page, /^Saved \d/);
		assert(words("States.md") === "Before and after\n", `the keys save, got ${JSON.stringify(words("States.md"))}`);
		assert(await editor(page).evaluate((each) => each.contains(document.activeElement)), "and the keys stay in the file");
		await page.keyboard.type("!");
		await stands(page, "Unsaved changes");
		await page.keyboard.press("Backspace");
		await stands(page, /^Saved/);
		await done(page);
		await stands(page, /^Edited by you, \d/);
	});

	await row("2c asked before it closes", async () => {
		put("Ask.md", "Before\n");
		put("Other.md", "Another file\n");
		const ways: [string, () => Promise<unknown>][] = [
			["Done", () => press(page, "Done")],
			["the cross", () => press(page, "Close file viewer")],
			["Back to Files", () => press(page, "Back to Files")],
			["Escape", () => page.keyboard.press("Escape")],
		];
		let written = 0;
		const type = async () => { await editor(page).getByText("Before").click(); await page.keyboard.press(LINE_END); await page.keyboard.type(` ${written += 1}`); };
		for (const [name, way] of ways) {
			const was = words("Ask.md");
			if (await viewer(page).count() === 0 || await viewer(page).getByText("Ask.md", { exact: true }).count() === 0) await open(page, "Ask.md");
			await edit(page);
			await type();
			await way();
			await answerUnsaved(viewer(page), "Ask.md", "Cancel");
			assert(await editor(page).count() === 1 && (await editor(page).innerText()).includes(` ${written}`), `${name}: Cancel stays in the file, with the words`);
			assert(words("Ask.md") === was, `${name}: and nothing is written`);
			await way();
			await answerUnsaved(viewer(page), "Ask.md", "Don't save");
			await editor(page).waitFor({ state: "detached" });
			await page.waitForTimeout(PAUSED_MS);
			assert(words("Ask.md") === was, `${name}: Don't save leaves the file as it was`);
			if (await viewer(page).count() === 0 || await viewer(page).getByText("Ask.md", { exact: true }).count() === 0) await open(page, "Ask.md");
			await edit(page);
			assert(!(await editor(page).innerText()).includes(` ${written}`), `${name}: and the words are gone`);
			await type();
			await way();
			await answerUnsaved(viewer(page), "Ask.md", "Save");
			await editor(page).waitFor({ state: "detached" });
			await holds("Ask.md", (now) => now.includes(` ${written}`), `${name}: Save saves`);
		}
	});

	await row("2d the same file asked for once more", async () => {
		const written: [string, Buffer, () => Promise<unknown>][] = [
			["Again.txt", Buffer.from("Before"), async () => { await editor(page).getByText("Before").click(); await page.keyboard.press(LINE_END); }],
		];
		for (const [name, bytes, begin] of written) {
			put(name, "Earlier");
			await send(page, `CALL edit ${JSON.stringify({ path: name, edits: [{ oldText: "Earlier", newText: "Before" }] })}`);
			fs.writeFileSync(at(name), bytes);
			await open(page, name);
			const card = page.locator(".made-file", { hasText: name }).first(), writes = viewer(page).locator(".file-edit");
			await press(page, "Edit");
			await begin();
			await page.keyboard.type("FIRST");
			await stands(page, "Unsaved changes");
			await card.click();
			await answerUnsaved(viewer(page), name, "Don't save");
			await writes.waitFor({ state: "detached", timeout: 20_000 });
			await page.waitForTimeout(PAUSED_MS);
			assert(fs.readFileSync(at(name)).equals(bytes), `${name} is as it was`);
			await open(page, name);
			await press(page, "Edit");
			await writes.first().waitFor({ timeout: 20_000 });
			await stands(page, "Saved");
			await press(page, "Done");
			await writes.waitFor({ state: "detached", timeout: 20_000 });
		}
	});

	await row("2e another file, and the first one again", async () => {
		const files: [string, Buffer, () => Promise<unknown>, () => Promise<string>][] = [
			["Back.txt", Buffer.from("Before"), async () => { await editor(page).getByText("Before").click(); await page.keyboard.press(LINE_END); }, () => editor(page).innerText()],
		];
		// All of them first: one that comes as an answer ends would count to it.
		const names = ["Beside.txt", ...files.map(([each]) => each)];
		for (const name of names) put(name, "Earlier");
		for (const name of names) {
			await send(page, `CALL edit ${JSON.stringify({ path: name, edits: [{ oldText: "Earlier", newText: "Before" }] })}`);
			await page.locator(".made-file", { hasText: name }).first().waitFor();
		}
		const card = (name: string) => page.locator(".made-file", { hasText: name }).first().click();
		const writes = viewer(page).locator(".file-edit"), named = (name: string) => viewer(page).getByText(name, { exact: true }).waitFor();
		for (const [name, bytes, begin, reads] of files) {
			fs.writeFileSync(at(name), bytes);
			await open(page, name);
			await press(page, "Edit");
			await begin();
			await page.keyboard.type("FIRST");
			await saveFile(viewer(page));
			const saved = fs.readFileSync(at(name));
			assert(!saved.equals(bytes), `${name} is saved`);
			await card("Beside.txt");
			await named("Beside.txt");
			await writes.waitFor({ state: "detached", timeout: 20_000 });
			await card(name);
			await named(name);
			await page.waitForTimeout(PAUSED_MS);
			assert(await writes.count() === 0, `${name} is on show, and not open for writing as it was before`);
			await open(page, name);
			await press(page, "Edit");
			await writes.first().waitFor({ timeout: 20_000 });
			await stands(page, "Saved");
			await waitUntil(async () => (await reads().catch(() => "")).includes("FIRST"), `${name} opens with what was saved`, 20_000);
			assert(fs.readFileSync(at(name)).equals(saved), `${name} is as it was saved`);
			await press(page, "Done");
			await writes.waitFor({ state: "detached", timeout: 20_000 });
		}
	});

	await row("3  the room hears of it", async () => {
		await send(page, "What is still open?");
		const told = requests.at(-1)!.messages.map((message) => message.text).join("\n");
		assert(/Files to read again[^]*Plan\.md/.test(told), "the room is told to read the plan again");
	});

	await row("3b a message waits for the file", async () => {
		put("Order.md", "Rope\n");
		await open(page, "Order.md");
		await edit(page);
		let went = 0;
		await page.route((url) => url.pathname.endsWith("/folder/text"), async (route) => {
			if (route.request().method() === "POST") { went ||= Date.now(); await new Promise((resolve) => setTimeout(resolve, 1_500)); }
			await route.continue();
		});
		await editor(page).getByText("Rope").click();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.type("Rope and paint");
		await press(page, "Save");
		await waitUntil(async () => went > 0, "the save is on its way", 5_000);
		await send(page, `CALL read ${JSON.stringify({ path: "Order.md" })}`);
		assert(went > 0, "the save was held");
		assert(requests.at(-1)!.messages.some((message) => message.text.includes("Rope and paint")), "the room read what was typed last");
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await editor(page).getByText("Rope and paint").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" and nails");
		const box = page.locator(".composer-unsaved");
		assert(!(await box.isVisible()), "nothing moves at the message box while the person writes in the file");
		await page.locator(".composer-box textarea").first().fill("x");
		await box.getByText("Order.md has unsaved changes. The room reads the saved version.").waitFor({ timeout: 5_000 });
		await send(page, `CALL read ${JSON.stringify({ path: "Order.md" })}`);
		assert(!requests.at(-1)!.messages.some((message) => message.text.includes("and nails")) && words("Order.md") === "Rope and paint\n", "a message is never held up, and never saves by itself");
		await page.locator(".composer-box textarea").first().fill("x");
		await box.getByRole("button", { name: "Save", exact: true }).click();
		await holds("Order.md", "Rope and paint and nails\n", "Save at the box saves");
		await box.waitFor({ state: "detached", timeout: 5_000 });
		await page.locator(".composer-box textarea").first().fill("");
		await done(page);
		await open(page, "Plan.md");
	});

	await row("3c what nobody saved is kept", async () => {
		put("Leave.md", "Before\n");
		await open(page, "Leave.md");
		await edit(page);
		await editor(page).getByText("Before").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" and after");
		// At once, before any pause: the last letter comes along.
		await page.locator("a.sidebar-home-btn").click();
		await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
		await page.getByText("Your changes in Leave.md aren't saved yet. They are kept here: open the file and press Edit to go on.").waitFor({ timeout: 5_000 });
		assert(words("Leave.md") === "Before\n", "the file is as it was");
		await enter(page);
		await open(page, "Leave.md");
		await stands(page, "Not saved yet. Press Edit.");
		const seen = page.viewportSize()!, said = viewer(page).locator(".file-head-line > .file-edit-saved");
		await page.setViewportSize({ width: 1100, height: seen.height });
		await page.waitForTimeout(300);
		if (process.env.SHOTS) await viewer(page).screenshot({ path: path.join(process.env.SHOTS, "3c-narrow.png") });
		const cut = await said.locator("span").evaluate((each) => ({ hidden: each.scrollWidth > each.clientWidth, dots: getComputedStyle(each).textOverflow, out: each.getBoundingClientRect().right - each.parentElement!.getBoundingClientRect().right }));
		assert(!cut.hidden && cut.out < 1, `a narrow head says all of it: ${JSON.stringify(cut)}`);
		await page.setViewportSize(seen);
		await edit(page);
		await editor(page).getByText("Before and after").waitFor({ timeout: 5_000 });
		await editor(page).getByText("Before and after").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(", and more");
		await page.reload();
		await page.locator(".composer-box textarea").first().waitFor({ timeout: 20_000 });
		await open(page, "Leave.md");
		await edit(page);
		await editor(page).getByText("Before and after, and more").waitFor({ timeout: 5_000 });
		await viewer(page).getByText(/^You changed this .+ and didn't save it\. Your changes are here again\.$/).waitFor({ timeout: 5_000 });
		await press(page, "Discard");
		await editor(page).waitFor({ state: "detached" });
		await page.waitForTimeout(PAUSED_MS);
		assert(words("Leave.md") === "Before\n" && await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("file-draft")).length) === 0, "let go, nothing of them is left");
		await open(page, "Plan.md");
	});

	await row("4  tools, keys and signs", async () => {
		put("Tools.md", "First words\n\nLast words\n");
		await open(page, "Tools.md");
		await edit(page);
		await editor(page).getByText("First words").dblclick({ position: { x: 8, y: 8 } });
		await press(page, "Bold");
		await saves(page, "Tools.md", "**First** words\n\nLast words\n", "bold");
		await press(page, "Undo");
		await saves(page, "Tools.md", "First words\n\nLast words\n", "undone, the file is as it was");
		await editor(page).getByText("Last words").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.press("Enter");
		await page.keyboard.type("- [ ] One");
		await page.keyboard.press("Enter");
		await page.keyboard.type("Two");
		await page.keyboard.press("Enter");
		await page.keyboard.press("Enter");
		await page.keyboard.type("## Next");
		await page.keyboard.press("Enter");
		await page.keyboard.type("A **strong** and `plain` word at https://example.org/a_b now");
		await saves(page, "Tools.md", "First words\n\nLast words\n\n- [ ] One\n- [ ] Two\n\n## Next\n\nA **strong** and `plain` word at https://example.org/a_b now\n", "signs become what they mean");
		await editor(page).getByRole("checkbox").first().click();
		await saves(page, "Tools.md", (now) => now.includes("- [x] One\n- [ ] Two"), "a box is ticked by a press");
		await editor(page).getByText("First words").dblclick({ position: { x: 8, y: 8 } });
		await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+k" : "Control+Shift+k");
		await viewer(page).getByRole("textbox", { name: "Address" }).fill("javascript:alert(1)");
		assert(await viewer(page).getByRole("button", { name: "Set", exact: true }).isDisabled(), "an address that runs something can't be set");
		await viewer(page).getByRole("textbox", { name: "Address" }).fill("example.org/first");
		await page.keyboard.press("Enter");
		await saves(page, "Tools.md", (now) => now.startsWith("[First](https://example.org/first) words\n"), "a link");
		await editor(page).getByText("Last words").click();
		await page.keyboard.press(LINE_END);
		await press(page, "Table");
		await page.keyboard.type("Task");
		await page.keyboard.press("Tab");
		await page.keyboard.type("a|b");
		for (const each of ["Stage", "Lena", "Food"]) { await page.keyboard.press("Tab"); await page.keyboard.type(each); }
		await saves(page, "Tools.md", (now) => now.includes("Last words\n\n| Task | a\\|b |\n| --- | --- |\n| Stage | Lena |\n| Food |  |\n"), "a table, a cell at a time");
		await done(page);
	});

	await row("5  another program saves another place meanwhile", async () => {
		put("Both.md", "# Both\n\nMine\n\nBetween\n\nTheirs\n");
		await open(page, "Both.md");
		await edit(page);
		await editor(page).getByText("Mine", { exact: true }).click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" first");
		await saves(page, "Both.md", (now) => now.includes("Mine first"), "the first words are saved");
		put("Both.md", words("Both.md").replace("Theirs", "Theirs, by another program"));
		await page.keyboard.type(", then more");
		await saves(page, "Both.md", "# Both\n\nMine first, then more\n\nBetween\n\nTheirs, by another program\n", "both changes are in the file");
		await editor(page).getByText("Theirs, by another program").waitFor({ timeout: 5_000 });
		put("Both.md", words("Both.md").replace("Between", "Between, changed while nobody typed"));
		await editor(page).getByText("Between, changed while nobody typed").waitFor({ timeout: 10_000 });
		for (let n = 0; n < 6 && (await editor(page).innerText()).includes("Mine first"); n++) await press(page, "Undo");
		await saves(page, "Both.md", "# Both\n\nMine\n\nBetween, changed while nobody typed\n\nTheirs, by another program\n", "Undo takes back only the person's own");
		await done(page);
	});

	await row("5b what can't be shown as a page", async () => {
		const plan = "# Plan\n\nMine\n\nBetween\n";
		const others = { "a folder's address": (now: string) => `${now}\nSee [the plans](C:\\Plans\\).\n`, "a server's": (now: string) => `${now}\nSee [the plans](\\\\server\\Plans\\).\n`, "a file's mark inside it": (now: string) => `---\ntitle: Plan\n---\n\uFEFF${now}` };
		for (const [what, other] of Object.entries(others)) {
			for (const typing of [false, true]) {
				put("Notes.md", plan);
				await open(page, "Notes.md");
				await edit(page);
				await editor(page).getByText("Mine", { exact: true }).click();
				await page.keyboard.press(LINE_END);
				if (typing) await page.keyboard.type(" or yours");
				put("Notes.md", other(plan));
				await viewer(page).locator(".file-code.file-edit").waitFor({ timeout: 10_000 });
				assert(typing || words("Notes.md") === other(plan), `${what}: nothing is written by itself`);
				await page.keyboard.type(", and more");
				await saves(page, "Notes.md", other(plan.replace("Mine", typing ? "Mine or yours, and more" : "Mine, and more")), `${what}: both are in the file`);
				await done(page);
			}
		}
	});

	await row("6  both changed the same line", async () => {
		for (const [choice, left, kept] of [["Keep mine", "Start at ten, mine\n", "Start at eleven\n"], ["Take the other", "Start at eleven\n", "Start at ten, mine\n"]] as const) {
			put("Same.md", "Start at nine\n");
			await open(page, "Same.md");
			await edit(page);
			await editor(page).getByText("Start at nine").click();
			await page.keyboard.press(LINE_END);
			for (let n = 0; n < 4; n++) await page.keyboard.press("Backspace");
			await page.keyboard.type("ten, mine");
			put("Same.md", "Start at eleven\n");
			await press(page, "Save");
			const asks = viewer(page).getByRole("group", { name: "Two changes in the same place" });
			await asks.waitFor({ timeout: 10_000 });
			await press(page, "Done");
			await answerUnsaved(viewer(page), "Same.md", "Cancel");
			await press(page, "Save");
			await page.waitForTimeout(300);
			assert(await asks.isVisible() && words("Same.md") === "Start at eleven\n", "nothing is written, and the question stays, until it is answered");
			await asks.getByRole("button", { name: choice, exact: true }).click();
			await asks.waitFor({ state: "detached", timeout: 10_000 });
			await holds("Same.md", left, choice);
			assert(`${(await editor(page).innerText()).trim()}\n` === left, `the editor shows what the file has after "${choice}"`);
			await done(page);
			await viewer(page).locator(".file-changed").getByText("Edited by you").waitFor({ timeout: 10_000 });
			const { body } = await requestJson(`/api/persistent-agents/${roomId}/folder/versions?path=${encodeURIComponent(at("Same.md"))}`, { headers: { "x-exxperts-local-action": "folder-files" } });
			const texts = await Promise.all(body.versions.map(async (each: { id: string }) => (await requestJson(`/api/persistent-agents/${roomId}/folder/version?words=1&version=${each.id}&path=${encodeURIComponent(at("Same.md"))}`, { headers: { "x-exxperts-local-action": "folder-files" } })).body.lines.join("\n").trim()));
			assert(texts.includes(kept.trim()), `the one not taken is kept among the versions after "${choice}", got ${JSON.stringify(texts)}`);
			fs.rmSync(at("Same.md"));
		}
	});

	await row("6b the other text can't be kept", async () => {
		put("Kept.md", "Before\n");
		await open(page, "Kept.md");
		await edit(page);
		const asked: unknown[] = [];
		await page.route((url) => url.pathname.endsWith("/folder/text"), async (route) => {
			const { over } = (route.request().method() === "POST" ? route.request().postDataJSON() : {}) as { over?: unknown };
			if (over) asked.push(over);
			return over === true ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "The other version couldn't be kept among this file's earlier versions.", code: "not_kept" }) }) : route.continue();
		});
		await editor(page).getByText("Before").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" mine");
		put("Kept.md", "Before theirs\n");
		await press(page, "Save");
		await press(page, "Keep mine");
		await viewer(page).getByText("If you keep yours, it is gone.", { exact: false }).waitFor({ timeout: 5_000 });
		if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, "not-kept.png") });
		await holds("Kept.md", "Before theirs\n", "nothing is written before the person knows");
		await press(page, "Keep mine anyway");
		await holds("Kept.md", "Before mine\n", "then it is");
		assert(JSON.stringify(asked) === JSON.stringify([true, "anyway"]), `asked with ${JSON.stringify(asked)}`);
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await done(page);
	});

	await row("6c the file is deleted", async () => {
		const away = viewer(page).getByText("Moved or deleted since", { exact: true });
		put("Away.md", "Before\n");
		await open(page, "Away.md");
		await edit(page);
		await editor(page).getByText("Before").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" mine");
		fs.rmSync(at("Away.md"));
		await send(page, "Hello");
		assert((await editor(page).innerText()).includes("Before mine") && await away.count() === 0, "what is being written stays open");
		await press(page, "Save");
		await viewer(page).getByText("Your text is kept here.", { exact: false }).waitFor({ timeout: 10_000 });
		assert((await editor(page).innerText()).includes("Before mine"), "the words stay, though there is no file for them");
		put("Away.md", "Before\n");
		await saves(page, "Away.md", "Before mine\n", "back again, the file takes them");
		const shown = page.waitForResponse((response) => response.ok() && /\/folder\/file\?.*Away\.md$/.test(response.url()));
		await done(page);
		// The page has read the file itself, which it does a moment after the words stand there.
		await shown;
		// Deleted in another program: the page learns of it by the press.
		fs.rmSync(at("Away.md"));
		await press(page, "Edit");
		await away.waitFor({ timeout: 10_000 });
		const edits = viewer(page).getByRole("button", { name: "Edit", exact: true }), comesBack = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
		assert(await edits.count() === 0, "there is nothing to write in");
		// And what was done there while the app wasn't in front shows as soon as it is again.
		put("Away.md", "Put back\n");
		await comesBack();
		await edits.waitFor({ timeout: 10_000 });
		assert(await away.count() === 0, "it is back");
		await viewer(page).getByText("Put back", { exact: true }).waitFor({ timeout: 10_000 });
		fs.rmSync(at("Away.md"));
		await comesBack();
		await away.waitFor({ timeout: 10_000 });
	});

	await row("7  the app can't save", async () => {
		put("Late.md", "Before\n");
		await open(page, "Late.md");
		await edit(page);
		await page.route((url) => url.pathname.endsWith("/folder/text"), (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
		await editor(page).getByText("Before").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" and after");
		await press(page, "Save");
		await viewer(page).locator(".file-edit-saved.is-late").waitFor({ timeout: 10_000 });
		await press(page, "Back to Files");
		await answerUnsaved(viewer(page), "Late.md", "Cancel");
		assert(await editor(page).count() === 1, "Cancel stays in the file");
		await page.reload();
		await page.locator(".composer-box textarea").first().waitFor({ timeout: 20_000 });
		assert(["Before\n", "Before and after\n"].includes(words("Late.md")), "only the last try of the page that went may have come through");
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await open(page, "Late.md");
		await edit(page);
		await editor(page).getByText("Before and after").waitFor({ timeout: 5_000 });
		await editor(page).getByText("Before and after").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" all");
		await saves(page, "Late.md", "Before and after all\n", "the words are saved after all");
		await done(page);
		assert(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("file-draft")).length) === 0, "nothing of the file is left in the browser");
	});

	await row("7b closed in the middle of a save", async () => {
		put("Cut.md", "Before\n");
		await open(page, "Cut.md");
		await edit(page);
		await page.route((url) => url.pathname.endsWith("/folder/text"), (route) => (route.request().method() === "POST" ? new Promise(() => {}) : route.continue()));
		await editor(page).getByText("Before").click();
		await page.keyboard.press(LINE_END);
		const sent = page.waitForRequest((request) => request.method() === "POST" && request.url().includes("/folder/text"));
		await page.keyboard.type(" and after");
		await press(page, "Save");
		await sent;
		await page.keyboard.type(", and more");
		assert(await viewer(page).locator(".file-edit-saved.is-saved").count() === 0, "no tick while a save is on its way");
		await page.goto("about:blank");
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await page.waitForTimeout(300);
		assert(["Before\n", "Before and after\n"].includes(words("Cut.md")), `what was typed after the save is only kept, got ${JSON.stringify(words("Cut.md"))}`);
		await enter(page);
		await open(page, "Cut.md");
		await edit(page);
		await editor(page).getByText("Before and after, and more").waitFor({ timeout: 5_000 });
		await viewer(page).getByText(/^You changed this .+ and didn't save it\. Your changes are here again\.$/).waitFor({ timeout: 5_000 });
		if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, "back-again.png") });
		await saves(page, "Cut.md", "Before and after, and more\n", "every word is saved after all");
		await done(page);
	});

	await row("7c the browser has no room for the words", async () => {
		put("Full.md", "Before\n");
		await open(page, "Full.md");
		await edit(page);
		await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }; });
		await page.route((url) => url.pathname.endsWith("/folder/text"), (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
		await editor(page).getByText("Before").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.type(" and after");
		await viewer(page).getByText("This browser has no room to keep what you haven't saved", { exact: false }).waitFor();
		await press(page, "Save");
		await viewer(page).getByText("This browser has no room to keep your text", { exact: false }).waitFor({ timeout: 10_000 });
		if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, "no-room.png") });
		await press(page, "Done");
		await answerUnsaved(viewer(page), "Full.md", "Save");
		await page.waitForTimeout(300);
		assert(await editor(page).count() === 1, "it doesn't close over words that stand nowhere else");
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await holds("Full.md", "Before and after\n", "it went on trying");
		await done(page);
		await page.reload();
		await page.locator(".composer-box textarea").first().waitFor({ timeout: 20_000 });
	});

	await row("8  a text file and code", async () => {
		await open(page, "Notes.txt");
		await edit(page);
		await editor(page).getByText("two").click();
		await page.keyboard.press(LINE_END);
		await page.keyboard.press("Enter");
		await page.keyboard.type("# three");
		await saves(page, "Notes.txt", "one\r\ntwo\r\n# three\r\n", "Windows line ends stay");
		assert(await viewer(page).getByRole("button", { name: "Bold", exact: true }).count() === 0, "a text file has no tools for looks");
		await done(page);
	});

	await row("9  Escape closes one thing at a time", async () => {
		await open(page, "Plan.md");
		await edit(page);
		await viewer(page).getByTitle("Kind of text").click();
		await viewer(page).getByRole("menu").waitFor();
		await page.keyboard.press("Escape");
		await viewer(page).getByRole("menu").waitFor({ state: "detached" });
		assert(await editor(page).count() === 1, "the file is still open for writing");
		await page.keyboard.press("Escape");
		await editor(page).waitFor({ state: "detached", timeout: 5_000 });
		assert(await viewer(page).count() === 1, "and the file still stands beside the chat");
		assert(new Set(loaded).size === 1, `the editor came once, got ${loaded.length}`);
	});

	await row("10 where there is no Edit, and in dark and narrow", async () => {
		for (const [name, has] of [["Notes.txt", 1], ["Page.html", 0], ["quay.js", 0], ["Sums.csv", 0], ["Letter.docx", 0], ["Quay.png", 0]] as const) {
			await open(page, name);
			await page.waitForTimeout(200);
			assert(await viewer(page).getByRole("button", { name: "Edit", exact: true }).count() === has, `${name} has ${has ? "" : "no "}Edit`);
		}
		for (const name of ["Page.html", "quay.js", "Sums.csv"]) {
			const asked = await requestJson(`/api/persistent-agents/${roomId}/folder/text?${new URLSearchParams({ path: at(name) })}`, { headers: { "x-exxperts-local-action": "folder-files" } });
			assert(asked.status >= 400 && asked.body.code === "not_editable", `the server gives no ${name} to change, got ${asked.status} ${JSON.stringify(asked.body)}`);
		}
		await open(page, "Old.txt");
		await press(page, "Edit");
		await viewer(page).getByText("This file can't be changed here. Open it in its own program.").waitFor();
		assert(await editor(page).count() === 0, "a file in an old code stays as it is");
		const narrow = await (await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "dark", hasTouch: true })).newPage();
		await enter(narrow);
		await open(narrow, "Plan.md");
		await edit(narrow);
		const bar = (await viewer(narrow).locator(".file-edit-bar").boundingBox())!;
		const over = await viewer(narrow).locator(".file-edit-bar button, .file-edit-saved").evaluateAll((all, right) => all.filter((each) => each.getClientRects().length && each.getBoundingClientRect().right > right + 0.5).map((each) => each.getAttribute("aria-label") ?? each.textContent), bar.x + bar.width);
		assert(over.length === 0, `every tool is inside the bar, but not ${over.join(", ")}`);
		await done(narrow);
		await narrow.context().close();
	});

	await row("10b tables in a narrow panel", async () => {
		put("Wide.md", `# Wide\n\n|${" A long heading |".repeat(9)}\n|${"---|".repeat(9)}\n|${" Harbour |".repeat(9)}\n`);
		const narrow = await (await browser.newContext({ viewport: { width: 700, height: 800 } })).newPage();
		await enter(narrow);
		await open(narrow, "Wide.md");
		await edit(narrow);
		const last = await viewer(narrow).locator(".file-edit .md-table-scroll").evaluate((each) => { each.scrollLeft = 1e6; const cell = each.querySelector("tr")!.lastElementChild!.getBoundingClientRect(), box = each.getBoundingClientRect(); return { moved: each.scrollLeft, over: cell.right - box.right }; });
		assert(last.moved > 0 && last.over <= 1, `the last column can be scrolled to, got ${JSON.stringify(last)}`);
		await done(narrow);
		await narrow.context().close();
	});

	assert(wrong.length === 0, `no error on the page, got ${wrong.join("; ")}`);
} catch (error) {
	failures.push((error as Error).message);
	console.error(error);
} finally {
	await closeBrowser(browser);
	await stopRoomStateServer(failures.length ? new Error(failures.join("; ")) : undefined);
}
console.log(failures.length ? `file-edit-ui smoke: ${failures.length} failed` : "file-edit-ui smoke: ok");
process.exit(failures.length ? 1 : 0);
