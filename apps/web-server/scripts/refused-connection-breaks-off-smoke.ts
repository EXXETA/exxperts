// A live connection that the server refuses, and that breaks off before the answer
// is written, leaves the server up: it once ended with every answer under way.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-breaks-off-")), port = await freePort();
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV }) as NodeJS.ProcessEnv });
let said = "";
for (const out of [server.stdout, server.stderr]) out.on("data", (words) => { said = (said + words).slice(-4000); });
try {
	await waitForServer(server, `http://127.0.0.1:${port}`, { tries: 200 });
	for (let sent = 0; sent < 400 && server.exitCode === null; sent += 1) {
		const socket = net.connect(port, "127.0.0.1");
		await new Promise<void>((resolve) => { socket.once("connect", resolve).once("close", () => resolve()).on("error", () => {}); });
		socket.write(`GET /ws/nothing HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString("base64")}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
		if (sent % 3) await new Promise((resolve) => setTimeout(resolve, sent % 3));
		socket.resetAndDestroy();
	}
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.equal(server.exitCode, null, `the server ended:\n${said}`);
	assert.equal((await authedFetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
} finally {
	await stopSmokeServer(server);
	fs.rmSync(home, { recursive: true, force: true });
}
console.log("refused-connection-breaks-off smoke passed");
