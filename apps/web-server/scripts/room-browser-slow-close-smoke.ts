// Closing a connection may take a second, as on a Mac whose content filter looks at the traffic. The room's browser closes
// dozens for one page, so its guard holds them in a process of its own:
//
// - a page whose connections close slowly opens, and none of them is closed in the app's process;
// - what may be reached is judged for each connection anew, and the guard dials only an address the app gave it;
// - a guard that is gone takes its browser with it, the next page opens behind a new one, and an app that is gone takes its guard with it;
// - the guard isn't given the app's keys.
//
// Run: node scripts/run-smokes.mjs room-browser-slow-close
import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { waitEvery } from "./smoke-wait.js";

const row = (text: string) => console.log(`✓ ${text}`);
const waitUntil = waitEvery(100);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "slow-close-"));
const log = path.join(folder, "closed.txt"), slow = path.join(folder, "slow-close.cjs");
const CLOSE_TAKES_MS = 400;
fs.writeFileSync(log, "");
// Stands in for the filter: the thread that closes a connection waits, as it does inside the system's own close().
fs.writeFileSync(slow, `const net = require("node:net"), fs = require("node:fs");
const destroy = net.Socket.prototype._destroy;
net.Socket.prototype._destroy = function (...given) {
	if (this._handle && this._handle.constructor.name === "TCP") {
		fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, key: "SMOKE_API_KEY" in process.env }) + "\\n");
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${CLOSE_TAKES_MS});
	}
	return destroy.apply(this, given);
};`);
const closes = (): Array<{ pid: number; key: boolean }> => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const runs = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The site has a process of its own, whose closes are as quick as ever.
const site = spawn(process.execPath, ["-e", `const http = require("node:http");
http.createServer((asked, answer) => {
	answer.writeHead(200, { connection: "close", "content-type": asked.url === "/" ? "text/html" : "image/svg+xml" });
	answer.end(asked.url === "/" ? "<!doctype html><title>Pool</title><p>Open from 9 to 21</p>" + Array.from({ length: 8 }, (_, each) => "<img src='/" + each + ".svg'>").join("") : "<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/>");
}).listen(0, "127.0.0.1", function () { console.log(this.address().port); });`], { stdio: ["ignore", "pipe", "inherit"] });
const origin = `http://127.0.0.1:${await new Promise<string>((resolve) => site.stdout.once("data", (port) => resolve(String(port).trim())))}`;

Object.assign(process.env, { EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", SMOKE_API_KEY: "made up", NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(slow)}` });
createRequire(import.meta.url)(slow);
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { closeRoomBrowsers, roomBrowser } = await import("../src/room-browser/room-browser.js");
const { startGuardProxy } = await import("../src/room-browser/guard-proxy.js");
const { playKeyStore } = await import("../src/room-browser/sign-ins.js");
const { playedKeyStore } = await import("./played-key-store.js");
playKeyStore(playedKeyStore().options);

/** The site asked through a guard, in a connection that this process never has to close first. */
const through = (guard: string, address = `${origin}/1.svg`): Promise<number> => new Promise((resolve) => {
	const { hostname, port } = new URL(guard);
	http.get({ hostname, port, path: address, agent: false }, (answer) => { answer.resume(); resolve(answer.statusCode ?? 0); }).on("error", () => resolve(0));
});

try {
	// ── A page ──
	const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: "Reader", userName: "Robin", preferredUserAddress: "Robin" }).agent;
	const browser = roomBrowser(agentId);
	let still = 0, last = performance.now();
	const watch = setInterval(() => { still = Math.max(still, performance.now() - last); last = performance.now(); }, 5);
	assert.equal(await browser.open(origin), null);
	await waitUntil(async () => closes().length >= 6, "the page's connections are closed", 30_000);
	clearInterval(watch);
	assert.match((await browser.read())!.text, /Open from 9 to 21/);
	assert.deepEqual(closes().filter(({ pid }) => pid === process.pid), [], "the app closes none of them itself");
	assert.ok(!closes().some(({ key }) => key), "the guard isn't given the app's keys");
	row(`a page whose connections take ${CLOSE_TAKES_MS} ms each to close holds up its guard alone (the app stood still for ${Math.round(still)} ms at most)`);

	// ── A guard that is gone ──
	const guardPid = closes()[0]!.pid;
	const { page } = browser as any, chromium = page.context().browser();
	process.kill(guardPid, "SIGKILL");
	await waitUntil(async () => !chromium.isConnected(), "the browser ends with its guard", 15_000);
	const next = roomBrowser(agentId);
	await waitUntil(async () => (await next.open(origin).catch((error: Error) => error.message)) === null, "the next page opens", 30_000);
	assert.match((await next.read())!.text, /Open from 9 to 21/);
	await waitUntil(async () => closes().some(({ pid }) => pid !== guardPid), "behind a guard of its own", 15_000);
	await closeRoomBrowsers();
	const second = closes().find(({ pid }) => pid !== guardPid)!.pid;
	await waitUntil(async () => !runs(second), "a guard ends with its browser", 15_000);
	row("a guard and its browser end together, and the next page opens behind a new one");

	// ── What may be reached ──
	const guard = await startGuardProxy();
	assert.equal(await through(guard.address), 200);
	delete process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE;
	assert.equal(await through(guard.address), 502, "judged anew by the app, for the next connection already");
	process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
	guard.close();
	await guard.ended;
	assert.equal(await through(guard.address), 0, "nothing goes through one that is gone");

	const asked: Array<[string, number]> = [], { port } = new URL(origin);
	const chosen = await startGuardProxy(async (host, to) => {
		asked.push([host, to]);
		if (host !== "intranet.firma.example" || to !== Number(port)) throw new Error("not this one");
		return { address: "127.0.0.1", family: 4 };
	});
	assert.deepEqual([await through(chosen.address, `http://intranet.firma.example:${port}/1.svg`), await through(chosen.address, `http://intranet.firma.example/1.svg`), await through(chosen.address)], [200, 502, 502]);
	assert.deepEqual(asked, [["intranet.firma.example", Number(port)], ["intranet.firma.example", 80], ["127.0.0.1", Number(port)]]);
	chosen.close();
	row("a guard that is given its own judge asks it alone, with the name and the port");

	// Nobody listens at ::1 on this port, and on a network without the newer kind of address nothing leads there at all.
	const two = await startGuardProxy(async () => ({ address: "::1", family: 6, others: [{ address: "127.0.0.1", family: 4 }] }));
	assert.equal(await through(two.address), 200);
	two.close();
	row("a site whose first address leads nowhere on this network opens by its other one, as in any browser");

	const program = fileURLToPath(new URL("../src/room-browser/guard-process.mjs", import.meta.url));
	for (const [what, given] of Object.entries({ "a refusal": { addresses: [] }, "a name": { addresses: [{ address: "localhost", family: 4 }] }, "one name among addresses": { addresses: [{ address: "127.0.0.1", family: 4 }, { address: "localhost", family: 4 }] }, "nothing named": {}, "no answer": null })) {
		const bare = fork(program, [], { execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"] });
		const port = await new Promise<number>((resolve) => bare.on("message", (message: any) => (message.listens ? resolve(message.listens) : given && bare.send({ id: message.id, ...given }))));
		const said = await Promise.race([through(`http://127.0.0.1:${port}`), new Promise<string>((resolve) => setTimeout(resolve, 1_500, "waits"))]);
		assert.equal(said, given ? 502 : "waits", `${what} from the app opens nothing`);
		bare.disconnect();
		await new Promise((resolve) => bare.once("exit", resolve));
	}
	row("only the app says what may be reached, for each connection anew: without its answer the guard dials nothing");

	// ── An app that is gone ──
	const app = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `const { startGuardProxy } = await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../src/room-browser/guard-proxy.ts", import.meta.url))).href)});
console.log((await startGuardProxy()).address); setInterval(() => {}, 1000);`], { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: ["ignore", "pipe", "inherit"] });
	const left = await new Promise<string>((resolve) => app.stdout.on("data", (said) => { const address = /http:\S+/.exec(String(said))?.[0]; if (address) resolve(address); }));
	assert.equal(await through(left), 200);
	app.kill("SIGKILL");
	await waitUntil(async () => (await through(left)) === 0, "the guard ends with its app", 15_000);
	row("an app that ends at once takes its guard with it");
} finally {
	await closeRoomBrowsers();
	site.kill();
	fs.rmSync(folder, { recursive: true, force: true });
}
console.log("room browser slow close smoke passed");
process.exit(0);
