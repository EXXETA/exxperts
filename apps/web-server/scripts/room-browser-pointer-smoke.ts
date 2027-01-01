// The room's pointer on its page, which a person follows:
//
// - it stands on the control once the page has come to rest there, also where the page glides to it;
// - the frame around the control goes with the press, and the pointer soon after;
// - while a step waits, both move with a page that scrolls by itself, and go with the control;
// - on a control under something else there is none.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { createPersistentAgentFromScaffoldInput } from "../src/persistent-agents.js";
import { closeRoomBrowsers, lookAtRoomBrowser, roomBrowser, type RoomPointer } from "../src/room-browser/room-browser.js";
import { playKeyStore } from "../src/room-browser/sign-ins.js";
import { playedKeyStore } from "./played-key-store.js";
import { waitEvery } from "./smoke-wait.js";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
playKeyStore(playedKeyStore().options);
if (process.platform === "win32") fs.mkdirSync(path.join(os.homedir(), "AppData", "Local"), { recursive: true });
const row = (text: string) => console.log(`✓ ${text}`);
const waitUntil = waitEvery(25, 10_000);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const PAGE = `<!doctype html><title>Film</title><style>html{scroll-behavior:smooth}body{margin:0;height:4000px}button{position:absolute;left:200px;width:120px;height:40px}</style>
<button style="top:100px" onclick="document.title='skipped'">Skip</button><button style="top:2600px" onclick="document.title='below'">Below</button>
<button id="under" style="top:300px;left:500px">Under</button><div id="over" hidden style="position:fixed;inset:0;background:#fff">A window</div>`;
const server = http.createServer((_req, res) => void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE));
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: "Reader", userName: "Robin", preferredUserAddress: "Robin" }).agent;

try {
	const browser = roomBrowser(agentId);
	const shown: Array<RoomPointer | null> = [];
	const away = lookAtRoomBrowser(agentId, () => shown.push(browser.view().pointer));
	await browser.open(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, "room");
	const page = (browser as any).page as import("playwright").Page;
	const refs = (await browser.read())!.text, ref = (name: string) => new RegExp(`button "${name}" \\[ref=(\\w+)\\]`).exec(refs)![1]!;
	const at = () => browser.view().pointer;
	const press = (name: string) => browser.inTurn(async () => browser.press(ref(name), await browser.controlAt(ref(name)), async () => true));
	const isAt = async (name: string, pointer: RoomPointer | null) => {
		const box = (await page.getByRole("button", { name }).boundingBox())!;
		assert.ok(pointer?.box && Math.abs(pointer.y - (box.y + box.height / 2)) < 2 && Math.abs(pointer.box.y - box.y) < 2, `the pointer is at ${JSON.stringify(pointer)}, “${name}” at ${JSON.stringify(box)}`);
	};

	await press("Skip");
	assert.equal(await page.title(), "skipped");
	assert.ok(shown.some((pointer) => pointer?.box), "a frame stood around it before the press");
	assert.ok(shown.every((pointer, nth) => !pointer?.box || shown.slice(0, nth).every((before) => (before?.presses ?? 0) === 0)), "and none after it");
	await waitUntil(() => at() === null, "the pointer goes soon after the press");
	row("the frame goes with the press, and the pointer soon after");

	shown.length = 0;
	await press("Below");
	assert.equal(await page.title(), "below");
	await isAt("Below", shown.find((pointer) => pointer?.box) ?? null);
	await waitUntil(() => at() === null, "it goes");
	row("where the page glides to a control, the pointer stands on it only once it is there");

	// A step that waits, as one does while a question stands in the chat.
	let end = () => {};
	await page.evaluate("scrollTo({ top: 0, behavior: 'instant' })");
	const waits = browser.inTurn(async () => {
		await browser.controlAt(ref("Skip"));
		await new Promise<void>((resolve) => { end = resolve; });
	});
	await waitUntil(() => at()?.box != null, "it points at what the step is about");
	await pause(1_500);
	await isAt("Skip", at());
	await page.evaluate("scrollTo({ top: 40, behavior: 'instant' })");
	const before = at();
	await waitUntil(() => at() !== before, "the page moved");
	await isAt("Skip", at());
	await page.evaluate("document.getElementById('over').hidden = false");
	await waitUntil(() => at() === null, "under a window it points at nothing");
	end();
	await waits;
	row("while a step waits it moves with the page, and goes once something lies over the control");

	shown.length = 0;
	await browser.inTurn(async () => {
		await browser.controlAt(ref("Under"));
		await pause(1_200);
	});
	assert.ok(shown.every((pointer) => pointer === null), "none on a control under something else");
	row("a control under something else gets no pointer");
	away();
} finally {
	await closeRoomBrowsers();
	server.closeAllConnections();
	server.close();
}
console.log("room browser pointer smoke passed");
