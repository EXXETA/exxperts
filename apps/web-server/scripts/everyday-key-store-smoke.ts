// App passwords in the computer's own key store (everyday-apps/key-store.mjs).
//
// - Mac, Linux and Windows are asked in their own way, by stand-ins for their tools: the
//   secret goes in on standard input and is in no argument, no variable and no error text;
// - a key store that is missing, locked, slow or gives back something else counts as none,
//   and nothing is left in it;
// - a removal says whether the password is gone, and an entry that isn't there counts as gone;
// - no window of the system's own opens: a Mac is asked in its account's own home, and for more
//   than its state only when that is open; Linux is where the caller wants quiet;
// - a tool that still waits ends with the program that asked it;
// - the mail and calendar programs open their sign-in themselves, with only the few
//   variables that the app hands to a program, and say so in a sentence when they can't.
//
// The real key store is asked on Windows, where nothing stays behind. Elsewhere that
// writes to the person's own key store, so it takes EXXPERTS_SMOKE_REAL_KEY_STORE=1.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { forgetSecret, keepSecret, KeyStoreError, openSecret, openSettingsSecret, type RunTool, type SecretRef, type ToolAnswer } from "../src/everyday-apps/key-store.mjs";
import { startCalendarStandIn } from "./everyday-calendar-stand-in.mjs";
import { sampleDay, startMailStandIn } from "./everyday-mail-stand-in.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const programs = path.resolve(scriptDir, "..", "src", "everyday-apps");
// The runner switches the key store off for every other smoke.
delete process.env.EXXPERTS_KEY_STORE;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-key-store-"));
const ADDRESS = "anna.becker@example.com";
const SECRET = `pä"ss\\w {5}%*:=x\n'$HOME' 🔑`;
const PASSWORD = 'pä"ss\\w {5}%*:=x';
const ID = "mail-1";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const ok = (message: string) => console.log(`ok ${message}`);
const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** The secret in every shape it takes on its way. */
const shapes = (secret: string) => [secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret), Buffer.from(secret).toString("base64").replace(/=+$/, ""), Buffer.from(secret).toString("base64url")];
function holdsNo(secret: string, text: string, where: string) {
	for (const shape of shapes(secret)) assert(!text.includes(shape), `the secret is in ${where}`);
}

interface Call { file: string; args: string[]; env: Record<string, string | undefined>; input: string }

const KEYCHAIN = "/Users/anna/Library/Keychains/login.keychain-db";

/** Plays the three tools as far as the key store uses them; `odd` replaces an answer. */
function standInTools(odd: (call: Call) => ToolAnswer | undefined = () => undefined) {
	const kept = new Map<string, string>();
	const calls: Call[] = [];
	const run: RunTool = async (file, args, { input = "", env }) => {
		const call = { file, args, env, input };
		calls.push(call);
		const other = odd(call);
		if (other) return other;
		if (file === "/usr/bin/osascript") return { code: 0, out: "0 7\n" };
		if (file === "dbus-send") return { code: 0, out: "   variant       boolean false\n" };
		if (file === "/usr/bin/security" && args[0] === "default-keychain") return { code: 0, out: `    "${KEYCHAIN}"\n` };
		if (file === "/usr/bin/security") {
			const words = args[0] === "-i" ? input.trimEnd().split(" ") : args;
			assert(input.length < 4096 && !input.trimEnd().includes("\n"), "the Mac's tool got more than one short line");
			const after = (name: string) => words[words.indexOf(name) + 1];
			assert(after("-s") === "Exxperts", `security was asked for ${after("-s")}`);
			if (words[0] === "add-generic-password") {
				assert(words.includes("-U"), "an earlier entry isn't replaced");
				kept.set(after("-a"), after("-w"));
				return { code: 0, out: "security> " };
			}
			if (words[0] === "delete-generic-password") return { code: kept.delete(after("-a")) ? 0 : 44, out: "" };
			assert(words[0] === "find-generic-password" && words.at(-2) === "-w" && words.at(-1) === KEYCHAIN, `security was asked to ${words[0]}`);
			return kept.has(after("-a")) ? { code: 0, out: `${kept.get(after("-a"))}\n` } : { code: 44, out: "" };
		}
		if (file === "secret-tool") {
			assert(args.slice(args.indexOf("--"), -1).join(" ") === "-- app exxperts id", `secret-tool was called with ${args.join(" ")}`);
			const id = args.at(-1) ?? "";
			if (args[0] === "store") {
				kept.set(id, input);
				return { code: 0, out: "" };
			}
			if (args[0] === "clear") return { code: kept.delete(id) ? 0 : 1, out: "" };
			return kept.has(id) ? { code: 0, out: kept.get(id) } : { code: 1, out: "" };
		}
		assert(file === "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", `an unexpected tool: ${file}`);
		for (const word of ["-NoProfile", "-NonInteractive"]) assert(args.includes(word), `PowerShell runs without ${word}`);
		const script = args.at(-1) ?? "";
		assert(script.includes("CurrentUser") && !script.includes('"'), "the PowerShell script isn't for this user only, or has quotes that a command line loses");
		// Turned around, as if sealed: only this stand-in can read it again.
		const turned = Buffer.from(input, "base64").reverse().toString("base64");
		return { code: 0, out: `\uFEFF${turned}\r\n` };
	};
	return { run, kept, calls };
}

const COMPUTERS = [
	{ platform: "darwin", env: { HOME: "/Users/anna", PATH: "/usr/bin", USER: "anna" } },
	{ platform: "linux", env: { HOME: "/home/anna", PATH: "/usr/bin", USER: "anna" } },
	{ platform: "win32", env: { SystemRoot: "D:\\Windows", Path: "D:\\Windows", USERNAME: "anna", PSModulePath: "C:\\Program Files\\PowerShell\\7\\Modules" } },
];

async function eachComputer() {
	for (const { platform, env } of COMPUTERS) {
		const tools = standInTools();
		const options = { platform, env: { ...env, ANOTHER_KEY: "not for the tool" }, run: tools.run };
		for (const secret of [SECRET, "x", "-w", "ends with a space ", "0".repeat(2800)]) {
			const ref = await keepSecret(ID, secret, options);
			assert(ref, `${platform} didn't keep a secret of ${secret.length} characters`);
			assert(await openSecret(ref, options) === secret, `${platform} gave back another secret`);
			assert(JSON.stringify(Object.keys(ref)) === JSON.stringify(["in", platform === "win32" ? "sealed" : "id"]), `${platform} answered ${Object.keys(ref)}`);
			if (secret.length > 5) for (const { args, env: given } of tools.calls) holdsNo(secret, JSON.stringify([args, given]), `what ${platform}'s tool can be seen to get`);
			for (const what of ["a secret", "one that is gone already"]) assert(await forgetSecret(ref, options) === true, `${platform}: ${what} doesn't count as deleted`);
			assert(tools.kept.size === 0, `${platform} still has a forgotten secret`);
			if (platform !== "win32") await openSecret(ref, options).then(() => assert(false, "a forgotten secret was opened"), (error) => assert(error instanceof KeyStoreError, String(error)));
		}
		for (const { env: given } of tools.calls) assert(!("ANOTHER_KEY" in given) && !("PSModulePath" in given), `${platform}'s tool got variables that aren't for it`);
		ok(`${platform}: a secret is kept, opened and forgotten, and seen by nobody on the way`);
	}

	const tools = standInTools();
	const run = tools.run;
	await keepSecret(ID, SECRET, { platform: "linux", run, env: { DBUS_SESSION_BUS_ADDRESS: "unix:path=/tmp/bus", XDG_RUNTIME_DIR: "/tmp/run" } });
	const [store, lookup] = tools.calls.map(({ env }) => env.DBUS_SESSION_BUS_ADDRESS);
	assert(store === "unix:path=/tmp/bus", `the session's own address wasn't used: ${store}`);
	// What the app's programs will see: a key store only this session can reach would leave them without the password.
	assert(lookup === `unix:path=/run/user/${process.getuid?.() ?? 0}/bus`, `the check used ${lookup}`);
	ok("Linux: the check before \"kept\" sees the key store as the app's programs will");
}

async function noKeyStore() {
	const errors: unknown[] = [];
	for (const { platform, env } of COMPUTERS) {
		const keeps = ({ args, input }: Call) => args[0] === "store" || args[0] === "-i" || (args.at(-1) ?? "").includes("::Protect");
		const clears = ({ args }: Call) => args[0] === "clear" || args[0] === "delete-generic-password";
		const ways: Record<string, (call: Call) => ToolAnswer | undefined> = {
			"a missing tool": () => ({ missing: true }),
			"a tool that fails": () => ({ code: 1, out: `error near ${SECRET}` }),
			"a tool that is locked for reading": (call) => (keeps(call) || clears(call) ? undefined : { code: 1, out: SECRET }),
			"a tool that takes too long": (call) => (clears(call) ? undefined : { late: true }),
			"another value": (call) => (keeps(call) || clears(call) ? undefined : { code: 0, out: Buffer.from("something else").toString("base64url") }),
			"no value": (call) => (keeps(call) || clears(call) ? undefined : { code: 0, out: "" }),
			"a page of text": (call) => (keeps(call) || clears(call) ? undefined : { code: 0, out: `<html> ${SECRET}` }),
			"a tool that breaks": (call) => { if (clears(call)) return undefined; throw new Error(SECRET); },
		};
		for (const [way, odd] of Object.entries(ways)) {
			const tools = standInTools(odd);
			assert(await keepSecret(ID, SECRET, { platform, env, run: tools.run }) === null, `${platform}: ${way} counted as kept`);
			assert(tools.kept.size === 0, `${platform}: ${way} left the secret behind`);
			const ref: SecretRef = platform === "win32" ? { in: "windows-user", sealed: Buffer.from(SECRET).toString("base64") } : { in: platform === "darwin" ? "macos-keychain" : "secret-service", id: ID };
			if (way !== "another value") await openSecret(ref, { platform, env, run: tools.run }).then(() => assert(false, `${platform}: ${way} was opened`), (error) => errors.push(error));
			assert(await forgetSecret(ref, { platform, env, run: async () => { throw new Error("broken"); } }) === (platform === "win32"), `${platform}: a key store that breaks counts as emptied`);
		}
		for (const value of ["off", "OFF "]) {
			const tools = standInTools();
			assert(await keepSecret(ID, SECRET, { platform, env: { ...env, EXXPERTS_KEY_STORE: value }, run: tools.run }) === null && tools.calls.length === 0, `${platform}: the key store was asked although it is off`);
		}
	}
	const tools = standInTools();
	for (const [id, secret, platform] of [["Mail", SECRET, "linux"], ["a b", SECRET, "darwin"], ["a\ndelete-keychain", SECRET, "darwin"], ["", SECRET, "linux"], ["a".repeat(81), SECRET, "linux"], [ID, "", "linux"], [ID, "0".repeat(2801), "darwin"], [ID, "\ud800", "linux"], [ID, SECRET, "aix"]]) {
		assert(await keepSecret(id, secret, { platform, env: {}, run: tools.run }) === null, `kept ${JSON.stringify([id, platform])}`);
	}
	for (const ref of [null, "mail-1", {}, { in: "a file", id: ID }, { in: "secret-service", id: "../x" }, { in: "windows-user", sealed: "'; calc" }, { in: "macos-keychain", id: ID }]) {
		await openSecret(ref as SecretRef, { platform: "linux", env: {}, run: async () => { throw new Error("asked"); } }).then(() => assert(false, "a wrong note was opened"), (error) => errors.push(error));
		await forgetSecret(ref as SecretRef, { platform: "linux", env: {}, run: tools.run });
	}
	for (const { platform, env } of COMPUTERS.slice(0, 2)) for (const [way, answer] of Object.entries({ "takes too long": { late: true }, "is missing": { missing: true }, "says no": { code: 1, out: "" } } as Record<string, ToolAnswer>)) {
		const stays = standInTools(({ args }) => (args[0] === "clear" || args[0] === "delete-generic-password" ? answer : undefined));
		const ref = await keepSecret(ID, SECRET, { platform, env, run: stays.run });
		assert(ref && await forgetSecret(ref, { platform, env, run: stays.run }) === false && stays.kept.size === 1, `${platform}: a tool that ${way} counts as having deleted it`);
	}
	for (const error of errors) {
		assert(error instanceof KeyStoreError && /^[A-Z][^\n]{20,250}\.$/.test(error.message), `not a sentence: ${String(error)}`);
		holdsNo(SECRET, `${error.message} ${error.stack} ${JSON.stringify(error)} ${String(error.cause)}`, "an error");
	}
	ok("a key store that is missing, locked, slow, wrong or off counts as none and keeps nothing");
}

async function noWindow() {
	const mac = COMPUTERS[0]!;
	const ref: SecretRef = { in: "macos-keychain", id: ID };
	const asksState = ({ file, args }: Call) => args[0] === "default-keychain" || file === "/usr/bin/osascript" || file === "dbus-send";
	const more = (calls: Call[]) => calls.filter((call) => !asksState(call)).map(({ args }) => args[0]);
	const failed = (asked: Promise<string>) => asked.then(() => "", (error) => (error instanceof KeyStoreError ? error.message : `not a KeyStoreError: ${error}`));

	const moved = standInTools();
	await keepSecret(ID, SECRET, { platform: "darwin", env: { ...mac.env, HOME: "/Volumes/data/exxperts" }, run: moved.run });
	assert(moved.kept.size === 1 && moved.calls.every(({ env }) => env.HOME === os.userInfo().homedir), `the Mac was asked in ${moved.calls.map(({ env }) => env.HOME)}`);
	ok("a Mac is asked in the account's own home, also when the data lies elsewhere");

	const states: [string, (call: Call) => ToolAnswer | undefined, "locked" | "set the app up again"][] = [
		["no Keychain", ({ args }) => (args[0] === "default-keychain" ? { code: 1, out: "" } : undefined), "set the app up again"],
		["a Keychain whose file is gone", ({ file }) => (file === "/usr/bin/osascript" ? { code: 0, out: "-25294 0\n" } : undefined), "set the app up again"],
		["a locked Keychain", ({ file }) => (file === "/usr/bin/osascript" ? { code: 0, out: "0 6\n" } : undefined), "locked"],
	];
	for (const [what, odd, says] of states) for (const quiet of [false, true]) {
		const tools = standInTools(odd);
		const options = { ...mac, run: tools.run, quiet };
		assert(await keepSecret(ID, SECRET, options) === null, `${what}: kept`);
		const said = await failed(openSecret(ref, options));
		assert(said.includes(says), `${what}: ${said}`);
		assert(await forgetSecret(ref, options) === false, `${what}: the password counts as deleted`);
		assert(more(tools.calls).length === 0, `${what}: asked for ${more(tools.calls)}, which opens a window`);
	}
	for (const [what, answer] of Object.entries({ "no script": { missing: true }, "a script that fails": { code: 1, out: "" }, "a slow script": { late: true }, "other words": { code: 0, out: "0 undefined" } } as Record<string, ToolAnswer>)) {
		const tools = standInTools(({ file }) => (file === "/usr/bin/osascript" ? answer : undefined));
		tools.kept.set(ID, Buffer.from(SECRET).toString("base64url"));
		assert(await keepSecret("mail-2", SECRET, { ...mac, run: tools.run }) === null, `${what}: kept`);
		assert((await failed(openSecret(ref, { ...mac, run: tools.run, quiet: true }))).includes("didn't answer") && more(tools.calls).length === 0, `${what}: asked for ${more(tools.calls)} in spite of quiet`);
		// A password from before there was a script is still opened.
		assert(await openSecret(ref, { ...mac, run: tools.run }) === SECRET, `${what}: an older password is lost`);
	}
	ok("a Mac whose Keychain is missing or locked is asked for nothing that opens a window");

	const linux = COMPUTERS[1]!;
	const linuxRef: SecretRef = { in: "secret-service", id: ID };
	for (const [what, answer] of Object.entries({ locked: { code: 0, out: "   variant       boolean true\n" }, "no keyring": { code: 1, out: "" }, "no tool": { missing: true } } as Record<string, ToolAnswer>)) {
		const tools = standInTools(({ file }) => (file === "dbus-send" ? answer : undefined));
		const options = { ...linux, run: tools.run, quiet: true };
		assert(await keepSecret(ID, SECRET, options) === null, `Linux, ${what}: kept`);
		await failed(openSecret(linuxRef, options));
		await forgetSecret(linuxRef, options);
		assert(more(tools.calls).length === 0, `Linux, ${what}: asked for ${more(tools.calls)} in spite of quiet`);
		assert(await keepSecret(ID, SECRET, { ...options, quiet: false }), `Linux, ${what}: a mail password isn't kept`);
	}
	ok("Linux is asked for nothing that opens a window where the caller wants quiet");
}

/** A mail account removed while the keyring gives nothing up: the answer names the entry that stays. */
async function removedAccount() {
	const child = path.join(folder, "remove.mts"), secret = "mail-0a1b";
	const run = (name: string, clear: string) => {
		const home = path.join(folder, name), agent = path.join(home, ".exxperts", "agent"), tools = path.join(home, "tools");
		for (const each of [agent, tools]) fs.mkdirSync(each, { recursive: true });
		fs.writeFileSync(path.join(tools, "secret-tool"), `#!/bin/sh\n[ "$1" = clear ] && exit ${clear}\nexit 1\n`, { mode: 0o755 }); // portability-ok: only Linux runs this, see the end
		fs.writeFileSync(path.join(tools, "dbus-send"), "#!/bin/sh\necho '   variant       boolean true'\n", { mode: 0o755 }); // portability-ok: only Linux runs this, see the end
		const settings = encoded({ v: 1, may: "read", user: ADDRESS, address: ADDRESS, secret: { in: "secret-service", id: secret }, imap: { host: "imap.example.com", port: 993, security: "tls" }, smtp: { host: "smtp.example.com", port: 465, security: "tls" } });
		fs.writeFileSync(path.join(agent, "mcp.json"), JSON.stringify({ mcpServers: { mail: { command: process.execPath, args: ["x"], env: { EXXPERTS_APP_SETTINGS: settings }, exxpertsApp: "mail" } } }));
		fs.writeFileSync(child, `import { removeMcpServer } from ${JSON.stringify(pathToFileURL(path.resolve(programs, "..", "mcp-admin.ts")).href)};\nconsole.log("ANSWER " + JSON.stringify(await removeMcpServer("mail")));\nprocess.exit(0);\n`);
		const { stdout, stderr } = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), child], { cwd: path.resolve(scriptDir, ".."), encoding: "utf8", timeout: 60_000, env: { ...trimmed({ PATH: `${tools}${path.delimiter}${process.env.PATH}` }), HOME: home, EXXPERTS_DATA_DIR: home, EXXPERTS_CODING_AGENT_DIR: agent } });
		const answer = /^ANSWER (.*)$/m.exec(stdout)?.[1];
		assert(answer, `the account wasn't removed: ${stderr}`);
		return JSON.parse(answer) as { removedFrom: string[]; secretLeft?: string };
	};
	const stays = run("locked", "1"), gone = run("open", "0");
	assert(stays.removedFrom.length === 1 && stays.secretLeft === secret, `a locked keyring: ${JSON.stringify(stays)}`);
	assert(gone.removedFrom.length === 1 && gone.secretLeft === undefined, `an open one: ${JSON.stringify(gone)}`);
	ok("a removed account says where its password stays, and only then");
}

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/** A program that asks the key store and is told to end while the tool still waits. */
async function toolsEndWithTheProgram() {
	const tools = path.join(folder, "waiting");
	fs.mkdirSync(tools);
	const pidFile = path.join(tools, "pid");
	fs.writeFileSync(path.join(tools, "secret-tool"), `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);\n`, { mode: 0o755 });
	const ask = (more: string) => `import { openSecret } from ${JSON.stringify(pathToFileURL(path.join(programs, "key-store.mjs")).href)}; ${more} openSecret({ in: "secret-service", id: "mail-1" }).catch(() => {});`;
	const ways: [string, string, NodeJS.Signals | null, (code: number | null, signal: string | null) => boolean][] = [
		["by a signal", "", "SIGTERM", (_code, signal) => signal === "SIGTERM"],
		["by a signal it handles itself", 'process.on("SIGTERM", () => setTimeout(() => process.exit(7), 100));', "SIGTERM", (code) => code === 7],
		["by itself", 'const fs = await import("node:fs"); setInterval(() => { if (fs.existsSync(process.env.PID_FILE)) process.exit(7); }, 50);', null, (code) => code === 7],
	];
	for (const [way, more, signal, right] of ways) {
		fs.rmSync(pidFile, { force: true });
		const child = spawn(process.execPath, ["--input-type=module", "-e", ask(more)], { env: trimmed({ PATH: `${tools}${path.delimiter}${process.env.PATH}`, PID_FILE: pidFile }), stdio: ["ignore", "ignore", "inherit"] });
		const ended = new Promise<[number | null, string | null]>((resolve) => child.on("exit", (code, by) => resolve([code, by])));
		const until = Date.now() + 10_000;
		while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, "utf8")) {
			assert(Date.now() < until, "the tool never started");
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		const pid = Number(fs.readFileSync(pidFile, "utf8"));
		if (signal) child.kill(signal);
		const [code, by] = await ended;
		assert(right(code, by), `a program that ends ${way} ended with ${code} ${by}`);
		for (let tries = 0; alive(pid) && tries < 100; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
		assert(!alive(pid), `the tool stays when the program ends ${way}`);
	}
	ok("a tool that still waits ends with the program, however that ends");
}

/** A Mac's real answers, in a home and a Keychain of the test's own. The person's stay as they are. */
async function realKeychainStates() {
	const home = path.join(folder, "mac-home");
	for (const each of ["Library/Keychains", "Library/Preferences"]) fs.mkdirSync(path.join(home, each), { recursive: true });
	const security = (inHome: string, ...args: string[]) => {
		const { status, stdout } = spawnSync("/usr/bin/security", args, { encoding: "utf8", env: { ...trimmed(), HOME: inHome }, timeout: 10_000 });
		return { status, out: stdout };
	};
	const persons = () => JSON.stringify([security(os.userInfo().homedir, "default-keychain").out, security(os.userInfo().homedir, "list-keychains").out]);
	const before = persons();
	const ref: SecretRef = { in: "macos-keychain", id: ID };
	const says = (quiet = false) => openSecret(ref, { home, quiet }).then((secret) => secret, (error) => error.message as string);
	assert(await keepSecret(ID, SECRET, { home }) === null && (await says()).includes("set the app up again"), "a home without a Keychain counts as one");
	const keychain = path.join(home, "Library", "Keychains", "smoke.keychain-db");
	try {
		for (const args of [["create-keychain", "-p", "made up", keychain], ["default-keychain", "-s", keychain], ["unlock-keychain", "-p", "made up", keychain]]) assert(security(home, ...args).status === 0, `security ${args[0]} failed`);
		assert(await keepSecret(ID, SECRET, { home, quiet: true }), "an open Keychain didn't keep a secret");
		assert(await says(true) === SECRET, `an open Keychain: ${await says(true)}`);
		assert(security(home, "lock-keychain", keychain).status === 0, "security lock-keychain failed");
		const started = Date.now();
		assert((await says()).includes("is locked"), `a locked Keychain: ${await says()}`);
		assert(await keepSecret("mail-2", SECRET, { home }) === null, "a locked Keychain kept a secret");
		assert(Date.now() - started < 10_000, "a locked Keychain took long: did a window open?");
	} finally {
		security(home, "delete-keychain", keychain);
	}
	assert(persons() === before, "the person's own Keychain settings changed");
	ok("this Mac says of a missing, an open and a locked Keychain what it is, and opens no window");
}

async function settings() {
	for (const damaged of [undefined, "", "not settings", encoded(null), encoded("text"), encoded({ v: 1, password: "here" }), encoded({ v: 1, password: "here", secret: null })]) {
		const env = { EXXPERTS_APP_SETTINGS: damaged };
		await openSettingsSecret(env);
		assert(env.EXXPERTS_APP_SETTINGS === damaged, "settings without a note were changed");
	}
	ok("settings without a note of the key store stay as they are");
}

/** A program's own variables are few; the stand-in's folder is the only addition. */
const trimmed = (more: Record<string, string> = {}) => ({ ...getDefaultEnvironment(), ...more });

const check = (name: "mail" | "calendar", settings: unknown, env: Record<string, string>) => new Promise<{ answer: { ok: boolean; why?: string; detail?: string; summary?: Record<string, unknown> }; said: string }>((resolve, reject) => {
	const child = spawn(process.execPath, [path.join(programs, `${name}-program.mjs`), "--check"], { env: { ...env, EXXPERTS_APP_SETTINGS: encoded(settings) } });
	let out = "";
	let errors = "";
	child.stdout.on("data", (chunk) => { out += chunk; });
	child.stderr.on("data", (chunk) => { errors += chunk; });
	child.on("error", reject);
	child.on("close", () => {
		try {
			resolve({ answer: JSON.parse(out), said: out + errors });
		} catch {
			reject(new Error(`${name} --check printed no answer`));
		}
	});
});

const mailSettings = (service: { imapPort: number; smtpPort: number }, secret: unknown) => ({
	v: 1, address: ADDRESS, user: ADDRESS, secret, may: "write", reachDays: 0,
	imap: { host: "127.0.0.1", port: service.imapPort, security: "none" },
	smtp: { host: "127.0.0.1", port: service.smtpPort, security: "none" },
});

/** A secret-tool that keeps its entries in a file beside it, and writes down what it could be seen to get. */
const FAKE_SECRET_TOOL = `#!${process.execPath}
const fs = require("node:fs");
const file = __dirname + "/entries.json";
const [action, ...args] = process.argv.slice(2);
fs.appendFileSync(__dirname + "/seen.txt", JSON.stringify([process.argv, process.env]) + "\\n");
if (fs.existsSync(__dirname + "/hang")) { setInterval(() => {}, 1000); return; }
const entries = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const key = args.slice(args.indexOf("--")).join(" ");
if (action === "store") entries[key] = fs.readFileSync(0, "utf8");
else if (!(key in entries)) process.exit(1);
else if (action === "clear") delete entries[key];
else process.stdout.write(entries[key]);
fs.writeFileSync(file, JSON.stringify(entries));
`;

async function programsWithStandIn() {
	const tools = path.join(folder, "bin");
	fs.mkdirSync(tools);
	fs.writeFileSync(path.join(tools, "secret-tool"), FAKE_SECRET_TOOL, { mode: 0o755 });
	const env = trimmed({ PATH: `${tools}${path.delimiter}${process.env.PATH}` });
	const seen = () => fs.readFileSync(path.join(tools, "seen.txt"), "utf8");
	const mail = await startMailStandIn({ password: PASSWORD, ...sampleDay(ADDRESS) });
	const calendar = await startCalendarStandIn({ user: "anna", password: PASSWORD, calendars: [{ name: "Family", events: [] }] });
	try {
		const ref = await keepSecret(ID, PASSWORD, { env });
		assert(ref?.in === "secret-service", `kept as ${JSON.stringify(ref)}`);
		const good = await check("mail", mailSettings(mail, ref), env);
		assert(good.answer.ok && good.answer.summary?.inbox === 6 && good.answer.summary.sends === true, `mail: ${JSON.stringify(good.answer)}`);
		holdsNo(PASSWORD, good.said + seen(), "what the mail program or the tool shows");
		assert(!seen().includes("EXXPERTS_APP_SETTINGS"), "the tool got the app's settings");

		const link = await keepSecret("calendar-1", calendar.linkUrl, { env });
		assert(link, "the calendar's link wasn't kept");
		const linked = await check("calendar", { v: 1, kind: "link", secret: link, may: "read" }, env);
		assert(linked.answer.ok, `calendar: ${JSON.stringify(linked.answer)}`);
		holdsNo(calendar.linkUrl, linked.said + seen(), "what the calendar program or the tool shows");
		ok("the mail and calendar programs open their sign-in with a program's few variables");

		await forgetSecret(ref, { env });
		const gone = await check("mail", mailSettings(mail, ref), env);
		assert(gone.answer.why === "settings" && gone.answer.detail?.includes("key store"), `without the entry, mail: ${JSON.stringify(gone.answer)}`);
		const noCalendar = await check("calendar", { v: 1, kind: "caldav", server: calendar.url, user: "anna", secret: ref, may: "read" }, env);
		assert(noCalendar.answer.why === "settings" && noCalendar.answer.detail?.includes("key store"), `without the entry, calendar: ${JSON.stringify(noCalendar.answer)}`);
		const client = new Client({ name: "smoke", version: "1.0.0" });
		await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(programs, "mail-program.mjs")], env: { ...env, EXXPERTS_APP_SETTINGS: encoded(mailSettings(mail, ref)) }, stderr: "ignore" }));
		const said = await client.callTool({ name: "needs_answer", arguments: {} });
		await client.close();
		assert(said.isError && JSON.stringify(said.content).includes("key store"), `the running mail program said ${JSON.stringify(said.content)}`);
		ok("a sign-in that is gone is told in a sentence, by --check and by the running program");

		fs.writeFileSync(path.join(tools, "hang"), "");
		const started = Date.now();
		const late = await openSecret(ref, { env, timeoutMs: 400 }).then(() => "", (error) => error.message as string);
		assert(late.includes("didn't answer") && Date.now() - started < 3000, `a tool that hangs: ${late} after ${Date.now() - started} ms`);
		assert(await keepSecret(ID, PASSWORD, { env: { ...env, PATH: path.join(folder, "nothing") } }) === null, "kept without a tool");
		ok("a tool that hangs is stopped, and a computer without one has no key store");
	} finally {
		await Promise.all([mail.close(), calendar.close()]);
	}
}

async function realKeyStore() {
	const id = `smoke-${randomUUID()}`;
	const dashed = `-${id}`;
	const mail = await startMailStandIn({ password: PASSWORD, ...sampleDay(ADDRESS) });
	const refs: SecretRef[] = [];
	try {
		for (const [name, secret] of [[id, SECRET], [dashed, "first"], [dashed, "0".repeat(2800)], [id, PASSWORD]]) {
			const ref = await keepSecret(name, secret);
			assert(ref, "this computer's key store didn't keep a secret");
			refs.push(ref);
			assert(await openSecret(ref, { env: trimmed() }) === secret, "this computer's key store gave back another secret");
		}
		const ref = refs.at(-1);
		const good = await check("mail", mailSettings(mail, ref), trimmed());
		assert(good.answer.ok, `mail: ${JSON.stringify(good.answer)}`);
		holdsNo(PASSWORD, good.said, "what the mail program shows");
	} finally {
		for (const ref of refs) await forgetSecret(ref);
		await mail.close();
	}
	if (process.platform !== "win32") for (const ref of refs) await openSecret(ref).then(() => assert(false, "a forgotten secret is still there"), () => {});
	ok(`this computer's own key store (${refs[0].in}) keeps, opens and forgets, and the mail program signs in with it`);
}

// GitHub's Windows takes up to 15 s for its first PowerShell, as long as the app waits for one: that start isn't what is tried here.
if (process.platform === "win32") spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Security"], { stdio: "ignore" });
const guard = setTimeout(() => {
	console.error("The smoke took longer than 60 s.");
	process.exit(1);
}, 60_000);
try {
	await eachComputer();
	await noKeyStore();
	await noWindow();
	await settings();
	// The stand-in is found by name on PATH, which only Linux does here: a Mac's tool has a fixed place, as Windows' has.
	if (process.platform === "linux") {
		await programsWithStandIn();
		await removedAccount();
		await toolsEndWithTheProgram();
	}
	if (process.platform === "darwin" && process.env.EXXPERTS_SMOKE_REAL_KEY_STORE === "1") await realKeychainStates();
	if (process.platform === "win32" || process.env.EXXPERTS_SMOKE_REAL_KEY_STORE === "1") await realKeyStore();
	console.log("everyday key store smoke passed");
} catch (error) {
	console.error(error);
	process.exitCode = 1;
} finally {
	clearTimeout(guard);
	fs.rmSync(folder, { recursive: true, force: true });
}
