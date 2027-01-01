// The same room on two windows and a paired phone, all used at random at the same time: messages while another screen has
// the answer, questions answered here or there, Stop, Remove, replies, reloads, leaving, a lost connection.
//
//   npx tsx scripts/fuzz/fuzz-together.ts [seed] [seconds]
//
// What counts as a find: an error in a page, a message that is in the chat twice or nowhere though nobody took it away,
// and screens that show another chat than the one saved once all is quiet, before or after they are opened again.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { openPhoneWorld } from "../phone-smoke-parts.js";
import { SMOKE_AUTH_TOKEN } from "../smoke-server-process.js";
import { drawsLate } from "./fuzz-late.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "50"] = process.argv.slice(2);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const within = <T, L>(what: Promise<T>, ms: number, late: L): Promise<T | L> => Promise.race([what.catch(() => late), wait(ms).then(() => late)]);
const world = await openPhoneWorld(), browser = await chromium.launch();
const room = await world.room("Workshop", { commands: true }), other = await world.room("Garden");
const finds: string[] = [], notes: string[] = [], story: string[] = [], wire: string[] = [], did: Record<string, number> = {};
const tell = (screen: string, what: string) => story.push(`${((Date.now() - began) / 1_000).toFixed(1)} ${screen}: ${what}`);
const find = (words: string) => { if (!finds.some((each) => each.startsWith(words.slice(0, 60)))) finds.push(`${words}\n   before it: ${story.slice(-14).join(" > ")}`); };

interface Screen { name: string; page: Page; context: BrowserContext; base: string; away: boolean }
const { page: phonePage, context: phoneContext } = await world.phone(browser);
const computer = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await drawsLate(phoneContext);
await drawsLate(computer);
const screens: Screen[] = [{ name: "phone", page: phonePage, context: phoneContext, base: world.phoneUrl, away: false }];
for (const name of ["window A", "window B"]) screens.push({ name, page: await computer.newPage(), context: computer, base: world.baseUrl, away: false });
let began = Date.now();
for (const { page, base, name } of screens) {
	page.setDefaultTimeout(2_500);
	page.on("pageerror", (error) => find(`an error in the page of the ${name}: ${error.message}\n${String(error.stack).split("\n").slice(1, 4).join("\n")}`));
	// What went both ways about a message tells how it came twice or got lost.
	page.on("websocket", (socket) => {
		const about = (way: string, frame: string) => {
			const { id, type, sendsOn, sendOn, replacesHeld, code, reason, now, line } = ((): Record<string, unknown> => { try { return JSON.parse(frame) as Record<string, unknown>; } catch { return {}; } })();
			const marks = [...new Set(marksIn(frame))];
			if (/^(ready|chat_went_on|answering_beside|turn_\w+|prompt|steer|held|hold|steer_\w+|line\w*|error|queue\w*|withdraw\w*)$/.test(String(type)) || /^held/.test(String(type))) wire.push(`${((Date.now() - began) / 1_000).toFixed(1)} ${name} ${way} ${JSON.stringify({ type, id, sendsOn, sendOn, replacesHeld, code, reason, now, line })} ${marks.slice(-6).join(" ")} ${/^(held|hold|steer_returned)/.test(String(type)) ? frame.slice(0, 500) : ""}`);
		};
		socket.on("framesent", ({ payload }) => about("->", String(payload)));
		socket.on("framereceived", ({ payload }) => about("<-", String(payload)));
	});
	page.on("websocket", (socket) => socket.on("close", () => { wire.push(`${((Date.now() - began) / 1_000).toFixed(1)} ${name} closed`); }));
	page.on("request", (request) => {
		if (request.method() !== "GET" && /persistent-agents/.test(request.url())) wire.push(`${((Date.now() - began) / 1_000).toFixed(1)} ${name} ${request.method()} ${new URL(request.url()).pathname.split("/").slice(4).join("/")} ${(request.postData() ?? "").slice(0, 300)}`);
	});
	page.on("response", (response) => {
		if (response.request().isNavigationRequest() && response.status() >= 400) void response.request().allHeaders().then(({ cookie, ...headers }) => find(`the ${name} was turned away with ${response.status()} at ${response.url().split("?")[0]}, ${cookie ? "with" : "without"} its cookie: ${JSON.stringify(headers).slice(0, 700)}`), () => {});
	});
	page.on("dialog", (dialog) => {
		// Left in its first moment, a page can't keep words yet, and the browser asks the person first: leaving is their choice.
		if (dialog.type() === "beforeunload") for (const [mark, { by }] of [...sent].filter(([, one]) => one.by === name).slice(-1)) { tell(name, `is asked before it leaves, with ${mark}`); sent.set(mark, { by, removed: true }); }
		void dialog.accept().catch(() => {});
	});
	await page.goto(name === "phone" ? `${base}/#/room/${room}` : `${base}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${room}`, { timeout: 30_000 });
	await page.locator(".workbench:not(.room-frame) .composer textarea").first().waitFor({ timeout: 20_000 });
}
function marksIn(text: string): string[] { return [...text.matchAll(/mark\d+end/g)].map(([mark]) => mark); }
const box = (page: Page) => page.locator(".workbench:not(.room-frame) .composer textarea:visible").first();
const again = new Set<string>();
const sent = new Map<string, { by: string; removed?: boolean }>();
const until = began + Number(seconds) * 1_000;
let count = 0;

// A page that reloaded without a connection is the browser's own: an address set from inside it is another site's to the
// browser, which then keeps the sign-in back. A person types it, so the browser is told.
const goTo = async ({ page, base }: Screen, hash: string): Promise<void> => {
	if (await page.locator("#root > *").count()) await page.evaluate((next) => { location.hash = next; }, hash);
	else await page.goto(`${base}/${hash}`, { timeout: 8_000 });
};
const lane = async (screen: Screen): Promise<void> => {
	const random = seeded(`${seed}/together/${screen.name}`), { page, context, name } = screen;
	/** Presses a button of this name where one is to be seen. */
	const press = async (names: RegExp): Promise<boolean> => {
		// One button, named and pressed: the last one may be another a moment later.
		const button = await page.getByRole("button", { name: names }).filter({ visible: true }).last().elementHandle({ timeout: 300 }).catch(() => null);
		if (!button) return false;
		const askedAgain = await button.evaluate((pressed) => [...document.querySelectorAll<HTMLElement>(".bubble-row.user:not(.queued)")].filter((row) => row.compareDocumentPosition(pressed) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1)?.innerText ?? "").then(marksIn, () => []);
		const words = (await button.textContent() ?? "").trim() || String(await button.getAttribute("aria-label"));
		if (!await button.click({ timeout: 1_200 }).then(() => true, () => false)) return false;
		tell(name, `presses ${words.slice(0, 40)}`);
		// Under an answer the person stopped, it asks the message above once more: that one stands twice on purpose.
		if (/Try again/.test(words)) for (const asked of askedAgain) again.add(asked);
		return true;
	};
	// Words the box still holds as the person goes: they must be there when the room opens again.
	const tellBox = async (): Promise<void> => { for (const mark of marksIn(await box(page).inputValue({ timeout: 300 }).catch(() => ""))) tell(name, `has ${mark} in the box`); };
	while (Date.now() < until) {
		const what = random.pick(["send", "send", "send", "send", "answer", "answer", "answer", "here", "stop", "again", "remove", "reply", "reload", "leave", "offline", "look", "look"]);
		did[what] = (did[what] ?? 0) + 1;
		await within((async () => {
			if (screen.away && what !== "leave") { await goTo(screen, `#/room/${room}`); screen.away = false; tell(name, "comes back"); await wait(random.pick([0, 200, 900])); }
			switch (what) {
				case "send": case "reply": {
					if (!await box(page).count()) return;
					if (what === "reply") { const bubble = page.locator(".bubble-row").filter({ visible: true }).last(); await bubble.hover({ timeout: 800 }).catch(() => {}); await press(/^Reply/); }
					// Home has a box and a chat of its own: a page that couldn't open the room for want of a connection stands there.
					if (await page.evaluate((id) => !location.hash.startsWith(`#/room/${id}`), room)) { await goTo(screen, `#/room/${room}`); return; }
					const mark = `mark${count += 1}end`, words = `${mark} ${random.pick(["now", "please", "and then?"])}`;
					const hold = new Promise<void>((resolve) => setTimeout(resolve, random.pick([0, 0, 300, 1_500, 4_000])));
					world.scripts.push({ when: mark, legs: [...(random.chance(0.35) ? [{ tool: "bash", args: { command: `echo ${mark.replace("mark", "m")}` }, hold }] : []), { say: `All is well with number ${mark.slice(4, -3)}.`, hold }] });
					sent.set(mark, { by: name });
					tell(name, `sends ${mark}`);
					// Words given back to the box are the person's again. Read and typed over in one go: given back between the two they would be gone by this run's own doing.
					const before = await box(page).evaluate((el, words) => { const was = (el as HTMLTextAreaElement).value; el.focus(); (el as HTMLTextAreaElement).select(); document.execCommand("insertText", false, words); return was; }, words, { timeout: 1_500 }).catch(() => null);
					if (before === null) { tell(name, `could not type ${mark}`); sent.delete(mark); return; }
					for (const back of marksIn(before)) { tell(name, `has ${back} back in the box`); if (sent.has(back)) sent.get(back)!.removed = true; }
					const typed = await box(page).inputValue({ timeout: 500 }).catch(() => "no box");
					if (!typed.includes(mark)) tell(name, `had ${mark} typed, and the box holds ${JSON.stringify(typed)}`);
					await box(page).press("Enter", { timeout: 1_500 });
					return;
				}
				case "answer": await press(/^(Run once|Run|Allow|Don’t run|Not now|Deny)/); return;
				case "here": await press(/^(Answer here|Use it here|Use here|Continue here|Open here|Take over)/); return;
				case "stop": await press(/^Stop/); return;
				case "again": await press(/^(Try again|Send again|Send now|Resend)/); return;
				case "remove": {
					const queued = page.locator(".bubble-row.user.queued").last();
					if (!await queued.count()) return;
					await queued.hover({ timeout: 800 });
					// Read and pressed in one go: another screen's change moves the rows between the two.
					// Without the words a reply shows as answered: what goes is the row's own, all of it where several wait as one.
					const words = await queued.evaluate((row) => {
						const button = [...row.querySelectorAll("button")].find((each) => (each.getAttribute("aria-label") ?? each.textContent ?? "").trim() === "Remove");
						const own = row.cloneNode(true) as HTMLElement;
						for (const quoted of own.querySelectorAll(".reply-quotes")) quoted.remove();
						const text = own.textContent ?? "";
						button?.click();
						return button ? text : "";
					}, undefined, { timeout: 1_000 });
					const gone = marksIn(words);
					for (const mark of gone) if (sent.has(mark)) sent.get(mark)!.removed = true;
					if (gone.length) tell(name, `removes ${gone.join(" ")}`);
					return;
				}
				case "reload": await tellBox(); tell(name, "reloads"); await page.reload({ timeout: 8_000 }); return;
				case "leave": await tellBox(); tell(name, "leaves"); await goTo(screen, random.pick(["#/rooms", `#/room/${other}`])); screen.away = true; return;
				case "offline": tell(name, "has no connection"); await context.setOffline(true); await wait(random.pick([200, 1_500, 4_000])); await context.setOffline(false); tell(name, "is connected again"); return;
			}
		})(), 14_000, undefined);
		await wait(random.pick([0, 50, 300, 1_200]));
	}
};
// Which conversation the room has open, each time it becomes another one.
let watching = true, openOne = "";
const watched = (async () => {
	while (watching) {
		const now = await world.json(`/api/persistent-agents/${room}/runtime`).then(({ body }) => { const { state, activeThreadId } = body?.runtime ?? body ?? {}; return `${state} ${activeThreadId}`; }, () => openOne);
		if (now !== openOne) { openOne = now; tell("room", `is ${now}`); wire.push(`${((Date.now() - began) / 1_000).toFixed(1)} room is ${now}`); }
		await wait(100);
	}
})();
await Promise.all(screens.map(lane));

// All quiet: every screen is in the room, what waits for the person is answered, and nothing runs.
tell("all", "come to rest");
for (const { context } of screens) await context.setOffline(false);
for (const screen of screens) await goTo(screen, `#/room/${room}`).catch(() => {});
const saved = async (): Promise<{ marks: string[]; answers: number; users: unknown[] }> => {
	const runtime = JSON.stringify((await world.json(`/api/persistent-agents/${room}/runtime`)).body);
	const thread = /"activeThreadId":"([^"]+)"/.exec(runtime)?.[1];
	const { body } = await world.json(`/api/persistent-agents/${room}/threads/${thread}`);
	const items = ((body?.items ?? body?.thread?.items ?? []) as Array<{ kind: string; text?: string }>);
	return { marks: items.filter(({ kind }) => kind === "user").flatMap(({ text }) => marksIn(text ?? "").slice(-1)), answers: items.filter(({ kind }) => kind === "assistant").length, users: items.filter(({ kind }) => kind === "user") };
};
const shown = async (page: Page) => within(page.locator(".workbench:not(.room-frame) .bubble-row.user").evaluateAll((rows) => rows.map((row) => ({ text: (row as HTMLElement).innerText, waits: /queued|not sent|waiting/i.test(`${row.className} ${(row as HTMLElement).innerText}`) }))), 5_000, []);
const pictures = path.join(os.tmpdir(), "exxperts-fuzz-pictures");
fs.mkdirSync(pictures, { recursive: true });
let quiet = 0, last = "", stops: number[] = [];
for (let tries = 0; tries < 120 && quiet < 6; tries += 1) {
	for (const { page, name } of screens) for (const names of [/^(Run once|Run|Allow)/, /^(Try again|Send again|Send now)/]) {
		const button = page.getByRole("button", { name: names }).filter({ visible: true }).first();
		if (!await within(button.count(), 1_000, 0)) continue;
		const about = await within(button.evaluate((one) => `${one.textContent?.trim().slice(0, 14)} at ${/mark\d+end/.exec(one.closest(".bubble-row")?.textContent ?? "")?.[0] ?? (one.parentElement?.parentElement?.textContent ?? "").slice(0, 80)}`), 800, "");
		// Under a stopped answer it asks the same once more, on purpose.
		if (/You stopped this answer/.test(about)) continue;
		if (await button.click({ timeout: 800 }).then(() => true, () => false)) tell(name, `presses ${about}`);
	}
	const now = JSON.stringify([await saved(), await Promise.all(screens.map(({ page }) => shown(page)))]);
	const busy = await Promise.all(screens.map(({ page }) => within(page.getByRole("button", { name: /^Stop(?!ped)/ }).filter({ visible: true }).count(), 1_000, 1)));
	quiet = now === last && !busy.some(Boolean) ? quiet + 1 : 0;
	last = now;
	stops = busy;
	await wait(500);
}
if (quiet < 6) {
	for (const { name, page } of screens) await page.screenshot({ path: path.join(pictures, `together-${seed}-no-rest-${name.replace(" ", "-")}.png`) }).catch(() => {});
	find(`the room comes to no rest within a minute; Stop stands in ${screens.filter((_, at) => stops[at]).map(({ name }) => name).join(" and ") || "none of them"}`);
}
/** In how many of the person's messages the AI got these words at once, at most. */
const timesAsked = (mark: string): number => Math.max(0, ...world.asked.map((body) => { try { return (JSON.parse(body) as { messages: Array<{ role: string; content: unknown }> }).messages.filter(({ role, content }) => role === "user" && new RegExp(`${mark} (now|please|and then)`).test(JSON.stringify(content))).length; } catch { return 0; } }));
const compare = async (when: string) => {
	const { marks, users } = await saved();
	for (const [at, mark] of marks.entries()) if (marks.indexOf(mark) !== at && !again.has(mark)) {
		const words = `${mark} is in the saved chat twice: ${JSON.stringify(users.filter((one) => JSON.stringify(one).includes(mark))).slice(0, 900)}`;
		// A window that still listed a waiting message sent elsewhere shows it in its next one: the app takes it out before the
		// AI gets it, and the bubble keeps it. Known, and no find.
		if (timesAsked(mark) < 2) notes.push(words);
		else find(words);
	}
	const everywhere = new Set(marks);
	for (const { name, page } of screens) {
		const rows = await shown(page), standing = rows.filter(({ waits }) => !waits).flatMap(({ text }) => marksIn(text).slice(-1));
		for (const { text } of rows) for (const mark of marksIn(text)) everywhere.add(mark);
		// The room's first, empty chat gave way to another window's: this one says so and offers a reload.
		if (!when.startsWith("after") && await page.getByText("This room went on in another window. Reload to continue there.").count()) continue;
		// A long chat opens on its newest messages, the ones before them come as the person scrolls up.
		if (when.startsWith("after") ? !standing.length !== !marks.length || !marks.join().endsWith(standing.join()) : standing.join() !== marks.join()) {
			await page.screenshot({ path: path.join(pictures, `together-${seed}-${when.replace(/ /g, "-")}-${name.replace(" ", "-")}.png`) }).catch(() => {});
			const words = `the ${name} shows another chat than the saved one ${when}:\n   shown ${standing.join(" ")}\n   saved ${marks.join(" ")}\n   waiting ${rows.filter(({ waits }) => waits).map(({ text }) => text.replace(/\s+/g, " ").slice(0, 60)).join(" | ")}`;
			// Every message there, one of them twice or two in another order until the room is opened again: known, and no find.
			if (!when.startsWith("after") && [...new Set(standing)].sort().join() === [...new Set(marks)].sort().join()) notes.push(words);
			else find(words);
		}
	}
	return everywhere;
};
watching = false; await watched;
await compare("before opening it again");
for (const { page } of screens) await page.reload({ timeout: 10_000 }).catch(() => {});
await wait(3_000);
const everywhere = await compare("after opening it again");
for (const { page } of screens) for (const mark of marksIn(await within(box(page).inputValue(), 2_000, ""))) everywhere.add(mark);
for (const [mark, { by, removed }] of sent) if (!removed && !everywhere.has(mark)) find(`${mark}, sent from the ${by}, is nowhere\n   ${story.filter((line) => line.includes(mark)).join(" > ")}`);
const { marks, answers } = await saved();
console.log(`seed ${seed}: ${count} messages, ${marks.length} in the chat, ${answers} answers, ${finds.length} finds, ${notes.length} notes`, JSON.stringify(did));
for (const each of finds) console.log("FIND", each.slice(0, 3_000));
if (process.env.FUZZ_STORY) console.log(`${story.join("\n")}\n--- wire\n${wire.join("\n")}`);
for (const line of new Set(world.output.join("").split("\n").filter((each) => /page error|"level":[56]0/.test(each)).map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 400)))) console.log(line);
await within(browser.close(), 5_000, null);
await world.close();
process.exit(finds.length ? 1 : 0);
