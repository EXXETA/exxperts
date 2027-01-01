// An exxperts that a terminal runs on another port with the same data: the app finds it before it starts its own, and can
// end it. Two at once would write over each other's notes (bin/lib/sign-in-link.cjs, runningOn).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("the app finds the one a terminal started on another port, and ends it", { skip: process.platform === "win32" && "not tried on Windows here" }, async (t) => {
	const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-one-at-a-time-"))), state = path.join(home, ".exxperts", "app");
	fs.mkdirSync(state, { recursive: true });
	fs.writeFileSync(path.join(state, "auth-token"), "made-up-token\n");
	const outfile = path.join(home, "server.mjs");
	await build({
		entryPoints: [path.join(root, "apps/desktop/src/server.ts")], outfile, bundle: true, platform: "node", format: "esm", logLevel: "error",
		banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
		plugins: [{ name: "no-electron", setup(on) { on.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "none" })); on.onLoad({ filter: /.*/, namespace: "none" }, () => ({ contents: `export const app = { isPackaged: false, getAppPath: () => ${JSON.stringify(path.join(root, "apps/desktop"))} };` })); } }],
	});
	Object.assign(process.env, { EXXPERTS_DESKTOP_SCRATCH_HOME: home, EXXPERTS_DESKTOP_SERVER_ROOT: root });
	delete process.env.EXXPERTS_AUTH_TOKEN;
	const { runningElsewhere, takeOverPort } = await import(pathToFileURL(outfile).href);
	const other = spawn(process.execPath, ["-e", `
		const { proof } = require(${JSON.stringify(path.join(root, "bin/lib/sign-in-link.cjs"))});
		const server = require("node:http").createServer((req, res) => res.end(JSON.stringify({ proof: proof("made-up-token", server.address().port, new URL(req.url, "http://x").searchParams.get("prove")) })));
		server.listen(0, "127.0.0.1", () => console.log(server.address().port));`], { stdio: ["ignore", "pipe", "inherit"] });
	try {
		const port = Number(await new Promise((resolve) => other.stdout.once("data", resolve)));
		const note = (what) => fs.writeFileSync(path.join(state, "running.json"), typeof what === "string" ? what : JSON.stringify(what));
		assert.equal(await runningElsewhere(), null, "nothing noted");
		for (const what of ["{ cut", { port, pid: other.pid, folder: "/another/folder" }, { port: 1, pid: other.pid, folder: state }]) {
			note(what);
			assert.equal(await runningElsewhere(), null, JSON.stringify(what));
		}
		note({ port, pid: other.pid, folder: state });
		assert.equal(await runningElsewhere(), port);
		if (spawnSync("lsof", ["-v"]).error) return t.diagnostic("no lsof here: ending it isn't tried");
		const ended = new Promise((resolve) => other.once("exit", resolve));
		await takeOverPort(port);
		await ended;
		assert.equal(await runningElsewhere(), null, "it has ended");
	} finally {
		other.kill("SIGKILL");
		fs.rmSync(home, { recursive: true, force: true });
	}
});
