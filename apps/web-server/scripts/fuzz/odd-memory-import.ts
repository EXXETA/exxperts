// Memories from other assistants, as people paste and export them, with odd lines, marks, tables and damage: every line's own
// word (a heading with nothing under it aside) must come back in a note, in a topic, or among what was left out with its reason, as the reader promises.
//
//   npx tsx scripts/fuzz/odd-memory-import.ts [seed] [seconds]
//
// What counts as a find: a word gone without being told, a throw that is no plain refusal, reading that takes over a second.
import { ImportUnreadableError, readImport } from "../../src/memory-import-read.js";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";

const [seed = "2650", seconds = "20"] = process.argv.slice(2);
const random = seeded(`${seed}/import`), until = Date.now() + Number(seconds) * 1_000;
let count = 0, tries = 0;
const seen = new Map<string, [number, string]>();
const find = (key: string, what: string) => { const had = seen.get(key); seen.set(key, [(had?.[0] ?? 0) + 1, !had || what.length < had[1].length ? what : had[1]]); };
const token = () => `Zq${(count += 1).toString(36)}x`;
const SAYS = ["likes tea from", "works at", "has a dog called", "lives near", "is moving to", "met Dr. Meier in", "rows with", "is learning", "Geburtstag mit", "s'appelle", "住在"];
const WHO = ["User", "Mara", "The user", "She", "I", "Mara Lindt", "My sister", "Sie", "user"];
const said = () => { const own = token(); return [own, `${random.pick(WHO)} ${random.pick(SAYS)} ${own}${random.pick([".", ".", "", "!", " and more", ", e.g. at 5 p.m.", " (2024-05-01)", ":", ";", " | x", " **", " `code`", " <b>x</b>", " https://example.com/a?b=c", ""])}`] as const; };
const MARK = ["- ", "* ", "• ", "1. ", "12) ", "a) ", "– ", "✅ ", "- [ ] ", "- [x] ", "", "", "", "[2025-03-01] - ", "[unknown] - ", "2025-03-01: ", "(2025-03-01) ", "[March 3, 2025] ", "[04.03.2025] ", "> ", ">> ", "| ", "\t- ", "    - ", "**", "“", "- **Role**: ", "[Stated] "];
const HEAD = ["## ", "# ", "### ", "**", "", "1. **", "###### "], ROUND = ["Sure! Here is everything I have stored:", "Let me know if you want more!", "```", "~~~", "---", "***", "", "", "", "|---|---|", "<memory>", "</memory>", "Archived:", "## Deleted", "# Memory export", "Passwords:", "END", "===", ...ODD_TEXTS.filter((each) => !/[({]{4}/.test(each))];
while (Date.now() < until) {
	tries += 1;
	const lines: string[] = [], tokens = new Map<string, string>();
	for (let left = 1 + random.int(12); left > 0; left -= 1) {
		const way = random.int(10);
		if (way < 6) { const [own, words] = said(), mark = random.pick(MARK); const line = `${mark}${words}${mark === "**" ? "**" : mark === "“" ? "”" : mark === "| " ? " |" : ""}`; lines.push(line); tokens.set(own, line); }
		else if (way < 8) { const own = token(), mark = random.pick(HEAD), line = `${mark}${random.pick(["Plans", "Work at", "Topic", "TOPIC", "Über"])} ${own}${mark.includes("**") ? "**" : ""}${random.pick(["", ":", ""])}`; lines.push(line); }
		else lines.push(random.pick(ROUND));
	}
	const text = lines.join(random.pick(["\n", "\n", "\r\n", "\n\n", "\r"])), json = random.chance(0.25);
	const files = json ? [{ name: random.pick(["memories.json", "export.json", "memory.json"]), text: JSON.stringify(random.pick([lines, { memories: lines }, { memories: lines.map((memory) => ({ memory, created_at: "2025-01-01" })) }, [{ conversations_memory: text }]])) }] : [{ name: random.pick(["pasted.txt", "memory.md", "notes.markdown"]), text }];
	if (random.chance(0.05)) files[0]!.text = files[0]!.text.slice(0, random.int(files[0]!.text.length));
	const began = performance.now();
	try {
		const read = readImport(files, random.pick(["chatgpt", "claude", "grok", "other"] as const));
		const all = [...read.notes.flatMap((note) => [note.text, note.topic]), ...read.leftOut.map((each) => each.text)].join("\n");
		for (const [own, line] of tokens) if (files[0]!.text.includes(own) && !all.toLowerCase().includes(own.toLowerCase())) {
			const masked = read.leftOut.some((each) => each.why === "secret" as never) || /\[|•••|…/.test(all);
			find(`${json ? "json" : "text"} ${line.replace(/Zq\w+x/, "#").slice(0, 14)}`, `${masked ? "(something was masked) " : ""}${JSON.stringify(line)} is nowhere, from ${JSON.stringify(files[0]!.text).slice(0, 500)} => ${JSON.stringify(read.notes.map((note) => `${note.topic}: ${note.text}`)).slice(0, 300)} left out ${JSON.stringify(read.leftOut).slice(0, 250)}`);
		}
	} catch (error) { if (!(error instanceof ImportUnreadableError)) find(`throws ${(error as Error).message.slice(0, 40)}`, JSON.stringify(files[0]!.text).slice(0, 300)); }
	if (performance.now() - began > 1_000) find("slow", `${Math.round(performance.now() - began)} ms ${JSON.stringify(files[0]!.text).slice(0, 200)}`);
}
console.log(`seed ${seed}: ${tries} texts, ${count} lines, ${seen.size} kinds of finds`);
for (const [key, [times, what]] of [...seen].sort((a, b) => b[1][0] - a[1][0])) console.log("FIND", times, "x", key, "|", what.slice(0, 900));
