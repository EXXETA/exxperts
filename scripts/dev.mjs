#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { developmentEnv } from "./dev-env.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fromLib = (name) => createRequire(import.meta.url)(path.join(root, "bin", "lib", name));
const stateProfiles = fromLib("state-profiles.cjs");
const { signInPath } = fromLib("sign-in-link.cjs");
const onWindows = process.platform === "win32";
const SERVER = "http://localhost:8787";
const PAGE = "http://localhost:5173";

const cache = path.join(root, ".exxperts-cache");
const dataFolder = process.env.EXXPERTS_DEV_DATA_DIR || path.join(cache, "data");
fs.mkdirSync(dataFolder, { recursive: true });

for (const port of [8787, 5173]) {
	if (await isTaken(port)) {
		console.error(`Port ${port} is taken. Quit the exxperts or the other program that uses it, then try again.`);
		process.exit(1);
	}
}
if (!fs.existsSync(path.join(root, "runtime", "packages", "coding-agent", "dist"))) {
	console.log("Building once, about a minute…");
	const { status } = spawnSync("npm", ["run", "build"], { cwd: root, stdio: ["ignore", "ignore", "inherit"], shell: onWindows });
	if (status !== 0) process.exit(status ?? 1);
}

const env = { ...developmentEnv(dataFolder), DOTENV_CONFIG_PATH: process.env.DOTENV_CONFIG_PATH || path.join(root, ".env") };

const running = [start("web-server"), start("web-ui")];
let stopped = false;
function stop(code) {
	if (stopped) return;
	stopped = true;
	for (const { child } of running) endTree(child);
	process.exit(code);
}
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) process.on(signal, () => stop(code));
for (const { child, log } of running) {
	child.on("exit", () => {
		if (!stopped) console.error(`\nIt ended by itself. Its last lines:\n${fs.readFileSync(log, "utf8").split("\n").slice(-15).join("\n")}`);
		stop(1);
	});
}

await Promise.all([answers(`${SERVER}/healthz`), answers(PAGE)]);
const token = fs.readFileSync(stateProfiles.activeTokenPath(env.EXXPERTS_REAL_HOME), "utf8").trim();
const address = `${PAGE}${signInPath(token)}`;
console.log(`
  exxperts runs at ${PAGE}
  Its rooms are in ${dataFolder}, apart from your own
  Logs: ${running.map(({ log }) => path.relative(process.cwd(), log)).join(", ")}

Ctrl+C stops it.`);
if (process.argv.includes("--no-open")) console.log(`Open it signed in: ${address}`);
else open(address);

function isTaken(port) {
	return new Promise((resolve) => {
		const socket = net.connect(port, "localhost");
		socket.on("connect", () => { socket.destroy(); resolve(true); });
		socket.on("error", () => resolve(false));
	});
}

function start(part) {
	const log = path.join(cache, `${part}.log`);
	const out = fs.openSync(log, "w");
	const child = spawn("npm", ["run", "dev"], { cwd: path.join(root, "apps", part), env, stdio: ["ignore", out, out], shell: onWindows, detached: !onWindows });
	fs.closeSync(out);
	return { child, log };
}

function endTree(child) {
	if (child.exitCode !== null) return;
	if (onWindows) spawnSync("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" });
	else try { process.kill(-child.pid, "SIGTERM"); } catch {}
}

async function answers(address) {
	for (let tries = 0; tries < 240; tries += 1) {
		try { if ((await fetch(address)).ok) return; } catch {}
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	console.error(`${address} doesn't answer. The logs are in ${cache}`);
	stop(1);
}

function open(address) {
	const [command, args] = process.platform === "darwin" ? ["open", [address]] : onWindows ? ["cmd", ["/c", "start", "", address]] : ["xdg-open", [address]];
	spawn(command, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}
