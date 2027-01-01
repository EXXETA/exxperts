// A room finds the place in its files that says something, also when the question used other words or another language:
// the assistant gives several words, and the best places come first. Rows 1 and 2: search_file on the files of the chat,
// grep's words in the folder, in text, PDF, Word, PowerPoint and Excel files, each with its page, slide or sheet, and
// the same through the Mac's file program. Row 3: a changed, a new and a deleted file, and what is read only once.
// Row 4: a folder that is no longer the room's leaves nothing behind. Row 5: how many places come. Row 6: search_file looks
// through the room's folder too. Row 7: the languages of the files are named.
// Run: npm run smokes -- find-words
import fs from "node:fs";
import path from "node:path";
import { assert, docx, filesByProgram, finish, folder, keptText, keptTexts, newFolder, pdf, placesOf, pptx, row, shelf, store, toolsOf, useFolder, xlsx, ROOM } from "./find-words-room.js";

const LEASE = ["Mietvertrag Seeweg 4", "Die Miete ist am Ersten jedes Monats zu zahlen.", "Haustiere sind erlaubt.", "Das Mietverhaeltnis kann mit einer Frist von drei Monaten auf Ende Maerz gekuendigt werden."];
const NOTICE = "notice period terminate cancel lease Kündigung Kündigungsfrist kündigen délai résiliation";
const files: Record<string, Buffer | string> = {
	"lease.pdf": pdf(LEASE),
	"insurance.docx": await docx(["Household policy", "Damage must be reported within seven days.", "Bicycles are covered up to 2,000 francs."]),
	"kickoff.pptx": await pptx(["Kick-off", "Il budget approvato ammonta a 48.000 euro"]),
	"costs.xlsx": xlsx({ Overview: [["Trip"], ["Lisbon"]], Hotels: [["Hotel", "Nights", "Price"], ["Casa Azul", 3, 540], ["Mar Vista", 2, 410]] }),
	"notes.md": "# Garden\n\nThe hedge is cut in autumn.\n\nThe pump stands behind the shed.\n",
};
for (const [name, bytes] of Object.entries(files)) {
	fs.writeFileSync(path.join(shelf, name), bytes);
	fs.mkdirSync(path.join(folder, "2026"), { recursive: true });
	fs.writeFileSync(path.join(folder, "2026", name), bytes);
}
const tools = toolsOf(folder);
const boxed = toolsOf(folder, filesByProgram);

/** The same search in the files of the chat, in the folder, and in the folder through the file program: each one's answer. */
const everywhere = async (words: string) => [
	["the chat's files", "", await tools.search_file!({ query: words })],
	["the folder", "2026/", await tools.grep!({ words })],
	// The program is the Mac's and Linux's; on Windows the app reads the folder itself.
	...(process.platform === "win32" ? [] : [["the folder, by the program", "2026/", await boxed.grep!({ words })] as const]),
] as const;

await row("1. other words and other languages find the page, the slide, the sheet and the paragraph", async () => {
	for (const [words, file, marker, says] of [
		[NOTICE, "lease.pdf", "[page 4]", "Frist von drei Monaten"],
		["Schaden melden Frist report damage claim deadline days", "insurance.docx", "", "within seven days"],
		["money approved budget Budget genehmigt spend amount", "kickoff.pptx", "[slide 2]", "48.000 euro"],
		["hotel night price Lisbon Mar Vista accommodation", "costs.xlsx", "[sheet Hotels]", "Mar Vista | 2 | 410"],
		["water pump Pumpe where stands", "notes.md", "", "behind the shed"],
	] as const) for (const [where, below, { text }] of await everywhere(words)) {
		const first = text.split("\n\n")[0]!;
		assert(placesOf(text)[0]?.startsWith(`${below}${file}:`) && first.includes(marker) && first.includes(says), `${where}, "${words}": expected ${file} ${marker} first, got ${text.slice(0, 700)}`);
	}
});

await row("2. words given exactly stand first, a glob and a path narrow, and the answer names the files as they were read", async () => {
	for (const [where, below, { text, details }] of await everywhere("hedge is cut")) {
		assert(placesOf(text)[0] === `${below}notes.md:1`, `${where}: ${text}`);
		assert(details?.versions?.[`${below}notes.md`]?.bytes === Buffer.byteLength(String(files["notes.md"])), `${where}: the version read is kept: ${JSON.stringify(details)}`);
	}
	const words = "Lisbon Mar Vista pump lease Miete";
	const only = placesOf((await tools.grep!({ words, glob: "*.xlsx" })).text);
	assert(only.length > 0 && only.every((place) => place.includes("costs.xlsx")), `the glob: ${only}`);
	const one = placesOf((await tools.grep!({ words, path: "2026/lease.pdf" })).text);
	assert(one.length > 0 && one.every((place) => place.startsWith("2026/lease.pdf:")), `one file: ${one}`);
	const named = placesOf((await tools.search_file!({ query: words, name: "costs.xlsx" })).text);
	assert(named.length > 0 && named.every((place) => place.startsWith("costs.xlsx:")), `one file of the chat: ${named}`);
	const lines = (await tools.grep!({ pattern: "stands behind" })).text;
	assert(lines.startsWith("2026/notes.md:5: The pump stands behind the shed."), `a pattern still gives its lines: ${lines}`);
});

await row("3. a changed file, a new one and a deleted one count from the next search on, and nothing is read twice", async () => {
	const before = keptTexts();
	assert([...before.keys()].sort().join() === "costs.xlsx,insurance.docx,kickoff.pptx,lease.pdf", `the documents' texts are kept: ${[...before.keys()]}`);
	const lease = path.join(folder, "2026", "lease.pdf");
	fs.writeFileSync(lease, pdf([...LEASE.slice(0, 3), "Neu: Kuendigungsfrist sechs Monate."]));
	fs.writeFileSync(path.join(folder, "gym.pdf"), pdf(["Gym contract", "Cancel in writing before the end of June."]));
	const { text } = await tools.grep!({ words: NOTICE });
	assert(text.includes("sechs Monate") && !text.includes("drei Monaten") && text.includes("gym.pdf:"), `the files as they are now: ${text}`);
	assert(!keptText("lease.pdf").includes("drei Monaten"), "the old text is gone");
	for (const name of ["insurance.docx", "kickoff.pptx", "costs.xlsx"]) assert(keptTexts().get(name) === before.get(name), `${name} was not read again`);
	fs.rmSync(lease);
	const after = (await tools.grep!({ words: NOTICE })).text;
	assert(!after.includes("lease.pdf") && !keptTexts().has("lease.pdf") && keptTexts().size === 4, `a deleted file leaves nothing: ${after} ${[...keptTexts().keys()]}`);
});

await row("4. a folder that is no longer the room's leaves none of its documents' texts behind", async () => {
	useFolder(folder);
	assert(keptTexts().size === 4, "the same folder saved again keeps them");
	const other = newFolder("other");
	fs.writeFileSync(path.join(other, "tax.pdf"), pdf(["Tax return 2025", "Refund 312 francs"]));
	useFolder(other);
	assert(keptTexts().size === 0, `another folder: ${[...keptTexts().keys()]}`);
	const { text } = await toolsOf(other).grep!({ words: "refund money back tax Rückerstattung" });
	assert(text.includes("312 francs") && keptTexts().size === 1, text);
	store.deletePersistentRoomDefaultCapabilityPolicy(ROOM);
	assert(keptTexts().size === 0, "no folder at all");
});

await row("5. eight places come unless more are asked for, and the answer says how many hold the words", async () => {
	const many = newFolder("many");
	for (let at = 1; at <= 40; at += 1) fs.writeFileSync(path.join(many, `letter-${at}.txt`), `Letter ${at}\n\nThe invoice was paid${at === 17 ? " late, with a reminder fee of 20 francs" : ""}.\n`);
	const grep = toolsOf(many).grep!;
	const { text } = await grep({ words: "invoice paid late reminder fee Mahnung" });
	assert(placesOf(text).length === 8 && placesOf(text)[0] === "letter-17.txt:1" && text.includes("The 8 best of 40 places"), text);
	assert(placesOf((await grep({ words: "invoice", limit: 400 })).text).length === 25, "at most 25");
});

await row("6. one search looks through the chat's files and the folder, and says which tool opens which", async () => {
	useFolder(folder);
	const { text, details } = await toolsOf(folder, undefined, true).search_file!({ query: NOTICE });
	const [chat, below] = text.split("In the room's folder; open these with read, not read_file:");
	assert(placesOf(chat!)[0] === "lease.pdf:10" && below !== undefined && placesOf(below)[0]?.startsWith("gym.pdf:"), text);
	assert(details?.versions?.["lease.pdf"] && details?.folderVersions?.["gym.pdf"], `each by its own place: ${JSON.stringify(details)}`);
	const named = (await toolsOf(folder, undefined, true).search_file!({ query: NOTICE, name: "lease.pdf" })).text;
	assert(!named.includes("In the room's folder"), "one file named is one file searched");
	for (const name of fs.readdirSync(shelf)) fs.rmSync(path.join(shelf, name));
	const only = (await toolsOf(folder, undefined, true).search_file!({ query: NOTICE })).text;
	assert(placesOf(only).some((place) => place.startsWith("gym.pdf:")), `a room with a folder alone: ${only}`);
});

await row("7. the answer names the languages the files are in, so the next search has words in each", async () => {
	const mixed = newFolder("mixed");
	fs.writeFileSync(path.join(mixed, "a.txt"), "Der Vertrag wird mit der Unterschrift gültig und ist nicht übertragbar. Die Parteien sind mit der Regelung einverstanden, und das gilt von Anfang an.\n");
	fs.writeFileSync(path.join(mixed, "b.txt"), "Il contratto non è trasferibile e gli importi sono pagati dal cliente. La consegna della merce avviene dal lunedì; il ritardo di due giorni non è ammesso per gli ordini.\n");
	// One text in each language: the newer one is read first, and its language named first.
	fs.utimesSync(path.join(mixed, "b.txt"), new Date(), new Date(Date.now() - 60_000));
	for (const words of ["signature valid", "contratto"]) assert((await toolsOf(mixed).grep!({ words })).text.includes("These files are in German and Italian."), words);
});

finish("find-words-smoke");
