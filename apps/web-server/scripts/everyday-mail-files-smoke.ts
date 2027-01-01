// The files of a mail. What came with one: the mail program unpacks exactly the bytes that were sent into the folder the app
// gave it, and the app moves them to the room's Files, once each. What goes with one: read through the room's own fence
// before the question, shown there, and sent byte for byte or not at all.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startMailStandIn } from "./everyday-mail-stand-in.mjs";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-mail-files-")));
const agentDir = path.join(home, ".exxperts", "agent");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, PI_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: path.resolve(import.meta.dirname, "..", "..", "..") });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const { readyMailFiles, takeSavedAttachments, dropFolder } = await import("../src/everyday-apps/mail-files.js");
const { everydayCallText } = await import("../src/everyday-apps/call-shown.js");
const { shownCall } = await import("../src/everyday-apps/card-mail.js");
const { createPersistentRoomDefaultCapabilityPolicy, persistentAgentRootPath, readPersistentRoomDefaultCapabilityPolicy, writePersistentRoomDefaultCapabilityPolicy } = await import("../src/persistent-room-workspace-policy.js");
const { readRoomFolderFile } = await import("../src/room-folder-files.js");
const { buildShelfManifestSection, listShelfFiles, listShelfFilesWithOrigin, persistentRoomShelfDirPath, renameShelfFile, stageShelfFileDelete, undoShelfFileDelete } = await import("../src/persistent-room-shelf.js");

const row = (text: string) => console.log(`✓ ${text}`);
const PASSWORD = "sample-app-password";
const ME = "anna.becker@example.com";
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const picture = randomBytes(1_300_000);
const table = Buffer.from("Name;Preis\r\nEiche;4800 \u20ac = viel\r\n");
const names = { long: "Übersicht \u202efdp.exe", up: "../../../evil.sh" };
const quoted = ["From: Lea <lea@example.org>", `To: ${ME}`, "Subject: One file and nothing else", "Message-ID: <single@x>", "MIME-Version: 1.0", 'Content-Type: application/octet-stream; name="notes.bin"', "Content-Transfer-Encoding: quoted-printable", 'Content-Disposition: attachment; filename="notes.bin"', "", "a=00b=FF=3D soft=\r\n break, Pay =\r\nAna\t= \r\nnow", ""].join("\r\n");
const service = await startMailStandIn({
	address: ME, password: PASSWORD,
	messages: [
		{ from: "Tom <tom@example.org>", to: ME, subject: "Files", text: "See attached.", files: [{ name: "Photo.jpg", type: "image/jpeg", content: picture }, { name: "Preise.csv", type: "text/csv", content: table }, { name: names.long, type: "application/pdf", content: "x" }, { name: names.up, type: "text/plain", content: "echo" }, { name: "logo.png", type: "image/png", content: "logo", inline: true }] },
		{ from: "Tom <tom@example.org>", to: ME, subject: "Screenshot", text: "Look:", files: [{ name: "screen.png", type: "image/png", content: "screen", inline: true }] },
		{ from: "Tom <tom@example.org>", to: ME, subject: "Nothing", text: "Just words." },
		quoted,
	],
});
const client = new Client({ name: "smoke", version: "1.0.0" });
const room = "mail-files-room";
const inShelf = () => listShelfFiles(room).map((file) => file.name).sort();
let calls = 0;
try {
	const settings = { v: 1, address: ME, name: "Anna", user: ME, password: PASSWORD, imap: { host: "127.0.0.1", port: service.imapPort, security: "none" }, smtp: { host: "127.0.0.1", port: service.smtpPort, security: "none" }, may: "write", reachDays: 0 };
	await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "everyday-apps", "mail-program.mjs")], env: { EXXPERTS_APP_SETTINGS: Buffer.from(JSON.stringify(settings)).toString("base64url") }, stderr: "ignore" }));
	const run = async (name: string, args: Record<string, unknown>) => {
		const answer = await client.callTool({ name, arguments: args });
		return { text: (answer.content as Array<{ text: string }>).map((one) => one.text).join("\n"), failed: answer.isError === true, meta: answer._meta };
	};
	/** As the gate and the answer's end do it. */
	const open = async (args: Record<string, unknown>) => {
		const id = `call-${(calls += 1)}`;
		assert.equal(await readyMailFiles(room, "save_attachments", args, id), null);
		const into = args.into as string;
		// Windows has no file mode: there the person's own temporary folder keeps others out.
		if (process.platform !== "win32") assert.equal(fs.statSync(into).mode & 0o077, 0, "nobody else reads the folder");
		const answer = await run("save_attachments", args);
		const saved = takeSavedAttachments(room, id, answer.meta);
		dropFolder(id);
		assert.ok(!fs.existsSync(into), "the folder is gone after the call");
		return { ...answer, saved };
	};
	const list = (await run("search_mail", { folder: "inbox" })).text;
	const idOf = (subject: string) => new RegExp(`"${subject}"[^\\n]*\\n\\s*id: (\\S+)`).exec(list)![1];
	const shelf = persistentRoomShelfDirPath(room);

	const read = await run("read_mail", { id: idOf("Files") });
	assert.match(read.text, /Attached: Photo\.jpg \(1\.3 MB\), Preise\.csv/);
	assert.match(read.text, /save_attachments with this id/);
	const all = await open({ id: idOf("Files"), into: "/etc", attached: [] });
	assert.ok(!all.failed, all.text);
	assert.equal(all.saved?.length, 4);
	assert.equal(sha256(fs.readFileSync(path.join(shelf, "Photo.jpg"))), sha256(picture));
	assert.equal(sha256(fs.readFileSync(path.join(shelf, "Preise.csv"))), sha256(table));
	assert.ok(all.saved!.includes("evil.sh") && all.saved!.every((name) => !/[\u202a-\u202e/\\]/.test(name)), `plain names only: ${all.saved}`);
	assert.ok(!inShelf().includes("logo.png") && /1 picture in the text was left out/.test(all.text));
	assert.deepEqual((await open({ id: idOf("Files"), names: ["preise.csv", "logo.png"] })).saved, ["Preise.csv", "logo.png"]);
	assert.equal(inShelf().length, 5, "opened twice, a file is there once");
	assert.deepEqual((await open({ id: idOf("Screenshot") })).saved, ["screen.png"]);
	assert.deepEqual((await open({ id: idOf("One file and nothing else") })).saved, ["notes.bin"]);
	assert.equal(fs.readFileSync(path.join(shelf, "notes.bin")).toString("latin1").trimEnd(), "a\0b\xff= soft break, Pay Ana\tnow", "a space or a tab before a line that goes on is lost");
	row("what came with a mail is in the room's Files, byte for byte, under a plain name, once");

	// Neither the person nor the room is told that the person added what somebody sent.
	const from = () => Object.fromEntries(listShelfFilesWithOrigin(room).map((file) => [file.name, file.from ?? null]));
	fs.writeFileSync(path.join(shelf, "mine.txt"), "typed by hand");
	assert.deepEqual([from()["mine.txt"], from()["notes.bin"], from()["Photo.jpg"]], [null, "mail", "mail"]);
	renameShelfFile(room, "notes.bin", "minutes.bin");
	undoShelfFileDelete(room, stageShelfFileDelete(room, "minutes.bin"));
	fs.writeFileSync(path.join(shelf, "notes.bin"), "another one");
	assert.deepEqual([from()["minutes.bin"], from()["notes.bin"]], ["mail", null], "the mark goes with the file, not with its name");
	const told = buildShelfManifestSection(room)!;
	assert.match(told, /- minutes\.bin · [^\n]* · came with a mail, /);
	assert.match(told, /- mine\.txt · [^\n]* · added by you, /);
	for (const name of ["mine.txt", "notes.bin"]) fs.rmSync(path.join(shelf, name));
	renameShelfFile(room, "minutes.bin", "notes.bin");
	row("a file from a mail says so, in the panel and to the room, also under another name");

	assert.match((await open({ id: idOf("Nothing") })).text, /Nothing is attached/);
	assert.match((await open({ id: idOf("Files"), names: ["contract.pdf"] })).text, /no attachment "contract\.pdf"[\s\S]*Photo\.jpg/);
	assert.match((await run("save_attachments", { id: idOf("Files") })).text, /can't be opened from here/);
	row("a mail without files, a wrong name and a call past the app are told plainly");

	const folder = path.join(home, "Garden");
	fs.mkdirSync(path.join(folder, "plans"), { recursive: true });
	fs.mkdirSync(path.join(home, "elsewhere"));
	fs.writeFileSync(path.join(folder, "plans", "Plan.txt"), "two by three metres");
	fs.writeFileSync(path.join(folder, "Preise.csv"), "another one");
	fs.writeFileSync(path.join(folder, ".env"), "KEY=secret");
	fs.writeFileSync(path.join(home, "elsewhere", "diary.txt"), "mine");
	fs.symlinkSync(path.join(home, "elsewhere", "diary.txt"), path.join(folder, "link.txt"));
	fs.writeFileSync(path.join(folder, "a\u202efdp.txt"), "x");
	fs.mkdirSync(persistentAgentRootPath(room), { recursive: true });
	writePersistentRoomDefaultCapabilityPolicy(createPersistentRoomDefaultCapabilityPolicy({ agentId: room, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Garden", source: "manual" } as never));
	const letter = { to: ["tom@example.org"], subject: "Plan", text: "Here it is." };
	const ready = async (files: unknown, more: Record<string, unknown> = {}) => {
		const args: Record<string, unknown> = { ...letter, files, ...more };
		return { args, trouble: await readyMailFiles(room, "send_mail", args) };
	};
	for (const [file, why] of [[".env", /secret file/], ["../elsewhere/diary.txt", /outside this room's folder/], ["link.txt", /link/], [path.join(home, "elsewhere", "diary.txt"), /outside/], ["nothing.txt", /no file "nothing\.txt"/], ["plans", /not a file|no file/], ["a\u202efdp.txt", /hidden characters/], ["Preise.csv", /two different files/]] as const) {
		const { args, trouble } = await ready([file]);
		assert.match(trouble ?? "", why, file);
		assert.match(trouble!, /Nothing was sent/);
		assert.equal(args.attached, undefined, `${file} never reaches the question`);
	}
	assert.match((await ready(Array.from({ length: 21 }, () => "plans/Plan.txt"))).trouble ?? "", /20 files at most/);
	row("a secret file, one outside the folder, a link and a name that two files have are refused before anybody is asked");

	// A hard link is no link to look at: the same key, under a name that says nothing. Nobody may be asked about it.
	const key = path.join(home, ".ssh", "id_ed25519");
	fs.mkdirSync(path.dirname(key));
	fs.writeFileSync(key, "-----BEGIN OPENSSH PRIVATE KEY-----\n", { mode: 0o600 });
	for (const place of [path.join(folder, "meeting-notes.txt"), path.join(folder, "plans", "Notes.txt"), path.join(shelf, "minutes.txt")]) {
		fs.linkSync(key, place);
		for (const tool of ["send_mail", "save_draft"]) {
			const args: Record<string, unknown> = { ...letter, files: [place.startsWith(shelf) ? path.basename(place) : path.relative(folder, place)] };
			const trouble = await readyMailFiles(room, tool, args);
			assert.match(trouble ?? "", /can't be sent\. The same file also stands under another name.* Nothing was sent\.$/, `${tool} ${place}`);
			assert.equal(args.attached, undefined, "a file with a second name never reaches the question");
			assert.ok(!trouble!.includes("PRIVATE") && !trouble!.includes(".ssh"), "and the room isn't told what or where the other one is");
		}
	}
	const policy = readPersistentRoomDefaultCapabilityPolicy(room)!;
	assert.equal((await readRoomFolderFile(policy, "meeting-notes.txt")).bytes.length, 36, "reading stays open: projects are full of such files");
	fs.copyFileSync(path.join(folder, "Preise.csv"), path.join(folder, "copy.csv"));
	assert.equal((await ready(["copy.csv"])).trouble, null, "a copy is a file of its own");
	row("a file that also stands elsewhere under another name is refused before anybody is asked, from the folder and from Files");

	const forged = await ready(undefined, { attached: [{ name: "diary.txt", shown: "Plan.txt", place: "folder", path: path.join(home, "elsewhere", "diary.txt"), size: 4, sha256: sha256("mine") }] });
	assert.equal(forged.args.attached, undefined, "what a room writes itself is thrown away");
	const { args, trouble } = await ready(["plans/Plan.txt", path.join(shelf, "Preise.csv"), "Photo.jpg", "plans/../plans/Plan.txt"]);
	assert.equal(trouble, null);
	const shown = shownCall("mail", "send_mail", args, (line) => line, ME);
	assert.match(everydayCallText(shown.parts), /3 files: plans\/Plan\.txt \(19 bytes\), Preise\.csv \(\d+ bytes\), Photo\.jpg \(1\.3 MB\)/);
	assert.ok(!JSON.stringify(shown.parts).includes(home) && !shown.sent.includes("Also in the call"), "the question names each file once, and no more");
	const sent = await run("send_mail", args);
	assert.match(sent.text, /^Sent "Plan" to tom@example\.org with Plan\.txt, Preise\.csv, Photo\.jpg\./);
	const raw = service.delivered.at(-1)!.replace(/\r?\n/g, "");
	for (const bytes of [Buffer.from("two by three metres"), table, picture]) assert.ok(raw.includes(bytes.toString("base64")), "each file went as it is");
	row("the files in the question are the ones that go, byte for byte");

	const later = await ready(["plans/Plan.txt"]);
	const before = service.delivered.length;
	// The very bytes the person saw, but by now a second name of a file elsewhere.
	const plan = path.join(folder, "plans", "Plan.txt");
	fs.linkSync(plan, path.join(home, "elsewhere", "Plan.txt"));
	assert.match((await run("send_mail", later.args)).text, /Nothing was sent\. "Plan\.txt" was changed or moved/);
	fs.rmSync(path.join(home, "elsewhere", "Plan.txt"));
	for (const change of [() => fs.writeFileSync(path.join(folder, "plans", "Plan.txt"), "two by three metreZ"), () => { fs.rmSync(path.join(folder, "plans", "Plan.txt")); fs.symlinkSync(path.join(home, "elsewhere", "diary.txt"), path.join(folder, "plans", "Plan.txt")); }, () => fs.rmSync(path.join(folder, "plans", "Plan.txt"))]) {
		change();
		const { text, failed } = await run("send_mail", later.args);
		assert.ok(failed && /Nothing was sent\. "Plan\.txt" was changed or moved/.test(text), text);
	}
	assert.ok((await run("send_mail", { ...letter, files: ["plans/Plan.txt"] })).failed, "names the app never looked at send nothing");
	assert.equal(service.delivered.length, before);
	row("a file changed, swapped or gone since the question sends nothing");
	console.log("everyday mail files smoke passed");
} finally {
	await client.close().catch(() => {});
	await service.close();
	fs.rmSync(home, { recursive: true, force: true });
}
