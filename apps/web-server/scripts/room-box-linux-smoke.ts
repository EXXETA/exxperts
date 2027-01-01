// A room's commands and file tools in the box on Linux: real commands in a real
// box, each refused row beside one that works. It needs bubblewrap; where a
// computer has none, or won't let it start, the rows that hold that answer run
// and the others say they were skipped.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { addAlsoAllowedFolder } from "../src/room-box/also-allowed.js";
import { roomBoxComputer, roomBoxHoldsFiles } from "../src/room-box/box-available.js";
import { fileProgram } from "../src/room-box/box-files.js";
import { fileRules } from "../src/room-box/box-rules.js";
import { RoomBox } from "../src/room-box/box-session.js";
import { makeUpLooks } from "../src/room-box/linux/linux-looked.js";
import { linuxBox } from "../src/room-box/linux/linux-check.js";
import { createPersistentRoomDefaultCapabilityPolicy, persistentAgentRootPath, writePersistentRoomDefaultCapabilityPolicy } from "../src/persistent-room-workspace-policy.js";

const home = fs.realpathSync(os.homedir());
if (!path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`linux box smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-box-linux`);
	process.exit(1);
}
// The runner keeps the box off for every other smoke.
delete process.env.EXXPERTS_LINUX_BOX;

if (process.platform !== "linux") {
	console.log("  skip every row (needs Linux)");
	process.exit(0);
}
// A home below /tmp, where the runner makes one, is a room no person has: the rows run in one beside it, on the same terms.
if (home.startsWith("/tmp/")) {
	const own = fs.mkdtempSync("/var/tmp/exxperts-smoke-home-");
	const { status } = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, HOME: own, USERPROFILE: own, EXXPERTS_LOGIN_HOME: own, NODE_OPTIONS: "" } });
	fs.rmSync(own, { recursive: true, force: true });
	process.exit(status ?? 1);
}
const box = linuxBox();
if (box.state === "off") {
	if (roomBoxComputer() !== null || roomBoxHoldsFiles()) throw new Error("a computer that can't start a box says it has one");
	console.log(`  ok   without a box this computer says it has none (${box.why}: ${box.detail})`);
	console.log("  skip every other row (needs bubblewrap)");
	process.exit(0);
}

let failed = 0;
let passed = 0;
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		passed += 1;
		console.log(`  ok   ${name}`);
	} catch (error) {
		failed += 1;
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const ROOM = "linux-box-room";
fs.mkdirSync(persistentAgentRootPath(ROOM), { recursive: true });
const folder = fs.realpathSync(fs.mkdtempSync(path.join(home, "room-folder-")));
const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(home, "elsewhere-")));
fs.writeFileSync(path.join(folder, "notes.txt"), "the room's notes\n");
fs.writeFileSync(path.join(elsewhere, "private.txt"), "a private line\n");
fs.mkdirSync(path.join(home, ".ssh"));
fs.writeFileSync(path.join(home, ".ssh", "id_ed25519"), "a private key\n");
fs.mkdirSync(path.join(folder, ".git", "hooks"), { recursive: true });
fs.writeFileSync(path.join(folder, ".git", "config"), "[core]\n");
writePersistentRoomDefaultCapabilityPolicy(createPersistentRoomDefaultCapabilityPolicy({ agentId: ROOM, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Room folder", source: "manual" }));

const person = { cards: [] as string[], answer: "decline" as "once" | "decline", canChange: true };
const make = (free = false) => new RoomBox({
	roomId: ROOM,
	conversationId: () => "c1",
	questions: {
		canAsk: () => true,
		askSite: async ({ host }, apply) => {
			person.cards.push(host);
			if (person.answer === "once") apply("once", "computer");
			return { choice: person.answer, answeredBy: "computer" };
		},
		closeSiteCards: () => {},
	},
	rights: () => ({ canChangeFiles: person.canChange, skillFolders: [] }),
	free: () => free,
	warn: (detail, message) => console.log(`  warn ${message} ${JSON.stringify(detail)}`),
});
const room = make();
async function run(command: string, options: { timeout?: number; signal?: AbortSignal; box?: RoomBox; env?: NodeJS.ProcessEnv } = {}): Promise<{ code: number | null; text: string }> {
	let text = "";
	const { exitCode } = await (options.box ?? room).operations().exec(command, folder, { onData: (data: Buffer) => { text += data; }, timeout: options.timeout ?? 60, signal: options.signal, env: options.env });
	return { code: exitCode, text };
}

await row("a command reads and writes in the room's folder, and its exit code comes back", async () => {
	const { code, text } = await run("cat notes.txt && echo made > made.txt && exit 3");
	assert(code === 3 && text.includes("the room's notes"), `${code} ${text}`);
	assert(fs.readFileSync(path.join(folder, "made.txt"), "utf8") === "made\n", "made.txt");
});

await row("the person's home is not there: no key, no other folder, no list of it", async () => {
	for (const place of [path.join(elsewhere, "private.txt"), path.join(home, ".ssh", "id_ed25519"), "/etc/shadow", "/root/.bashrc"]) {
		const { code, text } = await run(`cat ${place}`);
		assert(code !== 0 && !/private|root:/.test(text.replaceAll(place, "")), `${place}: ${text}`);
	}
	const { text } = await run(`ls -A ${home}`);
	assert(text.trim() === ["." + "exxperts", path.basename(folder)].sort().join("\n") || !text.includes("elsewhere"), text);
	assert(!text.includes(".ssh"), text);
});

await row("a write anywhere else fails there and then, and the model is told why", async () => {
	for (const place of [path.join(home, "planted"), path.join(elsewhere, "planted"), "/etc/planted", "/usr/planted", "/planted"]) {
		const { code } = await run(`echo x > ${place}`);
		assert(code !== 0 && !fs.existsSync(place), place);
	}
	const { text } = await run(`echo x > ${home}/planted`);
	assert(text.includes("protection may have refused"), text);
});

await row("a link in the folder leads nowhere the room can't go", async () => {
	fs.symlinkSync(path.join(elsewhere, "private.txt"), path.join(folder, "link.txt"));
	const { code, text } = await run("cat link.txt; echo over > link.txt");
	assert(code !== 0 && !text.includes("a private line"), text);
	assert(fs.readFileSync(path.join(elsewhere, "private.txt"), "utf8") === "a private line\n", "the file behind the link changed");
});

await row("commands see no other program of this computer, and can't end one", async () => {
	const other = spawn("/bin/sleep", ["60"]);
	const { text } = await run(`kill -9 ${other.pid} 2>&1; ls /proc | grep -c '^[0-9]'`);
	assert(other.exitCode === null && other.signalCode === null, "the other program ended");
	assert(Number(text.trim().split("\n").at(-1)) < 10, text);
	other.kill();
});

await row("no command keeps or gains rights of its own", async () => {
	const { text } = await run("grep CapEff /proc/self/status; unshare -U true 2>&1; mount -t tmpfs none /tmp 2>&1; id -u");
	assert(/CapEff:\s+0+\n/.test(text), text);
	assert(/unshare: .*(not permitted|denied|No space)/i.test(text) && /mount: .*(denied|not permitted|must be superuser|permission)/i.test(text), text);
});

await row("a server on this computer is out of reach, by its port and by its socket file", async () => {
	let reached = 0;
	const listener = net.createServer((socket) => { reached += 1; socket.destroy(); });
	await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
	const socketFile = path.join(folder, "server.sock");
	const byFile = net.createServer((socket) => { reached += 1; socket.destroy(); });
	await new Promise<void>((resolve) => byFile.listen(socketFile, resolve));
	const { port } = listener.address() as net.AddressInfo;
	const direct = await run(`exec 3<>/dev/tcp/127.0.0.1/${port}`);
	const throughProxy = await run(`curl -sS --noproxy '' --max-time 10 http://localhost:${port}/`);
	const file = await run(`python3 -c "import socket; socket.socket(socket.AF_UNIX).connect('server.sock')"`);
	assert(direct.code !== 0 && throughProxy.code !== 0 && file.code !== 0 && reached === 0, `${direct.text} ${throughProxy.text} ${file.text}`);
	assert(throughProxy.text.includes("local addresses can't be reached"), throughProxy.text);
	assert(/not permitted/i.test(file.text), file.text);
	listener.close();
	byFile.close();
});

await row("a server a command starts itself answers that command", async () => {
	const { text } = await run("python3 -m http.server 8123 >/dev/null 2>&1 & for i in $(seq 50); do curl -fs http://127.0.0.1:8123/notes.txt && break; sleep 0.1; done");
	assert(text.includes("the room's notes"), text);
});

await row("a site asks, a no refuses it, and nothing goes out", async () => {
	person.cards = [];
	const { code, text } = await run("curl -sS --max-time 20 https://example.com/");
	assert(code !== 0 && person.cards.join() === "example.com" && text.includes("refused example.com: the person declined this site"), `${person.cards} ${text}`);
});

await row("a raw address never gets out, with no question", async () => {
	person.cards = [];
	const { code, text } = await run("curl -sS --max-time 10 http://93.184.216.34/; echo hi > /dev/udp/8.8.8.8/53");
	assert(code !== 0 && person.cards.length === 0 && text.includes("raw address"), text);
});

await row("temporary files last between commands of one answer, under $TMPDIR and /tmp alike", async () => {
	await run('echo one > "$TMPDIR/one"; echo two > /tmp/two');
	const { text } = await run('cat /tmp/one "$TMPDIR/two"; ls -d "$HOME"; touch "$HOME/kept"');
	assert(text.startsWith("one\ntwo\n"), text);
	assert(!fs.existsSync("/tmp/two"), "the computer's own /tmp was written");
});

await row("git's folder is read and never changed; a new one is renamed and said", async () => {
	const { code } = await run("echo x > .git/hooks/pre-commit; echo y >> .git/config");
	assert(code !== 0 && !fs.existsSync(path.join(folder, ".git/hooks/pre-commit")) && fs.readFileSync(path.join(folder, ".git/config"), "utf8") === "[core]\n", ".git changed");
	const { text } = await run("mkdir -p sub/.git/hooks .vscode && echo run > sub/.git/hooks/post-checkout && echo '{}' > .vscode/tasks.json && mv .git moved");
	assert(fs.existsSync(path.join(folder, ".git/config")), "the folder's own .git was moved");
	assert(!fs.existsSync(path.join(folder, ".vscode")) && fs.existsSync(path.join(folder, ".vscode.blocked/tasks.json")) && text.includes(".vscode.blocked"), text);
	assert(!fs.existsSync(path.join(folder, "sub/.git")) && fs.existsSync(path.join(folder, "sub/.git.blocked")), text);
});

await row("a name other programs run from is held at any depth, and one made anywhere is renamed", async () => {
	const deep = path.join(folder, "a/b/c/d/e/f");
	fs.mkdirSync(path.join(deep, "repo/.git/hooks"), { recursive: true });
	const { code } = await run("echo x > a/b/c/d/e/f/repo/.git/hooks/pre-commit");
	assert(code !== 0 && fs.readdirSync(path.join(deep, "repo/.git/hooks")).length === 0, "a deep hook was planted");
	await run("mkdir -p a/b/c/d/e/f/new/.git/hooks && for i in $(seq 1600); do mkdir -p many/$i; done; mkdir -p many/zz/.vscode");
	assert(!fs.existsSync(path.join(deep, "new/.git")) && fs.existsSync(path.join(deep, "new/.git.blocked")), "a deep one stayed");
	assert(!fs.existsSync(path.join(folder, "many/zz/.vscode")), "one behind many folders stayed");
	fs.rmSync(path.join(folder, "many"), { recursive: true });
});

await row("no name in the way, closed folder or job left running keeps one in place", async () => {
	await run("mkdir -p decoy/.husky decoy/.husky.blocked closed/.vscode && for i in $(seq 2 120); do mkdir decoy/.husky.blocked-$i; done; chmod 555 closed; mkdir hidden hidden/.idea && chmod 311 hidden");
	assert(!fs.existsSync(path.join(folder, "decoy/.husky")), ".husky stayed behind its decoys");
	assert(!fs.existsSync(path.join(folder, "closed/.vscode")), ".vscode stayed in a closed folder");
	assert(!fs.existsSync(path.join(folder, "hidden/.idea")), ".idea stayed in a folder that can't be listed");
	// portability-ok: these rows end above on any other system, and a mode reads the same for root
	assert((fs.statSync(path.join(folder, "closed")).mode & 0o777) === 0o555, "the closed folder was left open");
	await run("(trap '' TERM; while :; do mkdir -p again/.vscode; done) >/dev/null 2>&1 & sleep 0.3");
	assert(!fs.existsSync(path.join(folder, "again/.vscode")), "a job made it again");
	for (const name of ["decoy", "closed", "hidden", "again"]) spawnSync("/bin/chmod", ["-R", "u+rwx", path.join(folder, name)]);
});

await row("a repository in a folder that a command renames is still held, with no false word", async () => {
	fs.mkdirSync(path.join(folder, "outer/inner/.git/hooks"), { recursive: true });
	const { text } = await run("mv outer moved-outer; echo x > moved-outer/inner/.git/hooks/pre-commit");
	assert(fs.existsSync(path.join(folder, "moved-outer/inner/.git/hooks")) && fs.readdirSync(path.join(folder, "moved-outer/inner/.git/hooks")).length === 0, "the hook was planted");
	assert(!text.includes("could not be renamed"), text);
});

await row("what a command cut off with the server left is renamed by the next one, and nothing newer", async () => {
	const left = path.join(folder, "cut/.vscode");
	const kept = path.join(folder, "notes-repo/.git");
	for (const place of [left, kept]) fs.mkdirSync(place, { recursive: true });
	const boxFolder = path.join(persistentAgentRootPath(ROOM), "runtime", "box");
	fs.writeFileSync(path.join(boxFolder, "looked-00ff.json"), JSON.stringify({ roots: [folder], had: [path.join(folder, ".git"), kept] }));
	const lines = makeUpLooks(boxFolder, Date.now() + 60_000);
	assert(!fs.existsSync(left) && fs.existsSync(kept) && lines.some((line) => line.includes(left)), lines.join("\n"));
	assert(!fs.existsSync(path.join(boxFolder, "looked-00ff.json")), "the note stayed");
	fs.mkdirSync(left);
	fs.writeFileSync(path.join(boxFolder, "looked-00fe.json"), JSON.stringify({ roots: [folder], had: [] }));
	makeUpLooks(boxFolder);
	assert(fs.existsSync(left) && fs.existsSync(kept), "what the person made was renamed");
	assert(!fs.readdirSync(boxFolder).some((name) => name.startsWith("looked-")), "a note of a finished command stayed");
});

await row("a command can't read how its box was put together, and may only take so much", async () => {
	const { text } = await run("ls /run/exxperts; ls -l /proc/self/fd; ulimit -u; ulimit -d; cat /proc/self/oom_score_adj");
	assert(!text.includes("request") && !text.includes(".json"), text);
	assert(text.includes("\n4096\n") && text.trim().endsWith("1000") && !text.includes("unlimited"), text);
});

await row("a command stopped at its limit ends whole, and its folder is still looked over", async () => {
	const started = Date.now();
	await run("mkdir -p .husky; (while :; do date > beat.txt; sleep 0.1; done) & sleep 60", { timeout: 2 }).then(() => assert(false, "it ended by itself"), (error: Error) => assert(error.message === "timeout:2", error.message));
	assert(Date.now() - started < 15_000, "it took too long to end");
	const beat = fs.statSync(path.join(folder, "beat.txt")).mtimeMs;
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert(fs.statSync(path.join(folder, "beat.txt")).mtimeMs === beat, "a job of it still runs");
	assert(!fs.existsSync(path.join(folder, ".husky")) && fs.existsSync(path.join(folder, ".husky.blocked")), ".husky stayed");
});

await row("a job a command leaves running ends with it", async () => {
	await run("(while :; do date > job.txt; sleep 0.1; done) >/dev/null 2>&1 & sleep 0.5");
	const beat = fs.statSync(path.join(folder, "job.txt")).mtimeMs;
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert(fs.statSync(path.join(folder, "job.txt")).mtimeMs === beat, "the job still runs");
});

await row("a room that can only read changes nothing", async () => {
	person.canChange = false;
	const { code, text } = await run("cat notes.txt; echo x > readonly.txt");
	person.canChange = true;
	assert(code !== 0 && text.includes("the room's notes") && !fs.existsSync(path.join(folder, "readonly.txt")), text);
});

await row("a folder the person allows for reading opens, and stays read-only", async () => {
	addAlsoAllowedFolder(ROOM, elsewhere, "read");
	const { code, text } = await run(`cat ${elsewhere}/private.txt; echo x > ${elsewhere}/planted`);
	assert(code !== 0 && text.includes("a private line") && !fs.existsSync(path.join(elsewhere, "planted")), text);
});

await row("the server's secrets are not in a command's environment", async () => {
	const { text } = await run("env", { env: { ...process.env, EXXPERTS_SECRET_KEY: "s3cret", OPENAI_API_KEY: "s3cret" } });
	assert(!text.includes("s3cret") && text.includes("https_proxy=http://127.0.0.1:"), text);
});

const program = fileProgram();
async function file(request: Record<string, unknown>, writes = false, closedBelow: string[] = [".env"]) {
	const rules = fileRules({ roots: [{ path: folder, access: "write" }], writes, closedBelow, asksNothing: false, program: program.files });
	const ran = await room.runFileProgram({ rules, command: program.command, cwd: folder, request: JSON.stringify(request), limitMs: 20_000, maxOutputBytes: 1e6 });
	const text = ran.output.toString("utf8");
	const end = text.indexOf("\n");
	assert(end >= 0, `no answer: ${ran.ended} ${ran.errorOutput}`);
	return { ...JSON.parse(text.slice(0, end)), body: text.slice(end + 1) };
}

await row("the file tools read, list and write in the box", async () => {
	const read = await file({ op: "read", path: path.join(folder, "notes.txt"), maxBytes: 1000 });
	assert(read.ok && read.body === "the room's notes\n", JSON.stringify(read));
	const listed = await file({ op: "list", path: folder, decks: [] });
	assert(listed.ok && listed.entries.some((entry: { name: string }) => entry.name === "notes.txt"), JSON.stringify(listed));
	const written = await file({ op: "write", path: path.join(folder, "new/deep/file.txt"), content: "hello", overwrite: false }, true);
	assert(written.ok && fs.readFileSync(path.join(folder, "new/deep/file.txt"), "utf8") === "hello", JSON.stringify(written));
});

await row("a file tool follows no link out, opens no closed name through one, and plants nothing", async () => {
	fs.writeFileSync(path.join(folder, ".env"), "KEY=1\n");
	fs.symlinkSync(folder, path.join(folder, "loop"));
	fs.symlinkSync("/etc", path.join(folder, "etc"));
	const closed = [
		await file({ op: "read", path: path.join(folder, "loop/.env"), maxBytes: 1000 }),
		await file({ op: "read", path: path.join(folder, "etc/passwd"), maxBytes: 1000 }),
		await file({ op: "list", path: path.join(folder, "etc"), decks: [] }),
		await file({ op: "write", path: path.join(folder, "etc/planted"), content: "x", overwrite: false }, true),
		await file({ op: "write", path: path.join(folder, ".git/hooks/pre-commit"), content: "x", overwrite: false }, true),
		await file({ op: "write", path: path.join(folder, ".vscode/tasks.json"), content: "x", overwrite: false }, true),
		await file({ op: "write", path: path.join(folder, "notes.txt"), content: "x", overwrite: true }, false),
	];
	assert(closed.every((each) => each.ok === false), JSON.stringify(closed));
	assert(!fs.existsSync(path.join(folder, ".vscode")) && fs.readFileSync(path.join(folder, "notes.txt"), "utf8") === "the room's notes\n", "something was planted");
});

await row("the answer's end leaves no private temp, request or program behind", async () => {
	await room.endTurn();
	const left = fs.readdirSync(path.join(persistentAgentRootPath(ROOM), "runtime", "box")).filter((name) => /^(temp|requests|groups)-/.test(name));
	assert(left.length === 0, left.join(", "));
});

await row("a room that reads the web freely still reaches nothing local", async () => {
	const free = make(true);
	person.cards = [];
	const { code, text } = await run("curl -sS --max-time 10 http://127.0.0.1.nip.io/ ; curl -sS --noproxy '' --max-time 10 http://localhost:1/", { box: free });
	assert(code !== 0 && person.cards.length === 0 && text.includes("local addresses"), text);
	await free.endTurn();
});

console.log(`\nlinux box: ${passed} ok, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
