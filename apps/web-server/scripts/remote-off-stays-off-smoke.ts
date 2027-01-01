// Phone access that was switched off stays off, whatever was still under way: the certificate can take minutes to come, and
// what waited for it opened the port again. The same for quitting, for off and on again, and for two presses at once. The
// certificate here comes when the smoke says so.
//
// Run: node scripts/run-smokes.mjs remote-off-stays-off
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-remote-off-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_REMOTE_TEST_ADDRESS: "127.0.0.1" });
const { createRemoteModeManager } = await import("../src/remote-mode.js");
const { productAppStatePath } = await import("../../../pi-package/product-state-paths.js");
const { freePort } = await import("./smoke-server-process.js");

const row = (text: string) => console.log(`✓ ${text}`);
const stateFile = productAppStatePath("remote-mode.json");
const saysOn = () => { fs.mkdirSync(path.dirname(stateFile), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify({ enabled: true, enabledAt: "2026-01-01T00:00:00.000Z", keepAwake: false })); };
const appServer = http.createServer((_req, res) => res.end("the app"));
const pause = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

/** Phone access on a port of its own, whose certificates come one by one. */
async function phone() {
	const port = await freePort(), waiting: Array<() => void> = [];
	const mode = createRemoteModeManager({ port, appServer, log: { info() {}, warn() {} }, acquireTls: () => new Promise((resolve) => waiting.push(() => resolve({ ok: false, reason: "none here" }))) });
	const open = () => new Promise<boolean>((resolve) => {
		const socket = net.connect({ port, host: "127.0.0.1" }, () => { socket.destroy(); resolve(true); });
		socket.on("error", () => resolve(false));
	});
	const comes = async () => { for (const each of waiting.splice(0)) each(); await pause(); };
	return { mode, open, comes, waiting };
}

try {
	for (const [how, begin] of [
		["as the app starts", (mode: any) => { saysOn(); return mode.applyBootState(); }],
		["as the tunnel comes back", async (mode: any) => { saysOn(); process.env.EXXPERTS_REMOTE_TEST_ADDRESS = ""; await mode.applyBootState(); process.env.EXXPERTS_REMOTE_TEST_ADDRESS = "127.0.0.1"; mode.simulateRecheck(); }],
		["as it is switched on", (mode: any) => mode.enable()],
	] as const) for (const end of ["disable", "stop"] as const) {
		const { mode, open, comes, waiting } = await phone();
		const begun = begin(mode);
		await pause();
		assert.equal(waiting.length, 1, `${how}: it waits for the certificate`);
		await mode[end]();
		await comes();
		await begun;
		assert.equal(await open(), false, `${how}, then ${end}: the port stays closed`);
		assert.equal(mode.status().enabled, false);
		if (end === "disable") assert.deepEqual([mode.status().degradedReason, fs.existsSync(stateFile)], [null, false], "and the wish stays off");
		// Nor does the watcher bring it back.
		if (end === "disable") mode.simulateRecheck();
		await comes();
		assert.equal(await open(), false);
		fs.rmSync(stateFile, { force: true });
	}
	row("switched off or quit while the certificate comes, phone access stays off");

	{
		const { mode, open, waiting } = await phone();
		const first = mode.enable();
		await pause();
		await mode.disable();
		const second = mode.enable();
		await pause();
		// The first one's certificate comes last.
		const [early, late] = waiting.splice(0);
		late!();
		assert.equal((await second).ok, true);
		early!();
		const was = await first;
		assert.equal(was.ok === false && was.code, "switched_off");
		assert.deepEqual([await open(), mode.status().enabled, fs.existsSync(stateFile)], [true, true, true]);
		await mode.disable();
		assert.equal(await open(), false);
		row("off and on again at once ends on, and off after that is off");
	}

	{
		const { mode, open, comes, waiting } = await phone();
		saysOn();
		const boot = mode.applyBootState();
		await pause();
		for (let each = 0; each < 3; each += 1) mode.simulateRecheck();
		assert.equal(waiting.length, 1, "the watcher asks for no second certificate beside the first");
		assert.equal(await open(), false, "and opens nothing without it");
		const twice = [mode.enable(), mode.enable()];
		await comes();
		assert.deepEqual((await Promise.all(twice)).map(({ ok }) => ok), [true, true]);
		await boot;
		assert.equal(await open(), true);
		// The very moment of opening: off right after the port was asked for.
		const again = mode.enable();
		waiting.splice(0).forEach((each) => each());
		await Promise.resolve();
		await mode.disable();
		await again;
		await pause();
		assert.equal(await open(), false);
		row("two presses, a start and the watcher at once open it once");
	}

	// Off at every moment from the certificate to the open port.
	for (let steps = 0; steps < 40; steps += 1) {
		const { mode, open, waiting } = await phone();
		const begun = mode.enable();
		await Promise.resolve();
		waiting.splice(0).forEach((each) => each());
		for (let step = 0; step < steps; step += 1) await (step < 20 ? Promise.resolve() : new Promise((resolve) => setImmediate(resolve)));
		await mode.disable();
		await begun;
		assert.deepEqual([await open(), mode.status().enabled, fs.existsSync(stateFile)], [false, false, false], `off ${steps} steps after the certificate`);
	}
	row("and so at every moment until the port is open");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
console.log("remote-off-stays-off smoke: OK");
process.exit(0);
