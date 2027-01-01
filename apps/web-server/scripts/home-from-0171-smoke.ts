// Somebody updates from 0.17.1: everything they had is there, and their old chat goes on.
//
// fixtures/home-from-0.17.1.json.gz is a whole data folder that 0.17.1's own server filled (made-up words, a scripted
// AI): three rooms, one of them archived; two chats; notes, one pinned and one forgotten; instructions of a room and for
// all rooms; a folder with commands on; a file; a skill; a connector; two routines; three sign-ins; an own order of the
// rooms. This version's server starts on it. rooms-from-before-smoke.ts looks closer at what becomes of the notes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright";
import { roleNamesNow } from "../src/your-name.js";
import { baseUrl, requestJson, requests, RoomSocket, startRoomStateServer, stopRoomStateServer, tempHome, waitUntil } from "./room-state-setup.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch } from "./smoke-server-process.js";

const files = JSON.parse(gunzipSync(fs.readFileSync(new URL("./fixtures/home-from-0.17.1.json.gz", import.meta.url))).toString("utf-8")) as Record<string, string>;
const folder = path.join(fs.realpathSync(tempHome), "Boat papers"), folderHash = createHash("sha256").update(folder).digest("hex");
const get = async (at: string) => { const got = await requestJson(at); assert.equal(got.status, 200, `${at}: ${JSON.stringify(got.body).slice(0, 300)}`); return got.body; };
const BOAT = "/api/persistent-agents/boat-house", NEWS = "/api/persistent-agents/harbour-news";

let error: unknown;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
	await startRoomStateServer({}, (aiUrl) => {
		for (const [name, text] of Object.entries(files)) {
			const at = path.join(tempHome, name), words: Record<string, string> = { ai: aiUrl, folder: JSON.stringify(folder).slice(1, -1), "folder-id": folderHash.slice(0, 16), "folder-hash": folderHash };
			fs.mkdirSync(path.dirname(at), { recursive: true });
			fs.writeFileSync(at, text.replace(/\{\{([a-z-]+)\}\}/g, (_, word) => words[word]), { mode: 0o600 });
		}
	});

	const rooms = await get("/api/persistent-agents") as Array<{ id: string }>;
	assert.deepEqual(rooms.map(({ id }) => id).sort(), ["boat-house", "harbour-news"], "both rooms are there, and the one put away stays away");
	assert.ok(fs.existsSync(path.join(tempHome, ".exxperts", "app", "personalized-agents", "old-papers", "agent.json")), "what was put away is still kept");
	assert.deepEqual((await get("/api/settings/room-order")).order.customOrder, ["harbour-news", "boat-house"], "in the person's own order");
	console.log("  ok the rooms");

	const notes = (await get(`${BOAT}/memory/entries`)).topics.flatMap((topic: any) => topic.entries.map((note: any) => [note.text, note.pinned]));
	assert.deepEqual(notes, [["Norvane was bought for 890 francs.", true], ["The mooring fee is due on 14 May.", false]], "each note, the pinned one pinned, and not the one that was forgotten");
	assert.equal((await get(`${NEWS}/memory-switch`)).on, false, "a room with Memory off keeps it off");
	console.log("  ok the notes");

	const tasks = (await get(`${BOAT}/schedules`)).jobs.map((task: any) => [task.name, task.enabled, task.type, task.schedule, task.prompt]);
	assert.deepEqual(tasks, [["Weekly tides", true, "cron", "0 0 8 * * 1", "List this week's tides."], ["Pay the mooring", true, "once", "2031-05-14T08:00:00.000Z", "Remind me to pay the mooring fee."]], "both routines, at their times");
	console.log("  ok the routines");

	const instructions = await get(`${BOAT}/instructions`);
	assert.deepEqual([instructions.instructions.text, instructions.global.instructions.text, instructions.global.enabled], ["Call the boat Norvane.", "Write dates as 14 May 2026.", true], "the room's instructions and those for all rooms");
	assert.deepEqual((await get(`${BOAT}/skill-settings`)).skills.map((skill: any) => [skill.name, skill.status]), [["plain-words", "ok"]], "its skill");
	assert.deepEqual((await get(`${BOAT}/mcp-connectors`)).granted, [{ name: "tide-tables", configured: true }], "its connector");
	assert.deepEqual((await get(`${BOAT}/files`)).files.map((file: any) => file.name), ["tide-notes.md"], "its file");
	const { policy } = await get(`${BOAT}/workspace-default`);
	assert.deepEqual([policy.roots.map((root: any) => root.path), policy.bashEnabled, fs.readFileSync(path.join(folder, "berths.md"), "utf-8")], [[folder], true, "# Berths\n\nBerth 14 is free from May.\n"], "its folder with commands on, and what lies in the folder as it was");
	assert.equal((await get(`${BOAT}/bash-settings`)).settings.autoApprove, false, "a command still asks first");
	console.log("  ok the settings of a room");

	const signedIn = (await get("/api/auth/status")).providers.filter((provider: any) => provider.configured).map((provider: any) => provider.id);
	assert.deepEqual(signedIn.sort(), ["anthropic", "openai-codex", "openai-compatible"], "every sign-in");
	console.log("  ok the sign-ins");

	if (fs.existsSync(chromium.executablePath())) {
		browser = await chromium.launch();
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Boat House" }).getByRole("link").click();
		for (const words of ["Which berth is free from May?", "The engine is a Yanmar with 1,240 hours."]) await page.getByText(words).first().waitFor({ timeout: 15_000 });
		console.log("  ok the old chat on the page");
	} else console.log("home-from-0171-smoke skipped its page (Chromium not installed)");

	const conversationId = (await get(`${BOAT}/status`)).activeThread.threadId;
	const chat = await RoomSocket.connect("boat-house", conversationId);
	const [asked] = await chat.prompt("Which one was it again?");
	const heard = asked!.messages.map((message) => message.text).join("\n");
	for (const words of ["Which berth is free from May?", "The engine is a Yanmar with 1,240 hours.", "Which one was it again?"]) assert.ok(heard.includes(words), `the chat goes on where it was: "${words}"`);
	for (const words of ["Norvane was bought for 890 francs.", "Call the boat Norvane.", "Write dates as 14 May 2026."]) assert.ok(`${asked!.system}\n${heard}`.includes(words), `the room still knows: "${words}"`);
	assert.ok(!`${asked!.system}\n${heard}`.includes("spare key"), "and nothing that was forgotten");
	console.log("  ok the old chat goes on");

	// The start text of that chat and the room's own file were written with the name of 0.17.1's room.
	assert.ok(asked!.system.includes("You work with **Synthetic User** over time."), "until a name stands in Settings, the room's own holds");
	assert.equal((await requestJson("/api/your-name", { method: "PUT", body: JSON.stringify({ name: "Nuria Vidal" }) })).status, 200);
	const file = path.join(tempHome, ".exxperts", "app", "personalized-agents", "boat-house", "L1a.md"), written = fs.readFileSync(file, "utf-8");
	const [named] = await chat.prompt("hi");
	for (const words of ["You work with **Nuria Vidal** over time.", "refer to the user as **Nuria** unless", "Your job is to help Nuria think clearly"]) assert.ok(named!.system.includes(words), `the very first answer after that starts from "${words}"`);
	assert.ok(!named!.system.includes("Synthetic User"), "and the app itself says the old name nowhere");
	// These words were chosen in tries with real AIs, where "call me ..." had to hold as well.
	assert.ok(named!.messages.at(-1)!.text.includes("The person you work with is **Nuria Vidal**; call them **Nuria**. If they ask here to be called something else, do that at once, from that same answer on. Else greet them and sign for them as Nuria: until now they were **Synthetic User** here, and that name may still stand in this chat, in your notes and in what they wrote. It is the same person, so don't remark on it."), `and who they were here before is said beside their message, got ${named!.messages.at(-1)!.text.slice(0, 900)}`);
	const from = requests.length;
	await (await authedFetch(`${baseUrl}${BOAT}/side`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId, question: "Who am I?" }) })).text();
	const news = await RoomSocket.connect("harbour-news", (await get(`${NEWS}/status`)).activeThread.threadId);
	news.send({ type: "consult", consultId: "who", targetRoomId: "boat-house", question: "Who works with you?", card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] } });
	await news.waitFor((frame) => frame.type === "consult_joined", "the room answers another one");
	await news.close();
	const beside = requests.slice(from).map(({ system, messages }) => [system, ...messages.map(({ text }) => text)].join("\n")).filter((text) => /You are \*\*Boat House\*\*/.test(text));
	assert.equal(beside.length, 2, "a question beside the chat, and one from another room");
	for (const text of beside) assert.ok(text.includes("You work with **Nuria Vidal** over time.") && !text.includes("You work with **Synthetic User**"), "are answered by a room that knows the name too");
	const beforeRun = requests.length, tides = (await get(`${BOAT}/schedules`)).jobs.find((task: any) => task.name === "Weekly tides");
	await chat.close();
	assert.ok((await requestJson(`${BOAT}/schedules/${tides.id}/run`, { method: "POST", body: "{}" })).status < 300, "the routine runs now");
	const run = () => requests.slice(beforeRun).find((request) => request.messages.some(({ text }) => text.includes("List this week's tides.")));
	await waitUntil(() => run() !== undefined, "the routine asks the AI");
	assert.ok(run()!.system.includes("You work with **Nuria Vidal** over time."), "and so is a scheduled task's run");
	// What somebody wrote into the role stays, also with that name in it.
	fs.writeFileSync(file, written.replace("## Limits", "Synthetic User is on the boat's papers.\n\n## Limits"));
	assert.ok(roleNamesNow(fs.readFileSync(file, "utf-8"), "boat-house").includes("Synthetic User is on the boat's papers."), "a line of the person's own keeps its words");
	fs.writeFileSync(file, written);
	console.log("  ok a name entered in Settings holds from the next answer, wherever the room is asked");
} catch (caught) {
	error = caught;
	console.error(caught);
	process.exitCode = 1;
} finally {
	try { await browser?.close(); } catch {}
	await stopRoomStateServer(error);
}
