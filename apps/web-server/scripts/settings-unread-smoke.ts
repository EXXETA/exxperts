// A settings file the disk doesn't give for a moment (too many open files) is not an empty one: the next change must not
// save itself alone and lose everything else in the file. No server: the stores themselves, over a throwaway HOME.
//
// SU1  a room's skills: switching one on or off is refused, and the ones that were on stay on
// SU2  a room's own memory limit and switches: another switch is refused, and so is the app's own first look at the limit
// SU3  the rooms' doors: the list still comes, a door can't be changed, and once the file is back every door is the old one
// SU4  which notes stand in the text for all rooms: a changed text is refused with the others still known
// SU5  no file at all and a broken one still work as before: the change is saved
//
// Run: npm run smokes -- settings-unread
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-settings-unread-")));
const root = path.join(home, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(root, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXETA_PERSISTENT_AGENTS_ROOT: root });

const { enablePersistentRoomSkill, disablePersistentRoomSkill, persistentRoomSkillSettingsPath, readPersistentRoomSkillSettings } = await import("../src/persistent-room-skill-settings.js");
const { persistentRoomMaintenanceSettingsPath, readPersistentRoomMaintenanceSettings, writePersistentRoomMaintenanceSettings } = await import("../src/persistent-room-maintenance-settings.js");
const { settleMemoryBudget } = await import("../src/memory-entries-store.js");
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agent-create.js");
const { listPersistentAgents } = await import("../src/persistent-agent-status.js");
const { allRoomsNotesPath, allRoomsTextSaved, withoutLineBefore } = await import("../src/all-rooms-notes.js");
const looksFile = path.join(home, ".exxperts", "app", "room-looks.json");

/** The disk refuses this one file while `during` runs, as it does with too many files open. */
const realRead = fs.readFileSync;
function unread<T>(file: string, during: () => T): T {
	fs.readFileSync = ((name: any, ...rest: any[]) => {
		if (String(name) === file) throw Object.assign(new Error(`EMFILE: too many open files, open '${file}'`), { code: "EMFILE" });
		return (realRead as any)(name, ...rest);
	}) as typeof fs.readFileSync;
	try { return during(); } finally { fs.readFileSync = realRead; }
}
const bytes = (file: string) => realRead(file, "utf-8") as string;
const ok = (words: string) => console.log(`  ok  ${words}`);

try {
	const make = (displayName: string) => createPersistentAgentFromScaffoldInput({ displayName, userName: "Hugo", preferredUserAddress: "Hugo" }).agent.id;
	const room = make("Garden"), other = make("Taxes");
	const library = () => "---\nname: any\n---\nWords.";

	for (const name of ["weekly-report", "letters", "budget"]) assert(enablePersistentRoomSkill(room, name, library).ok);
	const skills = persistentRoomSkillSettingsPath(room), skillsBefore = bytes(skills);
	assert.throws(() => unread(skills, () => enablePersistentRoomSkill(room, "travel", library)), /EMFILE/);
	assert.throws(() => unread(skills, () => disablePersistentRoomSkill(room, "letters")), /EMFILE/);
	assert.equal(bytes(skills), skillsBefore);
	assert.deepEqual(unread(skills, () => readPersistentRoomSkillSettings(room)).enabledSkills, [], "a look at them still never fails");
	assert(enablePersistentRoomSkill(room, "travel", library).ok);
	assert.deepEqual(readPersistentRoomSkillSettings(room).enabledSkills.map((skill) => skill.name), ["budget", "letters", "travel", "weekly-report"]);
	ok("SU1 no switch while the room's skills can't be read, and none is lost");

	writePersistentRoomMaintenanceSettings(room, { memoryBudgetTokens: 50_000, quickCheckpointAutoApply: true, memoryBudgetSettled: true });
	const limits = persistentRoomMaintenanceSettingsPath(room), limitsBefore = bytes(limits);
	assert.throws(() => unread(limits, () => writePersistentRoomMaintenanceSettings(room, { fastPathSecondApproval: true })), /EMFILE/);
	unread(limits, () => settleMemoryBudget(room));
	assert.equal(bytes(limits), limitsBefore);
	writePersistentRoomMaintenanceSettings(room, { fastPathSecondApproval: true });
	const limit = readPersistentRoomMaintenanceSettings(room);
	assert.deepEqual([limit.memoryBudgetTokens, limit.quickCheckpointAutoApply, limit.fastPathSecondApproval], [50_000, true, true]);
	ok("SU2 the room's memory limit and switches stay while their file can't be read");

	const chosen = { hue: 0, colour: "#123456", sign: { is: "letters", text: "ME" } } as const;
	let store = await import("../src/room-look-store.js");
	store.roomLooks(listPersistentAgents("every room") as any);
	store.pickLook(room, chosen);
	const looksBefore = bytes(looksFile);
	// The app started anew: it holds nothing read before.
	store = await import(`../src/room-look-store.js?again=${Date.now()}`);
	const shown = unread(looksFile, () => {
		const looks = store.roomLooks(listPersistentAgents("every room") as any);
		assert.throws(() => store.pickLook(other, chosen), /could not be saved/);
		return looks;
	});
	assert(shown.has(room) && shown.has(other), "every room is still in the list with a door");
	assert.equal(bytes(looksFile), looksBefore);
	const back = store.roomLooks(listPersistentAgents("every room") as any).get(room)!;
	assert.deepEqual([back.colour, back.sign], [chosen.colour, chosen.sign]);
	ok("SU3 no door is lost while their file can't be read");

	const text = "- Hugo has a garden\n- Hugo pays taxes in May";
	allRoomsTextSaved(text, { room, note: "m-1", words: "Hugo has a garden" });
	allRoomsTextSaved(text, { room: other, note: "m-2", words: "Hugo pays taxes in May" });
	const given = allRoomsNotesPath(), givenBefore = bytes(given), third = { room, note: "m-3", words: "Hugo likes tea" };
	assert.equal(JSON.parse(givenBefore).notes.length, 2);
	assert.throws(() => unread(given, () => withoutLineBefore(`${text}\n- Hugo likes tea`, third)), /EMFILE/, "refused before the text is saved");
	assert.throws(() => unread(given, () => allRoomsTextSaved(`${text}\n- Hugo likes tea`, third)), /EMFILE/);
	assert.equal(bytes(given), givenBefore);
	ok("SU4 the notes given to all rooms stay known");

	fs.writeFileSync(skills, "{ broken");
	assert(enablePersistentRoomSkill(room, "travel", library).ok);
	assert.deepEqual(readPersistentRoomSkillSettings(room).enabledSkills.map((skill) => skill.name), ["travel"]);
	fs.rmSync(persistentRoomMaintenanceSettingsPath(other), { force: true });
	assert.equal(writePersistentRoomMaintenanceSettings(other, { quickCheckpointAutoApply: true }).quickCheckpointAutoApply, true);
	ok("SU5 with no file, and with a broken one, a change is saved as before");
	console.log("settings unread smoke passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
