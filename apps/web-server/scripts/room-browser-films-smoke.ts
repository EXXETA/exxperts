// Films on a page of the room's browser, where some sites send only the start of one:
//
// - a film to watch is known from its start, so that the person is offered their own browser; an advert, a preview or a background isn't one;
// - one that stops is told while somebody looks, until it runs again: it waits at the place one jumped to, or its player empties it;
// - none that was paused, closed or never began;
// - one that runs while somebody looks keeps the browser open past the 20 minutes without a hand on it, a paused one doesn't;
// - the room reads with each step whether the film runs or not, also where nobody looks, so that it never says that one plays which doesn't.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { createPersistentAgentFromScaffoldInput } from "../src/persistent-agents.js";
import { createRoomBrowserTool } from "../src/room-browser/browser-tool.js";
import { closeRoomBrowsers, lookAtRoomBrowser, openRoomBrowser, roomBrowser } from "../src/room-browser/room-browser.js";
import { playKeyStore } from "../src/room-browser/sign-ins.js";
import { playedKeyStore } from "./played-key-store.js";
import { waitEvery } from "./smoke-wait.js";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
playKeyStore(playedKeyStore().options);
if (process.platform === "win32") fs.mkdirSync(path.join(os.homedir(), "AppData", "Local"), { recursive: true });
const row = (text: string) => console.log(`✓ ${text}`);
const waitUntil = waitEvery(100, 15_000);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// The 20 minutes without use are over when the smoke says so.
const later = globalThis.setTimeout;
let idle = (): void => {};
globalThis.setTimeout = ((does: () => void, ms?: number, ...rest: unknown[]) => {
	if (ms === 20 * 60_000) idle = does;
	return later(does, ms, ...rest as []);
}) as typeof setTimeout;
const server = http.createServer((_req, res) => void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><title>Film</title>"));
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: "Reader", userName: "Robin", preferredUserAddress: "Robin" }).agent;

try {
	const browser = roomBrowser(agentId);
	const away = lookAtRoomBrowser(agentId, () => {});
	await browser.open(`http://127.0.0.1:${(server.address() as AddressInfo).port}/film`, "person");
	const page = (browser as any).page;
	await page.evaluate(new Function(`return (async () => {
		const canvas = document.createElement("canvas"), film = document.createElement("video");
		canvas.width = 320; canvas.height = 180;
		film.width = 480; film.height = 270; film.muted = true;
		document.body.prepend(film);
		const pen = canvas.getContext("2d"), drawing = setInterval(() => { pen.fillStyle = "hsl(" + (Date.now() / 5 % 360) + " 80% 50%)"; pen.fillRect(0, 0, 320, 180); }, 40);
		const kind = "video/webm;codecs=vp8", recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: kind }), parts = [];
		recorder.ondataavailable = ({ data }) => parts.push(data);
		recorder.start(200);
		await new Promise((done) => setTimeout(done, 1500));
		await new Promise((done) => { recorder.onstop = done; recorder.stop(); });
		clearInterval(drawing);
		window.whole = new Blob(parts, { type: kind });
		// A film of ten minutes whose site sends so many pieces of a second and a half, as sites send theirs.
		window.long = (pieces) => new Promise((done) => {
			const source = new MediaSource();
			film.loop = false;
			film.src = URL.createObjectURL(source);
			source.addEventListener("sourceopen", async () => {
				const buffer = source.addSourceBuffer(kind), piece = await window.whole.arrayBuffer();
				source.duration = 600;
				buffer.mode = "sequence";
				for (let sent = 0; sent < pieces; sent++) {
					buffer.appendBuffer(piece);
					await new Promise((next) => buffer.addEventListener("updateend", next, { once: true }));
				}
				void film.play();
				done();
			}, { once: true });
		});
		window.short = () => { film.loop = true; film.src = URL.createObjectURL(window.whole); void film.play(); };
		window.empty = () => { film.pause(); film.removeAttribute("src"); film.load(); };
	})()`) as () => Promise<void>);
	const film = (does: string) => page.evaluate(new Function(`const film = document.querySelector("video"); return (${does});`) as () => unknown);
	const seen = () => browser.view().film;
	const factsNow = () => (browser as any).facts.get(page).film;
	const runsAgain = () => waitUntil(() => seen() !== "stopped", "and no more once it runs");
	const never = async (what: string, ms: number) => {
		for (const until = Date.now() + ms; Date.now() < until; await pause(100)) assert.notEqual(seen(), "stopped", what);
	};

	await film("long(40)");
	await pause(3_000);
	assert.equal(seen(), null, "a small one, as an advert or a preview, is no film to watch");
	await film("film.width = 1000, film.height = 560, short()");
	await pause(3_000);
	assert.equal(seen(), null, "nor is a background that goes round");
	await film("long(40)");
	await waitUntil(() => seen() === "plays", "a film to watch is known from its start");
	idle();
	await pause(500);
	assert.ok(openRoomBrowser(agentId) === browser, "a film that somebody watches runs on after 20 minutes without a hand");

	const jumped = Date.now();
	await film("film.currentTime = 400");
	await waitUntil(() => seen() === "stopped", "a film that has nothing at the place one jumps to is told", 25_000);
	assert.ok(Date.now() - jumped < 8_500, `before a site's own player gives up: ${Date.now() - jumped} ms`);
	await film("film.currentTime = 1");
	await runsAgain();
	assert.equal(seen(), "plays", "it stays known while the page is there");
	// The player gives up while the film is still waited for: paused, emptied, back at the start, without an error.
	await film("film.currentTime = 400");
	await waitUntil(() => (factsNow()?.still ?? 0) >= 2, "it is waited for");
	assert.notEqual(seen(), "stopped");
	await film("empty()");
	await waitUntil(() => seen() === "stopped", "one its player gives up is told too", 10_000);

	// From running to empty at once, as one site leaves its films after a while.
	await film("long(40)");
	await runsAgain();
	await waitUntil(() => factsNow()?.ran === true, "it runs");
	// Between two looks, so that one of them meets the gap.
	await pause(600);
	await film("empty(), setTimeout(() => void long(40), 900)");
	await never("after an advert the next film begins at once", 5_000);
	await film("empty()");
	await waitUntil(() => seen() === "stopped", "a film that goes empty while nobody touches the page is told", 8_000);
	await film("long(40)");
	await runsAgain();
	await waitUntil(() => factsNow()?.ran === true, "it runs");
	await browser.personInput({ type: "down", x: 1_150, y: 700 });
	await browser.personInput({ type: "up", x: 1_150, y: 700 });
	await film("empty()");
	await never("one the person closed didn't stop by itself", 6_000);
	browser.giveBack();
	// Small again, as a preview.
	await film("film.width = 480, film.height = 270, long(40)");
	await waitUntil(() => factsNow()?.ran === true, "it runs");
	for (let turn = 0; turn < 5; turn++) {
		await browser.personInput({ type: "move", x: 1_100 + turn * 5, y: 600 });
		await pause(100);
	}
	await film("empty()");
	await never("a preview the pointer left didn't either", 6_000);
	await film("long(40)");
	await waitUntil(() => factsNow()?.ran === true, "it runs");
	await film("film.pause()");
	await never("one the person paused", 7_000);
	await film("film.src = URL.createObjectURL(new MediaSource()), void film.play().catch(() => {}), setTimeout(() => film.pause(), 2_000)");
	await never("one that never began", 12_500);
	away();

	const tool = createRoomBrowserTool({ roomId: agentId, conversationId: "films", questions: null, free: () => true });
	const reads = async () => ((await tool.execute("look", { action: "look" }, undefined, undefined, { sessionManager: { getBranch: () => [] } } as never)).content as Array<{ text?: string }>).map(({ text }) => text ?? "").join("\n");
	const RUNS = /There is a film on this page\. It runs now, is heard only at the computer.* give them its link .*http:\/\/127\.0\.0\.1:\d+\/film$/s, STANDS = /There is a film on this page\. It isn't playing now: don't say that it plays\..*\/film$/s;
	browser.giveBack();
	await film("film.width = 1000, film.height = 560, long(40)");
	assert.match(await reads(), RUNS, "one that is about to begin is waited for");
	await film("film.pause()");
	assert.match(await reads(), STANDS, "paused");
	await film("void film.play(), film.currentTime = 400");
	assert.match(await reads(), STANDS, "waiting at a place that never comes");
	await film("empty()");
	assert.match(await reads(), STANDS, "given up by its player");
	await page.evaluate("history.pushState(null, '', '/other')");
	await film("short()");
	await pause(500);
	assert.doesNotMatch(await reads(), /There is a film/, "a background that goes round is none");
	await film("film.width = 480, film.height = 270, long(40)");
	assert.doesNotMatch(await reads(), /There is a film/, "nor is a small one");
	row("a film to watch is known from its start, and one that stops is told until it runs again, also when its player empties it; none that was paused, closed or never began");
	row("the room reads whether the film on its page runs or not, with its link, also where nobody looks");
	const awayAgain = lookAtRoomBrowser(agentId, () => {});
	await page.evaluate("history.pushState(null, '', '/film')");
	await film("film.width = 1000, film.height = 560, long(40)");
	await waitUntil(() => factsNow()?.ran === true && factsNow().toWatch && seen() === "plays", "it runs");
	await film("film.pause()");
	await waitUntil(() => factsNow() === null, "it is paused");
	idle();
	await waitUntil(() => !openRoomBrowser(agentId), "one that was paused closes with the browser");
	awayAgain();
	row("a film that is watched keeps the browser open past 20 minutes without a hand on it, a paused one doesn't");
} finally {
	await closeRoomBrowsers();
	server.closeAllConnections();
	server.close();
}
console.log("room browser films smoke passed");
