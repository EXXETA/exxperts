// exxperts on a Linux computer that stays on, from the terminal alone:
// `exxperts service` and `exxperts pair`. systemctl and loginctl are stand-ins
// that run what the unit says, for a test machine has no systemd of its own to
// lend; the unit itself is read by the real systemd-analyze where there is one.
//
// - root is refused, and so is a port somebody else answers on;
// - the service listens on this computer's own address alone, and its log
//   holds no sign-in link, which only `service link` prints;
// - started again by systemd after a crash, it still has the temporary chat
//   that was open, and at any other start it deletes one;
// - `pair` changes nothing without a yes: phone access stays off after a no, a
//   device is turned away on 3, let in on 1, and its name can't write on the
//   terminal.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, smokeHomeEnv, withoutSignInTokens } from "./smoke-server-process.js";

if (process.platform !== "linux") {
	console.log("service-and-pair smoke skipped: exxperts service is for Linux");
	process.exit(0);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-service-"));
const home = path.join(temp, "home"), bin = path.join(temp, "bin"), log = path.join(temp, "service.log"), pidFile = path.join(temp, "pid"), calls = path.join(temp, "calls");
for (const folder of [home, bin]) fs.mkdirSync(folder, { recursive: true });
const port = await freePort(), busy = await freePort();
const row = (text: string) => console.log(`✓ ${text}`);

fs.writeFileSync(path.join(bin, "systemctl"), `#!${process.execPath}
const fs = require("node:fs"), { spawn } = require("node:child_process");
const args = process.argv.slice(3), pidFile = ${JSON.stringify(pidFile)}, again = pidFile + "-again";
fs.appendFileSync(${JSON.stringify(calls)}, args.join(" ") + "\\n");
const rest = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
// Like the real one, it comes back once the service has ended.
const stop = () => { try { const pid = Number(fs.readFileSync(pidFile, "utf8")); process.kill(pid, "SIGTERM"); for (let i = 0; i < 150; i++) { process.kill(pid, 0); rest(); } } catch {} fs.rmSync(pidFile, { force: true }); };
if (args[0] === "is-active") console.log(fs.existsSync(pidFile) ? "active" : "inactive");
if (args[0] === "disable" || args[0] === "stop") stop();
// What it counts: the starts it made by itself. "after-crash" is no word of the real one, only this test's for such a start.
if (args[0] === "show") console.log("NRestarts=" + (fs.existsSync(again) ? 1 : 0));
if (args[0] === "after-crash") fs.writeFileSync(again, "");
if (args[0] === "restart") fs.rmSync(again, { force: true });
if (args[0] === "restart" || args[0] === "after-crash") {
	stop();
	const unit = fs.readFileSync(process.env.HOME + "/.config/systemd/user/exxperts.service", "utf8");
	const plain = (text) => [...text.matchAll(/"((?:[^"\\\\]|\\\\.)*)"/g)].map(([, word]) => word.replace(/\\\\(.)/g, "$1").replace(/%%/g, "%"));
	const [command, ...words] = plain(/^ExecStart=(.*)$/m.exec(unit)[1]).map((word) => word.replace(/\\$\\$/g, "$"));
	const env = { ...process.env };
	for (const [, line] of unit.matchAll(/^Environment=(.*)$/gm)) { const said = plain(line)[0], at = said.indexOf("="); env[said.slice(0, at)] = said.slice(at + 1); }
	const out = fs.openSync(${JSON.stringify(log)}, "a");
	const child = spawn(command, words, { env, detached: true, stdio: ["ignore", out, out] });
	fs.writeFileSync(pidFile, String(child.pid));
	child.unref();
}
`, { mode: 0o755 });
// The person's sign-out can't be tried here: this one refuses, as a server without the right does.
fs.writeFileSync(path.join(bin, "loginctl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 }); // portability-ok: Linux only, above
// Whoever runs this test, the command sees the user the test means.
const as = (uid: number): string => {
	const file = path.join(temp, `as-${uid}.cjs`);
	fs.writeFileSync(file, `process.getuid = () => ${uid};\n`);
	return file;
};

const env = { ...smokeHomeEnv(home), PATH: `${bin}:${process.env.PATH}`, XDG_RUNTIME_DIR: temp, XDG_CONFIG_HOME: undefined, EXXPERTS_AUTH_TOKEN: undefined, EXXPERTS_REMOTE_TEST_ADDRESS: "::1", EXXPERTS_OWN_FOLDERS: "on" } as NodeJS.ProcessEnv;
const command = [path.join(root, "bin", "exxperts.cjs")];
const run = (words: string[], { uid = 1234, more = {} }: { uid?: number; more?: NodeJS.ProcessEnv } = {}) => new Promise<{ status: number | null; said: string }>((resolve) => {
	const child = spawn(process.execPath, ["--require", as(uid), ...command, ...words], { env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
	let said = "";
	for (const from of [child.stdout, child.stderr]) from.setEncoding("utf8").on("data", (chunk: string) => { said += chunk; });
	child.on("close", (status) => resolve({ status, said }));
});

/** A person at a terminal: `script` gives the command one. */
function atTerminal(words: string[]): { child: ChildProcess; said: () => string; waitFor: (what: RegExp) => Promise<RegExpExecArray>; type: (text: string) => void; ended: Promise<number | null> } {
	const line = [process.execPath, "--require", as(1234), ...command, ...words].map((word) => `'${word}'`).join(" ");
	const child = spawn("script", ["-qefc", line, "/dev/null"], { env, stdio: ["pipe", "pipe", "pipe"] });
	let said = "", read = 0;
	child.stdout.setEncoding("utf8").on("data", (chunk: string) => { said += chunk; });
	return {
		child,
		said: () => said,
		waitFor: async (what) => {
			for (const until = Date.now() + 20_000; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 50))) {
				const found = what.exec(said.slice(read));
				if (!found) continue;
				read += found.index + found[0].length;
				return found;
			}
			throw new Error(`the terminal never said ${what}:\n${withoutSignInTokens(said)}`);
		},
		type: (text) => void child.stdin.write(`${text}\n`),
		ended: new Promise((resolve) => child.on("close", resolve)),
	};
}

const overTunnel = (route: string, body?: object) => new Promise<{ status: number; said: string; cookie?: string }>((resolve, reject) => {
	const req = http.request({ host: "::1", port, path: route, method: body ? "POST" : "GET", agent: false, headers: { Host: `[::1]:${port}`, ...(body ? { "content-type": "application/json", Origin: `http://[::1]:${port}` } : {}) } }, (res) => {
		let said = "";
		res.setEncoding("utf8").on("data", (chunk: string) => { said += chunk; });
		res.on("end", () => resolve({ status: res.statusCode ?? 0, said, cookie: res.headers["set-cookie"]?.join(";") }));
	});
	req.on("error", reject);
	req.end(body && JSON.stringify(body));
});
/** The addresses something of this port listens on, from the system's own list. */
const listensOn = (): string[] => ["/proc/net/tcp", "/proc/net/tcp6"].filter((file) => fs.existsSync(file)).flatMap((file) => fs.readFileSync(file, "utf8").split("\n").slice(1))
	.map((line) => line.trim().split(/\s+/)).filter((words) => words[3] === "0A" && parseInt(words[1].split(":")[1], 16) === port).map((words) => words[1].split(":")[0]);

const holder = http.createServer((_req, res) => res.end("{}"));
let paired: ReturnType<typeof atTerminal> | undefined;
try {
	// ── Setting it up ──
	const asRoot = await run(["service", "install"], { uid: 0 });
	assert.equal(asRoot.status, 1);
	assert.match(asRoot.said, /as your own user, not as root/);
	await new Promise<void>((resolve) => holder.listen(busy, "127.0.0.1", resolve));
	const taken = await run(["service", "install", "--port", String(busy)]);
	assert.equal(taken.status, 1);
	assert.match(taken.said, /Something already answers on port/);
	assert.equal(fs.existsSync(path.join(home, ".config/systemd/user/exxperts.service")), false, "nothing is written for a port that is taken");
	row("root, and a port somebody answers on, are refused before anything is written");

	const installed = await run(["service", "install", "--port", String(port)]);
	assert.equal(installed.status, 0, withoutSignInTokens(installed.said + (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "")));
	assert.match(installed.said, /Only this computer can reach it/);
	assert.match(installed.said, /sudo loginctl enable-linger/, "what this user may not do is said, not swallowed");
	assert.deepEqual(fs.readFileSync(calls, "utf8").split("\n").filter((line) => /^(daemon|enable|restart)/.test(line)), ["daemon-reload", "enable exxperts.service", "restart exxperts.service"]);
	assert.deepEqual(listensOn(), ["0100007F"], "it listens on 127.0.0.1 and nowhere else");
	assert.equal((fs.statSync(path.join(home, ".config/systemd/user/exxperts.service")).mode & 0o077), 0); // portability-ok: Linux only, above
	row("installed, it runs, starts with the computer, and only this computer reaches it");

	assert.equal((await run(["service", "install"])).status, 0, "a second time, as after an update, it starts anew on its own port");
	assert.deepEqual(listensOn(), ["0100007F"]);
	row("installed again, it keeps its port");

	const link = await run(["service", "link"], { more: { SSH_CONNECTION: "203.0.113.9 50000 198.51.100.7 22" } });
	const token = /token=(\S+)/.exec(link.said)?.[1];
	assert.ok(token, "the link is there for the person");
	assert.match(link.said, new RegExp(`ssh -L ${port}:localhost:${port} \\S+@198\\.51\\.100\\.7`));
	assert.equal((await fetch(`http://127.0.0.1:${port}/auth/session?token=${token}`, { redirect: "manual" })).status, 302);
	const logged = fs.readFileSync(log, "utf8");
	assert.match(logged, /exxperts running at .*exxperts service link/);
	assert.ok(!logged.includes(token) && !logged.includes(decodeURIComponent(token)), "the log holds no sign-in link");
	assert.equal((await run(["service", "status"])).status, 0);
	row("the sign-in link is printed for the person who asks, and never lands in the log");

	const { addressFromThere, unitText } = createRequire(import.meta.url)(path.join(root, "bin/lib/service.cjs")) as { addressFromThere(env: object): string; unitText(from: object): string };
	assert.equal(addressFromThere({ SSH_CONNECTION: "203.0.113.9 50000 10.0.0.4 22" }), "<this computer's address>", "an address inside the hosting network is no use from outside");
	assert.equal(addressFromThere({ SSH_CONNECTION: "192.168.1.5 50000 192.168.1.9 22" }), "192.168.1.9");
	const odd = unitText({ start: ["/bin/true", "/a $HOME/50% \"x\"\\y"], port: "8787", env: { PATH: "/p%h", EXXPERTS_DATA_DIR: "/mnt/my data" } });
	assert.ok(odd.includes(String.raw`"/a $$HOME/50%% \"x\"\\y"`) && odd.includes('Environment="PATH=/p%%h"') && odd.includes('Environment="EXXPERTS_DATA_DIR=/mnt/my data"'), odd);
	if (spawnSync("systemd-analyze", ["--version"]).status === 0) {
		const file = path.join(temp, "exxperts-odd.service");
		fs.writeFileSync(file, odd);
		const read = spawnSync("systemd-analyze", ["--user", "verify", file], { encoding: "utf8" });
		assert.ok(!read.stderr.includes("exxperts-odd.service:"), `systemd has a word about the unit: ${read.stderr}`);
	}
	row("odd folder names come through the unit as they are");

	// ── A crash ──
	const roomsAt = path.join(home, ".exxperts/app/personalized-agents"), kept = path.join(home, ".exxperts rooms/Temporary chat/notes.txt");
	const openTemporaryChat = async (): Promise<string> => {
		const made = await fetch(`http://127.0.0.1:${port}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json", "X-Exxperts-Auth": decodeURIComponent(token) }, body: JSON.stringify({ displayName: "Temporary chat", userName: "Rossi, Anna", temporary: true }) });
		const { agent } = await made.json() as { agent: { id: string } };
		fs.writeFileSync(kept, "notes");
		return path.join(roomsAt, agent.id);
	};
	/** The server is ended with no time to delete anything, and the launcher ends with it. */
	const crash = async (chat: string) => {
		const launcher = Number(fs.readFileSync(pidFile, "utf8"));
		process.kill((JSON.parse(fs.readFileSync(path.join(chat, "runtime/temporary-chat.json"), "utf8")) as { pid: number }).pid, "SIGKILL");
		for (const until = Date.now() + 20_000; ; await new Promise((resolve) => setTimeout(resolve, 100))) {
			try { process.kill(launcher, 0); } catch { return; }
			assert.ok(Date.now() < until, "the launcher ends with its server, or systemd never starts it again");
		}
	};
	const startedBy = async (word: string) => {
		spawnSync(path.join(bin, "systemctl"), ["--user", word], { env });
		for (const until = Date.now() + 90_000; ; await new Promise((resolve) => setTimeout(resolve, 200))) {
			if (await fetch(`http://127.0.0.1:${port}/healthz`).then((res) => res.ok, () => false)) return;
			assert.ok(Date.now() < until, `it answers after ${word}`);
		}
	};
	const open = await openTemporaryChat();
	await crash(open);
	await startedBy("after-crash");
	assert.ok(fs.existsSync(open) && fs.existsSync(kept), "started again by systemd after a crash, it still has the temporary chat and its files");
	await startedBy("restart");
	assert.ok(!fs.existsSync(open) && !fs.existsSync(kept), "started anew by hand, it has deleted them");
	const left = await openTemporaryChat();
	await crash(left);
	assert.ok(fs.existsSync(left));
	await startedBy("restart");
	assert.ok(!fs.existsSync(left) && !fs.existsSync(kept), "one that a power cut left goes at the computer's next start");
	row("a crash that systemd mends leaves a temporary chat, every other start ends it");

	// ── Pairing ──
	assert.match((await run(["pair"])).said, /run it in a terminal yourself/);
	const no = atTerminal(["pair"]);
	await no.waitFor(/Switch it on\? \[y\/N\] /);
	no.type("");
	assert.equal(await no.ended, 1);
	assert.match(no.said(), /It stays off\./);
	assert.deepEqual(listensOn(), ["0100007F"], "after a no, nothing more listens");
	row("without a yes phone access stays off");

	const pairOnce = async (deviceName: string, answer: string) => {
		paired = atTerminal(["pair"]);
		const terminal = paired;
		if (answer === "3") {
			await terminal.waitFor(/Switch it on\? \[y\/N\] /);
			terminal.type("y");
		}
		const code = (await terminal.waitFor(/\/remote\/enroll\?code=([\w-]+)/))[1];
		assert.match(terminal.said(), /[▀▄█]{5}/, "the code is drawn too");
		const started = JSON.parse((await overTunnel("/remote/enroll/exchange", { code, name: deviceName })).said) as { requestId: string };
		assert.ok(started.requestId);
		await terminal.waitFor(/1, 2 or 3: /);
		assert.match(terminal.said(), /1  Yes, with full access\r?\n  2  Yes, for viewing only\r?\n  3  No/, "the choices are the page's two words, and no more is promised");
		assert.ok(!terminal.said().includes("\u001b[31m"), "a device's name can't colour the terminal");
		terminal.type("maybe");
		await terminal.waitFor(/1, 2 or 3: /);
		terminal.type(answer);
		return { status: await terminal.ended, said: terminal.said(), then: await overTunnel(`/remote/enroll/status?requestId=${started.requestId}`) };
	};
	const turnedAway = await pairOnce("\u001b[31mSomebody's phone", "3");
	assert.equal(turnedAway.status, 1);
	assert.match(turnedAway.said, /was turned away/);
	assert.equal(turnedAway.then.cookie, undefined);
	const letIn = await pairOnce("Robin's phone", "1");
	assert.equal(letIn.status, 0);
	assert.match(letIn.said, /Robin's phone is paired\. It opens exxperts by itself\./);
	assert.ok(letIn.then.cookie, "the phone gets its key");
	assert.ok(!letIn.said.includes(token), "pairing shows no sign-in link");
	row("a device gets in only by the person's own answer, and a no turns it away");

	// ── Taking it out ──
	assert.equal((await run(["service", "remove"])).status, 0);
	assert.equal(fs.existsSync(path.join(home, ".config/systemd/user/exxperts.service")), false);
	assert.ok(fs.existsSync(path.join(home, ".exxperts")), "rooms and files stay");
	assert.match((await run(["service", "status"])).said, /isn't installed as a service here/);
	row("removed, it stops, and what the rooms hold stays");
	console.log("service and pair smoke passed");
} catch (error) {
	if (fs.existsSync(log)) console.error(withoutSignInTokens(fs.readFileSync(log, "utf8").slice(-3_000)));
	throw error;
} finally {
	holder.close();
	paired?.child.kill();
	try { process.kill(Number(fs.readFileSync(pidFile, "utf8")), "SIGTERM"); } catch {}
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	fs.rmSync(temp, { recursive: true, force: true });
}
