// "Remember for all my rooms …", as a person does it in the page: each room keeps its own notes, so the new note's line
// says that the others don't know it yet, and offers to give it to all rooms.
// - nothing goes to Settings, Instructions without the press; the press adds the note's words on a line of their own
//   under what stands there, and a second one takes that line out again;
// - another room reads them with its next message, and a reload still says it;
// - an ordinary "remember" offers nothing, nor does a page that may only look;
// - an Undo of the note in its room takes it from all rooms too, and Put back brings it back everywhere; a
//   line typed there by hand stays;
// - the panel's Forget does too, and Put back returns it;
// - the note edited in its room is edited in every room, and its Undo undone there; what the room wrote anew after a
//   correction in the chat waits for a press, which puts it in the old words' place, never beside them;
// - every room's Memory lists them under "In all rooms", with the room each is from, and can forget and edit them there.
import { assert, waitUntil, withLearningRoom } from "./memory-panel-smoke-room.js";
import { desktop } from "./settings-look-smoke-parts.js";
import { openRoomPanel } from "./smoke-open-app.js";
import { sendFromBox } from "./smoke-wait.js";
import { PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../src/persistent-room-tool-policy.js";
import { ALL_ROOMS_LABEL } from "../src/all-rooms-ask.js";
import { toMemory, toView } from "./memory-panel-smoke-parts.js";
import { MEMORY_UPDATE_UNDONE } from "../../web-ui/src/memory-panel-words.js";

const ok = (what: string) => console.log(`  ok  ${what}`);
const shots = process.env.ALL_ROOMS_PICTURES;

await withLearningRoom("memory-all-rooms-ui-smoke", async (room) => {
	const read = async () => String((await room.api("/api/settings/instructions")).body.instructions.text);
	await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "Write in British English." }) });
	const page = await room.open({ ...desktop(1440), ...(shots ? { deviceScaleFactor: 2 } : {}) });
	const say = async (words: string) => {
		const before = await page.locator(".learned-lines").count();
		room.model.roomLegs.push([{ name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} }]);
		await page.locator("textarea").first().fill(words);
		await sendFromBox(page);
		await waitUntil(async () => (await page.locator(".learned-lines").count()) === before + 1, `the line of "${words}" lands`);
	};
	// Under the line in the chat, the notes asked for in all rooms, each with its words.
	const line = (words: string) => page.locator(".learned-for-all").filter({ hasText: words });
	/** Undo or Put back of the newest change with those words, in All changes. */
	const changeBack = async (name: RegExp, words: string) => {
		await toMemory(page);
		await toView(page, "history");
		await page.locator(".memory-panel .memory-change").filter({ hasText: words }).getByRole("button", { name }).first().click();
		await toView(page, "notes");
	};

	await room.teach(page, "the van is booked for Saturday.");
	await say("Remember for all my rooms: FACT the user is vegetarian.");
	const veg = line("vegetarian");
	const offer = veg.getByRole("button", { name: ALL_ROOMS_LABEL, exact: true });
	await offer.waitFor();
	assert((await veg.locator(".learned-all-rooms").innerText()).startsWith("Only this room knows it so far."), "the line says who knows it");
	assert(await page.locator(".learned-all-rooms").count() === 1, "a note she asked this room alone to keep offers nothing");
	assert(await read() === "Write in British English.", "nothing goes to all rooms without the press");
	if (shots) await page.screenshot({ path: `${shots}/offer.png` });
	ok("a note asked for in all rooms says that the others don't know it yet, and offers them");

	await offer.focus();
	await page.keyboard.press("Enter");
	await veg.getByText("Every room knows it now").waitFor();
	assert(await read() === "Write in British English.\n- the user is vegetarian.", `the note's words stand on a line of their own, got ${JSON.stringify(await read())}`);
	assert(await page.evaluate(() => document.activeElement?.closest(".learned-all-rooms") !== null), "the keyboard stays on the button");
	if (shots) await page.screenshot({ path: `${shots}/given.png` });
	const other = await room.api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Weekends", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	const beside = await page.context().newPage();
	await beside.goto(`${new URL(page.url()).origin}/#/room/${other.body.agent.id}`);
	await beside.locator("textarea").first().fill("What do you know about me?");
	const asked = room.model.roomRequests.length;
	await sendFromBox(beside);
	await waitUntil(() => room.model.roomRequests.length > asked, "the other room is asked");
	const sent = JSON.stringify(room.model.roomRequests[asked]!.body);
	assert(sent.includes("the user is vegetarian."), "another room reads it");
	assert(sent.includes("The user's name is **Synthetic User**") && !/scaffolded|checkpointed/.test(sent), "a new room reads in plain words how little it knows");
	await beside.close();
	await page.reload();
	await line("vegetarian").getByText("Every room knows it now").waitFor();
	ok("one press puts its words into Settings, Instructions, which every room reads, and a reload still says so");

	await line("vegetarian").getByRole("button", { name: "Settings, Instructions" }).click();
	await page.getByRole("textbox", { name: /instructions/i }).first().waitFor();
	await page.keyboard.press("Escape");
	await changeBack(/^Undo/, "vegetarian");
	await page.locator(".learned-lines").filter({ hasText: MEMORY_UPDATE_UNDONE }).waitFor();
	await waitUntil(async () => await read() === "Write in British English.", "taken back in its room, no room reads it any more, and what stood there stays");
	assert(await page.locator(".learned-for-all").count() === 0, "and the chat offers it no more");
	await changeBack(/^Put back/, "vegetarian");
	await line("vegetarian").getByText("Every room knows it now").waitFor();
	assert(await read() === "Write in British English.\n- the user is vegetarian.", `put back, every room reads it again, got ${JSON.stringify(await read())}`);
	ok("Undo in its room takes it from every room, and Put back brings it back to all");

	await line("vegetarian").getByRole("button", { name: "Remove from all rooms" }).click();
	await waitUntil(async () => await read() === "Write in British English.", "its line leaves the text again, and what stood there stays");
	await line("vegetarian").getByRole("button", { name: ALL_ROOMS_LABEL }).waitFor();
	ok("a second press takes it out again, and this room keeps its note");

	// A line typed in another window, between the read and the save of a press here.
	let typed = false;
	await page.route("**/api/settings/instructions", async (route) => {
		if (typed || route.request().method() !== "PUT") return route.fallback();
		typed = true;
		await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "Write in British English.\nUse metric units." }) });
		await route.continue();
	});
	await line("vegetarian").getByRole("button", { name: ALL_ROOMS_LABEL }).click();
	await line("vegetarian").getByText("Every room knows it now").waitFor();
	assert(await read() === "Write in British English.\nUse metric units.\n- the user is vegetarian.", `both stand there, got ${JSON.stringify(await read())}`);
	await line("vegetarian").getByRole("button", { name: "Remove from all rooms" }).click();
	await waitUntil(async () => await read() === "Write in British English.\nUse metric units.", "and goes alone");
	await page.unroute("**/api/settings/instructions");
	ok("a line typed in another window just then stays");

	await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "- the user is vegetarian." }) });
	await changeBack(/^Undo/, "vegetarian");
	await page.locator(".learned-lines").filter({ hasText: MEMORY_UPDATE_UNDONE }).waitFor();
	assert(await read() === "- the user is vegetarian.", "a line typed there by hand is the person's, and stays");
	ok("a line the person typed in Settings stays when a note with its words is taken back");

	await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "" }) });
	await say("Remember in every room: FACT the user sings on Tuesdays.");
	await line("sings on Tuesdays").getByRole("button", { name: ALL_ROOMS_LABEL }).click();
	await line("sings on Tuesdays").getByText("Every room knows it now").waitFor();
	const roomPath = `/api/persistent-agents/${room.roomId}/memory/entries`;
	const sings = (await room.api(roomPath)).body.topics.flatMap((topic: any) => topic.entries).find((entry: any) => entry.text.includes("sings on Tuesdays"));
	const forgot = await room.api(`${roomPath}/${sings.id}/forget`, { method: "POST", body: "{}" });
	assert(forgot.status === 200 && await read() === "", `a forgotten note is forgotten in every room, got ${forgot.status} ${JSON.stringify(await read())}`);
	ok("a note forgotten in its room is forgotten in every room");

	const noteThat = async (words: string) => (await room.api(roomPath)).body.topics.flatMap((topic: any) => topic.entries).find((entry: any) => entry.text.includes(words));
	const give = async (words: string) => {
		await say(`Remember in all my rooms: FACT ${words}`);
		await line(words).getByRole("button", { name: ALL_ROOMS_LABEL, exact: true }).click();
		await line(words).getByText("Every room knows it now").waitFor();
	};
	await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "Write in British English." }) });
	await give("the user swims on Mondays.");
	const swims = await noteThat("swims on Mondays");
	const binned = await room.api(`${roomPath}/${swims.id}`, { method: "DELETE" });
	assert(binned.status === 200 && await read() === "Write in British English.", `the panel's Forget takes it from every room, got ${binned.status} ${JSON.stringify(await read())}`);
	const brought = await room.api(`/api/persistent-agents/${room.roomId}/memory/archive/${swims.id}/restore`, { method: "POST", body: "{}" });
	assert(brought.status === 200 && await read() === "Write in British English.\n- the user swims on Mondays.", `brought back, every room reads it again, got ${brought.status} ${JSON.stringify(await read())}`);
	assert((await room.api(`${roomPath}/${swims.id}`, { method: "DELETE" })).status === 200 && await read() === "Write in British English.", "and forgotten again, none does");
	ok("the panel's Forget takes a note from every room, and Put back returns it to all");

	await give("the birthday is on 4 June.");
	const birthday = (await noteThat("4 June")).id;
	const edited = await room.api(`${roomPath}/${birthday}`, { method: "PUT", body: JSON.stringify({ text: "The birthday is on 5 June." }) });
	assert(edited.status === 200, `the note is edited, got ${edited.status}`);
	await line("5 June").getByText("Every room knows it now").waitFor();
	assert(await read() === "Write in British English.\n- The birthday is on 5 June.", `edited here, every room reads the new words and no old ones, got ${JSON.stringify(await read())}`);
	await changeBack(/^Undo/, "5 June");
	await line("4 June").getByText("Every room knows it now").waitFor();
	assert(await read() === "Write in British English.\n- the birthday is on 4 June.", `the edit undone, every room reads the old words again, got ${JSON.stringify(await read())}`);
	ok("a note edited in its room is edited in every room, and an Undo gives them the old words again");

	const plain = room.model.replyFor;
	const correct = async (words: string, text: string) => {
		room.model.replyFor = (call) => {
			const from = [...call.prompt.matchAll(/^\[?(M\d+)\]?.*$/gm)].filter((each) => each[0].includes(words)).at(-1)?.[1];
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: birthday, text, sources: [from ?? "M1"] }] })}\n\`\`\``;
		};
		await say(words);
		room.model.replyFor = plain;
	};
	await correct("Sorry, the birthday is on 14 June, not on 4 June.", "The birthday is on 14 June.");
	const corrected = page.locator(".learned-lines").last().locator(".learned-for-all");
	await corrected.getByText("Your other rooms still know: “the birthday is on 4 June.”").waitFor();
	assert(await read() === "Write in British English.\n- the birthday is on 4 June.", "what the room wrote anew goes nowhere without the press");
	await openRoomPanel(page, "Memory");
	const older = page.locator('.memory-panel [data-all-rooms="the birthday is on 4 June."]');
	await older.getByText("knows by now: The birthday is on 14 June.").waitFor();
	assert(await older.getByRole("button", { name: "Change in all rooms", exact: true }).count() === 1 && await older.locator('[role="button"]').count() === 0, "Memory says so too: the old words, what the room knows by now, and no edit over it");
	if (shots) await page.screenshot({ path: `${shots}/still-know.png` });
	await corrected.getByRole("button", { name: "Change in all rooms", exact: true }).click();
	await corrected.getByText("Every room knows it now").waitFor();
	assert(await read() === "Write in British English.\n- The birthday is on 14 June.", `the new words stand in the old ones' place, got ${JSON.stringify(await read())}`);
	await changeBack(/^Undo/, "14 June");
	await waitUntil(async () => !(await read()).includes("14 June"), "the correction undone in its room goes from the others");
	assert(await read() === "Write in British English.\n- the birthday is on 4 June.", `the correction undone, every room reads the old words again, got ${JSON.stringify(await read())}`);
	ok("a note the room changed after a correction says what the other rooms still know, and one press changes it there");

	await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "The birthday is on 4 June, or so." }) });
	await room.api(`${roomPath}/${birthday}`, { method: "PUT", body: JSON.stringify({ text: "- The birthday is on 6 June." }) });
	assert(await read() === "The birthday is on 4 June, or so.", "a line the person changed in Settings is theirs, and stays as they wrote it");
	ok("a line changed in Settings follows the note no more");

	// The group in Memory, in this room and in another one.
	const group = page.locator('.memory-panel [data-section="all-rooms"]');
	await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "Write in British English." }) });
	await give("the user bakes bread.");
	await openRoomPanel(page, "Memory");
	await group.locator(".note[data-note]").filter({ hasText: "bakes bread" }).waitFor();
	assert(await page.locator(".memory-panel .note[data-note]").filter({ hasText: "bakes bread" }).count() === 1, "a note given to all rooms stands once in its own room's Memory, in that group");
	await page.locator(".memory-every-room").filter({ hasText: "Settings, Instructions" }).waitFor();
	const porto = await room.api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Porto trip", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	const portoId = porto.body.agent?.id;
	assert(porto.status < 300 && typeof portoId === "string", `another room is made, got ${porto.status} ${JSON.stringify(porto.body).slice(0, 200)}`);
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, portoId);
	await page.locator(".topbar .title", { hasText: "Porto trip" }).waitFor();
	await openRoomPanel(page, "Memory");
	const row = group.locator(".note").filter({ hasText: "bakes bread" });
	await row.waitFor();
	const name = (await room.api("/api/persistent-agents")).body.find((each: any) => each.id === room.roomId).displayName;
	assert((await row.locator(".note-from").innerText()) === `From ${name}`, `it says which room it is from, got ${JSON.stringify(await row.innerText())}`);
	if (shots) await page.screenshot({ path: `${shots}/group.png` });
	await row.locator(".note-words").click();
	await group.locator("textarea").fill("The user bakes rye bread.");
	await page.keyboard.press("Enter");
	await group.locator(".note:not(.is-open)").filter({ hasText: "rye bread" }).waitFor();
	assert(await read() === "Write in British English.\n- The user bakes rye bread." && (await noteThat("rye bread")) !== undefined, `edited from another room, the note and what all rooms read say the new words, got ${JSON.stringify(await read())}`);
	const rye = group.locator(".note").filter({ hasText: "rye bread" });
	await rye.hover();
	await rye.getByRole("button", { name: "Forget", exact: true }).click();
	await rye.filter({ hasText: "Forgotten" }).waitFor();
	await waitUntil(async () => await read() === "Write in British English.", "forgotten from another room, no room reads it");
	assert((await noteThat("rye bread")) === undefined, "and its own room forgot it");
	await rye.getByRole("button", { name: "Undo", exact: true }).click();
	await waitUntil(async () => await read() === "Write in British English.\n- The user bakes rye bread.", "Undo there brings it back to all");
	await group.locator(".note:not(.is-gone)").filter({ hasText: "rye bread" }).waitFor();
	// A line whose note is there no more can only be taken out, and put back.
	await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "- The user has a cat.", given: { room: room.roomId, note: "m999", words: "The user has a cat." } }) });
	await page.reload();
	await openRoomPanel(page, "Memory");
	const cat = group.locator(".note").filter({ hasText: "has a cat" });
	await cat.waitFor();
	assert(await cat.locator('[role="button"], a').count() === 0, "it can't be edited, and leads to no note");
	await cat.hover();
	await cat.getByRole("button", { name: "Remove from all rooms", exact: true }).click();
	await waitUntil(async () => await read() === "", "it is taken out");
	const put = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith("/api/settings/instructions"));
	await cat.getByRole("button", { name: "Undo", exact: true }).click();
	assert((await put).postDataJSON().given.gone === true, "with word that its note was gone, or another note of that number would speak for it");
	await waitUntil(async () => await read() === "- The user has a cat.", "and put back");
	await group.locator(".note:not(.is-gone)").filter({ hasText: "has a cat" }).waitFor();
	// The same where the room it came from was deleted for good: Memory shows what every room is told, also after an Undo.
	const bakery = (await room.api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Bakery", userName: "Synthetic User" }) })).body.agent.id;
	await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "- The user has a boat.", given: { room: bakery, note: "m1", words: "The user has a boat." } }) });
	assert((await room.api(`/api/persistent-agents/${bakery}/purge`, { method: "POST", body: JSON.stringify({ confirmation: `DELETE ${bakery} FOREVER` }) })).status < 300, "the room is deleted");
	await page.reload();
	await openRoomPanel(page, "Memory");
	const boat = group.locator(".note").filter({ hasText: "has a boat" });
	await boat.hover();
	await boat.getByRole("button", { name: "Remove from all rooms", exact: true }).click();
	await waitUntil(async () => await read() === "", "it is taken out");
	await boat.getByRole("button", { name: "Undo", exact: true }).click();
	await waitUntil(async () => await read() === "- The user has a boat.", "all rooms are told it again");
	await group.locator(".note:not(.is-gone)").filter({ hasText: "has a boat" }).waitFor();
	await room.api("/api/settings/instructions", { method: "PUT", body: JSON.stringify({ text: "Write in British English." }) });
	ok("Memory in every room shows what was given to all rooms, with the room it is from, and Forget, Undo and an edit there hold everywhere");
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, room.roomId);
	await page.locator(".topbar .title", { hasText: name }).waitFor();

	const look = await room.open(desktop(1440), { capability: "read-only" });
	await say("Remember in every room: FACT the user lives by the lake.");
	await line("lives by the lake").getByRole("button", { name: ALL_ROOMS_LABEL }).waitFor();
	await look.locator(".learned-lines").first().waitFor();
	assert(await look.getByRole("button", { name: ALL_ROOMS_LABEL }).count() === 0, "a page that may only look offers nothing");
	ok("a page that may only look offers nothing");
});
