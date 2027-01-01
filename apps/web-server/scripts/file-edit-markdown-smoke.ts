// A Markdown file edited as formatted text comes back as Markdown (web-ui/src/components/file-edit): what nobody
// touched letter for letter, and what was touched reads as the person sees it.
//
// M1  every page of the guide, opened and written back, is the same file
// M2  one word changed in files written in every way people write them: only that line is another
// M3  signs a person types as plain letters stay plain letters
// M4  hundreds of random changes in the guide's pages, each read again: it says what the editor showed, and few lines move
// M5  line ends: Windows', mixed ones, a last line without one, and the mark at a file's very beginning
// M6  one to three places typed into in each of many made-up files, written in every odd way: everything outside of the
//     touched words is the same, also in the same list, quote or row of a table
// M6b an underlined heading right below lines with addresses, and what is set in by a tab
// M7  a list's numbers when an item is typed into, put in or taken out, and what a table keeps when a row or column is
// M8  a file of blanks and line ends alone is what it was until somebody types
//
// M9  bold, italic and crossed out laid over each other from any letter to any other: the file says what the person sees
//
// No server and no browser. SEED=n tries other random changes.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const web = path.resolve(import.meta.dirname, "../../web-ui");
const ofThePage = createRequire(path.join(web, "package.json"));
(globalThis as { React?: unknown }).React = ofThePage("react");
const { EditorState } = (await import(pathToFileURL(ofThePage.resolve("prosemirror-state")).href)) as typeof import("prosemirror-state");
const { readMarkdown } = await import("../../web-ui/src/components/file-edit/markdown-read.js");
const { markdownWriter, shape } = await import("../../web-ui/src/components/file-edit/markdown-write.js");
const { marks, schema } = await import("../../web-ui/src/components/file-edit/markdown-schema.js");
const { markdownForm } = await import("../../web-ui/src/components/file-edit/markdown-page.js");
const { editedText } = await import("../../web-ui/src/components/file-edit/text-lines.js");

const ok = (what: string) => console.log(`  ok   ${what}`);
type Edit = (tr: InstanceType<typeof EditorState>["tr"], find: (words: string) => number) => unknown;
/** The file after one change; `find` gives the place before the words. */
function changed(text: string, edit: Edit): string {
	const read = readMarkdown(text)!;
	const state = EditorState.create({ doc: read.doc });
	const { tr } = state;
	edit(tr, (words) => {
		let place = -1;
		read.doc.descendants((node, pos) => { if (place < 0 && node.isText && node.text!.includes(words)) place = pos + node.text!.indexOf(words); });
		assert(place >= 0, `"${words}" is in the page`);
		return place;
	});
	return markdownWriter(read)(tr.doc);
}

const guide = path.resolve(import.meta.dirname, "../../../docs");
const pages = fs.readdirSync(guide, { recursive: true, encoding: "utf-8" }).filter((name) => name.endsWith(".md")).sort().map((name) => ({ name, text: fs.readFileSync(path.join(guide, name), "utf-8").replace(/\r\n/g, "\n") }));
assert(pages.length > 20, "the guide is there");
for (const { name, text } of pages) {
	const read = readMarkdown(text);
	assert(read, name);
	assert.equal(markdownWriter(read)(read.doc), text, name);
}
ok(`M1 ${pages.length} pages of the guide come back as they were`);

const ODD = `---
title: Harbour
---
Harbour
=======

Two   spaces, __strong__ and *slanted*,
wrapped by hand.  
A new line.

* star
* star two

  its second paragraph
+ plus

1) one
1) one again

|a|b|
|-|:-:|
|1|2 \\| 3|
| x |  quay|

[ref]: https://example.org "Title"
See [ref], [text][ref] and <https://example.org>.

    code by indent

~~~js
tildes
~~~
***
<b>html</b> &amp; \\*stars\\* $x^2$ ![pic](a.png)
`;
assert.equal(changed(ODD, () => {}), ODD);
for (const [word, line] of [["spaces", "Two   spaces, __strong__ and *slanted*,"], ["star two", "* star two"], ["second", "  its second paragraph"], ["one again", "1) one again"], ["quay", "| x |  quay|"], ["tildes", "tildes"], ["html", null]] as const) {
	const after = changed(ODD, (tr, find) => tr.insertText("Q", find(word)));
	const lines = ODD.split("\n"), now = after.split("\n");
	const differ = now.flatMap((each, i) => (each === lines[i] ? [] : [lines[i]]));
	assert(now.length === lines.length || line === "tildes", `${word}: as many lines, got ${after}`);
	if (line && line !== "tildes") assert.deepEqual(differ, [line], `only the line with "${word}" is another:\n${after}`);
	assert(after.replace("Q", "").replace(/\s/g, "").length >= ODD.replace(/\s/g, "").length - 4, `${word}: no words are lost`);
}
ok("M2 a changed word changes its line and no other");

for (const typed of ["*", "_a_", "# no heading", "- no list", "1. no list", "> no quote", "[x](y)", "<b>", "`tick`", "a * b * c", "~~no~~", "| no | table |", "&amp;", "\\", "$5 and $6", "C:\\new\\*.md", "___", "+ 1", "!", "[ ] no box"]) {
	const after = changed("Before\n\nAfter\n", (tr, find) => tr.insertText(`${typed} `, find("After")));
	const back = readMarkdown(after)!.doc;
	assert.deepEqual([back.childCount, back.child(1).type.name, back.child(1).textContent], [2, "paragraph", `${typed} After`], `typed as letters: ${typed}, written ${JSON.stringify(after)}`);
}
for (const sign of ["&amp;", "|", "\\", "*"]) {
	const address = "https://example.org/x", after = changed(`Costs 50 \\$ at ${address} now\n`, (tr, find) => tr.insertText(sign, find(address) + address.length));
	assert.equal(readMarkdown(after)!.doc.textContent, `Costs 50 $ at ${address}${sign} now`, after);
	assert(after.startsWith("Costs 50 \\$ at ") && !after.includes("&#"), `only what has to be is written otherwise: ${after}`);
}
ok("M3 typed signs stay the letters they are");

const BITS = [" ", "*", "_", "a", "word ", "`x`", "[", "]", "# ", "- ", "1. ", "<b>", "&amp;", "\\", "|", "$5", "~~", "https://example.org/a_b_c", "snake_case", "!", "(c)", "2*3*4", "C:\\a\\.env", "> "];
let seed = Number(process.env.SEED ?? 5), changes = 0, far = 0;
const any = (below: number): number => {
	seed = (seed + 0x6d2b79f5) | 0;
	let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
	return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * below);
};
for (const { name, text } of pages) {
	const read = readMarkdown(text)!, write = markdownWriter(read);
	let state = EditorState.create({ doc: read.doc });
	for (let n = 0; n < 6; n++) {
		const places: number[] = [];
		state.doc.descendants((node, pos) => { if (node.isTextblock && node.type !== schema.nodes.as_written) places.push(pos); });
		const pos = places[any(places.length)]!, node = state.doc.nodeAt(pos)!, end = pos + 1 + node.content.size, at = pos + 1 + any(node.content.size + 1);
		const tr = state.tr, kind = any(5);
		if (kind <= 1) tr.insertText(BITS[any(BITS.length)]!, at);
		else if (kind === 2) tr.delete(at, Math.min(end, at + any(12)));
		else if (kind === 3 && !node.type.spec.code) tr.addMark(at, Math.min(end, at + 1 + any(12)), [marks.strong, marks.em, marks.strike][any(3)]!.create());
		else if (kind === 4 && !/^table/.test(node.type.name)) tr.split(at);
		if (!tr.docChanged) continue;
		const before = write(state.doc);
		state = state.apply(tr);
		changes += 1;
		const after = write(state.doc);
		assert.deepEqual(shape(readMarkdown(after)!.doc), shape(state.doc), `${name}, change ${n + 1}: the file says what the editor shows`);
		const left = new Map<string, number>();
		for (const line of before.split("\n")) left.set(line, (left.get(line) ?? 0) + 1);
		const moved = after.split("\n").filter((line) => { const count = left.get(line) ?? 0; left.set(line, count - 1); return count <= 0; }).length;
		far = Math.max(far, moved);
	}
}
assert(changes > 100 && far <= 12, `${changes} changes, at most ${far} lines each`);
ok(`M4 ${changes} random changes read as they were made, at most ${far} lines each`);

for (const [file, edit, want] of [
	["a\r\nb\r\n", (text: string) => text.replace("b", "b\nc"), "a\r\nb\r\nc\r\n"],
	["\uFEFFa\nb", (text: string) => `${text}!`, "\uFEFFa\nb!"],
	["a\r\nb\nc\r\nd\n", (text: string) => text.replace("c", "x"), "a\r\nb\nx\r\nd\n"],
	["a\rb\r", (text: string) => text.replace("a", "x"), "x\rb\r"],
	["a\r\nb", (text: string) => `${text}\n`, "a\r\nb\r\n"],
	["", (text: string) => `${text}a\n`, "a\n"],
	["a\r\nb\nc\r\nd", (text: string) => text.replace("a", "x").replace("c", "y"), "x\r\nb\ny\r\nd"],
	["a\r\nb\nc\rd\n", (text: string) => text.replace("a", "a\nnew").replace("d", "e").replace("b", "b\nnew"), "a\r\nnew\r\nb\nnew\nc\re\n"],
	["a\nb\r\nc\r\n", (text: string) => text.replace("a\n", "").replace("c", "z"), "b\r\nz\r\n"],
	["\r\n \t\n\r\r\n", (text: string) => `x${text}`, "x\r\n \t\n\r\r\n"],
] as const) {
	const { text, back } = editedText(file);
	assert(!/[\r\uFEFF]/.test(text));
	assert.equal(back(text), file);
	assert.equal(back(edit(text)), want);
}
{
	// Far apart in a file too long to compare each line with each.
	const lines = Array.from({ length: 6000 }, (_, at) => `line ${at}${["\r\n", "\n", "\r"][at % 3]}`), mixed = lines.join("");
	const { text, back } = editedText(mixed);
	const at = (n: number) => `line ${n}\n`;
	assert.equal(back(text.replace(at(3), at(3) + "put in\n").replace(at(3000), "changed\n").replace(at(5990), "")), [...lines.slice(0, 4), "put in\r\n", ...lines.slice(4, 3000), "changed\r\n", ...lines.slice(3001, 5990), ...lines.slice(5991)].join(""));
}
ok("M5 each line ends as it did");

/** A made-up file: parts of every kind, each written in one of the ways people write them, with words of its own. */
const pick = <T>(of: readonly T[]): T => of[any(of.length)]!;
let said = 0;
const word = (): string => `${pick(["quay", "rope", "\\*tide\\*", "a_b_c", "AT&amp;T", "**bold**", "__strong__", "*thin*", "_leaning_", "`co  de`", "[link](<https://example.org/a b> 'Title')", "[ref][harbour]", "[Harbour]", "<b>html</b>", "2 \\< 3", "https://example.org/x_y", "~~gone~~", "caf\u00e9", "&copy;", "x  y", "![pic](a.png)", "\\# no", "50 \\$", "C:\\new\\.env"])} w${said += 1}`;
const words = (): string => Array.from({ length: 1 + any(4) }, word).join(" ");
const lead = (text: string, first: string, rest: string): string => text.split("\n").map((line, at) => (at ? line && rest + line : first + line)).join("\n");
const plain = (): string => pick([words, () => `${words()}\n${words()}`, () => `${words()}  \n${words()}\\\n${words()}`, () => `${words()} \n  ${words()}`])();
function list(deep: number): string {
	const numbered = any(2) === 0, start = pick([0, 1, 1, 3, 9]), step = pick([0, 0, 1, 1, 2]), sign = numbered ? pick([".", ")"]) : pick(["*", "+", "-"]), space = pick([" ", " ", "  ", "   "]), between = pick(["\n", "\n", "\n\n", "\n\n\n"]);
	return Array.from({ length: 2 + any(4) }, (_, at) => {
		const first = `${numbered ? start + at * step : ""}${sign}${space}`, box = any(5) === 0 ? pick(["[ ] ", "[x] ", "[X]  "]) : "";
		const inside = [plain(), ...(deep && any(3) === 0 ? [part(deep - 1)] : [])];
		return lead(box + inside.join(any(2) && /^[-+*] /.test(inside[1] ?? "") ? "\n" : "\n\n"), first, " ".repeat(first.length));
	}).join(between);
}
function table(): string {
	const width = 1 + any(4), open = width === 1 || any(3) ? "|" : "", close = width === 1 || any(3) ? "|" : "";
	const cell = (): string => pick([" ", "", "  ", "   "]) + (any(6) ? pick([() => `w${said += 1}`, () => `${word()} \\| ${word()}`, word])() : "") + pick([" ", "", "    "]);
	const row = (cells: string[]): string => (open || (cells[0]!.trim() ? "" : "x")) + cells.join("|") + (close || (cells.at(-1)!.trim() ? "" : "x"));
	const many = (): string[] => Array.from({ length: width }, cell);
	return [row(many()), row(many().map(() => pick(["-", " --- ", ":-", ":---:", " ---: ", "------"]))), ...Array.from({ length: any(4) }, () => row(any(6) || width < 3 ? many() : many().slice(1)))].join("\n");
}
function part(deep: number): string {
	return pick([
		plain, plain, table, table, () => list(deep), () => list(deep), () => list(deep),
		() => `${pick(["#", "##", "######"])}${pick([" ", "   "])}${words()}${pick(["", " #", "  ##  ", "  "])}`,
		() => `${any(3) ? "" : `[r${said += 1}]: https://example.org/${said}\n`.repeat(1 + any(2))}${words()}\n${pick(["===", "-----", "="])}`,
		() => `${pick(["```", "````", "~~~", "~~~~~"])}`.replace(/^.*$/, (fence) => `${fence}${pick(["", "js", " py  title"])}\nlet w${said += 1};\n\n\tw${said += 1}  \n${fence}`),
		() => `    w${said += 1}\n\n      w${said += 1}`,
		() => `> ${plain().replaceAll("\n", pick(["\n> ", "\n>", "\n"]))}`,
		() => (deep ? lead(`${part(deep - 1)}\n\n${plain()}`, "> ", "> ").replace(/\n\n/g, "\n>\n") : words()),
		() => pick(["***", "- - -", "___"]),
		() => `<div>\nw${said += 1}  <br>\n</div>`,
	])();
}
const file = (): string => `${any(5) ? "" : "---\ntitle:  Harbour \n---\n"}${pick(["", "", "\n", "\n\n"])}${Array.from({ length: 2 + any(6) }, () => part(2)).join("\u0000").replace(/\u0000/g, () => pick(["\n\n", "\n\n", "\n\n\n", "\n  \n"]))}\n\n[harbour]: https://example.org/h  "The harbour"\n${pick(["", "\n\n", "  "])}`;
type Doc = InstanceType<typeof EditorState>["doc"];
const FILES = Number(process.env.FILES ?? 800);
let typedInto = 0;
for (let n = 0; n < FILES; n++) {
	const text = file(), read = readMarkdown(text);
	assert(read, text);
	const places: { pos: number; node: Doc }[] = [];
	read.doc.descendants((node, pos) => { if (node.isTextblock && node.type !== schema.nodes.as_written) places.push({ pos, node }); });
	if (!places.length) continue;
	// From the last to the first, so the places before stay where they are.
	const chosen = [...new Set(Array.from({ length: 1 + any(3) }, () => pick(places)))].sort((a, b) => b.pos - a.pos), { tr } = EditorState.create({ doc: read.doc });
	const did = chosen.map(({ pos, node }) => {
		const at = pos + 1 + any(node.content.size + 1), way = any(4);
		if (way === 0) tr.insertText(pick(BITS), at);
		else if (way === 1 && node.content.size) tr.delete(at, Math.min(pos + 1 + node.content.size, at + 1 + any(6)));
		else tr.insertText("typed", at);
		// Taking the last letter of a paragraph away takes the paragraph away.
		if (!tr.doc.nodeAt(pos)!.textContent.trim()) tr.insertText("typed", pos + 1);
		return `at ${at - pos - 1} of ${node.type.name} ${JSON.stringify(node.textContent)}`;
	});
	if (!tr.docChanged) continue;
	typedInto += 1;
	const after = markdownWriter(read)(tr.doc), says = `file ${n}, typed ${did.join(", ")}\n--- before\n${text}\n--- after\n${after}`;
	assert.deepEqual(shape(readMarkdown(after)!.doc), shape(tr.doc), `reads as it was typed: ${says}`);
	const touched = chosen.map(({ node }) => read.placed.get(node));
	if (touched.includes(undefined)) continue;
	const front = text.length - read.text.length;
	let from = 0, seen = 0;
	for (const [i, { from: begins, to }] of touched.reverse().map((place) => place!).entries()) {
		const same = text.slice(from, front + begins), at = i === 0 ? 0 : after.indexOf(same, seen);
		assert(at >= 0 && after.startsWith(same, at), `only what was typed into is another: ${says}`);
		seen = at + same.length;
		from = front + to;
	}
	assert(after.length >= seen + text.length - from && after.endsWith(text.slice(from)), `only what was typed into is another: ${says}`);
}
assert(typedInto > FILES / 2);
ok(`M6 ${typedInto} made-up files, each typed into at one to three places: all the rest is the same to the letter`);

const LINKS = "[1]: https://example.org/a\n[2]: https://example.org/b\n";
for (const [text, word] of [
	[`Hello world\n\n${LINKS}Chapter two\n-----------\n\nSee [one][1].\n`, "Hello"],
	[`Hello world\n\n${LINKS}Chapter two\n-----------\n\nSee [one][1].\n`, "Chapter"],
	[`${LINKS}   Chapter two\n===\n`, "two"],
	[`> ${LINKS.replace("\n", "\n> ")}> Chapter two\n> ---\n>\n> Hello\n`, "Hello"],
	[`> ${LINKS.replace("\n", "\n> ")}> Chapter two\n> ---\n>\n> Hello\n`, "Chapter"],
	["-\t$$\n\tA = 3\n\t$$\n-\tnext\n", "next"],
	["-\t$$\n\tA = 3\n\t$$\n-\tnext\n", "A = 3"],
	["1.\t<div>\n\t  deep\n\t</div>\n2.\tnext\n", "deep"],
] as const) {
	const after = changed(text, (tr, find) => tr.insertText("Q", find(word)));
	assert.equal(after.replace(/[ \t]+/g, " "), text.replace(word, `Q${word}`).replace(/[ \t]+/g, " "), `typed before "${word}"`);
	assert.deepEqual(after.split("\n").filter((line) => !line.includes("Q")), text.split("\n").filter((line) => !line.includes(word)), `every other line is the same: "${word}"`);
}
ok("M6b addresses above an underlined heading are written once, and what a tab sets in keeps its signs");

/** The item, row or cell with these words. */
const around = (doc: Doc, words: string, type: string): { pos: number; node: Doc } => {
	const found: { pos: number; node: Doc }[] = [];
	doc.descendants((node, pos) => { if (node.type.name === type && node.textContent.includes(words)) found.push({ pos, node }); });
	assert(found.length, words);
	return found.at(-1)!;
};
function shaped(text: string, edit: (tr: InstanceType<typeof EditorState>["tr"], at: (words: string, type: string) => { pos: number; node: Doc }) => unknown): string {
	const read = readMarkdown(text)!, { tr } = EditorState.create({ doc: read.doc });
	edit(tr, (words, type) => around(read.doc, words, type));
	return markdownWriter(read)(tr.doc);
}
const paragraph = (words: string) => schema.nodes.paragraph.create(null, schema.text(words));
const newItem = (words: string) => schema.nodes.list_item.create(null, paragraph(words));
const typeIn = (words: string) => (text: string) => changed(text, (tr, find) => tr.insertText("Q", find(words)));
const afterItem = (words: string) => (text: string) => shaped(text, (tr, at) => { const { pos, node } = at(words, "list_item"); tr.insert(pos + node.nodeSize, newItem("new")); });
const without = (words: string, type = "list_item") => (text: string) => shaped(text, (tr, at) => { const { pos, node } = at(words, type); tr.delete(pos, pos + node.nodeSize); });
for (const [what, before, edit, want] of [
	["1. 1. 1.", "1. one\n1. two\n1. three\n", typeIn("one"), "1. Qone\n1. two\n1. three\n"],
	["3. 3.", "3. one\n3. two\n", typeIn("two"), "3. one\n3. Qtwo\n"],
	["0.", "0. one\n1. two\n", typeIn("two"), "0. one\n1. Qtwo\n"],
	["1)", "1) one\n1) two\n", typeIn("two"), "1) one\n1) Qtwo\n"],
	["1. 5. 2.", "1. one\n5. two\n2. three\n", typeIn("one"), "1. Qone\n5. two\n2. three\n"],
	["one more in 1. 1. 1.", "1. one\n1. two\n1. three\n", afterItem("one"), "1. one\n1. new\n1. two\n1. three\n"],
	["one more in 1. 2. 3.", "1.  one\n2.  two\n\n    its own\n3.  three\n", afterItem("one"), "1.  one\n2.  new\n3.  two\n\n    its own\n4.  three\n"],
	["one more makes ten", "8. a\n\n9. b\n\n   its own\n\n   - c &amp; d\n", afterItem("a"), "8. a\n\n9. new\n\n10. b\n\n    its own\n\n    - c &amp; d\n"],
	["one less", "1. one\n2. two\n3. three &amp; four\n", without("two"), "1. one\n2. three &amp; four\n"],
	["one less at the top", "1. one\n1. two\n1. three\n", without("one"), "1. two\n1. three\n"],
	["bullets", "*   one &amp; \\*\n*   two\n\n    + deep\n    + down\n", afterItem("one"), "*   one &amp; \\*\n*   new\n*   two\n\n    + deep\n    + down\n"],
	["a list deep down", "- a\n    1. b\n    1. c\n- d\n", typeIn("c"), "- a\n    1. b\n    1. Qc\n- d\n"],
	["a list in a quote", "> 1. a\n> 1. b\n>\n>  end\n", typeIn("a"), "> 1. Qa\n> 1. b\n>\n>  end\n"],
	["a cell", "| cat | dog  |\n|:-|--|\n|  a \\| b|c | \nx |  y  \n", typeIn("cat"), "| Qcat | dog  |\n|:-|--|\n|  a \\| b|c | \nx |  y  \n"],
	["a cell without bars", "cat | dog  \n-- | --\na  |  b\n", typeIn("a  |".slice(0, 1)), "cQat | dog  \n-- | --\na  |  b\n"],
	["a row less", "| a | b  |\n|--|--|\n|c|d  |\n|  e |f|\n", without("cd", "table_row"), "| a | b  |\n|--|--|\n|  e |f|\n"],
	["a row more", "|a|b|\n|--|--|\n|c|d  |\n|  e |f|\n", (text: string) => shaped(text, (tr, at) => { const { pos, node } = at("cd", "table_row"); tr.insert(pos + node.nodeSize, schema.nodes.table_row.create(null, ["x", "y"].map((words) => schema.nodes.table_cell.create(null, schema.text(words))))); }), "|a|b|\n|--|--|\n|c|d  |\n| x | y |\n|  e |f|\n"],
	["a column less", "|a|  b|c  |\n|:-|--|---:|\n|d|e &amp; f|  g|\n", (text: string) => shaped(text, (tr, at) => { for (const words of ["e & f", "b"]) { const { pos, node } = at(words, words === "b" ? "table_head" : "table_cell"); tr.delete(pos, pos + node.nodeSize); } }), "|a|c  |\n|:-|---:|\n|d|  g|\n"],
	["a short row", "|a|b|c|\n|-|-|-|\n|d|\n", typeIn("d"), "|a|b|c|\n|-|-|-|\n|Qd|\n"],
	["a long fence", "`````md\n```\nx\n```\n`````\n", typeIn("x"), "`````md\n```\nQx\n```\n`````\n"],
	["the last blanks", "a  \nb\\\nc   \n\n\n\nd  \n \n", typeIn("a"), "Qa  \nb\\\nc   \n\n\n\nd  \n \n"],
] as const) assert.equal(edit(before), want, what);
ok("M7 lists and tables keep their numbers, signs and blanks");

for (const text of ["", "\n", "\n\n\n", " \t \n\t", "   ", "\uFEFF\n", "\r\n\r\n", "\r", " \n\r\n \r", "\u00a0\n", "\f", "---\na: b\n---\n\n \n", "\n\n[a]: b\n", "&nbsp;\n"]) {
	const { text: plainText, back } = editedText(text);
	const form = markdownForm(plainText)!;
	assert.equal(back(form.write(form.doc)), text, `nobody typed in ${JSON.stringify(text)}`);
	assert.equal(back(form.write(EditorState.create({ doc: form.doc }).tr.doc)), text);
	// Another text of the same file takes its place, as when a room wrote in it.
	const next = form.again(plainText)!;
	assert.equal(back(next.write(next.doc)(next.doc)), text);
}
const typed = (text: string): string => { const read = readMarkdown(text)!; return markdownWriter(read)(EditorState.create({ doc: read.doc }).tr.insertText("typed", 1).doc); };
assert.deepEqual(["", "\n\n\n", " \t\n \n"].map(typed), ["typed\n", "typed\n\n\n", "typed\n \n"]);
ok("M8 a file of blanks is what it was until somebody types");

/** Marks over the words given, one after the other. */
const laidOver = (text: string, over: readonly (readonly [mark: "strong" | "em" | "strike", words: string])[]): string => changed(text, (tr, find) => { for (const [mark, words] of over) { const at = find(words); tr.addMark(at, at + words.length, marks[mark].create()); } });
// Where one ends inside another, the other begins anew: a space or a line end there once stood behind its sign, and the stars showed.
assert.equal(laidOver("Open all rooms and press it.\n", [["strong", "all rooms"], ["strike", "rooms and"]]), "Open **all ~~rooms~~** ~~and~~ press it.\n");
assert.equal(laidOver("Choose words in use.\n", [["em", "words in"], ["strong", "in use"]]), "Choose *words **in*** **use**.\n");
assert.equal(laidOver("one two\nthree four\n", [["strong", "one two"], ["em", "two"]]), "**one *two***\nthree four\n");
// A stroke typed before a link stays a stroke, also on a line with a name that looks like an address.
assert.equal(changed("Type `x`. [On a small](your-own-server.md) one\n", (tr, find) => tr.insertText("\\", find("On a"), find("On a"))), "Type `x`. \\\\[On a small](your-own-server.md) one\n");
// The first of an item's paragraphs with only a space left in it: the second one is still the item's.
assert.equal(changed("- A\n\n  room\n- b\n", (tr, find) => tr.insertText(" ", find("A"), find("A") + 1)), "- room\n- b\n");
let odd = 0;
const LINES = ["Bring the big tent and two ropes.\n", "- one item here\n- two items here\n", "See [the plan](https://example.org/a) now, please.\n", "| a b c | d e |\n|---|---|\n| f g h | i j |\n", "Some `code here` and **bold words** and *more words* here.\n", "# A big heading here\n", "one two\nthree four\n"];
for (let n = 0; n < 1_500; n++) {
	const text = LINES[any(LINES.length)]!, read = readMarkdown(text)!, { tr } = EditorState.create({ doc: read.doc });
	for (let left = 2 + any(3); left > 0; left--) { const at = 1 + any(read.doc.content.size - 1); tr.addMark(at, Math.min(read.doc.content.size, at + 1 + any(14)), [marks.strong, marks.em, marks.strike][any(3)]!.create()); }
	const after = markdownWriter(read)(tr.doc);
	if (JSON.stringify(shape(readMarkdown(after)!.doc)) !== JSON.stringify(shape(tr.doc))) { odd += 1; console.log(`       ${JSON.stringify(after)}`); }
}
assert.equal(odd, 0, "marks laid over each other read as they were laid");
ok("M9 bold, italic and crossed out over each other");

console.log("file-edit-markdown smoke: ok");
process.exit(0);
