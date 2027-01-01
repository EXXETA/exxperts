#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (command, cwd = ".") =>
	new Promise((resolve) => {
		let output = "";
		const started = Date.now();
		const child = spawn(command, { cwd: path.join(root, cwd), shell: true });
		child.stdout.on("data", (chunk) => (output += chunk));
		child.stderr.on("data", (chunk) => (output += chunk));
		child.on("close", (code) => resolve({ ok: code === 0, output, seconds: Math.round((Date.now() - started) / 1000) }));
	});

const prepare = async (command, cwd, problem) => {
	const { ok, output } = await run(command, cwd);
	if (ok) return;
	console.error(`${problem}:\n${output}`);
	process.exit(1);
};

if (!fs.existsSync(path.join(root, "runtime", "packages", "coding-agent", "dist"))) {
	console.log("Building once, about a minute…");
	await prepare("npm run build", ".", "The build fails");
}
if (!fs.existsSync(path.join(root, "apps", "desktop", "node_modules", "electron", "path.txt"))) {
	await prepare("npm ci --no-audit --no-fund && npx --no install-electron", "apps/desktop", "The desktop app's packages can't be installed");
}

const checks = {
	"Types of the page": ["npx tsc --noEmit -p apps/web-ui/tsconfig.json"],
	"Types of the server and its checks": ["npm run typecheck:scripts"],
	"Types of the desktop app": ["npm run typecheck", "apps/desktop"],
	"Rules of the repository": ["npm run test:scripts"],
	"Code nothing uses": ["npm run check:unused"],
};
const MEMORY_PER_CHECK = 3.5e9;
const waiting = Object.entries(checks);
const results = [];
async function runWaiting() {
	while (waiting.length > 0) {
		const [name, [command, cwd]] = waiting.shift();
		const result = await run(command, cwd);
		console.log(`${result.ok ? "ok  " : "FAIL"} ${name} (${result.seconds}s)`);
		results.push({ name, command, ...result });
	}
}
await Promise.all(Array.from({ length: Math.max(1, Math.floor(os.totalmem() / MEMORY_PER_CHECK)) }, runWaiting));
const failed = results.filter(({ ok }) => !ok);
for (const { name, command, output } of failed) {
	const lines = output.split("\n");
	const telling = lines.filter((line) => /error TS|^✖|not ok|AssertionError|Unused|Error:/.test(line));
	console.log(`\n--- ${name} (${command}) ---\n${(telling.length > 0 ? telling : lines).slice(-40).join("\n")}`);
}
process.exit(failed.length === 0 ? 0 : 1);
