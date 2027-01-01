// Who hears a page of the room's browser: it has no window, and plays on the computer all the same.
//
// - nobody looks: silent, whatever the page plays with, a player outside the document and one it unmutes again too;
// - somebody looks, at this computer, with the sound on: heard; on a phone, or with it off: silent;
// - only the page in front; a page that comes next is heard as well;
// - what the page or the person muted there stays muted.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { createPersistentAgentFromScaffoldInput } from "../src/persistent-agents.js";
import { closeRoomBrowsers, hearRoomBrowser, lookAtRoomBrowser, roomBrowser } from "../src/room-browser/room-browser.js";
import { playKeyStore } from "../src/room-browser/sign-ins.js";
import { playedKeyStore } from "./played-key-store.js";
import { waitEvery } from "./smoke-wait.js";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
playKeyStore(playedKeyStore().options);
if (process.platform === "win32") fs.mkdirSync(path.join(os.homedir(), "AppData", "Local"), { recursive: true });
const row = (text: string) => console.log(`✓ ${text}`);
const waitUntil = waitEvery(50, 10_000);

/** Twenty seconds of a plain tone. */
const tone = (() => {
	const rate = 8_000, sound = Buffer.alloc(rate * 20 * 2);
	for (let at = 0; at < rate * 20; at++) sound.writeInt16LE(Math.round(12_000 * Math.sin((at * 2 * Math.PI * 440) / rate)), at * 2);
	const head = Buffer.alloc(44);
	head.write("RIFF", 0);
	head.writeUInt32LE(36 + sound.length, 4);
	head.write("WAVEfmt ", 8);
	head.writeUInt32LE(16, 16);
	for (const [value, at] of [[1, 20], [1, 22], [2, 32], [16, 34]] as const) head.writeUInt16LE(value, at);
	head.writeUInt32LE(rate, 24);
	head.writeUInt32LE(rate * 2, 28);
	head.write("data", 36);
	head.writeUInt32LE(sound.length, 40);
	return Buffer.concat([head, sound]);
})();
const PAGE = `<!doctype html><title>Sounds</title><audio id="here" src="/tone.wav"></audio><audio id="quiet" src="/tone.wav" muted></audio>
<script>
window.gates = [];
const { createGain } = BaseAudioContext.prototype;
BaseAudioContext.prototype.createGain = function () { const made = createGain.call(this); gates.push(made); return made; };
window.start = async () => {
	window.loose = new Audio("/tone.wav");
	const context = window.context = new AudioContext(), tone = window.tone = context.createOscillator();
	if (tone.connect(context.destination) !== context.destination) throw new Error("connect answers what it was given");
	tone.start();
	await Promise.all([document.getElementById("here"), document.getElementById("quiet"), loose].map((each) => each.play()));
};
</script>`;
const server = http.createServer((req, res) => {
	if (req.url === "/tone.wav") return void res.writeHead(200, { "content-type": "audio/wav", "content-length": tone.length }).end(tone);
	res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: "Reader", userName: "Robin", preferredUserAddress: "Robin" }).agent;

try {
	const browser = roomBrowser(agentId);
	const pageNow = () => (browser as any).page as import("playwright").Page;
	/** Each player that can be heard now. The page itself is told what it wished for, so a world of our own is asked, where nothing is changed. */
	const heard = async (page = pageNow()) => {
		const session = await page.context().newCDPSession(page);
		try {
			const { frameTree } = await session.send("Page.getFrameTree");
			const { executionContextId } = await session.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id });
			const on: string[] = [];
			for (const name of ["here", "quiet", "loose"]) {
				const { result } = await session.send("Runtime.evaluate", { expression: `window.${name}` });
				const { node } = await session.send("DOM.describeNode", { objectId: result.objectId! });
				const { object } = await session.send("DOM.resolveNode", { backendNodeId: node.backendNodeId, executionContextId });
				const muted = await session.send("Runtime.callFunctionOn", { objectId: object.objectId!, functionDeclaration: "function () { return this.muted; }" });
				if (muted.result.value === false) on.push(name);
			}
			if (await page.evaluate("gates.some((gate) => gate.gain.value > 0)")) on.push("made");
			return on.join(" ");
		} finally {
			await session.detach();
		}
	};
	const begin = (page = pageNow()) => page.evaluate("start()");
	const ALL = "here loose made";

	await browser.open(`${address}/`, "room");
	await begin();
	assert.equal(await heard(), "");
	// Each time a page unmuted its player there was a moment of sound, before the app had muted it again.
	assert.deepEqual(await pageNow().evaluate(`(async () => {
		const told = [], wait = () => new Promise((resolve) => setTimeout(resolve, 100));
		here.addEventListener("volumechange", ({ isTrusted }) => told.push([here.muted, isTrusted ? "changed" : "as it was"].join(", ")));
		for (const muted of [false, true, false]) { here.muted = muted; await wait(); }
		return [here.paused, ...told];
	})()`), [false, "true, as it was", "false, as it was"], "a page that unmutes its player is told so, and nothing has changed");
	assert.equal(await heard(), "");
	row("a page nobody looks at is silent, a player outside its document and a tone it makes itself too, also as it unmutes them");

	const phone = lookAtRoomBrowser(agentId, () => {});
	hearRoomBrowser(agentId, true);
	await waitUntil(() => browser.view().sounds, "it is known that something plays");
	assert.equal(await heard(), "", "looked at from a phone, the computer stays silent");
	const away = lookAtRoomBrowser(agentId, () => {}, true);
	assert.equal(await heard(), "", "and at the computer until the page there says that it wants sound");
	hearRoomBrowser(agentId, true);
	await waitUntil(async () => await heard() === ALL, "it is heard");
	row("somebody at the computer hears it, a phone doesn't make it play there, and what the page muted stays muted");

	await pageNow().evaluate("here.muted = true");
	hearRoomBrowser(agentId, false);
	await waitUntil(async () => await heard() === "", "turned off, it is silent");
	assert.equal(browser.view().sounds, true, "and could be heard");
	hearRoomBrowser(agentId, true);
	await waitUntil(async () => await heard() === "loose made", "turned on again, all but what was muted in the page");
	await pageNow().evaluate("here.muted = false");
	assert.equal(await heard(), ALL);
	row("the sound goes off and on, and what is muted in the page itself stays so");

	const first = pageNow();
	await browser.newTab();
	await waitUntil(async () => await heard(first) === "", "a page behind is silent");
	await browser.open(`${address}/next`, "person");
	await begin();
	await waitUntil(async () => await heard() === ALL, "a page that came later is heard");
	assert.equal(await heard(first), "");
	row("only the page in front is heard, also one that came later");

	await pageNow().evaluate("tone.disconnect(context.destination)");
	away();
	await waitUntil(async () => await heard() === "", "looked away from, it is silent");
	phone();
	row("it falls silent as the person looks away");
} finally {
	await closeRoomBrowsers();
	server.closeAllConnections();
	server.close();
}
console.log("room browser sound smoke passed");
