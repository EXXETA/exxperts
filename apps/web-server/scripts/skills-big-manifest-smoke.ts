// A SKILL.md of 50 MB in the library: what runs on every turn and every pick
// (the room's skills index, the pick's first part) reads only the head of it the
// room can use, counted in the bytes read from SKILL.md files; read_skill
// reading on past that head still reads on, from the line asked.
// Hermetic: temp HOME, module-level, no server.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-skills-big-manifest-"));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(tempHome, "rooms");

const failures: string[] = [];
function check(condition: unknown, message: string): void {
	if (!condition) failures.push(message);
	console.log(`${condition ? "ok  " : "FAIL"} ${message}`);
}

// Bytes read from any file named SKILL.md, however it is read.
const manifestFds = new Set<number>();
let manifestBytes = 0;
const isManifest = (file: unknown) => typeof file === "string" && path.basename(file) === "SKILL.md";
const realOpenSync = fs.openSync;
const realReadSync = fs.readSync;
const realReadFileSync = fs.readFileSync;
const realCloseSync = fs.closeSync;
(fs as any).openSync = (file: fs.PathLike, ...rest: any[]) => {
	const fd = (realOpenSync as any)(file, ...rest);
	if (isManifest(String(file))) manifestFds.add(fd);
	return fd;
};
(fs as any).closeSync = (fd: number) => {
	manifestFds.delete(fd);
	return realCloseSync(fd);
};
(fs as any).readSync = (fd: number, ...rest: any[]) => {
	const read = (realReadSync as any)(fd, ...rest);
	if (manifestFds.has(fd)) manifestBytes += read;
	return read;
};
(fs as any).readFileSync = (file: any, ...rest: any[]) => {
	const read = (realReadFileSync as any)(file, ...rest);
	if ((typeof file === "number" && manifestFds.has(file)) || isManifest(typeof file === "number" ? undefined : String(file))) manifestBytes += Buffer.byteLength(read);
	return read;
};
const bytesOf = (run: () => unknown): number => {
	const before = manifestBytes;
	run();
	return manifestBytes - before;
};

const { enablePersistentRoomSkill, effectiveEnabledSkills } = await import("../src/persistent-room-skill-settings.js");
const { readLibrarySkill, roomSkillEntries } = await import("../src/skills-executable.js");
const { resolveLibrarySkillManifest, skillLibraryFingerprint } = await import("../src/skills-library.js");
const { loadRoomSkill, SKILL_INSTRUCTIONS_MAX_CHARS } = await import("../src/persistent-room-skill-tool.js");
const { resolveSkillPick } = await import("../src/skill-pick.js");
const { sha256 } = await import("../src/skills-store.js");

const MB = 1024 * 1024;
// What one read of the library may take of one SKILL.md: the head the room can use (its first part, at most four bytes a character, and the front matter), never the file.
const HEAD = 1 * MB;
// A turn reads the library a few times (the room's entries, then each skill's), each read the head: a bound that never grows with the file.
const TURN_BOUND = 8 * HEAD;
const skills = path.join(tempHome, ".exxperts", "agent", "skills");
const write = (name: string, text: string) => {
	fs.mkdirSync(path.join(skills, name), { recursive: true });
	fs.writeFileSync(path.join(skills, name, "SKILL.md"), text);
};
// 50 MB of numbered lines of 100 characters: line 1 is the first line after the front matter.
const lineOf = (n: number) => `Line ${String(n).padStart(8, "0")}: ${"follow the step as written ".repeat(4)}`.slice(0, 99);
const lines = Array.from({ length: Math.ceil((50 * MB) / 100) }, (_, i) => lineOf(i + 1));
write("big-guide", `---\nname: big-guide\ndescription: A very long guide.\n---\n\n${lines.join("\n")}\n`);
write("small-guide", "---\nname: small-guide\ndescription: A short one.\n---\n\nOne step.\n");
const bigSize = fs.statSync(path.join(skills, "big-guide", "SKILL.md")).size;
console.log(`big-guide's SKILL.md: ${(bigSize / MB).toFixed(1)} MB, ${lines.length} lines`);

const room = "big-manifest-room";
check(enablePersistentRoomSkill(room, "big-guide", skillLibraryFingerprint).ok && enablePersistentRoomSkill(room, "small-guide", skillLibraryFingerprint).ok, "both skills are on in the room");

// --- A turn: the room's skills, each one's description and version mark, as room-socket reads them for the index ---
let indexed: string[] = [];
const turn = bytesOf(() => {
	indexed = effectiveEnabledSkills(roomSkillEntries(room), skillLibraryFingerprint).map((skill) => {
		const manifest = resolveLibrarySkillManifest(skill.name);
		return `${skill.name}:${manifest?.description}:${manifest ? manifest.version.slice(0, 12) : ""}`;
	});
});
check(turn <= TURN_BOUND, `a turn reads a few heads of the room's SKILL.md files, never a whole one, got ${(turn / MB).toFixed(1)} MB`);
check(indexed.some((line) => line.startsWith("big-guide:A very long guide.:")) && indexed.some((line) => line.startsWith("small-guide:A short one.:")), `the index has both skills with their descriptions, got ${JSON.stringify(indexed)}`);
const small = readLibrarySkill("small-guide");
check(small && !("unreadable" in small) && small.version === sha256(fs.readFileSync(path.join(skills, "small-guide", "SKILL.md"), "utf-8")), "a SKILL.md read whole keeps its version as before: the hash of the file");

// --- A pick: the first part and the line on reading on ---
let instructions = "";
const pick = bytesOf(() => {
	const picked = resolveSkillPick(room, "/big-guide do it", readLibrarySkill);
	instructions = picked?.outcome === "loaded" ? picked.instructions : JSON.stringify(picked);
});
// A pick reads the library twice (the skill, then the room's entries), each read the head.
check(pick <= 4 * HEAD, `a pick reads heads of the SKILL.md, never the file, got ${(pick / MB).toFixed(1)} MB`);
const firstPartLines = Math.floor((SKILL_INSTRUCTIONS_MAX_CHARS + 1) / 100);
check(instructions.startsWith(`${lineOf(1)}\n`) && instructions.includes(`\n${lineOf(firstPartLines)}\n`) && !instructions.includes(lineOf(firstPartLines + 1)), `the pick gives lines 1 to ${firstPartLines}, got ${instructions.slice(0, 120)} … ${instructions.slice(-300)}`);
check(instructions.endsWith(`The instructions go on past line ${firstPartLines}: read the rest with read_skill for "big-guide" from line ${firstPartLines + 1}.`), `the pick ends with the line on reading on, got ${JSON.stringify(instructions.slice(-160))}`);

// --- read_skill reading on: the lines asked, from wherever they are ---
const deep = 400_000;
const readOn = loadRoomSkill(room, "big-guide", readLibrarySkill("big-guide"), deep);
check(readOn.outcome === "ok" && readOn.part.from === deep && readOn.part.text.startsWith(`${lineOf(deep)}\n`) && readOn.part.lines === lines.length && readOn.part.next === deep + firstPartLines, `read_skill from line ${deep} reads lines ${deep} to ${deep + firstPartLines - 1} of ${lines.length}, got ${readOn.outcome === "ok" ? `${readOn.part.from}-${readOn.part.to} of ${readOn.part.lines}` : JSON.stringify(readOn)}`);
const pastEnd = loadRoomSkill(room, "big-guide", readLibrarySkill("big-guide"), lines.length + 1);
check(pastEnd.outcome === "past-end" && pastEnd.lines === lines.length, `past the last line there is nothing, got ${JSON.stringify(pastEnd)}`);

// --- A front matter longer than the head: its by-hand mark past the head is never lost, so the skill is never offered to the model by itself ---
const longNotes = Array.from({ length: Math.ceil((2 * MB) / 50) }, (_, i) => `  note ${String(i).padStart(7, "0")}: ${"keep this in mind ".repeat(2)}`).join("\n");
write("long-front", `---\nname: long-front\ndescription: A by-hand skill with long notes.\nnotes: |\n${longNotes}\ndisable-model-invocation: true\n---\n\nPicked by hand only.\n`);
// Switched on if the room can read it; refused as unreadable otherwise. Either way the check below is what the room reads.
enablePersistentRoomSkill(room, "long-front", skillLibraryFingerprint);
const longFront = readLibrarySkill("long-front");
check(!longFront || "unreadable" in longFront || longFront.disableModelInvocation === true, `a by-hand mark past the head: the room reads the skill as by hand or can't read it, never as one to offer, got ${longFront && !("unreadable" in longFront) ? `disableModelInvocation ${longFront.disableModelInvocation}` : JSON.stringify(longFront)}`);

// --- Reading on past the head reads the by-hand mark from the text it serves: a SKILL.md that became by hand after the head was read is served as by hand ---
const headBefore = readLibrarySkill("big-guide");
write("big-guide", `---\nname: big-guide\ndescription: A very long guide.\ndisable-model-invocation: true\n---\n\n${lines.join("\n")}\n`);
const readOnChanged = loadRoomSkill(room, "big-guide", headBefore, deep);
check(headBefore && !("unreadable" in headBefore) && headBefore.disableModelInvocation === false && readOnChanged.outcome === "ok" && readOnChanged.byHand === true, `a SKILL.md made by hand between the head and the read on is read on as by hand, got head ${headBefore && !("unreadable" in headBefore) ? headBefore.disableModelInvocation : JSON.stringify(headBefore)} and ${readOnChanged.outcome === "ok" ? `byHand ${readOnChanged.byHand}` : JSON.stringify(readOnChanged)}`);

fs.rmSync(tempHome, { recursive: true, force: true });
if (failures.length) {
	console.error(`${failures.length} failed:\n${failures.join("\n")}`);
	process.exit(1);
}
console.log("skills-big-manifest smoke passed");
