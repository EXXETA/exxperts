// Lines nobody touched stay as they are, however a text is changed, and a very large one doesn't break the way there.
//
// L1  the room's own edit tool keeps each line's end in a file that mixes them, and a new line takes the one it was made from
// L2  two changes of a text with hundreds of thousands of lines go together
// L3  what two long texts have in common is found also where they differ at both ends
// L4  a text the person changes keeps its mark at the beginning and its line ends; one that isn't UTF-8 is refused, and so is a table
//
// It plants folders in the home it runs under, so it refuses to start anywhere but the throwaway home of `npm run smokes`.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`lines kept smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- lines-kept`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { diffLines } = await import("../src/line-changes.js");
const { mergeTexts } = await import("../src/merge-texts.js");
await import("../src/room-files-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

const ok = (what: string) => console.log(`  ok   ${what}`);
const folder = path.join(home, "Harbour Survey");
fs.mkdirSync(folder, { recursive: true });
const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Harbour", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Harbour", source: "manual" }));
const at = (name: string) => path.join(folder, name);
const idOf = (bytes: Buffer | string) => crypto.createHash("sha256").update(bytes).digest("hex");

try {
	const edit = createPersistentRoomWorkspaceTools(policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId)!).find((each) => each.name === "edit")!;
	for (const [before, edits, after] of [
		["a\r\nb\nc\r\nd", [["a", "x"], ["c", "y"]], "x\r\nb\ny\r\nd"],
		["\uFEFFone\ntwo\r\nthree\rfour\n", [["two", "two\nand a half"], ["four", "4"]], "\uFEFFone\ntwo\r\nand a half\r\nthree\r4\n"],
		["one\r\ntwo\r\n", [["one\ntwo", "1\r\n2\r\n3"]], "1\r\n2\r\n3\r\n"],
		["one  \r\n\ttwo \n", [["two ", "2"]], "one  \r\n\t2\n"],
	] as const) {
		fs.writeFileSync(at("mixed.txt"), before);
		await edit.execute("call", { path: "mixed.txt", edits: edits.map(([oldText, newText]) => ({ oldText, newText })) } as never, undefined, undefined, undefined as never);
		assert.equal(fs.readFileSync(at("mixed.txt"), "utf-8"), after, JSON.stringify(before));
	}
	ok("L1 the room's edits leave the other lines' ends alone");

	const many = Array.from({ length: 300_000 }, (_, n) => `${n % 7}`).join("\n");
	assert.deepEqual(mergeTexts("first\nmiddle\nlast\n", `first\n${many}\nmiddle\nlast\n`, "first\nmiddle\nlast one\n"), { text: `first\n${many}\nmiddle\nlast one\n` });
	assert.deepEqual(mergeTexts(`first\n${many}\nmiddle\nlast\n`, "first\nmiddle\nlast\n", `first\n${many}\nmiddle\nlast one\n`), { text: "first\nmiddle\nlast one\n" });
	ok("L2 300,000 lines come in or go beside another change");

	const long = Array.from({ length: 5_000 }, (_, n) => (n % 3 ? `line ${n}` : "")), text = long.join("\n");
	const other = ["top", ...long.slice(1, 2_500), "in the middle", ...long.slice(2_500, -1), "end"].join("\n");
	const lines = diffLines(text, other);
	assert.deepEqual([lines.filter(({ type }) => type !== "add").map((line) => line.text).join("\n") === text, lines.filter(({ type }) => type !== "del").map((line) => line.text).join("\n") === other], [true, true]);
	assert.deepEqual(lines.filter(({ type }) => type !== "same").map((line) => `${line.type} ${line.text}`), ["del ", "add top", "add in the middle", "del line 4999", "add end"]);
	const mine = text.replace("line 1\n", "mine\n").replace("line 4999", "mine too"), theirs = text.replace("line 2500\n", "theirs\n");
	assert.deepEqual(mergeTexts(text, mine, theirs), { text: mine.replace("line 2500\n", "theirs\n") });
	ok("L3 changes far apart in a long text are told one by one");

	const page = { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files" }, url = `/api/persistent-agents/${roomId}/folder/text`;
	const read = (name: string) => app.inject({ method: "GET", url: `${url}?${new URLSearchParams({ path: at(name) })}`, headers: page });
	const save = (name: string, from: string, words: string) => app.inject({ method: "POST", url, headers: page, payload: { path: at(name), from, text: words, editing: "0123456789abcdef" } });
	const TEXT = '\uFEFF"Name";"Said"\r\n"Lena; Marie";"two\nlines ""here"""\r\n007;1,50 \n';
	fs.writeFileSync(at("sums.txt"), TEXT);
	const now = (await read("sums.txt")).json();
	assert.equal(now.text, TEXT);
	assert.equal((await save("sums.txt", now.version, TEXT.replace("1,50", "2,50"))).statusCode, 200);
	assert.equal(fs.readFileSync(at("sums.txt"), "utf-8"), TEXT.replace("1,50", "2,50"));
	const old = Buffer.from("Name;Ort\r\nJ\xfcrg;K\xf6ln\r\n", "latin1");
	fs.writeFileSync(at("old.txt"), old);
	fs.writeFileSync(at("sums.csv"), TEXT);
	for (const refused of [await read("old.txt"), await save("old.txt", idOf("another"), "x"), await read("sums.csv"), await save("sums.csv", idOf(TEXT), "x")]) assert.deepEqual([refused.json().code, refused.json().error], ["not_editable", "This file can't be changed here. Open it in its own program."]);
	assert(fs.readFileSync(at("old.txt")).equals(old));
	assert.equal(fs.readFileSync(at("sums.csv"), "utf-8"), TEXT);
	ok("L4 nothing else moves in a text the person changes, and a table isn't changed here");
	console.log("lines-kept smoke: ok");
	process.exit(0);
} catch (error) {
	console.error(error);
	process.exit(1);
}
