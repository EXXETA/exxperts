// A connector that downloads itself on first use, with the computer's own npm:
//
//  installs   the lookup installs the package into the connector's npm cache
//             and answers with the package's own file, which node can run. On
//             Windows npm is npm.cmd, and .bin holds shell scripts instead of
//             links (scripts/patch-mcp-adapter.mjs, patch 30).
//  again      the next lookup finds it there, without npm.
//  cache      npm's own answer for the cache folder is read, not only a setting.
//
// Offline: the package is a folder of the smoke's own, given to npm by its path.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "connector-first-download-")));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(home, "agent");
process.env.PI_CODING_AGENT_DIR = path.join(home, "agent");

let failures = 0;
function check(row: string, ok: boolean, what: string): void {
	console.log(`${ok ? "ok  " : "FAIL"} ${row}: ${what}`);
	if (!ok) failures += 1;
}

try {
	const cache = path.join(home, "npm cache");
	const source = path.join(home, "row-connector");
	fs.mkdirSync(source);
	fs.writeFileSync(path.join(source, "package.json"), JSON.stringify({ name: "row-connector", version: "1.0.0", bin: { "row-connector": "start.js" } }));
	fs.writeFileSync(path.join(source, "start.js"), '#!/usr/bin/env node\nconsole.log("row", ...process.argv.slice(2));\n'); // portability-ok: npm reads this line to make its Windows script
	// The cache folder comes from npm's own settings file, as on a computer where nothing sets the variable.
	fs.writeFileSync(path.join(home, ".npmrc"), `cache=${cache.replaceAll("\\", "/")}\ninstall-links=true\noffline=true\naudit=false\nfund=false\nupdate-notifier=false\n`);

	const env: Record<string, string> = {};
	for (const [name, value] of Object.entries(process.env)) if (value !== undefined && !/^npm_/i.test(name)) env[name] = value;

	const { resolveNpxBinary } = await import("pi-mcp-adapter/npx-resolver.ts" as string);
	const args = ["-y", `row-connector@file:${source.replaceAll("\\", "/")}`, "two words"];

	const first = await resolveNpxBinary("npx", args, env);
	const installed = fs.existsSync(path.join(cache, "_npx"));
	check("installs", first !== null && installed && first.isJs, `the first start installs it: ${JSON.stringify(first)}`);
	const ran = first ? spawnSync(process.execPath, [first.binPath, ...first.extraArgs], { encoding: "utf8" }) : null;
	check("installs-runs", ran?.stdout.trim() === "row two words", `node runs what it answered: ${JSON.stringify(ran?.stdout ?? null)} ${ran?.stderr ?? ""}`);

	const nowhere: Record<string, string> = { ...env, npm_config_cache: cache };
	for (const name of Object.keys(nowhere)) if (name.toUpperCase() === "PATH") nowhere[name] = path.join(home, "empty");
	const again = await resolveNpxBinary("npx", args, nowhere);
	check("again", again?.binPath === first?.binPath && again !== null, `found again without npm: ${JSON.stringify(again)}`);
} finally {
	fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
if (failures > 0) {
	console.error(`connector-first-download-smoke FAILED: ${failures}`);
	process.exit(1);
}
console.log("connector-first-download-smoke OK");
