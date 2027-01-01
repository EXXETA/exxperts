// "Rename it to greeting.txt" in a room without commands: the AI writes a new file, and the app renames the old one
// (rename-meant.ts, renamed-instead.ts). No server and no AI: the room's own write tool and a saved conversation.
//
// It plants a folder in the home it runs under, so it refuses to start anywhere but the throwaway home of `npm run smokes`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`rename by write smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- rename-by-write`);
	process.exit(1);
}
const agents = await import("../src/persistent-agents.js"), policies = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { undoFiles } = await import("../src/room-file-undo.js");
const { asksToRename, renameMeant } = await import("../src/rename-meant.js");

const says = (role: string, text: string) => ({ type: "message", message: { role, content: [{ type: "text", text }] } });
const wrote = (file: string) => ({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: file, name: "write", arguments: { path: file, content: "x" } }] } });
const after = (text: string, ...before: object[]) => [...before, says("user", text)] as any[];

for (const text of ["Rename it to greeting.txt.", "Please rename the file to greeting.txt", "Benenne die Datei bitte in greeting.txt um", "Kannst du sie in greeting.txt umbenennen?", "Renomme-le en greeting.txt", "Renómbralo a greeting.txt, renombra el archivo", "Rinominalo greeting.txt", "Change its name to greeting.txt", "Ändere den Namen in greeting.txt", "Renómbralo a greeting.txt", "Cámbiale el nombre a greeting.txt", "Nenne sie um in greeting.txt", "Nenn die Datei bitte in greeting.txt um"]) {
	assert.equal(renameMeant(after(text, wrote("note.txt")), "greeting.txt"), "note.txt", text);
}
assert.equal(renameMeant(after("Rename letters.md to post.md", wrote("other.txt")), "post.md"), "letters.md", "the name in the message wins");
assert.equal(renameMeant(after("Rename letters.md to post.md"), "docs/post.md"), path.join("docs", "letters.md"), "beside where it is written");
for (const [text, file] of [["Save that as greeting.txt", "greeting.txt"], ["Rename it to greeting.txt", "hello.txt"], ["Don't rename it to greeting.txt", "greeting.txt"], ["Rename it to greeting.txt but keep the old one", "greeting.txt"], ["How do I rename it to greeting.txt?", "greeting.txt"], ["Rename a.txt and b.txt to c.txt", "c.txt"]] as const) {
	assert.equal(renameMeant(after(text, wrote("note.txt")), file), null, text);
}
assert.equal(renameMeant(after("Rename it to greeting.txt"), "greeting.txt"), null, "nothing is known that could be meant");
assert.equal(asksToRename(after("What is in note.txt?")), false);
assert.equal(asksToRename(after("Nenne mir die Zeilen um den Namen in note.txt")), false);
console.log("✓ a rename is read from the person's words in five languages, and a copy, a question or a no is none");

const folder = path.join(home, "Letters");
fs.mkdirSync(folder);
const at = (name: string) => path.join(folder, name), put = (name: string, words: string) => fs.writeFileSync(at(name), words), there = () => fs.readdirSync(folder).sort();
const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Letters", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
policies.writePersistentRoomDefaultCapabilityPolicy(policies.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Letters", source: "manual" }));
const policy = policies.readPersistentRoomDefaultCapabilityPolicy(roomId)!;
const write: any = createPersistentRoomWorkspaceTools(policy).find((tool: any) => tool.name === "write");
const call = (branch: any[], params: object) => write.execute("w", params, undefined, undefined, { sessionManager: { getBranch: () => branch } });
const order = after("Rename it to greeting.txt.", wrote("note.txt"));

for (const [what, content] of [["the same words", "hello world\n"], ["no words", ""]] as const) {
	put("note.txt", "hello world");
	const done = await call(order, { path: "greeting.txt", content, overwrite: false });
	assert.deepEqual(there(), ["greeting.txt"], what);
	assert.equal(fs.readFileSync(at("greeting.txt"), "utf-8"), "hello world", "what was in it stays, byte for byte");
	assert.match(done.content[0].text, /^Renamed: note\.txt is greeting\.txt now/);
	assert.equal(done.details.renamedFrom, "note.txt");
	assert.deepEqual(done.details.fileStep.files, [{ path: "greeting.txt", did: "moved", from: "note.txt" }], "the list of changes tells it as a move");
	await undoFiles(policy, [done.details.fileStep.id], "before");
	assert.deepEqual(there(), ["note.txt"], "Undo gives the old name back");
}
console.log("✓ the app renames the file, whatever the AI wrote, and Undo takes it back");

await call(order, { path: "greeting.txt", content: "Something else altogether" });
assert.deepEqual(there(), ["greeting.txt", "note.txt"], "other words are a file of their own");
await assert.rejects(() => call(order, { path: "greeting.txt", content: "" }), /already exists/, "a name that is taken is never written over");
assert.equal(fs.readFileSync(at("greeting.txt"), "utf-8"), "Something else altogether");
fs.rmSync(at("greeting.txt"));
await assert.rejects(() => call(after("Rename old.txt to greeting.txt"), { path: "greeting.txt", content: "" }), /there is no file old\.txt/);
assert.deepEqual(there(), ["note.txt"], "no empty file is left");
await call(after("Save it as greeting.txt too", wrote("note.txt")), { path: "greeting.txt", content: "hello world" });
assert.deepEqual(there(), ["greeting.txt", "note.txt"], "a copy that was asked for is one");
console.log("✓ another text, a name that is taken, a file that isn't there and a copy stay what they are");
process.exit(0);
