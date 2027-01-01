// Awkward text files through the reading and writing parts of the editors beside the chat, without a page: a text and
// a Markdown file. One place is typed into in each, and everything outside of it must stay what it
// was, byte for byte.
//
//   npx tsx scripts/fuzz/odd-text-files.ts [seed] [seconds] [lines|md] [folder with real files to use as well]
//
// What counts as a find: an untouched file that comes back otherwise, typed letters that aren't where they were typed when
// the file is read again, or any other byte that moved. Each kind of find is printed with the shortest text that shows it.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { seeded } from "./fuzz-random.js";

const web = path.resolve(import.meta.dirname, "../../../web-ui");
const ofThePage = createRequire(path.join(web, "package.json"));
(globalThis as { React?: unknown }).React = ofThePage("react");
const { EditorState } = (await import(pathToFileURL(ofThePage.resolve("prosemirror-state")).href)) as typeof import("prosemirror-state");
const edit = "../../../web-ui/src/components/file-edit";
const { editedText } = await import(`${edit}/text-lines.js`);
const { readMarkdown } = await import(`${edit}/markdown-read.js`);
const { markdownWriter } = await import(`${edit}/markdown-write.js`);

const [seed = "1", seconds = "60", only = "", folder = ""] = process.argv.slice(2);
const random = seeded(`odd-text-files ${seed}`), { pick, int, chance } = random;
const until = (share: number) => Date.now() + Number(seconds) * 1000 * share;
const finds = new Map<string, { text: string; says: string; count: number }>();
const found = (kind: string, text: string, says: string) => {
	const known = finds.get(kind);
	if (!known || text.length < known.text.length) finds.set(kind, { text, says, count: (known?.count ?? 0) + 1 }); else known.count += 1;
};
const counts: Record<string, number> = {};
const did = (what: string) => { counts[what] = (counts[what] ?? 0) + 1; };
const parts = only ? [only] : ["lines", "md"], share = 1 / parts.length;
const real = (...kinds: string[]): { name: string; text: string }[] => !folder ? [] : kinds.flatMap((kind) => {
	const at = path.join(folder, kind);
	return !fs.existsSync(at) ? [] : fs.readdirSync(at).flatMap((name) => { const bytes = fs.readFileSync(path.join(at, name)), text = bytes.toString("utf-8"); return Buffer.from(text, "utf-8").equals(bytes) && !text.includes("\0") && text.length < 200_000 ? [{ name: `${kind}/${name}`, text }] : []; });
});
const T = "ZqZ";

const ODD_WORDS = ["a", "word", "007", "1e10", "12345678901234567890", "=cmd|' /C calc'!A0", "+49 30", "1,50", "1;50", "", " ", "  x ", "\u00a0", "é", "e\u0301", "👩‍👩‍👧", "\u202babc\u202c", "שלום", "مرحبا 12", "\u2028", "\u2029", "\u0085", "\u000b", "\u000c", "\u200b", "\ufeff", "'", "|", "\t", "#", "NULL", "-", "\u0001"];

if (parts.includes("lines")) {
	const end = until(share);
	const files = real("txt", "json", "xml", "html", "md");
	while (Date.now() < end) {
		const file = files.length && chance(0.3) ? pick(files) : null;
		const ends = pick([["\n"], ["\r\n"], ["\r"], ["\n", "\r\n"], ["\n", "\r\n", "\r"], ["\n\r"], ["\r\r\n"]]), same = chance(0.5);
		const text = file?.text ?? `${chance(0.2) ? "\ufeff" : ""}${Array.from({ length: 1 + int(12) }, () => (same ? pick(["", "x", "y"]) : pick(ODD_WORDS) + pick(ODD_WORDS)) + pick(ends)).join("")}${chance(0.5) ? pick(ODD_WORDS) : ""}`;
		did("lines");
		const { text: plain, back } = editedText(text);
		if (back(plain) !== text) found("lines: untouched", text, "");
		// One letter put in: only that is another. Then one line more, and one less.
		const at = int(plain.length + 1), typed = back(plain.slice(0, at) + T + plain.slice(at));
		if (typed.replace(T, "") !== text) found("lines: a word typed, other bytes moved", text, `at ${at} gives ${JSON.stringify(typed).slice(0, 500)}`);
		const more = back(`${plain.slice(0, at)}\n${plain.slice(at)}`), kinds = (each: string) => (each.match(/\r\n|\r|\n/g) ?? []).join("|");
		if (more.replace(/[\r\n]/g, "") !== text.replace(/[\r\n]/g, "")) found("lines: Enter, words moved", text, `at ${at}`);
		const [k, m] = [kinds(text).split("|"), kinds(more).split("|")];
		if (kinds(text) && !m.some((_, n) => [...m.slice(0, n), ...m.slice(n + 1)].join("|") === k.join("|"))) found("lines: Enter, other line ends changed", text, `at ${at} gives ${JSON.stringify(more).slice(0, 500)}`);
	}
}

const WORDS = [...ODD_WORDS.filter((word) => !/^[\t\n]*$/.test(word)), "quay", "**bold**", "__b__", "*i*", "_i_", "***bi***", "~~s~~", "~s~", "`c`", "``a`b``", "`a|b`", "[l](http://a.b)", "[l]( <a b> 'T' )", "[l](a \"t\\\"q\")", "[12]", "[12][]", "[x][12]", "[^1]", "[^no]", "$x^2$", "$$y$$", "\\(z\\)", "<b>h</b>", "<!-- c -->", "<br>", "&amp;", "&nbsp;", "&copy;", "&#x41;", "&notit;", "\\*", "\\\\", "C:\\x\\*", "![p](a.png \"t\")", "http://x.y/a_b", "www.x.org", "a@b.test", "<http://x.y>", "snake_case_a", "2*3*4", "50 $ and $", "a\tb", "x  y", ":smile:", "{.class}", "==m==", "H~2~O", "x^2^", "[ ]", "[x]", "\"q\"", "--", "...", "a|b", "\\|", "[[wiki]]", "[a [b] c](u)", "!", "`", "``", "*", "_", "**", "<", "&"];
if (parts.includes("md")) {
	const end = until(share), files = real("md", "txt");
	const line = () => Array.from({ length: 1 + int(5) }, () => pick(WORDS)).join(pick([" ", " ", "  ", ""]));
	const para = () => Array.from({ length: 1 + int(3) }, line).join(pick(["\n", "\n", "  \n", "\\\n", " \n   ", "\n\t"]));
	const lead = (text: string, first: string, rest: string) => text.split("\n").map((each, n) => (n ? (each ? rest + each : each) : first + each)).join("\n");
	const block = (deep: number): string => pick([para, para, () => `${"#".repeat(1 + int(7))}${pick([" ", "\t", "  ", ""])}${line()}${pick(["", " ##", " #  "])}`, () => `${line()}\n${pick(["==", "---", "-", "=  "])}`,
		() => Array.from({ length: 1 + int(3) }, (_, n) => { const sign = pick(["-", "*", "+", "1.", "2)", `${n + 1}.`]), gap = pick([" ", "  ", "\t", "    ", "     "]); return lead(pick(["", "", "[ ] ", "[x] ", "[X]"]) + (deep ? block(deep - 1) + pick(["", `\n\n${para()}`, `\n${block(deep - 1)}`]) : para()), sign + gap, pick([" ".repeat(sign.length + gap.length), "\t", "  ", "    "])); }).join(pick(["\n", "\n\n", "\n\n\n", "\n \n"])),
		() => lead(deep ? `${block(deep - 1)}${pick(["", `\n\n${para()}`])}` : para(), "> ", pick(["> ", ">", ">  ", "> > ", ""])),
		() => { const fence = pick(["```", "~~~", "````"]); return `${fence}${pick(["", "js", " py {1,3}"])}\n${pick([line, () => "\n\n", () => "```", () => " x\n\n\ty  ", () => ""])()}\n${pick([fence, fence, "", `${fence}  `])}`; },
		() => `    ${line()}\n\n\t${line()}`, () => pick(["---", "***", "_ _ _", "* * *", "-----   "]),
		() => { const w = 1 + int(4), row = () => pick(["|", "| ", ""]) + Array.from({ length: chance(0.8) ? w : 1 + int(5) }, () => pick(WORDS).replace(/(?<!\\)\|/g, chance(0.7) ? "\\|" : "|")).join(pick(["|", " | "])) + pick(["|", " |", "", " |  "]); return [row(), `|${Array.from({ length: w }, () => pick(["-", "---", ":-:", " --: "])).join("|")}|`, ...Array.from({ length: int(4) }, row)].join("\n"); },
		() => `<div class="a">\n${line()}\n${pick(["", "\n"])}</div>`, () => `<details>\n<summary>${line()}</summary>\n\n${para()}\n\n</details>`, () => `<!-- ${line()}\n\n${line()} -->`, () => `$$\n${line()}\n$$`, () => `[^1]: ${para()}`, () => `[12]: http://r.e/f ${pick(["", "\"T\"", "'T'"])}`, () => `[12]:\n   <u v>\n  "x"`, () => `Term\n: ${line()}`, () => `:::note\n${line()}\n:::`])();
	const make = () => `${pick(["", "", "", "\ufeff", "---\ntitle: x\n---\n", "---\na: 1\n\n# c\nb: [x]\n---\n\n", "+++\na=1\n+++\n", "\n\n", "  "])}${Array.from({ length: 1 + int(5) }, () => block(2) + pick(["\n\n", "\n\n", "\n", "\n\n\n", "\n  \n", " \n\t\n"])).join("")}${pick(["", "\n", "x"])}`;
	/** What is wrong after a word was typed into one place, or null. Signs that came or went say how bad it is. */
	const look = (text: string, plain: string, back: (edited: string) => string, read: any, write: (doc: any) => string, node: any, at: number): [kind: string, says: string] | null => {
		const state = EditorState.create({ doc: read.doc });
		let after: string, doc: any;
		try { doc = state.tr.insertText(T, at).doc; after = back(write(doc)); } catch (error) { return [`md: writing fails: ${(error as Error).message.slice(0, 80)}`, String((error as Error).stack).slice(0, 600)]; }
		const what = `in ${node.type.name} ${JSON.stringify(node.textContent.slice(0, 80))}\n   gives ${JSON.stringify(after).slice(0, 900)}`;
		if (!after.includes(T)) return ["md: the typed letters are gone", what];
		if (after.split(T).length !== 2) return ["md: the typed letters stand there twice", what];
		if (back(write(state.tr.insertText(T, at).delete(at, at + T.length).doc)) !== text) return ["md: typed and taken out again, the file is another", what];
		const now = after.replace(T, "");
		if (now === text) return null;
		const bare = (each: string) => each.replace(/[\s>]/g, ""), [was, is] = [bare(text), bare(now)];
		if (was === is) return [`md: only blanks moved (${node.type.name})`, what];
		const count = (each: string) => { const all = new Map<string, number>(); for (const letter of each) all.set(letter, (all.get(letter) ?? 0) + 1); return all; };
		const [a, b] = [count(was), count(is)];
		let gone = 0, come = 0;
		for (const [letter, many] of a) gone += Math.max(0, many - (b.get(letter) ?? 0));
		for (const [letter, many] of b) if (!/[\\`~]/.test(letter)) come += Math.max(0, many - (a.get(letter) ?? 0));
		if (node.type.name === "code_block") return [`md: code, its fence is written anew`, what];
		const lines = now.split("\n").length - text.split("\n").length;
		if (gone > 2) return [`md: MUCH is gone (${node.type.name})`, `${gone} gone, ${what}`];
		if (come > 4) return [`md: MUCH came (${node.type.name})`, `${come} came, ${what}`];
		if (lines < 0) return [`md: LINES are gone (${node.type.name})`, what];
		if (gone) return [`md: signs of the file are GONE (${node.type.name})`, `${gone} gone, ${what}`];
		if (come) return [`md: signs came that nobody typed (${node.type.name})`, `${come} came, ${what}`];
		return [`md: strokes or fences came (${node.type.name})`, what];
	};
	/** The first find of one kind (or of any) in a text, at each word of it. */
	const every = (text: string, kind?: string, one = false): [string, string] | null => {
		const { text: plain, back } = editedText(text);
		let read: any;
		try { read = readMarkdown(plain); } catch { return null; }
		if (!read) return null;
		const write = markdownWriter(read), all: [any, number][] = [];
		read.doc.descendants((node: any, pos: number) => {
			if (!node.isTextblock) return;
			const words = node.textBetween(0, node.content.size, "\u0000", "\u0000") as string;
			for (let n = 1; n < words.length; n += 1) if (/[a-z]/i.test(words[n - 1]!) && /[a-z]/i.test(words[n]!) && !node.resolve(n).marks().some((mark: any) => mark.type.name === "link")) { all.push([node, pos + 1 + n]); if (!one) break; }
		});
		if (one) { const [node, at] = all.length ? pick(all) : [null, 0]; return node && look(text, plain, back, read, write, node, at); }
		for (const [node, at] of all.slice(0, 40)) { const got = look(text, plain, back, read, write, node, at); if (got && got[0] === kind) return got; }
		return null;
	};
	const shrunk = (text: string, kind: string): string => {
		for (let size = Math.ceil(text.length / 2), until = Date.now() + 4_000; size >= 1 && Date.now() < until;) {
			let less = false;
			for (let at = 0; at < text.length && Date.now() < until;) { const next = text.slice(0, at) + text.slice(at + size); if (every(next, kind)) { text = next; less = true; } else at += size; }
			if (!less || size > 1) size = size === 1 ? 0 : Math.floor(size / 2);
		}
		return text;
	};
	while (Date.now() < end) {
		const file = files.length && chance(0.15) ? pick(files) : null;
		let text = file?.text ?? make();
		if (file && text.length > 20_000) text = text.slice(0, 20_000);
		if (!file && chance(0.2)) text = text.replace(/\n/g, pick(["\r\n", "\r", "\r\n"]));
		did("md");
		const { text: plain, back } = editedText(text);
		let read: any;
		try { read = readMarkdown(plain); } catch (error) { found(`md: reading fails: ${(error as Error).message.slice(0, 80)}`, text, String((error as Error).stack).slice(0, 600)); continue; }
		if (!read) { did("md, as its text"); continue; }
		if (back(markdownWriter(read)(read.doc)) !== text) found("md: untouched", text, "");
		const got = every(text, undefined, true);
		if (!got) continue;
		const known = finds.get(got[0]);
		// Each kind is made short a few times: the shortest one says most.
		if ((known?.count ?? 0) < 6) { const short = shrunk(text, got[0]); found(got[0], short, every(short, got[0])?.[1] ?? got[1]); if (process.env.ALL) console.log(got[0], JSON.stringify(short), (every(short, got[0])?.[1] ?? "").split("\n").at(-1)); } else known!.count += 1;
	}
}

console.log(`seed ${seed}: ${JSON.stringify(counts)}`);
for (const [kind, { text, says, count }] of [...finds].sort()) console.log(`\n${kind}  (${count} times)\n   file ${JSON.stringify(text).slice(0, 700)}\n   ${says}`);
console.log(finds.size ? `\n${finds.size} kinds of find` : "\nnothing found");
process.exit(0);
