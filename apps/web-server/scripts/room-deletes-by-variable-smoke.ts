// A command that names a file by "$HOME", a variable of its own or another command's answer is asked about like one that
// spells the place out. What a room does in its own folder every day stays quiet.
//
// No command here is ever run: in the shell's place stands a tool that only notes that it would have been started, so a
// question that fails to come deletes nothing.
//
// V1  every way the shells here have to name a file in the home: asked once, and the file is named
// V2  where the command doesn't say what the place is: asked, with the words it stands in
// V3  the everyday commands of the room's own folder, with loops, dates and variables: nobody is asked
// V4  the ways of PowerShell and cmd, read from their words alone, so that every computer checks them
// V5  a file of the room named through a variable is known as the room's
// Offline, no browser. Run: npm run smokes -- room-deletes-by-variable
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`deletes by variable smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-deletes-by-variable`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { SMOKE_PLACE: path.join(home, "Papers") });
delete process.env.SMOKE_UNSET;
const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { namingMadeFiles } = await import("../src/command-made-files.js");
const { reachOf } = await import("../src/command-loss.js");

const failures: string[] = [];
const check = (what: string, body: () => void): void => {
	try {
		body();
	} catch (error) {
		failures.push(what);
		console.log(`  FAIL ${what}: ${(error as Error).message.split("\n").slice(0, 12).join(" | ")}`);
	}
};
const done = (what: string, from: number): void => { if (failures.length === from) console.log(`  ok   ${what}`); };

// A room's folder in the home, as most have it.
const folder = path.join(home, "Rooms", "Harbour Survey"), taxes = path.join(home, "Taxes.pdf");
for (const name of ["Taxes.pdf", "Papers/Lease.pdf", "R&D.txt", ...["notes.txt", "Offer.md", "Old/letter.txt", "build/out.js", "a.jpg", "b.jpg"].map((each) => `Rooms/Harbour Survey/${each}`)]) {
	fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
	fs.writeFileSync(path.join(home, name), "made up\n");
}
const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Harbour", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Harbour", source: "manual" }));

let started = 0, asked: string[] = [];
const noShell = { name: "bash", label: "bash", description: "", parameters: {}, execute: async () => { started += 1; return { content: [], details: undefined }; } };
const tool = namingMadeFiles(noShell as never, folder, { off: () => null, notStarted: () => {} } as never, { roomId });
/** What the person would be asked before this command; nothing where it would just start. */
async function questions(command: string): Promise<string[]> {
	asked = [];
	started = 0;
	await tool.execute("run", { command } as never, undefined, undefined, { hasUI: true, ui: { askRun: async (card: { loss?: string }) => { asked.push(card.loss ?? ""); return false; } } } as never).catch(() => {});
	assert.equal(started, asked.length === 0 ? 1 : 0, "it starts only without a question");
	return asked;
}

const TAXES = "“~/Taxes.pdf”", LEASE = "“~/Papers/Lease.pdf”", PAPERS = "“~/Papers”", HOME = `“${home}”`;
const named: [string, string][] = [
	[`rm "$HOME/Taxes.pdf"`, TAXES], ["rm $HOME/Taxes.pdf", TAXES], [`rm -f "\${HOME}/Taxes.pdf"`, TAXES], ["rm ${HOME}/Taxes.pdf", TAXES], [`rm "$HOME"/Taxes.pdf`, TAXES],
	[`rm "$PWD/../../Taxes.pdf"`, TAXES], [`rm "$(pwd)/../../Taxes.pdf"`, TAXES], ["rm `pwd`/../../Taxes.pdf", TAXES], [`rm ~${path.basename(home)}/Taxes.pdf`, TAXES],
	[`F="$HOME/Taxes.pdf"; rm "$F"`, TAXES], [`F=~/Taxes.pdf && rm "$F"`, TAXES], [`D="$HOME"; F="$D/Taxes.pdf"; rm "$F"`, TAXES], [`export D=$HOME\nrm "$D/Taxes.pdf"`, TAXES], [`F="$HOME"; F+="/Taxes.pdf"; rm "$F"`, TAXES],
	[`rm "\${SMOKE_UNSET:-$HOME/Taxes.pdf}"`, TAXES], [`F="$HOME/Taxes.txt"; rm "\${F%.txt}.pdf"`, "“~/*.pdf”"], [`F=/x/Taxes.pdf; rm "$HOME/\${F##*/}"`, TAXES],
	[`rm "$SMOKE_PLACE/Lease.pdf"`, LEASE], [`rm -r "$SMOKE_PLACE"`, PAPERS], [`rm -r "$(dirname "$SMOKE_PLACE")/Papers"`, PAPERS],
	[`for f in Taxes.pdf Other.pdf; do rm "$HOME/$f"; done`, TAXES], [`for d in "$HOME" /nowhere; do rm "$d/Taxes.pdf"; done`, TAXES], ["rm ~/{Taxes,Other}.pdf", TAXES], [`rm "$HOME"/{Taxes,Other}.pdf`, TAXES],
	[`cd "$HOME" && rm Taxes.pdf`, TAXES], ["cd && rm Taxes.pdf", TAXES], [`D=$(cd ../.. && pwd); rm "$D/Taxes.pdf"`, TAXES], [`U=$(dirname "$(dirname "$PWD")"); rm "$U/Taxes.pdf"`, TAXES],
	[`echo gone > "$HOME/Taxes.pdf"`, TAXES], [`cp notes.txt "$HOME/Taxes.pdf"`, TAXES], [`mv notes.txt "$HOME/Taxes.pdf"`, TAXES], [`F=$HOME/Taxes.pdf; sed -i s/m/n/ "$F"`, TAXES], [`tee "$HOME/Taxes.pdf" < notes.txt`, TAXES],
	[`sh -c 'rm "$HOME/Taxes.pdf"'`, TAXES], [`bash -c "rm \\"\\$HOME/Taxes.pdf\\""`, TAXES], [`if [ -f "$HOME/Taxes.pdf" ]; then rm "$HOME/Taxes.pdf"; fi`, TAXES], [`find "$HOME" -name Taxes.pdf -delete`, HOME], [`find "$HOME/Papers" -type f -exec rm {} +`, PAPERS],
	["rm -r ~/*", HOME], [`rm -r "$HOME"/*`, HOME], ["rm -r ../../*", HOME], [`rm "$HOME"/*.pdf`, "“~/*.pdf”"], ["rm ../../R\\&D.txt", "“~/R&D.txt”"], [`rm "$HOME/R&D.txt"`, "“~/R&D.txt”"], [`rm "$HOME/$(date +%Y)/../Taxes.pdf"`, HOME],
	[`python3 -c "import os; os.remove(os.environ['HOME'] + '/Taxes.pdf')"`, TAXES], [`python3 -c "import pathlib; (pathlib.Path.home() / 'Papers' / 'Lease.pdf').unlink()"`, PAPERS], [`node -e "fs.unlinkSync(path.join(os.homedir(), 'Taxes.pdf'))"`, TAXES],
];
const unclear: [string, string][] = [
	[`rm -r "$SMOKE_UNSET/notes"`, "$SMOKE_UNSET/notes"], ["rm -r ${SMOKE_UNSET}/*", "${SMOKE_UNSET}/*"], [`rm "$(python3 pick.py)"`, "$(python3 pick.py)"], [`F=$(ruby pick.rb); rm "$F"`, "$F"],
	[`echo gone > "$SMOKE_UNSET/notes.txt"`, "$SMOKE_UNSET/notes.txt"], [`cd "$SMOKE_UNSET" && rm notes.txt`, "$SMOKE_UNSET"], [`find "$SMOKE_UNSET/x" -delete`, "$SMOKE_UNSET/x"],
];
const quiet = [
	"rm notes.txt", "rm -rf build", "rm -rf ./build ./Old", `rm -rf "$PWD/build"`, `rm "$(pwd)/notes.txt"`, "rm *.jpg", "rm {a,b}.jpg", "find . -name '*.jpg' -delete", `find "$PWD" -name "*.jpg" -exec rm {} +`,
	`for f in *.jpg; do rm "$f"; done`, `for f in *.jpg; do mv "$f" "Old/\${f%.jpg}-1.jpg"; done`, `for f in $(ls *.jpg); do rm "$f"; done`, `ls *.jpg | while read -r f; do rm "$f"; done`, `find . -name '*.jpg' -print0 | while IFS= read -r -d '' f; do rm "$f"; done`,
	`D=$(date +%F); mkdir -p "$D" && mv a.jpg "$D/" && rm b.jpg`, `T=$(mktemp -d); cp a.jpg "$T/"; rm -rf "$T"`, `T=$(mktemp) && sort notes.txt > "$T" && mv "$T" notes.txt`, `trap 'rm -f x.tmp' EXIT; echo 1 > x.tmp`,
	`F=notes.txt; rm "$F"`, `D=build; rm -rf "\${D}"; mkdir "\${D}"`, `OUT="\${OUT:-build}"; rm -rf "$OUT"`, `clean() { rm -rf "$1"; }; clean build`, `rm "$(ls -t *.jpg | head -1)"`, `N=3; rm -f "log-$N.txt" log-$((N+1)).txt`,
	`echo "$HOME" > where.txt; rm where.txt`, `echo "$USER" > who.txt`, `awk '{print $1}' notes.txt > first.txt && rm first.txt`, `cp "$HOME/Taxes.pdf" .`, `cp Offer.md "Offer $(date +%Y).md"`, `printf '%s\\n' a > "$PWD/a.txt"`,
	`cd Old && rm letter.txt`, `cd "$(dirname Old/letter.txt)" && rm letter.txt`, `cat notes.txt Offer.md > all.txt 2>/dev/null; rm all.txt`, `rm -f "$TMPDIR/exxperts-nothing-here"`, "ls ~ > /dev/null; ls .. > /dev/null",
];

if (process.platform !== "win32") {
	process.env.TMPDIR ??= os.tmpdir();
	let from = failures.length;
	for (const [command, names] of named) {
		const said = await questions(command);
		check(command, () => assert.ok(said.length === 1 && said[0]!.includes(names), `asked with ${names}: ${JSON.stringify(said)}`));
	}
	done(`V1 ${named.length} ways to name a file in the home`, from);
	from = failures.length;
	for (const [command, words] of unclear) {
		const said = await questions(command);
		check(command, () => assert.deepEqual(said, [`This deletes or writes over “${words}”, and the command doesn't say where that is. If it lies outside this room's folders, it couldn't be brought back.`]));
	}
	done(`V2 ${unclear.length} places the command doesn't say`, from);
	from = failures.length;
	for (const command of quiet) {
		const said = await questions(command);
		check(command, () => assert.deepEqual(said, []));
	}
	done(`V3 ${quiet.length} everyday commands ask nothing`, from);
}

// The words alone are read from here on, so places are compared as written: by the home's own path, where a Mac's temporary folder is named through a link. Above, a home named through one is asked about too.
Object.assign(process.env, { HOME: home, USERPROFILE: home });
const reached = (command: string) => { const reach = reachOf(command, folder); return { places: [...reach.named, ...reach.over, ...reach.onto, ...reach.aims].map(({ at }) => at), unclear: reach.unclear }; };
let from = failures.length;
for (const command of [
	`Remove-Item "$HOME/Taxes.pdf"`, `Remove-Item "$env:USERPROFILE/Taxes.pdf"`, "ri ${env:USERPROFILE}/Taxes.pdf", `$f = "$HOME/Taxes.pdf"; Remove-Item $f`, `$d = $env:USERPROFILE\nRemove-Item -LiteralPath "$d/Taxes.pdf" -Force`, "Remove-Item (Join-Path $HOME Taxes.pdf)",
	`$p = Join-Path $env:USERPROFILE "Taxes.pdf"; Remove-Item $p`, `Set-Location $HOME; Remove-Item Taxes.pdf`, `"gone" | Out-File "$HOME/Taxes.pdf"`, `del "%USERPROFILE%/Taxes.pdf"`, `set F=%USERPROFILE%/Taxes.pdf& del "%F%"`, `cmd /c 'del "%userprofile%/Taxes.pdf"'`,
	`[IO.File]::Delete("$HOME/Taxes.pdf")`,
]) check(command, () => assert.ok(reached(command).places.includes(taxes), JSON.stringify(reached(command))));
for (const command of [`Remove-Item "$nowhere/notes.txt"`, "Remove-Item $env:SMOKE_UNSET/x -Recurse", `del "%SMOKE_UNSET%/x"`, `$f = & ./pick.exe; Remove-Item $f`]) check(command, () => assert.equal(reached(command).unclear.length > 0, true, JSON.stringify(reached(command))));
for (const command of [
	`Get-ChildItem *.jpg | ForEach-Object { Remove-Item $_.FullName }`, `foreach ($f in Get-ChildItem *.jpg) { Remove-Item $f.FullName }`, `$old = Get-ChildItem *.jpg; $old | Remove-Item`, `$f = "notes.txt"; Remove-Item $f`, `Remove-Item "$PWD/notes.txt"`,
	`$d = Get-Date -Format yyyy; Copy-Item notes.txt "notes $d.txt"`, `Get-ChildItem | Out-File $null`, `for %f in (*.jpg) do del "%f"`,
]) check(command, () => { const { places, unclear: words } = reached(command); assert.deepEqual([places.filter((at) => at !== folder && !at.startsWith(folder + path.sep)), words], [[], []]); });
done("V4 PowerShell and cmd, read from their words", from);

from = failures.length;
check("a file of the room by a variable", () => assert.ok(reachOf(`F="$HOME/Rooms/Harbour Survey/notes.txt"; rm "$F"`, folder).named.some(({ at }) => at === path.join(folder, "notes.txt"))));
done("V5 a file of the room named through a variable", from);

from = failures.length;
check("a long git command", () => {
	const began = performance.now(), many = "-a ".repeat(60);
	assert.ok(reachOf(`git ${many}checkout .`, folder).takes);
	assert.ok(!reachOf(`git ${many}log`, folder).takes);
	assert.ok(performance.now() - began < 1_000, "it takes seconds, and twice as long with each option more");
});
done("V6 a command with many options is read at once", from);

if (failures.length > 0) {
	console.log(`room deletes by variable smoke: FAILED: ${failures.length}`);
	process.exit(1);
}
console.log("room deletes by variable smoke: ok");
process.exit(0);
