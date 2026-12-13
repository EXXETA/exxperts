import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

// Pins the remote mode's list of each paired device's live sockets (remote-mode.ts), in one process, on a fake
// tunnel at ::1: cutting a device's sockets, or every device's when a room is hidden, then cutting them again reaches
// a socket the device opened in between, also when that socket was listed before the old one's close was heard. The
// old socket's close comes a moment after it is cut, so the race is held exactly: the new socket is listed in the
// same step as the cut, before any close can run.

// A state home exported by whoever runs this stays as it was: one holding a settings file of its own stands in for it.
const outside = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-remote-device-sockets-outside-"));
const outsideSettings = path.join(outside, ".exxperts", "app", "remote-mode.json");
const OUTSIDE_WORDS = JSON.stringify({ enabled: false, kept: "the exported profile's own settings" });
fs.mkdirSync(path.dirname(outsideSettings), { recursive: true });
fs.writeFileSync(outsideSettings, OUTSIDE_WORDS);
process.env.EXXPERTS_STATE_HOME = outside;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-remote-device-sockets-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.EXXPERTS_STATE_HOME = home;
process.env.EXXPERTS_REMOTE_TEST_ADDRESS = "::1";
const { createRemoteModeManager } = await import("../src/remote-mode.js");

/** A port nothing listens on now. */
async function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = net.createServer();
		probe.once("error", reject);
		probe.listen(0, "::1", () => {
			const { port } = probe.address() as net.AddressInfo;
			probe.close(() => resolve(port));
		});
	});
}

// The app's server stands in for the real one: the tunnel hands it every request, and it keeps each request's socket
// by the name the request asks for, answering at once so the connection stays open, kept alive.
const serverSockets = new Map<string, net.Socket>();
const appServer = http.createServer((req, res) => {
	serverSockets.set(String(req.url).slice(1), req.socket);
	res.end("ok");
});
// Far past the waits below, so an idle connection is never closed by its keep-alive running out instead of by a cut.
appServer.keepAliveTimeout = 120_000;
const port = await freePort();
const manager = createRemoteModeManager({ port, appServer, log: { info: () => {}, warn: () => {} } });

/** Opens a kept-alive connection over the tunnel and resolves with the server's side of it once its request is in. */
async function connect(name: string): Promise<net.Socket> {
	const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
	await new Promise<void>((resolve, reject) => {
		const req = http.request({ host: "::1", port, path: `/${name}`, agent, headers: { Host: `[::1]:${port}` } }, (res) => {
			res.resume();
			res.on("end", resolve);
		});
		req.on("error", reject);
		req.end();
	});
	const socket = serverSockets.get(name);
	assert.ok(socket, `the server kept ${name}'s socket`);
	return socket;
}

/** Resolves once the socket's close has been heard by every listener added before this call, the manager's included. */
const closed = (socket: net.Socket): Promise<void> => new Promise((resolve) => socket.once("close", () => resolve()));
const within = async (done: Promise<void>, ms: number): Promise<boolean> => Promise.race([done.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);

let failed = false;
async function row(name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		console.log(`ok - ${name}`);
	} catch (error) {
		failed = true;
		console.error(`not ok - ${name}\n${(error as Error).stack ?? error}`);
	}
}

try {
	const enabled = await manager.enable();
	assert.equal(enabled.ok, true, `the fake tunnel serves: ${JSON.stringify(enabled)}`);

	for (const [cut, label] of [[() => manager.closeAllDeviceSockets(), "a room hidden"], [() => manager.closeDeviceSockets("phone"), "the device removed"]] as const) {
		await row(`${label}: the device's socket opened while the old one closes is cut by the next cut`, async () => {
			const old = await connect(`old-${label.replaceAll(" ", "-")}`);
			manager.registerDeviceSocket(old, "phone");
			const next = await connect(`next-${label.replaceAll(" ", "-")}`);
			const oldClosed = closed(old);
			// The cut, and the device's next socket listed in the same step, before the old one's close is heard.
			cut();
			manager.registerDeviceSocket(next, "phone");
			await oldClosed;
			assert.equal(next.destroyed, false, "the next socket is open after the first cut");
			const nextClosed = closed(next);
			cut();
			assert.ok(await within(nextClosed, 2000), "the next cut reaches the socket opened in between");
		});
	}

	await row("control: a socket listed after the old one's close was heard is cut by the next cut", async () => {
		const old = await connect("old-control");
		manager.registerDeviceSocket(old, "phone");
		const oldClosed = closed(old);
		manager.closeAllDeviceSockets();
		await oldClosed;
		const next = await connect("next-control");
		manager.registerDeviceSocket(next, "phone");
		const nextClosed = closed(next);
		manager.closeAllDeviceSockets();
		assert.ok(await within(nextClosed, 2000), "the next cut reaches the socket");
	});

	await row("control: another device's socket stays open when one device is removed", async () => {
		const phone = await connect("phone-only");
		const tablet = await connect("tablet-only");
		manager.registerDeviceSocket(phone, "phone");
		manager.registerDeviceSocket(tablet, "tablet");
		const phoneClosed = closed(phone);
		manager.closeDeviceSockets("phone");
		await phoneClosed;
		assert.equal(tablet.destroyed, false, "the tablet's socket is open");
		const tabletClosed = closed(tablet);
		manager.closeAllDeviceSockets();
		assert.ok(await within(tabletClosed, 2000), "hiding a room cuts the tablet's socket");
	});
} finally {
	await manager.disable();
	appServer.close();
	fs.rmSync(home, { recursive: true, force: true });
}
await row("an exported state home is never written or emptied: its settings file reads as before", async () => {
	assert.equal(fs.existsSync(outsideSettings) ? fs.readFileSync(outsideSettings, "utf8") : "gone", OUTSIDE_WORDS);
});
fs.rmSync(outside, { recursive: true, force: true });
if (failed) process.exit(1);
console.log("remote device sockets smoke passed");
