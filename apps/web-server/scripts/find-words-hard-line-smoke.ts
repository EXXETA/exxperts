// What a search by words never does (find-words-smoke.ts has what it does). Row 1: nothing the room may not open is
// found, named or kept: key files, links that lead out of the folder, the app's own data. Row 2: files with no words in
// them are named as such, never as searched. Row 3: nothing found says so and asks for other words first; a call with
// nothing to look for is refused. Row 4: a broken document, or one changed into another kind, costs only itself.
// Row 5: Stop ends it. Row 6: what isn't read in time is said, and the next search goes on with it.
// Run: npm run smokes -- find-words-hard-line
import fs from "node:fs";
import path from "node:path";
import { searchFolderWords } from "../src/folder-words.js";
import { assert, filesByProgram, finish, folder, home, keptTexts, newFolder, pdf, placesOf, row, shelf, toolsOf } from "./find-words-room.js";

const SECRET = "zebra passphrase";
const outside = newFolder("outside");
fs.writeFileSync(path.join(outside, "diary.txt"), `${SECRET} in the diary\n`);
fs.writeFileSync(path.join(outside, "diary.pdf"), pdf([`${SECRET} in the pdf`]));
fs.writeFileSync(path.join(folder, ".env"), `NAME=${SECRET}\n`);
fs.writeFileSync(path.join(folder, "deploy.key"), `${SECRET}\n`);
fs.symlinkSync(path.join(outside, "diary.txt"), path.join(folder, "linked.txt"));
fs.symlinkSync(path.join(outside, "diary.pdf"), path.join(folder, "linked.pdf"));
fs.symlinkSync(outside, path.join(folder, "linked-folder"));
fs.writeFileSync(path.join(folder, "plan.txt"), "The zebra crossing is painted on Monday.\n");
const tools = toolsOf(folder);
const searchBoth = toolsOf(folder, undefined, true).search_file!;
// The program is the Mac's and Linux's; on Windows the app reads the folder itself.
const both = [["here", tools.grep!], ...(process.platform === "win32" ? [] : [["by the program", toolsOf(folder, filesByProgram).grep!] as const])] as const;

const refused = async (call: Promise<unknown>): Promise<{ code?: string; message: string }> => {
	try {
		await call;
	} catch (error) {
		return error as { code?: string; message: string };
	}
	throw new Error("expected a refusal");
};

await row("1. what the room may not open is not found, named or kept", async () => {
	for (const [where, grep] of both) {
		const { text } = await grep({ words: SECRET });
		assert(placesOf(text).join() === "plan.txt:1", `${where}: ${text}`);
		assert(!text.includes("diary") && !text.includes("linked") && !/passphrase/.test(text.replace(SECRET, "")), `${where} tells of none: ${text}`);
		for (const closed of [outside, path.join(folder, "linked-folder"), path.join(folder, ".env"), path.join(home, ".exxperts")]) {
			const error = await refused(grep({ words: SECRET, path: closed }));
			assert(!error.message.includes("passphrase"), `${where}, ${closed}: ${error.message}`);
		}
	}
	const { text } = await searchBoth({ query: SECRET });
	assert(placesOf(text).join() === "plan.txt:1" && !text.includes("diary"), `search_file: ${text}`);
	assert(keptTexts().size === 0, `nothing kept: ${[...keptTexts().keys()]}`);
});

await row("2. a scan and a picture are named where their names say it, never as read", async () => {
	fs.writeFileSync(path.join(folder, "warranty scan.pdf"), pdf([""]));
	fs.writeFileSync(path.join(folder, "warranty.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
	for (const [where, grep] of both) {
		const { text } = await grep({ words: "warranty Garantie" });
		assert(text.startsWith("No matches found (1 file searched).") && text.includes("no text to search") && text.includes("warranty scan.pdf") && text.includes("warranty.png"), `${where}: ${text}`);
	}
});

await row("3. nothing found says so and asks for other words first, and a search for nothing is refused", async () => {
	const none = "earch once more in other words";
	for (const [where, grep] of both) assert((await grep({ words: "quokka" })).text.includes(none), where);
	fs.writeFileSync(path.join(shelf, "notes.md"), "The hedge is cut in autumn.\n");
	assert((await tools.search_file!({ query: "quokka" })).text.includes(none), "the chat's files");
	assert((await refused(tools.grep!({}))).code === "missing_pattern", "neither words nor a pattern");
	assert((await refused(tools.grep!({ words: "  " }))).code === "missing_pattern", "empty words");
	assert((await refused(tools.search_file!({ query: "hedge", name: "../plan.txt" }))).message.length > 0, "a name that leads out of the files");
});

await row("4. a broken document costs only itself", async () => {
	fs.writeFileSync(path.join(folder, "broken.pdf"), "%PDF-1.4\nnot one\n");
	fs.writeFileSync(path.join(folder, "really text.docx"), "zebra in plain text\n");
	fs.writeFileSync(path.join(folder, "bytes.txt"), Buffer.from([0, 1, 2, 3, 0, 0, 255, 254, 0, 9]));
	for (const [where, grep] of both) assert(placesOf((await grep({ words: "zebra" })).text)[0] === "plan.txt:1", where);
});

await row("5. Stop ends a search", async () => {
	for (const [where, grep] of both) {
		const stop = new AbortController();
		stop.abort();
		const error = await refused(grep({ words: "zebra" }, stop.signal));
		assert(/stopped/i.test(error.message), `${where}: ${error.message}`);
	}
});

await row("6. what isn't read in time is counted, and the next search has it", async () => {
	const slow = newFolder("slow");
	const kept = path.join(home, "kept");
	const files = await Promise.all(["one.pdf", "two.pdf", "three.pdf"].map(async (name) => {
		fs.writeFileSync(path.join(slow, name), pdf([`Zebra ${name}`]));
		const real = path.join(slow, name);
		const { size, mtimeMs, ctimeMs } = fs.statSync(real);
		return { real, shown: name, size, mtimeMs, ctimeMs };
	}));
	const search = (deadline: number) => searchFolderWords({ words: "zebra", files, read: async (part) => part.map((file) => fs.readFileSync(file.real)), limit: 8, deadline, keptIn: kept, gone: () => true });
	const first = await search(Date.now() - 1);
	assert(first.places.length === 0 && first.later === 3, JSON.stringify(first));
	const second = await search(Date.now() + 60_000);
	assert(second.places.length === 3 && second.later === 0, JSON.stringify(second));
	const third = await search(Date.now() - 1);
	assert(third.places.length === 3 && third.later === 0, `kept texts need no time: ${JSON.stringify(third)}`);
});

finish("find-words-hard-line-smoke");
