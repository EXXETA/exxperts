// A saved list the disk doesn't give for a moment (too many open files) is not an empty one: adding or changing one thing in
// it must not save that alone and lose the rest. No server: the stores themselves, over a throwaway HOME.
//
// SL1  reminders: a tick is refused, and the ones ticked off and the ones that wait stay as they were
// SL2  tasks by mail: none is added, changed, paused or deleted, and all are still there
// SL3  tasks by file: the same, and a file that came meanwhile is still news at the next look
// SL4  a room's browser: tasks it was shown, pages it watches, its sites and its settings
// SL5  website sign-ins: the browser starts signed out, and what is signed in then joins the others
// SL6  what a room may reach: its connectors and their lasting yeses, its other folders and sites, addresses of the company
// SL7  which phones are told of news
// SL8  a chat's record: what was said stays, and its AI goes on in the same conversation
// SL9  the AIs a person set up themselves, their memory models, and which AI is chosen
// SL10 a room's door and the picture on it, also when the rooms' folder can't be listed, or a new picture isn't saved
// SL11 no file at all and a broken one still work as before: the change is saved
//
// Run: npm run smokes -- saved-lists-unread
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-saved-lists-")));
const app = path.join(home, ".exxperts", "app"), root = path.join(app, "personalized-agents");
fs.mkdirSync(root, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXPERTS_KEY_STORE: "off", EXXPERTS_FOLDER_WAIT_FASTER: "1000" });

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agent-create.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { dueRemindersNow, tickReminder } = await import("../src/due-reminders.js");
const mail = await import("../src/everyday-apps/mail-waits.js");
const files = await import("../src/folder-waits/folder-waits.js");
const browser = await import("../src/room-browser/browser-store.js");
const signIns = await import("../src/room-browser/sign-ins.js");
const connectors = await import("../src/persistent-room-mcp-settings.js");
const allowed = await import("../src/room-box/also-allowed.js");
const company = await import("../src/room-browser/company-list.js");
const chats = await import("../src/persistent-agents.js");
const looks = await import("../src/room-look-store.js");
const pictures = await import("../src/room-look-picture.js");
const customAis = await import("../src/custom-ai-profiles.js");
const memoryModels = await import("../src/built-in-ai-profile-preferences.js");
const aiChoice = await import("../src/persistent-agent-ai-profile-state.js");
const aiDefaults = await import("../src/room-models.js");
const { DEFAULT_PERSISTENT_AGENT_AI_PROFILE_ID } = await import("../src/persistent-agent-ai-profiles.js");
const phones = await import("../src/phone/phone-notices.js");

/** The disk refuses this one file while `during` runs, as it does with too many files open. */
const realRead = fs.readFileSync;
async function unread<T>(file: string, during: () => T | Promise<T>): Promise<T> {
	fs.readFileSync = ((name: any, ...rest: any[]) => {
		if (String(name) === file) throw Object.assign(new Error(`EMFILE: too many open files, open '${file}'`), { code: "EMFILE" });
		return (realRead as any)(name, ...rest);
	}) as typeof fs.readFileSync;
	try { return await during(); } finally { fs.readFileSync = realRead; }
}
/** Each of these is refused while the file can't be read, and leaves every byte of it. */
async function refused(file: string, ...changes: Array<() => unknown>): Promise<void> {
	const before = realRead(file, "utf-8");
	for (const change of changes) await assert.rejects(unread(file, async () => change()), /EMFILE/, String(change));
	assert.equal(realRead(file, "utf-8"), before);
}
const ok = (words: string) => console.log(`  ok  ${words}`);

try {
	const room = createPersistentAgentFromScaffoldInput({ displayName: "Garden", userName: "Hugo", preferredUserAddress: "Hugo" }).agent.id;
	const inRoom = (...parts: string[]) => path.join(root, room, ...parts);
	const HOUR = 3_600_000, now = Date.now(), at = (ms: number) => new Date(ms).toISOString();

	const remind = (what: string, hoursAgo: number) => schedules.addPersistentRoomScheduleJob(room, { name: what, type: "once", schedule: at(now - hoursAgo * HOUR), prompt: `Remind me to ${what}.`, now: new Date(now - 10 * HOUR) }).id;
	const bank = remind("call the bank", 1), roses = remind("water the roses", 2), bill = remind("send the bill", 3);
	const reminders = () => { const due = dueRemindersNow(room, schedules.listPersistentRoomScheduleJobs(room)); return [bank, roses, bill].map((id) => (due[id] ? (due[id].done ? "done" : "due") : "gone")); };
	reminders();
	assert(tickReminder(room, bill, at(now - 3 * HOUR), true));
	await refused(path.join(app, "reminders.json"), () => tickReminder(room, bank, at(now - HOUR), true));
	assert.deepEqual(reminders(), ["due", "due", "done"]);
	assert(tickReminder(room, bank, at(now - HOUR), true));
	assert.deepEqual(reminders(), ["done", "due", "done"]);
	ok("SL1 no tick while the reminders can't be read, and none is lost");

	const byMail = (name: string) => ({ name, from: [`${name.toLowerCase()}@example.org`], subject: "", instructions: "Tell me" });
	const tom = mail.addMailWait(room, byMail("Tom"))!;
	mail.addMailWait(room, byMail("Ann"));
	await refused(inRoom("runtime", "mail-waits.json"), () => mail.addMailWait(room, byMail("Bo")), () => mail.changeMailWait(room, tom.id, { name: "Tim" }), () => mail.editMailWait(room, tom.id, byMail("Tim")), () => mail.pauseMailWait(room, tom.id, true), () => mail.removeMailWait(room, tom.id));
	assert.deepEqual(await unread(inRoom("runtime", "mail-waits.json"), () => mail.readMailWaits(room)), [], "a look at them still never fails");
	mail.addMailWait(room, byMail("Bo"));
	assert.deepEqual(mail.readMailWaits(room).map(({ name }) => name), ["Tom", "Ann", "Bo"]);
	ok("SL2 no task by mail is added or changed while they can't be read, and none is lost");

	const scans = path.join(home, "Scans"), byFile = (name: string) => ({ name, instructions: "Read it", folder: scans, kind: "any" as const, words: [] });
	fs.mkdirSync(scans);
	fs.writeFileSync(path.join(scans, "old.txt"), "old");
	const scan = await files.addFolderWait(room, byFile("Scans"), false), second = await files.addFolderWait(room, byFile("Letters"), false);
	assert(scan && "id" in scan && second && "id" in second);
	await refused(inRoom("runtime", "folder-waits.json"), () => files.addFolderWait(room, byFile("Bills"), false), () => files.editFolderWait(room, scan.id, byFile("Papers")), () => files.pauseFolderWait(room, scan.id, true), () => files.removeFolderWait(room, scan.id));
	assert.deepEqual(files.readFolderWaits(room).map(({ name }) => name), ["Scans", "Letters"]);
	files.removeFolderWait(room, second.id);
	const known = inRoom("runtime", "folder-waits", `${scan.id}.json`);
	await files.lookForFiles();
	fs.writeFileSync(path.join(scans, "new.txt"), "new");
	const knownBefore = realRead(known, "utf-8");
	await unread(known, () => files.lookForFiles(Date.now() + HOUR));
	assert.equal(realRead(known, "utf-8"), knownBefore, "what came isn't taken for something that was always there");
	for (let look = 2; look < 12 && files.readFolderWaits(room)[0]!.times === 0; look += 1) await files.lookForFiles(Date.now() + look * HOUR);
	assert.equal(files.readFolderWaits(room)[0]!.ran[0]?.files[0], "new.txt");
	const moved = path.join(home, "Moved scans");
	assert.throws(() => { fs.readFileSync = ((name: any, ...rest: any[]) => { if (String(name) === inRoom("runtime", "folder-waits.json")) throw Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" }); return (realRead as any)(name, ...rest); }) as typeof fs.readFileSync; try { files.folderWaitsFollow([scans], moved); } finally { fs.readFileSync = realRead; } }, /EMFILE/, "a folder's new name waits until every task can follow it");
	files.folderWaitsFollow([scans], moved);
	assert.equal(files.readFolderWaits(room)[0]!.folder, moved);
	files.folderWaitsFollow([moved], scans);
	ok("SL3 nor is a task by file, and what came to its folder is still news");

	const shown = browser.saveHowTo(room, { name: "Book the hall", steps: ["Open the page"] }) as { id: string };
	await refused(inRoom("browser", "how-tos.json"), () => browser.saveHowTo(room, { name: "Order seeds", steps: ["Open the shop"] }), () => browser.removeHowTo(room, shown.id));
	const page = (url: string) => browser.addWatch(room, { url, task: "Tell me", near: "", everyMinutes: 60, conversationId: "c" })!;
	const prices = page("https://example.org/prices");
	await refused(inRoom("browser", "watches.json"), () => page("https://example.org/news"), () => browser.changeWatch(room, prices.id, { paused: true }), () => browser.removeWatch(room, prices.id));
	browser.addSendingSite(room, "example.org");
	browser.setRoomBrowserOn(room, false);
	await refused(inRoom("browser", "settings.json"), () => browser.addSendingSite(room, "example.com"), () => browser.removeSendingSite(room, "example.net"), () => browser.setRoomBrowserOn(room, true));
	assert.equal(await unread(inRoom("browser", "settings.json"), () => browser.roomBrowserOn(room)), false, "switched off it stays off");
	browser.setRoomBrowserOn(room, true);
	assert.equal(await unread(inRoom("browser", "settings.json"), () => browser.roomBrowserOn(room)), false, "nor is it on while nobody knows");
	browser.setRoomBrowserOn(room, false);
	const settings = realRead(inRoom("browser", "settings.json"), "utf-8");
	for (const damaged of ["", settings.slice(0, -5), "null"]) {
		fs.writeFileSync(inRoom("browser", "settings.json"), damaged);
		assert.equal(browser.roomBrowserOn(room), false, `nor by a file that holds ${JSON.stringify(damaged)}`);
	}
	fs.writeFileSync(inRoom("browser", "settings.json"), settings);
	browser.addSignedInSite(room, "example.org");
	await refused(inRoom("browser", "signed-in.json"), () => browser.addSignedInSite(room, "example.com"));
	assert.deepEqual([browser.readHowTos(room).length, browser.readWatches(room).length, browser.sendingSites(room), browser.roomBrowserOn(room), browser.signedInSites(room)], [1, 1, ["example.org"], false, ["example.org"]]);
	ok("SL4 the room's browser keeps what it was shown, what it watches and its settings");

	const cookie = (domain: string) => ({ name: "session", value: "made up", domain, path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" });
	const having = (...sites: string[]) => ({ cookies: sites.map(cookie), origins: [] });
	const sitesOf = (kept: Awaited<ReturnType<typeof signIns.readSignIns>>) => (kept && kept !== "closed" ? kept.cookies!.map(({ domain }) => domain).sort() : kept);
	await signIns.keepSignIns(room, having("bank.example", "shop.example"));
	const kept = inRoom("browser", "sign-ins.json");
	assert.equal(await unread(kept, () => signIns.readSignIns(room)), "closed", "they are there, and can't be opened now");
	const meanwhile = new Set(["news.example"]);
	await refused(kept, () => signIns.keepSignIns(room, having("news.example"), meanwhile));
	assert.equal(signIns.signInsUnwritten(room), true, "the new one waits");
	await signIns.writeUnwritten();
	assert.deepEqual(sitesOf(await signIns.readSignIns(room)), ["bank.example", "news.example", "shop.example"]);
	assert.deepEqual([signIns.signInsUnwritten(room), signIns.signInsClosed(room)], [false, false]);
	ok("SL5 a sign-in made while the others couldn't be read joins them");

	const tools = ["mail", "notes", "maps"], pin = connectors.connectorAddressPin("https://example.org/mcp");
	for (const name of ["mail", "notes"]) assert(connectors.grantPersistentRoomMcpConnector(room, name, tools).ok);
	assert(connectors.allowPersistentRoomMcpTool(room, "mail", "search", pin));
	await refused(inRoom("runtime", "mcp-settings.json"), () => connectors.grantPersistentRoomMcpConnector(room, "maps", tools), () => connectors.revokePersistentRoomMcpConnector(room, "notes"), () => connectors.allowPersistentRoomMcpTool(room, "notes", "read", pin), () => connectors.forgetPersistentRoomMcpTool(room, "mail", "search"), () => connectors.writePersistentRoomMcpSettings(room, ["mail"]));
	assert.deepEqual((await unread(inRoom("runtime", "mcp-settings.json"), () => connectors.readPersistentRoomMcpSettings(room))).grantedConnectors, [], "a room whose list can't be read uses none");
	assert(connectors.grantPersistentRoomMcpConnector(room, "maps", tools).ok);
	const { grantedConnectors, allowedTools } = connectors.readPersistentRoomMcpSettings(room);
	assert.deepEqual([grantedConnectors, allowedTools.mail?.map(({ tool }) => tool)], [["mail", "maps", "notes"], ["search"]]);
	allowed.addAlsoAllowedFolder(room, scans, "read");
	allowed.addAlsoAllowedSite(room, "example.org", 443);
	await refused(inRoom("runtime", "also-allowed.json"), () => allowed.addAlsoAllowedFolder(room, home, "read"), () => allowed.saveAlsoAllowedFolders(room, []), () => allowed.addAlsoAllowedSite(room, "example.com", 443), () => allowed.removeAlsoAllowedEntry(room, { path: scans }));
	assert.deepEqual(await unread(inRoom("runtime", "also-allowed.json"), () => allowed.readAlsoAllowed(room)), { folders: [], sites: [] }, "nor does it reach a folder or a site");
	assert.deepEqual(allowed.readAlsoAllowed(room), { folders: [{ path: scans, access: "read" }], sites: [{ host: "example.org", port: 443 }] });
	company.addCompanyAddress(room, "wiki.example", 443, ["10.0.0.0/8"]);
	await refused(inRoom("browser", "company.json"), () => company.addCompanyAddress(room, "tasks.example", 443, ["10.0.0.0/8"]), () => company.removeCompanyAddress(room, "wiki.example", 443));
	assert.deepEqual(company.companyAddresses(room).map(({ host }) => host), ["wiki.example"]);
	ok("SL6 a room keeps its connectors, its yeses and what else it may reach");

	phones.switchPhoneNotices(true);
	const { publicKey } = phones.phoneNoticesView();
	await refused(path.join(app, "phone-notices.json"), () => phones.switchPhoneNotices(true), () => phones.addPhone("phone-1", { endpoint: "https://push.example/1", p256dh: "", auth: "" } as never));
	assert.deepEqual([phones.phoneNoticesView().on, phones.phoneNoticesView().publicKey], [true, publicKey], "the phones that asked would hear nothing under another key");
	ok("SL7 the phones' notifications stay on, with their key");

	const model = { provider: "made-up", model: "made-up", label: "Made up" }, chat = "pi_unread_1";
	const said = (text: string) => ({ id: text, kind: "user", text });
	const save = (items?: unknown[]) => chats.writePersistentAgentThread(room, chat, { state: "active", model, ...(items ? { items } : {}) } as never, { allowInactiveProfileModel: true, createRuntime: ({ model: its }) => chats.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: room, threadId: chat, model: its, cwd: home }) });
	save([said("one"), said("two")]);
	const { runtime } = chats.getPersistentAgentThread(room, chat)!;
	await refused(inRoom("runtime", "threads", `${chat}.json`), () => save(), () => save([said("three")]));
	save();
	const chatNow = chats.getPersistentAgentThread(room, chat)!;
	assert.deepEqual([chatNow.items.map((item: any) => item.text), chatNow.runtime], [["one", "two"], runtime]);
	ok("SL8 a chat whose record can't be read isn't begun anew");

	const own = (providerId: string) => customAis.writeCustomAiProfile({ providerId, roomModels: ["small"], learnModel: "small" });
	own("groq");
	await refused(path.join(app, "custom-ai-profiles.json"), () => own("mistral"), () => customAis.deleteCustomAiProfile(customAis.customAiProfileIdForProvider("groq")));
	own("mistral");
	assert.deepEqual(customAis.readCustomAiProfiles().entries.map(({ providerId }) => providerId), ["groq", "mistral"]);
	memoryModels.writeBuiltInAiProfilePreference("one", { learnModel: "small" });
	await refused(path.join(app, "built-in-ai-profile-preferences.json"), () => memoryModels.writeBuiltInAiProfilePreference("two", { learnModel: "big" }), () => memoryModels.clearBuiltInAiProfilePreference("one"));
	const chosen = path.join(app, "persistent-agent-ai-profile.json");
	fs.writeFileSync(chosen, JSON.stringify({ profileId: "gone", roomDefaults: { made: "up" } }));
	await refused(chosen, () => aiChoice.clearSavedPersistentAgentAiProfileState(), () => aiChoice.writePersistentAgentAiProfileState(DEFAULT_PERSISTENT_AGENT_AI_PROFILE_ID));
	assert(aiChoice.clearSavedPersistentAgentAiProfileState());
	assert.deepEqual(JSON.parse(realRead(chosen, "utf-8")), { roomDefaults: { made: "up" } });
	const [talks, notes] = [{ provider: "made-up", model: "talks" }, { provider: "made-up", model: "notes" }];
	aiDefaults.writeAiDefaults({ conversation: talks, memory: notes });
	await refused(chosen, () => aiDefaults.writeAiDefaults({ conversation: notes }), () => aiDefaults.settleAiDefaultsOn("made-up"));
	aiDefaults.writeAiDefaults({ conversation: notes });
	assert.deepEqual(aiDefaults.readStoredAiDefaults(), { conversation: notes, memory: notes });
	// Each read of it by itself, as two of one change don't fail together.
	for (let nth = 1; nth <= 3; nth += 1) {
		let reads = 0;
		fs.readFileSync = ((name: any, ...rest: any[]) => {
			if (String(name) === chosen && ++reads === nth) throw Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" });
			return (realRead as any)(name, ...rest);
		}) as typeof fs.readFileSync;
		try { aiDefaults.writeAiDefaults({ conversation: talks }); } catch { /* refused, which loses nothing */ } finally { fs.readFileSync = realRead; }
		assert.deepEqual(aiDefaults.readStoredAiDefaults().memory, notes, `read ${nth} fails: the memory's AI stays`);
	}
	const { migrateRoomModels } = await import("../src/room-models-migration.js");
	await unread(chosen, () => migrateRoomModels({ persistentAgentsRoot: root }));
	assert.deepEqual(aiDefaults.readStoredAiDefaults().memory, notes, "nor does a start that can't read them choose anew");
	ok("SL9 the person's own AIs and their choices stay");

	const listed = [{ id: room, name: "Garden", displayName: "Garden" }], hill = Buffer.from("a hill"), sea = Buffer.from("the sea"), realRename = fs.renameSync, realList = fs.readdirSync;
	const framed = { ...looks.roomLooks(listed).get(room)!, sign: { is: "picture" as const, at: "0123456789abcdef" } }, picture = () => pictures.readPicture(room)?.toString();
	looks.pickLook(room, framed, hill);
	for (const kept of ["room-looks.json", `${room}.png`]) {
		fs.renameSync = ((from: string, to: string) => { if (path.basename(to) === kept) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); realRename(from, to); }) as typeof fs.renameSync;
		try { assert.throws(() => looks.pickLook(room, { ...framed, sign: { is: "picture", at: "fedcba9876543210" } }, sea), /ENOSPC|could not be saved/); } finally { fs.renameSync = realRename; }
		assert.deepEqual([picture(), looks.lookOfRoom(room).look], ["a hill", framed], `the disk refuses ${kept}: the room looks as before`);
		assert.deepEqual(realList(path.join(app, "room-pictures")), [`${room}.png`]);
		assert.deepEqual(JSON.parse(realRead(path.join(app, "room-looks.json"), "utf-8")).rooms[room].sign, framed.sign);
	}
	fs.readdirSync = ((...given: Parameters<typeof fs.readdirSync>) => { if (String(given[0]) === path.dirname(inRoom())) throw Object.assign(new Error("EIO: i/o error, scandir"), { code: "EIO" }); return realList(...given); }) as typeof fs.readdirSync;
	try { looks.roomLooks(listed); } finally { fs.readdirSync = realList; }
	assert.deepEqual([picture(), looks.roomLooks(listed).get(room)], ["a hill", framed]);
	looks.pickLook(room, framed, sea);
	assert.equal(picture(), "the sea");
	ok("SL10 a room's door and its picture stay");

	fs.writeFileSync(inRoom("runtime", "mail-waits.json"), "{ cut");
	mail.addMailWait(room, byMail("Bo"));
	assert.deepEqual(mail.readMailWaits(room).map(({ name }) => name), ["Bo"]);
	fs.writeFileSync(path.join(app, "reminders.json"), "{ cut");
	assert.deepEqual(reminders(), ["gone", "gone", "gone"], "with a broken list of ticks nothing old comes back");
	const tea = schedules.addPersistentRoomScheduleJob(room, { name: "make tea", type: "once", schedule: at(Date.now() + 1_100), prompt: "Remind me to make tea." }).id;
	await new Promise((resolve) => setTimeout(resolve, 1_300));
	assert.equal(dueRemindersNow(room, schedules.listPersistentRoomScheduleJobs(room))[tea]?.done, undefined);
	assert(dueRemindersNow(room, schedules.listPersistentRoomScheduleJobs(room))[tea], "but what comes due from then on stands on Home");
	ok("SL11 no file and a broken one are written anew");
	console.log("saved lists unread smoke passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
