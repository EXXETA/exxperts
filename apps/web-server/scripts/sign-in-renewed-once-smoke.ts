// A ChatGPT sign-in is renewed with a token that works once. Several programs may read one auth.json: the app, a second
// window, a long test run. Only one of them renews, the others take what it saved, and one that is stopped in the middle
// leaves the file whole and blocks nobody.
//
// Offline: a made-up sign-in server answers, and every token is made up.

import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const PROVIDER = "openai-codex";
/** How far a program's clock goes on at once: past the end of a sign-in that is good for less, however slow the computer. */
const LATER_MS = 20 * 60_000;

if (process.argv[2] === "--ask") {
	// One program that reads the file: it answers each line it is sent with the key it would use.
	const real = globalThis.fetch;
	globalThis.fetch = async (input, init) => {
		if (!String(input).startsWith("https://auth.openai.com/")) throw new Error("this check reaches nothing else");
		if (process.argv[4] === "holds") { console.log("asking"); await new Promise(() => {}); }
		return real(process.argv[3]!, init);
	};
	const { AuthStorage } = await import("@exxeta/exxperts-runtime");
	if (process.env.LOCKS === "1") {
		// As the app starts: it opens what is locked, and locks what isn't.
		const { lockSavedSignIns, openSavedSignIns } = await import("../src/saved-sign-ins/start.js");
		await openSavedSignIns();
		await lockSavedSignIns();
	}
	const storage = AuthStorage.create();
	console.log("ready");
	// What a program does while it waits: nothing keeps it from being stopped.
	const alive = setInterval(() => {}, 1_000);
	const now = Date.now;
	for await (const line of readline.createInterface({ input: process.stdin })) {
		// The clock of the disk isn't moved: held against a moved one, a lock taken this moment looks like one left behind.
		if (line === "later") Date.now = () => now() + (new Error().stack?.includes("proper-lockfile") ? 0 : LATER_MS);
		else console.log(`key ${(await storage.getApiKey(PROVIDER)) ?? "none"}`);
	}
	clearInterval(alive);
	process.exit(0);
}

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const pass = (label: string) => console.log(`  ok  ${label}`);

const home = fs.mkdtempSync(path.join(os.tmpdir(), "sign-in-renewed-once-"));
const agentDir = path.join(home, "agent"), file = path.join(agentDir, "auth.json");
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });

// The sign-in server: a renewal token works once, and is spent as soon as it arrives, before the answer is on its way.
let current = "renew-0", lasts = 3_600, answersAfter = 400, asked = 0, spentTwice = 0;
let onAsked: () => void = () => {};
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const access = (n: number) => `${part({ alg: "none" })}.${part({ n, "https://api.openai.com/auth": { chatgpt_account_id: "made-up" } })}.x`;
const server = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		asked += 1;
		const n = asked, given = new URLSearchParams(body).get("refresh_token");
		if (given !== current) {
			spentTwice += 1;
			res.writeHead(400, { "content-type": "application/json" }).end('{"error":"refresh_token_reused"}');
			return;
		}
		current = `renew-${n}`;
		const answer = JSON.stringify({ access_token: access(n), refresh_token: current, expires_in: lasts });
		onAsked();
		setTimeout(() => res.writeHead(200, { "content-type": "application/json" }).end(answer), answersAfter);
	});
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

const signIn = (expiresIn: number) => {
	current = "renew-0"; asked = 0; spentTwice = 0; lasts = 3_600; answersAfter = 400;
	fs.writeFileSync(file, JSON.stringify({ [PROVIDER]: { type: "oauth", access: access(0), refresh: current, expires: Date.now() + expiresIn, accountId: "made-up" }, beside: { type: "api_key", key: "stays" } }), { mode: 0o600 });
};
const saved = () => JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, { refresh?: string; access?: string; key?: string }>;

interface Program { child: ChildProcess; line: (starts: string) => Promise<string>; key: () => Promise<string>; later: () => void }
const running = new Set<ChildProcess>();
async function program(holds = false, env: NodeJS.ProcessEnv = {}): Promise<Program> {
	const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "--ask", url, ...(holds ? ["holds"] : [])], {
		env: { ...process.env, ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, ...env }, stdio: ["pipe", "pipe", "inherit"],
	});
	running.add(child);
	const lines: string[] = [], waiting: Array<() => void> = [];
	readline.createInterface({ input: child.stdout! }).on("line", (line) => { lines.push(line); for (const wake of waiting.splice(0)) wake(); });
	const line = async (starts: string) => {
		const until = Date.now() + 60_000;
		for (;;) {
			const at = lines.findIndex((each) => each.startsWith(starts));
			if (at >= 0) return lines.splice(at, 1)[0]!.slice(starts.length).trim();
			check(Date.now() < until, `no "${starts}" from a program within a minute`);
			await new Promise<void>((resolve) => { waiting.push(resolve); setTimeout(resolve, 500); });
		}
	};
	const one: Program = { child, line, key: async () => { child.stdin!.write("go\n"); return line("key "); }, later: () => { child.stdin!.write("later\n"); } };
	await line("ready");
	return one;
}
const stop = async (each: Program, signal: NodeJS.Signals = "SIGKILL") => {
	running.delete(each.child);
	if (each.child.exitCode !== null || each.child.signalCode !== null) return;
	const gone = new Promise((resolve) => each.child.once("exit", resolve));
	each.child.kill(signal);
	await gone;
};

try {
	{
		signIn(-1_000);
		const all = await Promise.all([program(), program(), program(), program()]);
		const keys = await Promise.all(all.flatMap((each) => [each.key()]));
		check(keys.every((key) => key === access(1)), `each program has the one new key, got ${keys.map((key) => key === access(1) ? "new" : key === "none" ? "none" : "another")}`);
		check(asked === 1 && spentTwice === 0, `one of them renews, got ${asked} requests, ${spentTwice} with a spent token`);
		check(saved()[PROVIDER]!.refresh === current && saved().beside!.key === "stays", "the file holds the newest renewal token, and the other keys as they were");
		await Promise.all(all.map((each) => stop(each)));
		pass("four programs at once: one renews, and all four go on with what it saved");
	}
	{
		// The app was open since before: it read the sign-in while that was still good, and nothing told it of the renewal.
		signIn(LATER_MS / 2);
		const app = await program();
		check((await app.key()) === access(0) && Number(asked) === 0, "a key that is still good is used as it is");
		const run = await program();
		app.later();
		run.later();
		check((await run.key()) === access(1), "another program renews it");
		check((await app.key()) === access(1) && asked === 1 && spentTwice === 0, `the app takes the renewed one from the file, got ${asked} requests, ${spentTwice} with a spent token`);
		await Promise.all([stop(app), stop(run)]);
		pass("one that has been open for long takes the renewed key from the file, not the token it remembers");
	}
	{
		// Stopped with the lock in hand, before its request went out.
		signIn(-1_000);
		const run = await program(true), app = await program();
		run.child.stdin!.write("go\n");
		await run.line("asking");
		await stop(run);
		const from = Date.now(), key = await app.key();
		check(key === access(1) && spentTwice === 0, "the next one renews");
		check(Date.now() - from < 5_000, `and doesn't wait for the lock of one that is gone, took ${Date.now() - from} ms`);
		await stop(app);
		pass("stopped before its request went out: the next one renews at once");
	}
	{
		// Killed after the server took the token and before its answer came. Nobody has the new one, so only signing in again
		// helps. What has to hold: the file is whole, everything else in it is there, and nobody waits.
		signIn(-1_000);
		answersAfter = 5_000;
		const run = await program(), app = await program();
		const taken = new Promise<void>((resolve) => { onAsked = resolve; });
		run.child.stdin!.write("go\n");
		await taken;
		await stop(run);
		onAsked = () => {};
		const from = Date.now(), key = await app.key();
		check(key === "none" && Number(spentTwice) === 1, `the token is spent, got ${key === "none" ? "none" : "a key"}, ${spentTwice}`);
		check(Date.now() - from < 5_000 && saved()[PROVIDER]!.refresh === "renew-0" && saved().beside!.key === "stays", "the file is whole, and nobody waits");
		await stop(app);
		pass("killed between the server's yes and its answer: the sign-in is lost, the file is whole and nobody waits");
	}
	if (process.platform === "linux") {
		// The same with the file locked by a key from a played key store. All four find it open and no key yet, so each may make one.
		const store = path.join(home, "store"), tools = path.join(home, "tools");
		for (const folder of [store, tools]) fs.mkdirSync(folder);
		fs.writeFileSync(path.join(tools, "dbus-send"), '#!/bin/sh\necho "   variant       boolean false"\n', { mode: 0o755 }); // portability-ok: only on Linux
		fs.writeFileSync(path.join(tools, "secret-tool"), `#!/bin/sh\naction=$1; for id; do :; done\ncase $action in store) cat > "${store}/$id";; lookup) cat "${store}/$id";; clear) rm -f "${store}/$id";; esac\n`, { mode: 0o755 }); // portability-ok: only on Linux
		const env = { LOCKS: "1", EXXPERTS_KEY_STORE: "on", PATH: `${tools}:${process.env.PATH}` };
		signIn(LATER_MS / 2);
		const all = await Promise.all([program(false, env), program(false, env), program(false, env), program(false, env)]);
		const open = () => ["renew-", "stays", access(0), access(1)].filter((word) => fs.readFileSync(file, "utf8").includes(word));
		check(open().length === 0, `the file is locked, still there: ${open()}`);
		check((await Promise.all(all.map((each) => each.key()))).every((key) => key === access(0)), "each opens what another one locked");
		for (const each of all) each.later();
		const keys = await Promise.all(all.map((each) => each.key()));
		check(keys.every((key) => key === access(1)) && asked === 1 && spentTwice === 0, `one renews and all have it, got ${asked} requests, ${spentTwice} with a spent token`);
		check(open().length === 0, "the renewed one is locked too");
		await Promise.all(all.map((each) => stop(each)));
		const next = await program(false, env);
		check((await next.key()) === access(1), "a new start opens it");
		await stop(next);
		pass(`the same with the file locked, by ${fs.readdirSync(store).length} key(s)`);
	}
	console.log("sign-in renewed once smoke: ok");
} finally {
	for (const child of running) child.kill("SIGKILL");
	server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
