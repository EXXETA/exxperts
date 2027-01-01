// `exxperts` a second time on the same data folder, on another port: two servers would write over each other's notes and
// tasks, so the second leads to the first and doesn't start. Nothing is locked, so nothing ever has to be unlocked.
//
// SC1  while one runs, a second on another port gives a link that signs a browser in to the first, opens it, and ends
// SC2  a copy of the data folder, made while the first runs, starts beside it
// SC3  once the first is gone, killed without a chance to tidy up, the next one starts, on its port or on another
// SC4  the terminal's part alone was killed and the server lives on: the same link, and the process it names ends it
// SC5  another program on the noted port, and a broken note, keep nothing from starting
//
// Run: npm run smokes -- second-copy-refused
import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, smokeHomeEnv, SMOKE_SERVER_SPAWN_TREE_OPTIONS, withoutSignInTokens } from "./smoke-server-process.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-second-copy-")));
const home = path.join(root, "home");
fs.mkdirSync(home);

interface Copy { port: number; pid: number; said(): string; /** The sign-in link it printed. */ link(): string; code(): number | null; ended: Promise<void>; kill(): Promise<void> }
const copies: Copy[] = [];
function start(inHome: string, port: number, more: NodeJS.ProcessEnv = {}, open = false): Copy {
	const env = { ...smokeHomeEnv(inHome), EXXETA_PERSISTENT_AGENTS_ROOT: path.join(inHome, "rooms"), ...more } as NodeJS.ProcessEnv;
	// The token is the folder's own here, as at a person's: a check's own would belong to every folder.
	delete env.EXXPERTS_AUTH_TOKEN;
	const child = spawn(process.execPath, [path.join(repoRoot, "bin", "exxperts.cjs"), ...(open ? [] : ["--no-open"]), "--port", String(port)], { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: root, env }) as ChildProcessWithoutNullStreams;
	let said = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => { said += String(part); });
	const ended = new Promise<void>((resolve) => child.once("close", () => resolve()));
	const copy: Copy = {
		port, pid: child.pid!, ended, said: () => withoutSignInTokens(said), link: () => /http\S+\/auth\/session\?token=\S+/.exec(said)?.[0] ?? "", code: () => child.exitCode,
		kill: async () => {
			if (child.exitCode !== null || child.signalCode !== null) return;
			if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
			else process.kill(-child.pid!, "SIGKILL");
			await ended;
		},
	};
	copies.push(copy);
	return copy;
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
async function runs(copy: Copy, what: string): Promise<void> {
	for (const until = Date.now() + 90_000; Date.now() < until && copy.code() === null; await new Promise((resolve) => setTimeout(resolve, 200))) if (copy.said().includes("exxperts running at")) return;
	throw new Error(`${what}: it didn't start (exit ${copy.code()}):\n${copy.said()}`);
}
const ok = (words: string) => console.log(`  ok  ${words}`);

try {
	const first = start(home, await freePort());
	await runs(first, "the first");
	/** One more on the same folder: it ends by itself, and its link signs a browser in to the one on `port`. */
	const leadsTo = async (port: number, more?: NodeJS.ProcessEnv, open?: boolean): Promise<Copy> => {
		const second = start(home, await freePort(), more, open);
		await Promise.race([second.ended, runs(second, "the second").then(() => { throw new Error("a second one started on the same folder"); }, () => second.ended)]);
		assert(second.code() === 0 && second.said().includes(`exxperts is already running on this computer, with the same rooms, at http://localhost:${port}`), `the second: exit ${second.code()}\n${second.said()}`);
		assert(!second.said().includes("exxperts running at") && !/^\s+at /m.test(second.said()), `it says nothing else: ${second.said()}`);
		assert(await signsIn(second.link(), port), `its link signs in: ${second.said()}`);
		return second;
	};
	const signsIn = async (link: string, port: number): Promise<boolean> => {
		const answer = await fetch(link, { redirect: "manual" });
		return new URL(link).port === String(port) && answer.status < 400 && (answer.headers.get("set-cookie") ?? "").length > 0;
	};
	await leadsTo(first.port);
	const service = start(home, await freePort(), { EXXPERTS_SERVICE: "1" });
	await service.ended;
	assert(service.code() === 1 && service.link() === "", `a service prints no link, and is tried again: exit ${service.code()}\n${service.said()}`);
	if (process.platform === "linux") {
		// Stands in for the person's browser.
		const opener = path.join(root, "xdg-open"), opened = path.join(root, "opened");
		fs.writeFileSync(opener, `#!/bin/sh\nprintf %s "$1" > "${opened}.part" && mv "${opened}.part" "${opened}"\n`, { mode: 0o755 });
		await leadsTo(first.port, { PATH: `${root}${path.delimiter}${process.env.PATH}` }, true);
		for (const until = Date.now() + 10_000; Date.now() < until && !fs.existsSync(opened); await new Promise((resolve) => setTimeout(resolve, 50)));
		const link = fs.readFileSync(opened, "utf8");
		assert(!link.includes("token=") && await signsIn(link, first.port) && !await signsIn(link, first.port), "the browser gets a link that works once");
	}
	ok("SC1 a second one on the same folder leads to the first, and ends");

	const copied = path.join(root, "copied");
	fs.cpSync(home, copied, { recursive: true, filter: (file) => fs.lstatSync(file).isFile() || fs.lstatSync(file).isDirectory() });
	const beside = start(copied, await freePort());
	await runs(beside, "on a copy of the folder");
	await beside.kill();
	ok("SC2 a copy of the folder is another folder");

	await first.kill();
	const note = path.join(home, ".exxperts", "app", "running.json");
	assert((JSON.parse(fs.readFileSync(note, "utf8")) as { port: number }).port === first.port, "what the first noted is still there");
	const next = start(home, await freePort());
	await runs(next, "after a crash, on another port");
	await next.kill();
	const again = start(home, next.port);
	await runs(again, "after a crash, on the same port");
	await again.kill();
	ok("SC3 after a crash the next one starts");

	if (process.platform !== "win32") {
		const orphaned = start(home, await freePort());
		await runs(orphaned, "the next");
		process.kill(orphaned.pid, "SIGKILL");
		// Not ended: the server holds the terminal's output.
		await new Promise((resolve) => setTimeout(resolve, 500));
		const after = await leadsTo(orphaned.port), pid = Number(/If neither is there any more: kill (\d+)/.exec(after.said())?.[1]);
		assert(pid > 1 && pid !== orphaned.pid, `it names the server's process: ${after.said()}`);
		process.kill(pid);
		await orphaned.ended;
		const fresh = start(home, await freePort());
		await runs(fresh, "once that process has ended");
		await fresh.kill();
		ok("SC4 with only the terminal's part gone, the server is still to be reached and to be ended");
	}

	const holder = http.createServer((_req, res) => res.end(JSON.stringify({ ok: true, persona: "x", proof: "0".repeat(64) })));
	await new Promise<void>((resolve) => holder.listen(again.port, "127.0.0.1", resolve));
	const other = start(home, await freePort());
	await runs(other, "with another program on the noted port");
	await other.kill();
	holder.close();
	fs.writeFileSync(note, "{ cut");
	const broken = start(home, await freePort());
	await runs(broken, "with a broken note");
	ok("SC5 nor does another program, or a broken note, keep it from starting");
	console.log("second copy refused smoke passed");
} finally {
	for (const copy of copies) await copy.kill().catch(() => {});
	fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
