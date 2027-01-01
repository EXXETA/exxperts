// What surrounds a room's chat, in the browser against a real spawned server with a synthetic model:
//
// - On a wide window the panel beside the chat stands open at Memory. Closed by the person it stays closed, in the next
//   room and after a reload; opened again it comes back with the tab they chose. Its button is named, and takes the keys
//   back. Opening and closing it leaves the line being read where it was.
// - A plain chat says nothing of a folder. A task that needs one gets a line at the end of the chat with one button.
// - Enter pressed right after switching rooms, while the next room still opens, sends the words once, to that room.
// - A file pasted or dropped in that moment is in that room's box once it is open, one dropped on the panel in its Files:
//   never lost and never in the room left. One left in the box stands there from the press on, so the chat doesn't jump.
// - The empty room's ways to begin put words in the box and send nothing; one of them opens the room's schedules.
// - The room's name opens a menu that renames it in place.
// - On a phone the box tapped while the room still opens keeps the keyboard: no letter typed as it opens is lost.
// - On a phone the room's places are named tabs, each over the whole screen, and the arrow leads back to the rooms.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { closeRoomPanel, closeSettings, openAppHome, openSettingsHere, panelOpener, roomMenuButton, roomMenuItems } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { NEEDS_FOLDER_LINE } from "../../web-ui/src/workspace-nudge.js";
import { HELD_SEND_LINE } from "../../web-ui/src/held-send.js";
import { ASK_WHILE_OPENING } from "../../web-ui/src/send-waits.js";

const waitUntil = waitEvery(50, 20_000);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room frame ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-frame-")));
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const memory = await import("../src/memory-entries-api.js");
const ids: Record<string, string> = {};
for (const displayName of ["Alder", "Birch", "Cedar"]) {
	ids[displayName] = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
	if (displayName !== "Cedar") memory.addMemoryEntry(ids[displayName] as never, { kind: "fact", text: `The ${displayName} plan is ready` });
}

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
const browser = await chromium.launch();

const box = (page: Page) => page.locator(".workbench:not(.room-frame) .composer textarea");
const panel = (page: Page) => page.locator(".workbench:not(.room-frame) > .attachments-panel");
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true }).filter({ visible: true });
const shownRoom = (page: Page, name: string) => page.locator(".workbench:not(.room-frame) .topbar .title").filter({ hasText: new RegExp(`^${name}$`) }).waitFor({ timeout: 20_000 });
async function openRoom(page: Page, name: string): Promise<void> {
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, ids[name]!);
	await shownRoom(page, name);
	await page.locator(".workbench:not(.room-frame) .composer textarea:enabled").waitFor();
}
async function ask(page: Page, words: string, answer: string): Promise<void> {
	gateway.words.push(answer);
	await box(page).fill(words);
	await sendFromBox(page);
	await page.locator(".bubble", { hasText: answer.split("\n")[0]! }).last().waitFor({ timeout: 20_000 });
	await page.locator(".stop-btn").waitFor({ state: "detached" });
}

try {
	await waitForServer(server, baseUrl, 60_000);
	const context = await browser.newContext({ viewport: { width: 1360, height: 800 } });
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await openAppHome(page, baseUrl);

	// The empty room: its ways to begin.
	await openRoom(page, "Cedar");
	assert(await page.getByRole("heading", { name: "What should we do?", exact: true }).isVisible() && await page.locator(".empty-chat").getByText("I remember what you tell me here, and only here.").isVisible(), "an empty room asks what to do first and says what it will keep");
	const asked = gateway.asked;
	await page.getByRole("button", { name: /^Make a one-page plan/ }).click();
	await waitUntil(async () => (await box(page).inputValue()).startsWith("Make a one-page plan for “Cedar”"), "the way to begin put its words in the box");
	assert(await box(page).evaluate((el: HTMLTextAreaElement) => document.activeElement === el && el.selectionStart === el.value.length), "the caret stands after the words");
	assert(gateway.asked === asked && (await page.locator(".bubble.user").count()) === 0, "a way to begin sends nothing");
	await box(page).fill("");
	console.log("  ok  the empty room's ways to begin fill the box, and send nothing");

	// The panel: open at Memory, closed by the person in every room, and back on the tab they chose.
	await openRoom(page, "Alder");
	await panel(page).waitFor();
	assert(await tab(page, "Memory").getAttribute("aria-selected") === "true", "the panel stands open at Memory on a wide window");
	assert(await page.locator(".panel-tabs [role=tab]").first().getAttribute("data-tab") === "memory" && (await page.locator(".panel-tabs .panel-tab-label").allInnerTexts()).join() === "Memory,Files,Browser", "Memory is the first tab, and each place has its name");
	assert(await box(page).evaluate((el) => document.activeElement === el), "the open panel leaves the keys in the box");
	await page.keyboard.press("Escape");
	assert(await panel(page).isVisible(), "Esc in the box leaves the panel beside the chat");
	const width = (await panel(page).boundingBox())!.width;
	assert(width > 300 && width < 400, `the panel is a narrow column (${width})`);
	await closeRoomPanel(page);
	const entry = panelOpener(page);
	assert((await entry.getAttribute("aria-label")) === "Show panel" && (await entry.getAttribute("aria-expanded")) === "false", "closed, one button in the room's bar opens it");
	await waitUntil(() => entry.evaluate((el) => document.activeElement === el), "the button has the keys after the panel closed");
	await openRoom(page, "Birch");
	await page.waitForTimeout(400);
	assert(await panel(page).count() === 0, "the panel closed by the person is closed in the next room");
	await page.reload();
	await shownRoom(page, "Birch");
	await page.waitForTimeout(400);
	assert(await panel(page).count() === 0, "and after a reload");
	await entry.click();
	await tab(page, "Files").click();
	await openRoom(page, "Alder");
	await waitUntil(async () => (await tab(page, "Files").getAttribute("aria-selected")) === "true", "the tab they chose is on in the next room");
	await tab(page, "Files").press("ArrowLeft");
	await waitUntil(async () => (await tab(page, "Memory").getAttribute("aria-selected")) === "true", "the arrow keys go through the tabs");
	// Memory draws tabs of its own, and gets the keys a frame later: an Escape before that reaches no panel.
	await waitUntil(() => tab(page, "Memory").evaluate((el) => document.activeElement === el), "the tab the arrow keys chose has the keys");
	await page.keyboard.press("Escape");
	await panel(page).waitFor({ state: "detached" });
	await waitUntil(() => entry.evaluate((el) => document.activeElement === el), "Esc in the panel closes it and gives its button the keys");
	await entry.click();
	await panel(page).waitFor();
	console.log("  ok  the panel stands open at Memory, and what the person did with it holds in every room");
	{
		// Pressed one after the other, each word is where it was, also where the panel grows for the browser.
		const places = () => page.locator(".panel-tabs [role=tab]").evaluateAll((tabs) => tabs.map((each) => each.getBoundingClientRect().x).join(" "));
		const first = await places();
		for (const name of ["Files", "Browser", "Memory"]) {
			await tab(page, name).click();
			await waitUntil(async () => (await tab(page, name).getAttribute("aria-selected")) === "true", `${name} is open`);
			assert(await places() === first, `opening ${name} moves no word: ${await places()}, before ${first}`);
		}
	}
	console.log("  ok  no word of the panel moves as another place opens");

	// A plain chat, and one whose task needs a folder.
	await ask(page, "Is the plan ready?", "Yes, it is ready.");
	// Where it works stands under the message box alone.
	assert((await page.getByText(/Choose a folder/).count()) === (await page.locator(".composer-under-left > .works-in > button", { hasText: "Choose a folder…" }).count()) && (await page.locator(".chat-needs").count()) === 0, "a plain chat says nothing of a folder");
	await ask(page, "What is in my Downloads folder?", "I can't open that. No folder is set for this room.");
	const needs = page.locator(".messages .chat-needs");
	await needs.waitFor();
	assert((await needs.innerText()).includes(NEEDS_FOLDER_LINE) && (await needs.getByRole("button").count()) === 1, "a task that needs a folder gets a line with one button in the chat");
	await ask(page, "Never mind. Is the plan ready?", "Yes, as before.");
	assert((await page.locator(".chat-needs").count()) === 0, "the line goes with the next plain message");
	console.log("  ok  a folder is asked for when a task needs one, and only then");

	// The line being read stays as the panel closes and opens.
	await ask(page, "Tell me everything", Array.from({ length: 40 }, (_, n) => `Paragraph ${n + 1} says something long enough to break over more than one line when the column beside the panel is narrow, and over fewer once it is wide again.`).join("\n\n"));
	await page.locator(".messages p", { hasText: "Paragraph 40 " }).waitFor();
	await page.locator(".messages").evaluate((el) => { const at = [...el.querySelectorAll("p")].find((p) => p.textContent!.startsWith("Paragraph 20 "))!; el.scrollTop += at.getBoundingClientRect().top - el.getBoundingClientRect().top; });
	await page.waitForTimeout(200);
	const top = () => page.locator(".messages").evaluate((el) => [...el.querySelectorAll("p")].find((p) => p.textContent!.startsWith("Paragraph 20 "))!.getBoundingClientRect().top - el.getBoundingClientRect().top);
	const before = await top();
	await closeRoomPanel(page);
	await page.waitForTimeout(200);
	assert(Math.abs((await top()) - before) < 6, `closing the panel moved the line being read (${before} to ${await top()})`);
	await entry.click();
	await page.waitForTimeout(200);
	assert(Math.abs((await top()) - before) < 6, `opening the panel moved the line being read (${before} to ${await top()})`);
	// The way down is small, in the middle right over the message box, and the words go on behind it: the chat ends in no empty strip.
	const jump = page.getByRole("button", { name: "Jump to latest message" });
	const [way, words] = [(await jump.boundingBox())!, (await page.locator(".messages").boundingBox())!];
	const atBox = (await page.locator(".composer-box").boundingBox())!;
	assert(way.width <= 44 && Math.abs(way.x + way.width / 2 - (atBox.x + atBox.width / 2)) < 10 && way.y + way.height <= atBox.y, `the way to the newest message is small and in the middle over the box (${JSON.stringify({ way, atBox })})`);
	assert(atBox.y - (words.y + words.height) <= 8, `the words go down to the message box (${words.y + words.height} to ${atBox.y})`);
	await jump.click();
	await jump.waitFor({ state: "detached" });
	console.log("  ok  opening and closing the panel leaves the line being read in its place");

	// Enter while the next room still opens: its first read is held back.
	let letGo = () => {};
	const held = new Promise<void>((resolve) => { letGo = resolve; });
	await page.route((url) => url.pathname.startsWith(`/api/persistent-agents/${ids.Birch}`), async (route) => { await held; await route.continue(); });
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, ids.Birch!);
	await page.locator(".room-frame .composer textarea").waitFor();
	await page.keyboard.type("Sent before you were open");
	await page.keyboard.press("Enter");
	await page.keyboard.press("Enter");
	assert(await page.getByText(HELD_SEND_LINE).isVisible(), "the page says the message waits for the room");
	letGo();
	await shownRoom(page, "Birch");
	await page.locator(".bubble.user", { hasText: "Sent before you were open" }).waitFor();
	await page.waitForTimeout(800);
	assert((await page.locator(".bubble.user", { hasText: "Sent before you were open" }).count()) === 1, "the message went out once");
	assert((await box(page).inputValue()) === "", "and left the box");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	console.log("  ok  Enter right after a switch is sent once, when the room is open");

	// What is given while the next room still opens is that room's: first with the room left still there, then without it.
	const give = (kind: "paste" | "drop", name: string, to = "textarea") => page.evaluate(({ kind, name, to }) => {
		const data = new DataTransfer();
		data.items.add(new File(["Milk and bread"], name, { type: "text/plain" }));
		const at = document.querySelector(`.room-frame ${to}`)!;
		at.dispatchEvent(kind === "paste" ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
	}, { kind, name, to });
	const inBox = () => page.locator(".workbench:not(.room-frame) .composer-staged-card:not(.uploading) .composer-staged-name").allInnerTexts();
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	for (const [from, to, leaves] of [["Birch", "Alder", false], ["Alder", "Birch", true]] as const) {
		await openRoom(page, from);
		let open = () => {};
		const opens = new Promise<void>((resolve) => { open = resolve; });
		await page.route((url) => [ids[to]!, ...(leaves ? [] : [ids[from]!])].some((id) => url.pathname.startsWith(`/api/persistent-agents/${id}`)), async (route) => { await opens; await route.continue(); });
		await page.evaluate((id) => { location.hash = `#/room/${id}`; }, ids[to]!);
		await page.locator(".room-frame .composer textarea").waitFor();
		if (leaves) await page.locator(".workbench:not(.room-frame)").waitFor({ state: "detached" });
		else assert((await page.locator(".workbench:not(.room-frame)").count()) === 1, "the room left is still there");
		await give("paste", `Pasted for ${to}.txt`);
		await give("drop", `Dropped for ${to}.txt`);
		await give("drop", `Kept for ${to}.txt`, ".attachments-panel");
		await page.evaluate(() => navigator.clipboard.writeText("Read both"));
		await page.keyboard.press("ControlOrMeta+V");
		const before = gateway.asked;
		await page.keyboard.press("Enter");
		open();
		await shownRoom(page, to);
		await waitUntil(async () => (await inBox()).length === 2, `${to} has both files`).catch(async () => { throw new Error(`the files given while ${to} opened are in its box, got ${JSON.stringify(await inBox())}`); });
		assert((await inBox()).sort().join() === `Dropped for ${to}.txt,Pasted for ${to}.txt` && (await box(page).inputValue()) === "Read both" && gateway.asked === before, "with the words, which didn't go without them");
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await ask(page, "Read both", `Both are read in ${to}`);
		assert((await inBox()).length === 0 && (await page.locator(".workbench:not(.room-frame) .messages").getByText(/(Pasted|Dropped) for /).count()) >= 2, "they went with the message");
		await openRoom(page, from);
		await page.waitForTimeout(500);
		assert((await inBox()).length === 0, `${from} got none of them`);
		// One dropped on the panel beside the chat is in the opened room's Files alone.
		const filesOf = async (name: string) => ((await (await authedFetch(`${baseUrl}/api/persistent-agents/${ids[name]}/files`)).json()) as { files: Array<{ name: string }> }).files.map((file) => file.name);
		assert((await filesOf(to)).includes(`Kept for ${to}.txt`) && !(await filesOf(from)).some((name) => name.includes(` for ${to}`)), `the file for the panel is in ${to}'s Files and not in ${from}'s, got ${await filesOf(to)} and ${await filesOf(from)}`);
	}
	await openRoom(page, "Birch");
	console.log("  ok  files pasted and dropped and words pasted while a room opens are in its box, and go together");

	await page.locator(".workbench:not(.room-frame) input.composer-attach-input").first().setInputFiles({ name: "Not sent yet.txt", mimeType: "text/plain", buffer: Buffer.from("Milk\n") });
	await waitUntil(async () => (await inBox()).join() === "Not sent yet.txt", "Birch's box has the file");
	const chatEnds = async (room: string) => Math.round((await page.locator(`${room} .messages-frame`).boundingBox())!.height);
	const asLeft = await chatEnds(".workbench:not(.room-frame)");
	await openRoom(page, "Alder");
	let opened = () => {};
	const opensLate = new Promise<void>((resolve) => { opened = resolve; });
	await page.route((url) => url.pathname.startsWith(`/api/persistent-agents/${ids.Birch}`), async (route) => { await opensLate; await route.continue(); });
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, ids.Birch!);
	await page.locator(".room-frame .composer textarea").waitFor();
	const whileOpening = { files: await page.locator(".room-frame .composer-staged-name").allInnerTexts(), ends: await chatEnds(".room-frame") };
	opened();
	await shownRoom(page, "Birch");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	assert(whileOpening.files.join() === "Not sent yet.txt" && whileOpening.ends === asLeft, `a file not sent yet stands in the box while its room opens, and the chat over it ends where it did, got ${JSON.stringify(whileOpening)} for ${asLeft}`);
	await page.locator(".workbench:not(.room-frame) .composer-staged-remove").click();
	await waitUntil(async () => (await inBox()).length === 0, "the file is out of the box again");
	console.log("  ok  a file not sent yet stands in the box from the press on");

	// With more than one line the buttons stand under the text, and the strip between them is the box too.
	const twoLines = "One line\nand another. ";
	await box(page).fill(twoLines);
	await page.locator(".workbench:not(.room-frame) .composer-box.is-tall").waitFor();
	const [leftEnd, rightEnd] = [(await page.locator(".workbench:not(.room-frame) .composer-box-status").boundingBox())!, (await page.locator(".workbench:not(.room-frame) .composer-box-controls").boundingBox())!];
	const strip = { from: leftEnd.x + leftEnd.width, to: rightEnd.x };
	assert(strip.to - strip.from > 100, `there is a strip between the buttons (${JSON.stringify(strip)})`);
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
	await page.mouse.click((strip.from + strip.to) / 2, rightEnd.y + rightEnd.height / 2);
	await page.keyboard.type("Typed after a press on the strip");
	assert((await box(page).inputValue()) === `${twoLines}Typed after a press on the strip`, `what is typed after a press beside the buttons is in the box, got ${JSON.stringify(await box(page).inputValue())}`);
	await box(page).fill("");
	console.log("  ok  a press on the message box beside its buttons leads into its text");

	// The name over the chat opens the room's settings, where it and the picture are changed.
	const offered = (await roomMenuItems(page)).join();
	assert(offered === "Clear screen,Delete conversation", `the settings offer what the room's conversation has, got ${offered}`);
	const settings = page.locator(".settings-dialog");
	const mark = await page.locator(".topbar .left .room-mark").boundingBox();
	await page.mouse.click(mark!.x + mark!.width / 2, mark!.y + mark!.height / 2);
	await settings.getByRole("button", { name: "Change picture", exact: true }).waitFor();
	await settings.getByRole("button", { name: "Rename room", exact: true }).click();
	const field = page.getByRole("textbox", { name: "Room name" });
	await field.fill("Cedar");
	await field.press("Enter");
	await settings.getByRole("alert").waitFor();
	assert((await field.inputValue()) === "Cedar", "a name that is taken says so, and stays in the field");
	await field.fill("Birch and Oak");
	await field.press("Enter");
	await field.waitFor({ state: "detached" });
	await closeSettings(page);
	await shownRoom(page, "Birch and Oak");
	console.log("  ok  the room's name and its door open its settings, and there it is renamed");

	// The keyboard. An empty message box lets the reading keys through to the chat, and one with words keeps them.
	await ask(page, "Tell me everything again", Array.from({ length: 40 }, (_, n) => `Line ${n + 1} of the answer.`).join("\n\n"));
	await page.locator(".messages p", { hasText: "Line 40 " }).waitFor();
	const stands = () => page.locator(".workbench:not(.room-frame) .messages").evaluate((el) => ({ from: el.scrollTop, left: el.scrollHeight - el.scrollTop - el.clientHeight }));
	const press = async (key: string) => { await page.keyboard.press(key); await page.waitForTimeout(150); return stands(); };
	await box(page).focus();
	const end = await press("End");
	const pageUp = await press("PageUp"), lineUp = await press("ArrowUp"), pageDown = await press("PageDown"), first = await press("Home");
	assert(end.left <= 2 && pageUp.left > 200 && lineUp.left > pageUp.left && pageDown.left < pageUp.left && first.from === 0, `End, Page Up, arrow up, Page Down and Home move the chat from an empty box (${JSON.stringify({ end, pageUp, lineUp, pageDown, first })})`);
	await box(page).fill("some words");
	assert((await press("End")).from === 0 && (await press("PageDown")).from === 0, "with words in the box the keys stay in it");
	await box(page).fill("");
	console.log("  ok  Page Up, Page Down, Home, End and arrow up read the chat from an empty box");

	const hasKeys = (one: Page) => box(one).evaluate((el) => document.activeElement === el);
	await roomMenuButton(page).focus();
	await page.keyboard.press("ControlOrMeta+k");
	await page.locator(".finder input").waitFor();
	await page.keyboard.type("birch and");
	await page.locator(".finder [role=option]", { hasText: "Birch and Oak" }).first().waitFor();
	await page.keyboard.press("Enter");
	await page.keyboard.type("Typed straight on");
	await waitUntil(async () => (await box(page).inputValue()) === "Typed straight on", "going to the open room puts the keys in its box and loses no letter");
	await box(page).fill("");
	console.log("  ok  the finder leads back to the open room's box");

	// A narrow window, as on a screen enlarged to 200 %: a panel covers the chat, and an answer hardly fits.
	await page.setViewportSize({ width: 720, height: 450 });
	await tab(page, "Files").click();
	await panel(page).waitFor();
	await tab(page, "Chat").click();
	await panel(page).waitFor({ state: "detached" });
	await waitUntil(() => hasKeys(page), "back in the chat from a panel over it, the message box has the keys");
	// What has the keys goes away: they go to what had them before it.
	await page.evaluate(() => { const gone = document.createElement("button"); gone.textContent = "Soon gone"; document.querySelector(".main")!.append(gone); gone.focus(); gone.remove(); });
	await waitUntil(() => hasKeys(page), "the keys never fall off the page");
	// A button pressed right after another one left with its row, and off while it saves: the keys wait for it.
	assert(await page.evaluate(async () => {
		const [gone, saves] = ["Soon gone", "Saves"].map((name) => { const button = document.createElement("button"); button.textContent = name; document.querySelector(".main")!.append(button); return button; });
		gone.focus();
		gone.remove();
		await new Promise((resolve) => setTimeout(resolve, 20));
		saves.focus();
		saves.disabled = true;
		await new Promise((resolve) => setTimeout(resolve, 200));
		saves.disabled = false;
		await new Promise((resolve) => setTimeout(resolve, 50));
		const kept = document.activeElement === saves;
		saves.remove();
		return kept;
	}), "a button that saves right after another one went away has the keys again");
	await waitUntil(() => hasKeys(page), "and once it has gone too, the message box has them");
	await ask(page, Array.from({ length: 12 }, (_, n) => `My line ${n + 1}`).join("\n"), "The short answer under a long question.");
	await waitUntil(() => page.locator(".bubble", { hasText: "The short answer under a long question." }).last().evaluate((el) => { const view = el.closest(".messages")!.getBoundingClientRect(), words = el.getBoundingClientRect(); return words.top >= view.top && words.bottom <= view.bottom + 1; }), "an answer that ended out of sight is brought into view");
	console.log("  ok  in a narrow window the keys come back to the box, and the chat stands at the new answer");
	assert(errors.length === 0, `the page threw: ${errors.join(" / ")}`);
	await closeContext(context);

	// A phone.
	const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
	const phone = await phoneContext.newPage();
	await openAppHome(phone, baseUrl);
	await openRoom(phone, "Alder");
	assert(await panel(phone).count() === 0, "a phone opens the room at its chat");
	assert((await phone.locator(".room-places [role=tab]").allInnerTexts()).join() === "Chat,Memory,Files,Browser", "the room's places are named");
	await tab(phone, "Memory").tap();
	await panel(phone).waitFor();
	const [places, over] = [(await phone.locator(".room-places").boundingBox())!, (await panel(phone).boundingBox())!];
	assert(Math.abs(over.y - (places.y + places.height)) <= 1 && over.width === 390 && Math.abs(over.y + over.height - 844) <= 1, "the memory has the whole screen under the tabs");
	assert(await tab(phone, "Memory").count() === 1, "the panel shows no second row of tabs");
	// The room's settings open over the panel.
	await openSettingsHere(phone);
	await closeSettings(phone);
	await tab(phone, "Browser").tap();
	await phone.locator(".browser-panel").waitFor();
	await tab(phone, "Chat").tap();
	await panel(phone).waitFor({ state: "detached" });
	assert(await box(phone).isVisible(), "Chat brings the chat back");
	await phone.getByRole("button", { name: /^Back to rooms/ }).tap();
	await phone.getByRole("heading", { level: 1 }).first().waitFor();
	// The box tapped while the room still opens keeps the keyboard as the room comes, so no letter goes nowhere.
	let letOpen = () => {};
	const mayOpen = new Promise<void>((resolve) => { letOpen = resolve; });
	await phone.route(/\/threads\//, async (route) => { await mayOpen; await route.continue(); });
	await phone.evaluate(() => { location.hash = "#/rooms"; });
	await phone.locator(".persistent-agent-card").filter({ hasText: "Alder" }).getByRole("link").tap();
	const early = phone.locator(".room-frame textarea");
	await early.tap();
	await phone.keyboard.type("Water the ");
	letOpen();
	await early.waitFor({ state: "detached" });
	await phone.keyboard.type("herbs");
	assert(await box(phone).inputValue() === "Water the herbs", `the words typed as the room opens are all there, got "${await box(phone).inputValue()}"`);
	await box(phone).fill("");
	await closeContext(phoneContext);
	console.log("  ok  on a phone the box tapped while the room opens keeps the keyboard");
	console.log("  ok  on a phone the room's places are tabs over the whole screen");

	// A question to another room isn't kept: its Enter says so while the room's connection is still coming.
	const later = await browser.newContext({ viewport: { width: 1360, height: 800 }, serviceWorkers: "block" }), asker = await later.newPage();
	let connect = () => {};
	const connects = new Promise<void>((resolve) => { connect = resolve; });
	await openAppHome(asker, baseUrl);
	await asker.routeWebSocket(new RegExp(`persistentAgentId=${ids.Cedar}`), (there) => {
		const waiting: (string | Buffer)[] = [];
		let on: ReturnType<typeof there.connectToServer> | undefined;
		there.onMessage((message) => { if (on) on.send(message); else waiting.push(message); });
		void connects.then(() => { on = there.connectToServer(); on.onMessage((message) => there.send(message)); for (const message of waiting) on.send(message); });
	});
	await asker.goto("about:blank");
	await asker.goto(`${baseUrl}/#/room/${ids.Cedar}`);
	await shownRoom(asker, "Cedar");
	await box(asker).pressSequentially("@Alder What is left?");
	await asker.locator(".composer-box").getByText("Asking Alder").waitFor();
	await asker.keyboard.press("Enter");
	await asker.getByText(ASK_WHILE_OPENING).waitFor({ timeout: 5_000 });
	assert((await box(asker).inputValue()) === "What is left?", "the question stays in the box");
	connect();
	await waitUntil(() => asker.locator('.composer-box button[title="Send"]').isEnabled(), "the room is open");
	await waitUntil(async () => (await asker.getByText(ASK_WHILE_OPENING).count()) === 0, "once it is open the line goes");
	await box(asker).press("Enter");
	await asker.locator(".messages").getByText("@Alder What is left?").waitFor({ timeout: 20_000 });
	assert((await box(asker).inputValue()) === "" && (await asker.getByText(ASK_WHILE_OPENING).count()) === 0, "asked again it goes, and the line with it");
	await closeContext(later);
	console.log("  ok  a question to another room, asked before this one is open, says to press Enter again");
	console.log("room frame ui smoke passed");
} finally {
	await closeBrowser(browser);
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
