// Whatever a room's command deletes or writes over comes back, byte for byte, by the real programs of this computer:
// each shell and language that is here takes files away in its own way, and one press brings them back.
//
// D1  every way of deleting this computer has: the folder is as it was after Undo all
// D2  every way of writing over a file, in place or by a new one with its name
// D3  a whole folder with a thousand files, hidden folders and files, what a build left, a very large file
// D4  a script that says nothing of what it deletes
// D5  what the app can't keep is asked about before the command runs; a no and nobody there run nothing
// D6  the same without clones or second names on the disk (a folder on another disk), where there is one: SMOKE_OTHER_DISKS
// D8  the file tool writes over a file too large to read
// D7  30 days, whatever the size: a later command drops nothing of it, and the room hears when the space isn't free yet
//
// It deletes files in the home it runs under, so it refuses to start anywhere but the throwaway home of `npm run smokes`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FilesChanged, FileStep, FilesUndone } from "../src/room-folder-shapes.js";
import { SMOKE_SERVER_AUTH_ENV, symlinkOrSkip } from "./smoke-server-process.js";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`deleted comes back smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-deleted-comes-back`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);
const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { createRoomCommandTools, plainShell } = await import("../src/room-command-tool.js");
const { failedStep } = await import("../src/room-file-steps.js");
const { deletedFiles } = await import("../src/room-file-versions.js");
await import("../src/room-files-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

const ok = (what: string) => console.log(`  ok   ${what}`);
const windows = process.platform === "win32";
const has = (program: string, ...args: string[]): boolean => spawnSync(program, args.length ? args : ["--version"], { stdio: "ignore" }).status === 0;
const PWSH = process.env.SMOKE_PWSH ?? (windows ? "powershell" : "pwsh");
const python = ["python3", "python"].find((name) => has(name));

let rooms = 0, folder = "", roomId = "", asked: { command: string; loss?: string }[] = [], answer = true;
const at = (name: string) => path.join(folder, ...name.split("/"));
function room(where: string): void {
	folder = fs.realpathSync(fs.mkdtempSync(path.join(where, "Harbour Survey-")));
	roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: `Harbour ${++rooms}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Harbour", source: "manual" }));
}
const put = (name: string, content: string | Buffer, mode = 0o644) => {
	fs.mkdirSync(path.dirname(at(name)), { recursive: true });
	fs.writeFileSync(at(name), content, { mode });
	fs.utimesSync(at(name), new Date(Date.now() - 40 * 86_400_000), new Date(Date.now() - 40 * 86_400_000));
};
const film = crypto.randomBytes(25_000_000), many = Array.from({ length: 1_000 }, (_, at) => crypto.randomBytes(900 + at));
/** What a person's folder holds, and what no list shows. */
function plant(): void {
	for (const name of fs.readdirSync(folder)) fs.rmSync(at(name), { recursive: true, force: true });
	put("Offer.docx", crypto.randomBytes(5_000));
	put("notes.txt", "one\ntwo\n");
	put("My film (1).mov", film);
	put("Old/letter.txt", "Dear all\n");
	put("Old/deep/photo.jpg", crypto.randomBytes(300_000));
	put("keep.txt", "stays\n");
}
const standing = (): Record<string, string> => Object.fromEntries(fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((each) => each.isFile()).map((each) => {
	const place = path.join(each.parentPath, each.name);
	return [path.relative(folder, place).split(path.sep).join("/"), crypto.createHash("sha1").update(fs.readFileSync(place)).digest("hex")];
}).sort(([a], [b]) => a!.localeCompare(b!)));

let calls = 0, said = "";
async function run(command: string, there = true): Promise<FileStep | null> {
	const id = `run-${++calls}`;
	const tool = createRoomCommandTools(folder, undefined, () => null, plainShell(), () => {}, undefined, () => [], { roomId }).tools[0]!;
	const ctx = there ? { hasUI: true, ui: { askRun: async (card: { command: string; loss?: string }) => { asked.push(card); return answer; } } } : undefined;
	said = "";
	try {
		const result = await tool.execute(id, { command } as never, undefined, undefined, ctx as never);
		said = result.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
		return (result.details as { fileStep?: FileStep })?.fileStep ?? null;
	} catch (error) {
		said = (error as Error).message;
		return failedStep(id).fileStep ?? null;
	}
}
async function ask<T>(method: "GET" | "POST", route: string, sent: Record<string, unknown>): Promise<T> {
	const query = method === "GET" ? `?${new URLSearchParams(sent as Record<string, string>)}` : "";
	const got = await app.inject({ method, url: `/api/persistent-agents/${roomId}/folder/${route}${query}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files" }, ...(method === "POST" ? { payload: sent } : {}) });
	assert.equal(got.statusCode, 200, got.body);
	return got.json() as T;
}
const undo = (step: FileStep) => ask<FilesUndone>("POST", "changes", { steps: [step.id], to: "before" });

/** Runs the command, and brings all of it back. `asks`: how often the person was asked. */
async function comesBack(what: string, command: string, { changes = true, asks = 0 } = {}): Promise<FileStep> {
	const before = standing();
	asked = [];
	const step = await run(command);
	if (changes) assert.notDeepEqual(standing(), before, `${what} did something: ${said.slice(0, 400)}`);
	assert.equal(asked.length, asks, `${what} asked ${JSON.stringify(asked)}`);
	assert.ok(step, `${what} has its changes noted: ${said.slice(0, 400)}`);
	const seen = await ask<FilesChanged>("GET", "changes", { steps: step.id });
	assert.deepEqual(seen.files.filter((file) => file.lost).map((file) => file.path), [], `${what} loses nothing`);
	const { left } = await undo(step);
	assert.deepEqual(left, [], what);
	const now = standing();
	for (const name of Object.keys(before)) assert.equal(now[name], before[name], `${what}: ${name} is as it was`);
	return step;
}

const ps = (words: string) => `'${PWSH}' -NoProfile -NonInteractive -Command '${words.replaceAll("'", "'\\''")}'`;
const taking: [string, string, boolean?][] = [
	["rm", `rm Offer.docx "My film (1).mov"`], ["rm -rf", "rm -rf Old notes.txt"], ["rm with a pattern", "rm *.txt *.mov"], ["everything", "rm -rf ./*"],
	["find -delete", "find . -name '*.mov' -delete; find Old -type f -exec rm {} +"], ["xargs", "ls | grep -v keep | tr '\\n' '\\0' | xargs -0 rm -rf"],
	["unlink", "unlink notes.txt"], ["shred", "shred -u notes.txt 'My film (1).mov'", has("shred")],
	["a loop", `for f in *; do [ "$f" = keep.txt ] || rm -r "$f"; done`], ["cd first", "cd Old/deep && rm photo.jpg && cd .. && rm letter.txt"],
	["gzip", "gzip notes.txt Old/letter.txt"], ["mv onto another", `mv -f notes.txt "My film (1).mov"`], ["mv out of the folder", `mkdir -p "${home}/Elsewhere" && mv Old "My film (1).mov" "${home}/Elsewhere/" && rm -rf "${home}/Elsewhere"`],
	["a name with a backslash", "rm My\\ film\\ \\(1\\).mov"], ["a variable", `D=Ol; rm -r "\${D}d"`],
	["Python", `${python} -c "import os,shutil; os.remove('My film (1).mov'); shutil.rmtree('Old')"`, python !== undefined],
	["pathlib", `${python} - <<'X'\nimport pathlib\nfor each in pathlib.Path('.').rglob('*'):\n    if each.is_file() and each.name != 'keep.txt': each.unlink()\nX`, python !== undefined],
	["Node", `node -e "fs.rmSync('Old',{recursive:true});fs.unlinkSync('My film (1).mov')"`],
	["Perl", `perl -e 'unlink "notes.txt", "My film (1).mov"'`, has("perl")], ["Ruby", `ruby -e 'File.delete("notes.txt")'`, has("ruby")],
	["rsync", "mkdir -p Empty && rsync -a --delete Empty/ Old/", has("rsync")], ["git clean", "git init -q . && git clean -fdxq -e keep.txt", has("git")],
];
const powershell: [string, string][] = [
	["Remove-Item", `Remove-Item -LiteralPath "My film (1).mov", "notes.txt"`], ["Remove-Item -Recurse -Force", "Remove-Item Old -Recurse -Force"], ["Get-ChildItem piped on", `Get-ChildItem -Recurse -File | Where-Object Name -ne "keep.txt" | Remove-Item -Force`],
	["its short names", "ri notes.txt; del Offer.docx; rd Old -Recurse; erase 'My film (1).mov'"], [".NET", `[IO.File]::Delete("$PWD/My film (1).mov"); [IO.Directory]::Delete("$PWD/Old", $true)`], ["Move-Item over a file", `Move-Item notes.txt "My film (1).mov" -Force`],
	["Clear-Content", "Clear-Content notes.txt; Set-Content -Path Old/letter.txt -Value gone"], ["Set-Content", `Set-Content "My film (1).mov" "gone"`], ["Out-File", `"gone" | Out-File "My film (1).mov"`],
];
const cmd: [string, string][] = [["del", `del /f /q notes.txt "My film (1).mov"`], ["rd /s /q", "rd /s /q Old"], ["robocopy /mir", "mkdir Empty & robocopy Empty Old /mir"], ["move /y", `move /y notes.txt "My film (1).mov"`]];
/** Git Bash makes a path of a word like "/d" and quotes in its own way, so there cmd reads its line as if it were typed. */
const inCmd = (words: string): string => (plainShell().kind === "bash" ? `cmd.exe <<'X'\n${words}\nX` : `cmd.exe /d /c '${words}'`);
const over: [string, string, boolean?][] = [
	["a redirect", `echo gone > "My film (1).mov"; : > notes.txt`], ["an append", `echo more >> "My film (1).mov"`], ["sed -i", "sed -i.bak s/one/three/ notes.txt && rm notes.txt.bak"],
	["cp", `cp notes.txt "My film (1).mov"`], ["cp into a folder", "mkdir New && echo x > New/letter.txt && cp New/letter.txt Old/ && cp -r New/. Old/deep/ && cp keep.txt Old/letter.txt"], ["dd", `dd if=keep.txt of="My film (1).mov" conv=notrunc 2>/dev/null`],
	["truncate", `truncate -s 10 "My film (1).mov"`, has("truncate")], ["tee", `echo x | tee "My film (1).mov" notes.txt`],
	["Python", `${python} -c "open('My film (1).mov','r+b').write(b'gone')"`, python !== undefined], ["saved anew under its name", `${python} -c "import os; open('n','wb').write(b'x'); os.replace('n','My film (1).mov')"`, python !== undefined],
	["written over, then deleted", `echo x > "My film (1).mov"; rm "My film (1).mov"`],
];

try {
	room(home);
	const shells = plainShell().kind;
	const waysOf = async (list: [string, string, boolean?][], how = (words: string) => words) => {
		const done: string[] = [], failed: string[] = [];
		for (const [what, words, here = true] of list) {
			if (!here) continue;
			plant();
			await comesBack(what, how(words)).then(() => done.push(what), (error: Error) => failed.push(`${what}: ${error.message.slice(0, 500)}`));
		}
		// One way that loses something says nothing of the others: all of them are tried first.
		assert.deepEqual(failed, []);
		return done.join(", ");
	};
	if (shells === "bash") ok(`D1 ${await waysOf(taking)}`);
	const inPowerShell = shells === "powershell" ? (words: string) => words : has(PWSH, "-NoProfile", "-Command", "exit 0") ? ps : null;
	if (inPowerShell) ok(`D1 PowerShell: ${await waysOf(powershell, inPowerShell)}`);
	if (windows) ok(`D1 cmd: ${await waysOf(cmd, inCmd)}`);
	if (shells === "bash") ok(`D2 ${await waysOf(over)}`);

	if (shells === "bash") {
		plant();
		for (const [index, bytes] of many.entries()) put(`Photos/${index % 7}/IMG_${index}.jpg`, bytes);
		const big = await comesBack("a thousand files", "rm -r Photos");
		assert.deepEqual(big.files.map(({ path: name, did, files }) => ({ path: name, did, files })), [{ path: "Photos", did: "deleted", files: 1_000 }]);
		const pattern = await comesBack("hundreds beside others", "rm Photos/*/IMG_*1.jpg Photos/*/IMG_*2.jpg Photos/*/IMG_*3.jpg");
		assert.equal(pattern.files.reduce((sum, file) => sum + (file.files ?? 1), 0), 300);
		put(".env", "KEY=synthetic\n");
		put(".vault/index/a.json", "{}");
		put(".vault/big.bin", film);
		put("build/report.pdf", crypto.randomBytes(9_000));
		put("build/data.bin", crypto.randomBytes(9_000));
		put("node_modules/left/index.js", "x");
		await comesBack("a hidden folder", "rm -rf .vault");
		await comesBack("part of a hidden folder", "rm -rf .vault/index");
		await comesBack("a file of keys", "rm .env");
		await comesBack("a file of keys written over", "echo KEY=gone > .env");
		put(".draft.csv", film.subarray(0, 2_000_000));
		for (const [how, command] of [["deleted", "rm .draft.csv"], ["deleted by a program", `node -e 'fs.unlinkSync(".draft.csv")'`], ["written over", "echo gone > .draft.csv"], ["given another name", "mv .draft.csv draft.csv"]] as const) {
			const step = await comesBack(`a large hidden file ${how}`, command);
			assert.equal(step.files.length, 1, `a large hidden file ${how} is told`);
		}
		await comesBack("what a build left", "rm -rf build");
		await comesBack("all of it, hidden ones too", "find . -mindepth 1 -not -path './node_modules*' -delete");
		const sparse = fs.openSync(at("Disk image.img"), "w");
		fs.ftruncateSync(sparse, 6 * 1024 ** 3);
		fs.writeSync(sparse, "begins", 0);
		fs.closeSync(sparse);
		const large = fs.statSync(at("Disk image.img"));
		const image = await run(`rm "Disk image.img"`);
		assert.match(said, /kept for 30 days under Deleted files in the room's Files, so the 6,4\d\d MB it took aren't free yet/);
		assert.equal((await undo(image!)).left.length, 0);
		assert.equal(fs.statSync(at("Disk image.img")).size, large.size);
		fs.rmSync(at("Disk image.img"));
		ok("D3 a thousand files at once, hidden folders, keys, what a build left, and six gigabytes");

		plant();
		if (python) {
			for (const [index, bytes] of many.slice(0, 40).entries()) put(`Photos/IMG_${index}.JPG`, Buffer.concat([bytes, film.subarray(0, 11_000_000)]));
			put("shrink.py", "import pathlib\nfor each in pathlib.Path('Photos').rglob('*.JPG'):\n    each.write_bytes(each.read_bytes()[:100])\n");
			await comesBack("a script that writes over every picture", `${python} shrink.py`);
			fs.rmSync(at("Photos"), { recursive: true });
		}
		put("tidy.py", "import os\nos.remove('My film (1).mov')\nos.remove('Old/letter.txt')\n");
		if (python) await comesBack("a script", `${python} tidy.py`);
		fs.mkdirSync(path.join(home, "tools"), { recursive: true });
		fs.writeFileSync(path.join(home, "tools", "tidy"), "#!/bin/sh\nrm 'My film (1).mov' notes.txt\nrm -r Old\n", { mode: 0o755 }); // portability-ok: only where bash runs the commands
		await comesBack("a program from elsewhere", `"${home}/tools/tidy"`);
		ok("D4 a script and a program that say nothing of it");

		fs.writeFileSync(path.join(home, "Taxes.pdf"), "mine");
		asked = [];
		answer = false;
		assert.equal(await run(`rm ../Taxes.pdf notes.txt`), null);
		assert.deepEqual([asked.map(({ loss }) => loss), fs.existsSync(path.join(home, "Taxes.pdf")), fs.existsSync(at("notes.txt"))], [[`This could delete or change “${path.join("~", "Taxes.pdf")}”. Exxperts can't keep a copy of that, so it couldn't be brought back.`], true, true]);
		assert.match(said, /^The user declined this command\./);
		assert.equal(await run("rm ../Taxes.pdf", false), null);
		assert.deepEqual([fs.existsSync(path.join(home, "Taxes.pdf")), /there is no user here/.test(said)], [true, true]);
		for (const other of ["echo gone > ../Taxes.pdf", "cp notes.txt ../Taxes.pdf", "mv notes.txt ../Taxes.pdf"]) await run(other);
		assert.deepEqual([asked.length, fs.readFileSync(path.join(home, "Taxes.pdf"), "utf8")], [4, "mine"]);
		answer = true;
		await run("rm ../Taxes.pdf notes.txt");
		assert.deepEqual([fs.existsSync(path.join(home, "Taxes.pdf")), fs.existsSync(at("notes.txt"))], [false, false], "a yes runs it");
		asked = [];
		plant();
		fs.writeFileSync(path.join(home, "Taxes2.pdf"), "mine");
		for (const quiet of ["cat notes.txt", "ls -la ..", "rm -f /tmp/exxperts-nothing-here", "wc -l Old/letter.txt > count.txt", "cp ../Taxes2.pdf . && mv ../Taxes2.pdf Old/", "mkdir -p out && mv out out2 && rmdir out2"]) await run(quiet);
		assert.deepEqual(asked, [], "nothing else asks");
		// A home folder that is a link, or a temporary folder with two names as on a Mac: the same places, spelled another way.
		const linked = `${home}-link`;
		plant();
		fs.writeFileSync(path.join(home, "Taxes2.pdf"), "mine");
		if (symlinkOrSkip(home, linked, "deleted comes back smoke", "a home folder that is a link", "dir")) {
			const spelled = process.env.HOME;
			try {
				process.env.HOME = linked;
				answer = false;
				for (const [at, command] of [`rm ../Taxes2.pdf notes.txt`, `rm "${linked}/Taxes2.pdf"`, "rm ~/Taxes2.pdf"].entries()) {
					assert.equal(await run(command), null);
					assert.deepEqual([asked.length, (asked as { loss?: string }[]).at(-1)?.loss?.includes(`“${path.join("~", "Taxes2.pdf")}”`)], [at + 1, true], command);
				}
				process.env.HOME = spelled;
				const there = path.join(linked, path.relative(home, folder));
				await comesBack("a file of the room by another way to it", `rm "${there}/notes.txt" && rm -r "${there}/Old"`);
				await comesBack("a file of the room written over by another way to it", `printf new > "${there}/My film (1).mov"`);
			} finally {
				process.env.HOME = spelled;
				fs.unlinkSync(linked);
			}
		}
		if (windows) {
			// Git Bash's way to write a drive, and the short name Windows gives a long one: each is the same place.
			const taxes = path.join(home, "Taxes of this year.pdf"), bash = (place: string) => `/${place[0]!.toLowerCase()}${place.slice(2).replaceAll("\\", "/")}`;
			const short = (place: string) => spawnSync("cmd.exe", ["/d", "/c", `for %I in ("${place}") do @echo %~sI`], { encoding: "utf8", windowsVerbatimArguments: true }).stdout.trim();
			plant();
			fs.writeFileSync(taxes, "mine");
			answer = false;
			for (const [what, there] of [["as Git Bash writes it", bash(taxes)], ["by its short name", short(taxes)]] as const) {
				asked = [];
				assert.equal(await run(`rm "${there}"`), null, what);
				assert.deepEqual([asked.length, fs.existsSync(taxes)], [1, true], `a file outside, ${what}: ${there}`);
			}
			answer = true;
			await comesBack("a file of the room written over, as Git Bash writes it", `printf new > "${bash(at("My film (1).mov"))}"`);
			await comesBack("a file of the room written over, by its short name", `printf new > "${short(at("My film (1).mov"))}"`);
		}
		ok("D5 what can't be kept is asked about, and a no runs nothing");
	}

	const kept = deletedFiles(roomId).length;
	plant();
	await run(shells === "bash" ? "rm Offer.docx" : "Remove-Item Offer.docx");
	assert.equal(deletedFiles(roomId).length, kept + 1);
	ok("D7 nothing kept is dropped for something newer");

	put("Log.txt", Buffer.alloc(70 * 1024 * 1024, "line\n"));
	const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
	const write = createPersistentRoomWorkspaceTools(policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId)!).find((tool) => tool.name === "write")!, was = standing();
	const wrote = await write.execute("write-1", { path: "Log.txt", content: "new\n", overwrite: true } as never, undefined, undefined, undefined as never);
	assert.equal(fs.readFileSync(at("Log.txt"), "utf8"), "new\n");
	assert.deepEqual((await undo((wrote.details as { fileStep: FileStep }).fileStep)).left, []);
	assert.deepEqual(standing(), was);
	ok("D8 the file tool keeps what it writes over, also a file too large to read");

	for (const other of (process.env.SMOKE_OTHER_DISKS ?? "").split(path.delimiter).filter(Boolean)) {
		room(other);
		ok(`D6 on ${other}: ${await waysOf(taking.filter(([what]) => !what.includes("out of the folder")))}, ${await waysOf(over)}`);
		plant();
		for (const [index, bytes] of many.entries()) put(`Photos/${index % 7}/IMG_${index}.jpg`, bytes);
		await comesBack("a thousand files", "rm -r Photos");
		fs.rmSync(folder, { recursive: true, force: true });
	}
	console.log("room deleted comes back smoke: ok");
} finally {
	await app.close();
}
process.exit(0);
