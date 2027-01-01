// How the room's answers read in the chat, rendered as the page
// renders them: a single tilde shows as written and only ~~text~~ crosses out;
// an answer keeps its single line breaks while lists, tables, code and quotes
// look as before; a backslash in a Windows path shows as written while other
// Markdown escapes still work; an answer that streams is drawn in its blocks,
// each finished one once, and looks as drawn whole; and the older content
// check's block has one plain line for the person while the model keeps its
// own text, with no notice under the card.
// Offline: no server, no provider.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readPageStyles } from "./page-styles.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// ONLY=<words of a label> runs one section alone, so each is its own red-first command.
function check(label: string, body: () => void | Promise<void>): Promise<void> {
	if (process.env.ONLY && !label.includes(process.env.ONLY)) return Promise.resolve();
	return Promise.resolve(body()).then(() => console.log(`  ok  ${label}`));
}

const pageRequire = (await import("node:module")).createRequire(new URL("../../web-ui/package.json", import.meta.url));
const { createElement } = pageRequire("react");
(globalThis as any).React = pageRequire("react");
const { renderToStaticMarkup } = pageRequire("react-dom/server");
// Page components (.tsx): loaded at run time, as the server build compiles scripts without JSX.
const markdown: any = await import(new URL("../../web-ui/src/components/Markdown.tsx", import.meta.url).href);

// An answer's cells also say how they may wrap (data-fit) and which column they are in (data-column), which is the answer's own look and not what this checks.
const render = (text: string, answer = false): string => renderToStaticMarkup(createElement(markdown.MarkdownRenderer, { answer }, text)).replace(/ data-(?:fit|column)="[^"]*"/g, "");

await check("a single tilde shows as written; only ~~text~~ crosses out", () => {
	const shortNames = render("C:\\exxtest\\ENV~1 REFUSED C:\\exxtest\\SSH~1\\id_rsa", true);
	assert(!shortNames.includes("<del>") && shortNames.includes("ENV~1") && shortNames.includes("SSH~1"), `Windows short names keep their tildes, got ${shortNames}`);
	const ranges = render("It takes 5~10 min, or 15~20 min.", true);
	assert(!ranges.includes("<del>") && ranges.includes("5~10 min, or 15~20 min"), `a range keeps its tilde, got ${ranges}`);
	const struck = render("This is ~~struck~~ out.", true);
	assert(struck.includes("<del>struck</del>"), `a double tilde still crosses out, got ${struck}`);
});

await check("a row of dashes without an end draws at once, and mail addresses still become links", () => {
	for (const sign of ["-", "_", "."]) for (const text of [`Hello ${sign.repeat(50_000)}z`, `| a | b |\n|${sign.repeat(50_000)}`]) {
		const began = performance.now();
		markdown.repairAnswerTail(text);
		assert(render(text, true).includes(sign.repeat(50_000)), "all of the row is drawn");
		const ms = Math.round(performance.now() - began);
		assert(ms < 2_000, `50,000 of "${sign}" in a row took ${ms} ms to draw`);
	}
	const named = render("Call the <constructor> first.", true);
	assert(named.includes("&lt;constructor&gt;"), `a word in angle brackets that is no tag of ours stays, got ${named.slice(0, 200)}`);
	const linked = render(`Write to anna@example.com or see www.example.com.\n\nHello ${"-".repeat(2_000)}`, true);
	assert(linked.includes('href="mailto:anna@example.com"') && linked.includes('href="http://www.example.com"'), `bare addresses are links, got ${linked.slice(0, 300)}`);
});

await check("an answer keeps its single line breaks; other Markdown joins them as before", () => {
	const lines = "C:\\exxtest\\one.txt\nC:\\exxtest\\two.txt\nC:\\exxtest\\three.txt";
	const answer = render(lines, true);
	assert((answer.match(/<br\/?>/g) ?? []).length === 2, `an answer shows one line per line, got ${answer}`);
	assert(!render(lines).includes("<br"), "a memory note or a skill page renders as before");
	const item = render("- first item\n  continues here\n- second item", true);
	assert(/<li>first item<br\/?>\s*continues here<\/li>/.test(item), `a list item keeps its own line break, got ${item}`);
});

await check("lists, tables, code blocks and quotes look the same in an answer, a table with its Copy above it", () => {
	const doc = [
		"# Heading",
		"",
		"- one",
		"- two",
		"  - nested",
		"",
		"1. first",
		"2. second",
		"",
		"```js",
		"const a = 1;",
		"const b = 2;",
		"```",
		"",
		"> a quote",
		"",
		"A paragraph with `code` and **bold**.",
	].join("\n");
	assert(render(doc, true) === render(doc), `an answer with no single line breaks renders exactly as before, got ${render(doc, true)}`);
	const table = "| Name | Size |\n| --- | --- |\n| a.txt | 1 KB |";
	assert(render(table, true).includes(render(table).trim()) && render(table, true).includes('aria-label="Copy table"'), `a table looks the same in an answer and gains its Copy, got ${render(table, true)}`);
	const quote = render("> first line\n> second line", true);
	assert(/<blockquote>\s*<p>first line<br\/?>\s*second line<\/p>\s*<\/blockquote>/.test(quote), `a quote keeps its lines, got ${quote}`);
	const fenced = render("```\nline one\nline two\n```", true);
	assert(fenced.includes("line one\nline two") && !fenced.includes("<br"), `a code block is as written, got ${fenced}`);
});

await check("a backslash in a Windows path shows as written; other escapes still work", () => {
	const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
	assert(text(render("Saved to C:\\exxtest\\.env and C:\\exxtest\\my_notes\\_draft.md.", true)).includes("C:\\exxtest\\.env and C:\\exxtest\\my_notes\\_draft.md"), `the path keeps every backslash, got ${render("Saved to C:\\exxtest\\.env and C:\\exxtest\\my_notes\\_draft.md.", true)}`);
	assert(text(render("**C:\\exxtest\\.env**", true)) === "C:\\exxtest\\.env" && render("**C:\\exxtest\\.env**", true).includes("<strong>"), "a bold path stays bold and whole");
	// A model that knows the escape rule doubles each backslash: the pair shows as one, as before.
	const escaped = render("Saved to C:\\\\exxtest\\\\notes.md today.", true);
	assert(text(escaped) === "Saved to C:\\exxtest\\notes.md today.", `a path written with doubled backslashes shows single ones, got ${escaped}`);
	assert(text(render("C:\\\\exxtest\\.env", true)) === "C:\\exxtest\\.env", `a mixed path keeps its single backslash and shows the pair as one, got ${render("C:\\\\exxtest\\.env", true)}`);
	// A network path's leading pair is the path itself: both backslashes show, and so does its "\\.".
	assert(text(render("\\\\fileserver\\share\\.config", true)) === "\\\\fileserver\\share\\.config", `a network path keeps both leading backslashes, got ${render("\\\\fileserver\\share\\.config", true)}`);
	assert(render("`C:\\exxtest\\.env`", true).includes("<code>C:\\exxtest\\.env</code>"), "a path in code shows as written");
	const fence = render("```\nC:\\exxtest\\.env\n```", true);
	assert(fence.includes("C:\\exxtest\\.env") && !fence.includes("C:\\\\exxtest"), `a path in a fenced block shows as written, got ${fence}`);
	const notList = render("1\\. Not a list", true);
	assert(!notList.includes("<ol") && text(notList) === "1. Not a list", `an escaped dot still stops a list, got ${notList}`);
	const notEmphasis = render("\\_not emphasis\\_ and \\*not bold\\*", true);
	assert(!notEmphasis.includes("<em>") && text(notEmphasis) === "_not emphasis_ and *not bold*", `escaped underscores and stars still show as written, got ${notEmphasis}`);
});

const plainText = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const css = readPageStyles();

await check("a fenced block is code at any indentation and inside a quote", () => {
	const nested = render(["- Step one", "  - Open a terminal and run:", "", "     ```", "     dir C:\\exxtest\\.git", "     ```"].join("\n"), true);
	assert(nested.includes("dir C:\\exxtest\\.git") && !nested.includes("C:\\exxtest\\\\.git"), `a block under a sub-item shows the command as written, got ${nested}`);
	const quoted = render(["> Run this:", ">", "> ```", "> del C:\\exxtest\\.env", "> ```"].join("\n"), true);
	assert(quoted.includes("del C:\\exxtest\\.env") && !quoted.includes("C:\\exxtest\\\\.env"), `a block inside a quote shows the command as written, got ${quoted}`);
});

await check("an indented code block is code, and a list item's indented lines are not", () => {
	const indented = render(["Run this:", "", "    dir C:\\exxtest\\.git", "    type C:\\exxtest\\.env"].join("\n"), true);
	assert(indented.includes("<pre") && indented.includes("dir C:\\exxtest\\.git\ntype C:\\exxtest\\.env") && !indented.includes("\\\\."), `an indented block shows the commands as written, got ${indented}`);
	const tabbed = render(["Run this:", "", "\tdel C:\\exxtest\\.env"].join("\n"), true);
	assert(tabbed.includes("del C:\\exxtest\\.env") && !tabbed.includes("\\\\."), `a block indented with a tab shows the command as written, got ${tabbed}`);
	const afterHeading = render(["## Steps", "    dir C:\\exxtest\\.git"].join("\n"), true);
	assert(afterHeading.includes("<pre") && afterHeading.includes("dir C:\\exxtest\\.git") && !afterHeading.includes("\\\\."), `an indented block right under a heading shows the command as written, got ${afterHeading}`);
	const listed = render(["- Open the settings:", "", "    C:\\exxtest\\.env holds the address."].join("\n"), true);
	assert(!listed.includes("<pre") && plainText(listed).includes("C:\\exxtest\\.env holds the address."), `a list item's indented paragraph is prose, with its path as written, got ${listed}`);
	const inItem = render(["- Step one:", "", "      dir C:\\exxtest\\.git"].join("\n"), true);
	assert(inItem.includes("<pre") && inItem.includes("dir C:\\exxtest\\.git") && !inItem.includes("\\\\."), `an indented block inside a list item shows the command as written, got ${inItem}`);
	const nested = render(["1. First:", "   - Then:", "", "         del C:\\exxtest\\.env"].join("\n"), true);
	assert(nested.includes("<pre") && nested.includes("del C:\\exxtest\\.env") && !nested.includes("\\\\."), `an indented block inside a nested item shows the command as written, got ${nested}`);
	const quoted = render(["> Run:", ">", ">     dir C:\\exxtest\\.git"].join("\n"), true);
	assert(quoted.includes("<pre") && quoted.includes("dir C:\\exxtest\\.git") && !quoted.includes("\\\\."), `an indented block inside a quote shows the command as written, got ${quoted}`);
	const quotedProse = render(["> The file C:\\exxtest\\.env holds it."].join("\n"), true);
	assert(!quotedProse.includes("<pre") && plainText(quotedProse).includes("C:\\exxtest\\.env holds it."), `a quote's prose keeps its path, got ${quotedProse}`);
	const lazy = render(["Some text", "    C:\\Program Files\\App\\.config continues it."].join("\n"), true);
	assert(!lazy.includes("<pre") && plainText(lazy).includes("C:\\Program Files\\App\\.config continues it."), `an indented line right after text continues the paragraph, got ${lazy}`);
	// A heading, a break, an underline or a new quote ends the block above it, even with no blank line, so code may follow.
	// Each command shows as written, whether the parser reads it as code or, in the last shapes, as text.
	const shapes = [
		["- Step one", "# Then", "    dir C:\\exxtest\\.git"],
		["1. Step one", "## Then", "\tdir C:\\exxtest\\.git"],
		["Steps", "=====", "    dir C:\\exxtest\\.git"],
		["- Step one", "  -----", "      dir C:\\exxtest\\.git"],
		["Done.", "", "* * *", "    dir C:\\exxtest\\.git"],
		["Run this:", ">     dir C:\\exxtest\\.git"],
		["- Step one", ">", "    dir C:\\exxtest\\.git"],
		["- Step one", "Then", "=====", "    dir C:\\exxtest\\.git stays text."],
		["Some text", "2. dir C:\\exxtest\\.git stays text."],
		// A closing fence carries no info string: "```sh" inside a block is still the block.
		["```sh", "cd C:\\exxtest", "```sh", "dir C:\\exxtest\\.git"],
		// An HTML block is not a paragraph, and its lines show as written.
		["<!-- note -->", "-", "    dir C:\\exxtest\\.git"],
		["<div>", "dir C:\\exxtest\\.git"],
		["<details>", "<summary>More</summary>", "dir C:\\exxtest\\.git", "</details>"],
	];
	const wrong = shapes.map((lines) => render(lines.join("\n"), true)).filter((html) => html.includes("\\\\.git") || !plainText(html).includes("dir C:\\exxtest\\.git"));
	assert(wrong.length === 0, `a command after a heading, a break, an underline or a new quote shows as written, got ${wrong.join(" | ")}`);
});

await check("a path with a space, a relative path or a variable keeps its backslashes", () => {
	for (const path of ["C:\\Program Files\\App\\.config", "C:\\Users\\J\u00fcrgen M\u00fcller\\.ssh\\config", "..\\.env", ".\\scripts\\_build.ps1", "docs\\[draft]\\notes.md", "%USERPROFILE%\\.ssh\\config", "$env:APPDATA\\.npmrc", "\\\\?\\C:\\very\\long\\.path"]) {
		const html = render(`Open ${path} now.`, true);
		assert(plainText(html) === `Open ${path} now.`, `${path} shows as written, got ${html}`);
	}
	// A folder path's last backslash at a line end is the path's, not a line break.
	const folder = render("The folder is C:\\exxtest\\\nNext line.", true);
	assert(plainText(folder).includes("C:\\exxtest\\") && (folder.match(/<br\/?>/g) ?? []).length === 1, `the folder keeps its last backslash, got ${folder}`);
	// Escapes outside paths still work.
	assert(plainText(render("\\_not emphasis\\_ and \\*not bold\\* and 1\\. item", true)) === "_not emphasis_ and *not bold* and 1. item", "escapes outside paths still work");
});

const mathsModule: any = await import(new URL("../../web-ui/src/components/Maths.tsx", import.meta.url).href);
await mathsModule.loadMaths();
const isMaths = (html: string) => html.includes('class="katex"');
const formulas = (html: string) => (html.match(/<annotation encoding="application\/x-tex">([^<]*)<\/annotation>/g) ?? []).map((tag) => plainText(tag));

await check("maths is typeset: inline, centred blocks, and single dollars behind a price guard", () => {
	const typeset: Array<[string, string[], boolean]> = [
		["The circle is \\( x^2 + y^2 = r^2 \\) here.", ["x^2 + y^2 = r^2"], false],
		["for each \\(n\\) and \\(a^2\\)", ["n", "a^2"], false],
		["\\[ a + b = c \\]", ["a + b = c"], true],
		["\\[\na + b\n= c\n\\]", ["a + b\n= c"], true],
		["$$\nE = mc^2\n$$", ["E = mc^2"], true],
		["Inline $$E = mc^2$$ too", ["E = mc^2"], true],
		["With $x$ and $4\\in A$ and $\\Delta t$.", ["x", "4\\in A", "\\Delta t"], false],
		["- a list item\n\n  $$\n  x_1\n  $$", ["x_1"], true],
		["> quoted\n>\n> $$\n> y_2\n> $$", ["y_2"], true],
		["```math\n\\int_0^1 x\\,dx\n```", ["\\int_0^1 x\\,dx"], true],
		// A TeX command right after the opener is maths, not a path's folder.
		["Use \\(\\alpha\\) and \\(\\frac{a}{b}\\) here.", ["\\alpha", "\\frac{a}{b}"], false],
		// A dollar in code never pairs with one in prose, and an escaped dollar is the formula's own.
		["`$HOME` ($x$)", ["x"], false],
		["With $x+\\$y$ here", ["x+\\$y"], false],
	];
	for (const [markdown, tex, display] of typeset) {
		const html = render(markdown, true);
		assert(JSON.stringify(formulas(html)) === JSON.stringify(tex), `${JSON.stringify(markdown)} typesets ${JSON.stringify(tex)}, got ${html}`);
		assert(html.includes("maths-display") === display, `${JSON.stringify(markdown)} is ${display ? "a centred block" : "inline"}, got ${html}`);
	}
	const prose: Array<[string, string]> = [
		["It costs $5 and $10 a month.", "It costs $5 and $10 a month."],
		["Between $5-$10.", "Between $5-$10."],
		["R$ 12.345 or R$ 98.765", "R$ 12.345 or R$ 98.765"],
		["US$ 1,200 and US$5", "US$ 1,200 and US$5"],
		["From $5 to 8$ total", "From $5 to 8$ total"],
		["C:\\Users\\me\\[old] and \\\\server\\share\\(x)", "C:\\Users\\me\\[old] and \\\\server\\share\\(x)"],
		["`\\(x\\)` and `$x$`", "\\(x\\) and $x$"],
		["An escaped \\[draft\\] tag.", "An escaped [draft] tag."],
		["Use \\[x\\] or \\[y\\] then \\[z\\] here", "Use [x] or [y] then [z] here"],
		["Escaped \\$x\\$ stays", "Escaped $x$ stays"],
		// A dollar in prose never pairs with one in code after it: the formula would cut the code span.
		["Set $VALUE with `$HOME`.", "Set $VALUE with $HOME."],
	];
	for (const [markdown, text] of prose) {
		const html = render(markdown, true);
		assert(!isMaths(html) && plainText(html) === text, `${JSON.stringify(markdown)} is not maths, got ${html}`);
	}
	const linked = render("[x](C:\\a\\(b)\\c)", true);
	assert(!isMaths(linked) && linked.includes("<code>C:\\a\\(b)\\c</code>"), `a bracket in a link's path is not maths, got ${linked}`);
	const fenced = render("```\n$x$ and \\(y\\)\n```", true);
	assert(!isMaths(fenced) && fenced.includes("$x$ and \\(y\\)"), `code keeps maths as written, got ${fenced}`);
});

await check("a formula that does not parse shows as written; one being written keeps its last good picture", async () => {
	const broken = render("See \\(\\frac{a}{\\) here", true);
	assert(!isMaths(broken) && !broken.includes("katex-error") && plainText(broken) === "See \\(\\frac{a}{\\) here", `a finished formula that fails shows as written, got ${broken}`);
	const streaming = (text: string) => renderToStaticMarkup(createElement(markdown.MarkdownRenderer, { answer: true, streaming: true }, text));
	const quiet = streaming("Before.\n\n$$\n\\frac{a}{");
	assert(!isMaths(quiet) && quiet.includes("maths-pending") && !quiet.includes("frac"), `a formula being written shows a quiet box before its first good picture, never raw TeX, got ${quiet}`);
	// A closing line shorter than its opener closes nothing: the formula is still being written.
	const longer = streaming("Before.\n\n$$$\n\\frac{a}{b}\n$$");
	assert(longer.includes("maths-pending") && !longer.includes("frac"), `a $$ line under a $$$ opener leaves the formula open, got ${longer}`);
	for (const text of ["Before.\n\n```math\n\\frac{a}{", "Before.\n\n```ma", "Before.\n\n```math"]) {
		const box = streaming(text);
		assert(!isMaths(box) && box.includes("maths-pending") && !box.includes("<pre"), `a math fence being written, its language included, is the quiet box, never code: ${JSON.stringify(text)} gave ${box}`);
	}
	const { JSDOM } = await import("jsdom");
	const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
	const globals = globalThis as any;
	const previous = { window: globals.window, document: globals.document };
	globals.window = dom.window;
	globals.document = dom.window.document;
	const ownNavigator = !("navigator" in globalThis);
	if (ownNavigator) globals.navigator = dom.window.navigator;
	try {
		const { createRoot } = pageRequire("react-dom/client");
		const { act } = pageRequire("react");
		globals.IS_REACT_ACT_ENVIRONMENT = true;
		const container = dom.window.document.getElementById("root")!;
		const root = createRoot(container);
		const draw = (text: string) => act(async () => root.render(createElement(markdown.MarkdownRenderer, { answer: true, streaming: true }, text)));
		await draw("$$\n\\frac{a}{b}");
		const good = container.querySelector(".maths-display annotation")?.textContent;
		assert(good === "\\frac{a}{b}", `a formula that parses so far is typeset, got ${container.innerHTML}`);
		await draw("$$\n\\frac{a}{b} + \\frac{c}{");
		assert(container.querySelector(".maths-display annotation")?.textContent === good && !container.textContent!.includes("\\frac{c}"), `half-written TeX keeps the last good picture, got ${container.innerHTML}`);
		await draw("$$\n\\frac{a}{b} + \\frac{c}{d}\n$$");
		assert(container.querySelector(".maths-display annotation")?.textContent === "\\frac{a}{b} + \\frac{c}{d}", `the finished formula is typeset, got ${container.innerHTML}`);
		await act(async () => root.unmount());
	} finally {
		globals.window = previous.window;
		globals.document = previous.document;
		if (ownNavigator) delete globals.navigator;
		delete globals.IS_REACT_ACT_ENVIRONMENT;
	}
});

await check("an inline formula still arriving keeps its opening delimiter when nothing holds it", () => {
	// Without the stream repair (a finished render of a cut text), the opener shows as written.
	const arriving = render("The circle is \\( x^2 + y", true);
	assert(plainText(arriving) === "The circle is \\( x^2 + y", `maths still arriving keeps its opening delimiter, got ${arriving}`);
});

await check("a path keeps its backslashes wherever the parser reads text, and code stays as written", () => {
	const rows: Array<[string, string, (html: string) => boolean]> = [
		["in a table, with a network path", "| File | Share |\n| --- | --- |\n| C:\\exxtest\\.env | \\\\srv\\share\\.x |", (html) => html.includes("<td>C:\\exxtest\\.env</td><td>\\\\srv\\share\\.x</td>")],
		["in a table, with a space", "| File |\n| --- |\n| C:\\Program Files\\App\\.config |", (html) => html.includes("<td>C:\\Program Files\\App\\.config</td>")],
		["as a link's words", "[C:\\exxtest\\.env](https://example.com/a)", (html) => html.includes(">C:\\exxtest\\.env</a>")],
		["as a link's address", "[the file](C:\\exxtest\\.env)", (html) => html.includes("<code>C:\\exxtest\\.env</code>")],
		["in a heading and in emphasis", "## C:\\exxtest\\.env\n\n*D:\\y\\.z*", (html) => html.includes(">C:\\exxtest\\.env</h2>") && html.includes("<em>D:\\y\\.z</em>")],
		["in a list inside a quote", "> - C:\\x\\.env\n>   more C:\\y\\_z", (html) => /<li>C:\\x\\\.env<br\/?>\s*more C:\\y\\_z<\/li>/.test(html)],
		["between HTML block lines", "<div>\n\nC:\\x\\.env\n\n</div>", (html) => plainText(html).includes("C:\\x\\.env")],
		["inside a kept tag", "Open <kbd>C:\\x\\.env</kbd> now.", (html) => html.includes("<kbd>C:\\x\\.env</kbd>")],
		["a device path in a quote", "> \\\\?\\C:\\very\\long\\.path", (html) => plainText(html).includes("\\\\?\\C:\\very\\long\\.path")],
		["not a path: a hard line break", "line one\\\nline two", (html) => /line one<br\/?>\s*line two/.test(html) && !plainText(html).includes("\\")],
		// The rows below were misread by the old line scanner, which guessed blocks and code spans line by line.
		["in prose after an escaped backtick", "A \\` tick, C:\\x\\.env and `code`.", (html) => plainText(html) === "A ` tick, C:\\x\\.env and code."],
		["in prose after a backtick run that never closes", "`C:\\x\\.env`` and more", (html) => plainText(html) === "`C:\\x\\.env`` and more"],
		["in a footnote's second paragraph", "Claim.[^1]\n\n[^1]: First line.\n\n    C:\\x\\.env is the file.", (html) => html.includes("C:\\x\\.env is the file")],
		["in code that goes on to the next line", "Run `type C:\\x\\.env\nnow` please.", (html) => html.includes("<code>type C:\\x\\.env now</code>")],
		["in code that goes on to the next line of a list item", "- see `C:\\x\\.env\n  more` here", (html) => html.includes("<code>C:\\x\\.env more</code>")],
		["in code that opens a list item", "-     C:\\x\\.env", (html) => html.includes("<code>C:\\x\\.env\n</code>")],
		["in code that opens a list item after a tab", "-\t\tC:\\x\\.env", (html) => html.includes("<code>  C:\\x\\.env\n</code>")],
	];
	const wrong = rows.map(([label, markdown, right]) => ({ label, html: render(markdown, true), right })).filter((row) => !row.right(row.html));
	assert(wrong.length === 0, wrong.map((row) => `${row.label}: got ${row.html}`).join("\n"));
});

await check("a link to a folder keeps the backslash before its closing bracket", () => {
	const folder = render("Open [Documents](C:\\Users\\me\\Documents\\) now.", true);
	assert(folder.includes("<span>Documents <code>C:\\Users\\me\\Documents\\</code></span> now."), `a folder link shows its words and its whole address, got ${folder}`);
	const bracketed = render("[x](C:\\a\\(b)\\c)", true);
	assert(bracketed.includes("<span>x <code>C:\\a\\(b)\\c</code></span>"), `a bracket inside a path keeps its backslash, got ${bracketed}`);
	const code = render("`[x](C:\\a\\)` and [y](a\\)b)", true);
	assert(code.includes("<code>[x](C:\\a\\)</code>") && code.includes("<span>y <code>a)b</code></span>"), `code stays as written and an address that is not a path keeps its escape, got ${code}`);
});

await check("text that starts with a byte order mark reads like any other", () => {
	const marked = render("\uFEFFSaved to C:\\exxtest\\.env, see \\(x^2\\) and \\_draft\\_.", true);
	const unmarked = render("Saved to C:\\exxtest\\.env, see \\(x^2\\) and \\_draft\\_.", true);
	assert(marked === unmarked && plainText(marked).startsWith("Saved to C:\\exxtest\\.env, see ") && formulas(marked)[0] === "x^2", `paths, maths and escapes read as without the mark, got ${marked}`);
});

await check("a long line full of backslashes renders in moments", () => {
	const lines: Array<[string, string]> = [
		["20,000 escapes", Array.from({ length: 5000 }, () => "\\*a\\_b\\[c\\]").join(" ")],
		["400 paths", Array.from({ length: 400 }, () => "C:\\Users\\me\\AppData\\Roaming\\Vendor\\app\\.config").join(", ")],
		["400 maths openers still arriving", Array.from({ length: 400 }, () => "see \\(x^2 + y").join(" ")],
		["2,000 maths openers still arriving", Array.from({ length: 2000 }, () => "see \\(x^2 + y").join(" ")],
		["4,000 bare maths openers", Array.from({ length: 4000 }, () => "\\(a").join(" ")],
	];
	for (const [label, line] of lines) {
		const started = performance.now();
		const html = render(line, true);
		const took = Math.round(performance.now() - started);
		assert(took < 5000 && html.length > line.length / 2, `${label}: one render took ${took} ms`);
	}
});

await check("links: in-answer links stay in the answer, other addresses show as text", () => {
	const footnote = render("A claim.[^1]\n\n[^1]: The source.", true);
	const footnoteLinks = [...footnote.matchAll(/<a [^>]*>/g)].map((match) => match[0]);
	assert(footnoteLinks.length >= 2 && footnoteLinks.every((link) => /href="#/.test(link) && !link.includes("target=")), `a footnote and its back-link stay in the answer, got ${footnoteLinks.join(" ")}`);
	const anchor = render("See [the details](#details) below.", true);
	assert(/<a [^>]*href="#details"/.test(anchor) && !anchor.includes("target="), `a "#" link opens no new tab, got ${anchor}`);
	const headed = render("See [the details](#details).\n\n## Details\n\nThe part it names.", true);
	assert(/<h2 data-anchor="details">Details<\/h2>/.test(headed), `a heading carries the anchor a "#" link names, got ${headed}`);
	for (const [markdown, address] of [["[the report](C:\\exxtest\\report.docx)", "C:\\exxtest\\report.docx"], ["[the report](file:///C:/exxtest/report.docx)", "file:///C:/exxtest/report.docx"], ["[notes](notes.txt)", "notes.txt"], ["[run](javascript:alert(1))", "javascript:alert(1)"]]) {
		const html = render(markdown, true);
		assert(!html.includes("<a") && html.includes(`<code>${address}</code>`), `${address} shows as text with its address as code, got ${html}`);
	}
	const web = render("[docs](https://example.com/docs) and [mail](mailto:help@example.com)", true);
	assert((web.match(/target="_blank"/g) ?? []).length === 2 && web.includes('href="https://example.com/docs"'), `web and mail links open as before, got ${web}`);
	assert(/\.sr-only\s*\{[^}]*clip/.test(css), "the footnotes heading meant for screen readers is hidden");
});

await check("HTML in an answer shows as text, never as tags", () => {
	const cell = render("| A | B |\n| --- | --- |\n| line one<br>line two | x |", true);
	assert(/line one<br\/?>\s*line two/.test(cell) && !cell.includes("&lt;br"), `<br> in a cell is a line break, got ${cell}`);
	const tags = render("Press <kbd>Ctrl</kbd> and see <b>bold tag</b>, <i>it</i>, x<sup>2</sup> and H<sub>2</sub>O.", true);
	assert(!tags.includes("&lt;") && tags.includes("<kbd>Ctrl</kbd>") && tags.includes("<sup>2</sup>") && tags.includes("<sub>2</sub>") && plainText(tags) === "Press Ctrl and see bold tag, it, x2 and H2O.", `allowed tags show as their elements, got ${tags}`);
	const hidden = render("Before <!-- a comment the model left --> after.\n\n<a id=\"details\"></a>\n\nText.", true);
	assert(!hidden.includes("&lt;") && !hidden.includes("comment the model") && plainText(hidden).replace(/\s+/g, " ").trim() === "Before after. Text.", `comments and empty anchors are dropped, got ${hidden}`);
	const block = render("<details><summary>More</summary>Hidden text</details>", true);
	assert(!block.includes("&lt;") && !block.includes("<details") && plainText(block).includes("More") && plainText(block).includes("Hidden text"), `a block of HTML shows its text, got ${block}`);
	const unsafe = render("<script>alert(1)</script> and <img src=x onerror=alert(1)>", true);
	assert(!/<script|<img/.test(unsafe), `nothing else becomes a tag, got ${unsafe}`);
	assert(plainText(render("A List<String> and <filename> stay.", true)) === "A List<String> and <filename> stay.", "angle-bracket words that are not known tags show as written");
});

await check("file names and products keep their underscores and stars", () => {
	const names = render("Edit __init__.py and __main__.py.", true);
	assert(!names.includes("<strong>") && plainText(names) === "Edit __init__.py and __main__.py.", `Python file names show as written, got ${names}`);
	const product = render("2*3*4 = 24 and 5*x + 3*y.", true);
	assert(!product.includes("<em>") && plainText(product) === "2*3*4 = 24 and 5*x + 3*y.", `a product shows its stars, got ${product}`);
	assert(render("This is *italic* and **bold**.", true).includes("<em>italic</em>"), "emphasis still works");
});

await check("the older content check: the person reads one plain line, the model keeps its own text, no notice", async () => {
	const plain: Record<string, string> = {
		"dot-env": "Blocked: a .env file",
		"pem-file": "Blocked: a PEM key or certificate file",
		"id-rsa": "Blocked: an SSH private key",
		"password-assignment": "Blocked: a password",
		"secret-label-value": "Blocked: an API key or token",
		"openai-key": "Blocked: an API key",
		"github-token": "Blocked: a GitHub token",
		"slack-token": "Blocked: a Slack token",
		"aws-access-key": "Blocked: an AWS access key",
		"jwt-token": "Blocked: a sign-in token",
	};
	const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-answer-display-"));
	const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
	process.env.HOME = tempHome;
	process.env.USERPROFILE = tempHome;
	try {
		const policy: any = await import("../../../pi-package/extensions/content-policy/index.js");
		let handler: ((event: any, ctx: any) => Promise<any>) | undefined;
		policy.default({ on: (name: string, fn: any) => { if (name === "tool_call") handler = fn; } });
		const notices: string[] = [];
		const ctx = { cwd: tempHome, hasUI: true, ui: { setStatus: () => undefined, notify: (text: string) => notices.push(text) } };
		const blocked = await handler!({ toolName: "read", input: { path: "~/.ssh/id_rsa" } }, ctx);
		assert(blocked?.block === true, "the read is still blocked");
		assert(blocked.reason === "Content policy blocked tool 'read': blocked SSH private-key access. Do not try this file or value again another way; other files you are allowed to use are fine. Explain the constraint to the user and ask for a safe alternative.", `the model's text limits "do not try again" to the blocked file, got ${blocked.reason}`);
		assert(notices.length === 0, `no notice is shown under the card, got ${JSON.stringify(notices)}`);
		const words: any = await import("../../../pi-package/extensions/content-policy/words.js");
		const rules = policy.buildPolicy({}).rules as Array<{ id: string; reason: string }>;
		assert(rules.map((rule) => rule.id).join() === Object.keys(plain).join(), `every rule has its plain line, got ${rules.map((rule) => rule.id).join()}`);
		for (const rule of rules) {
			const reason = words.contentPolicyBlockReason("read", rule.reason);
			assert(words.contentPolicyPlainLine(reason) === plain[rule.id], `${rule.id}: the person reads ${plain[rule.id]}, got ${words.contentPolicyPlainLine(reason)}`);
		}
		assert(words.contentPolicyPlainLine("Content policy blocked tool 'read': blocked .env access. Do not retry with equivalent file/path/token access; explain the constraint to the user and ask for a safe alternative.") === "Blocked: a .env file", "an older conversation's block reads the same");
		assert(words.contentPolicyPlainLine(words.contentPolicyBlockReason("bash", "blocked our build server's name")) === "Blocked by the content policy", "a rule added in content-policy.json gets the general line");
		assert(words.contentPolicyPlainLine("server.key looks like a secret file or the app's own data, so rooms don't open it.") === null, "any other refusal keeps its own words");
	} finally {
		if (previous.HOME === undefined) delete process.env.HOME;
		else process.env.HOME = previous.HOME;
		if (previous.USERPROFILE === undefined) delete process.env.USERPROFILE;
		else process.env.USERPROFILE = previous.USERPROFILE;
		fs.rmSync(tempHome, { recursive: true, force: true });
	}
});

await check("a tool's own error flag reaches the room and the model", async () => {
	const { agentLoop } = await import("../../../runtime/packages/agent/src/agent-loop.js");
	const { EventStream } = await import("@exxeta/exxperts-ai");
	const assistant = (content: any[], stopReason: string) => ({ role: "assistant", content, api: "openai-responses", provider: "openai", model: "mock", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason, timestamp: Date.now() });
	let calls = 0;
	const streamFn = () => {
		const stream = new (EventStream as any)((event: any) => event.type === "done" || event.type === "error", (event: any) => event.message ?? event.error);
		queueMicrotask(() => {
			const message = calls++ === 0 ? assistant([{ type: "toolCall", id: "t1", name: "fetch_url", arguments: {} }], "toolUse") : assistant([{ type: "text", text: "done" }], "stop");
			stream.push({ type: "done", reason: message.stopReason, message });
		});
		return stream;
	};
	const tool = { name: "fetch_url", label: "Fetch URL", description: "", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [{ type: "text", text: "Couldn't read page: the site answered 404 Not Found." }], details: {}, isError: true }) };
	const events: any[] = [];
	const model = { id: "mock", name: "mock", api: "openai-responses", provider: "openai", baseUrl: "https://example.invalid", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 2048 };
	for await (const event of agentLoop([{ role: "user", content: "read it", timestamp: Date.now() }] as any, { systemPrompt: "", messages: [], tools: [tool] } as any, { model, convertToLlm: (messages: any[]) => messages } as any, undefined, streamFn as any)) events.push(event);
	const end = events.find((event) => event.type === "tool_execution_end");
	const result = events.find((event) => event.type === "message_end" && event.message?.role === "toolResult");
	assert(end?.isError === true && result?.message.isError === true, `a result the tool flags as an error stays one, got ${JSON.stringify({ end: end?.isError, result: result?.message.isError })}`);
});

await check("a call the runtime refuses before it starts, because what the assistant sent doesn't fit the tool, reads one plain line; the model keeps the runtime's words", async () => {
	const { agentLoop } = await import("../../../runtime/packages/agent/src/agent-loop.js");
	const { EventStream } = await import("@exxeta/exxperts-ai");
	const assistant = (content: any[], stopReason: string) => ({ role: "assistant", content, api: "openai-responses", provider: "openai", model: "mock", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason, timestamp: Date.now() });
	let calls = 0;
	// The assistant calls a connector's tool with no query, which the tool's description requires.
	const streamFn = () => {
		const stream = new (EventStream as any)((event: any) => event.type === "done" || event.type === "error", (event: any) => event.message ?? event.error);
		queueMicrotask(() => {
			const message = calls++ === 0 ? assistant([{ type: "toolCall", id: "t1", name: "toy_web_search", arguments: {} }], "toolUse") : assistant([{ type: "text", text: "done" }], "stop");
			stream.push({ type: "done", reason: message.stopReason, message });
		});
		return stream;
	};
	let ran = 0;
	const tool = { name: "toy_web_search", label: "Search", description: "", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }, execute: async () => { ran += 1; return { content: [{ type: "text", text: "3 results" }], details: {} }; } };
	const events: any[] = [];
	const model = { id: "mock", name: "mock", api: "openai-responses", provider: "openai", baseUrl: "https://example.invalid", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 2048 };
	for await (const event of agentLoop([{ role: "user", content: "search", timestamp: Date.now() }] as any, { systemPrompt: "", messages: [], tools: [tool] } as any, { model, convertToLlm: (messages: any[]) => messages } as any, undefined, streamFn as any)) events.push(event);
	const end = events.find((event) => event.type === "tool_execution_end");
	const told = events.find((event) => event.type === "message_end" && event.message?.role === "toolResult")?.message.content?.[0]?.text ?? "";
	const result = String(end?.result?.content?.[0]?.text ?? "");
	assert(ran === 0 && end?.isError === true && told === result && told.includes("query"), `the runtime refused the call before the tool ran, and the model reads its words, got ${JSON.stringify({ ran, isError: end?.isError, told })}`);
});

await check("the tools flag their refusals as errors", async () => {
	const scope: any = await import("../../../pi-package/extensions/mcp/room-scope.js");
	const source = (file: string) => fs.readFileSync(new URL(file, import.meta.url), "utf8");
	assert(/function refusalResult\([^)]*\)[^{]*\{\s*return \{ content: \[\{ type: "text", text \}\], details, isError: true, refused: true \};/.test(source("../../../pi-package/extensions/mcp/room-scope.ts")) && scope, "a connector refusal carries the error flag");
	assert(/function refusal\([^)]*\)[^{]*\{\s*return \{ content: \[\{ type: "text", text \}\], details, isError: true, refused: true \};/.test(source("../src/persistent-room-skill-tool.ts")), "a skill refusal carries the error flag");
	assert(source("../src/persistent-room-shelf-tools.ts").includes('if (targetNames.length === 0) return { ...toolResult("This room has no files, so there is nothing to search."), isError: true, refused: true };'), "a search with no files carries the error flag");
});

await check("the content check says when it matched in the text, not the path", async () => {
	const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-answer-display-"));
	const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
	process.env.HOME = tempHome;
	process.env.USERPROFILE = tempHome;
	try {
		const policy: any = await import("../../../pi-package/extensions/content-policy/index.js");
		const words: any = await import("../../../pi-package/extensions/content-policy/words.js");
		let handler: ((event: any, ctx: any) => Promise<any>) | undefined;
		policy.default({ on: (name: string, fn: any) => { if (name === "tool_call") handler = fn; } });
		const ctx = { cwd: tempHome, hasUI: true, ui: { setStatus: () => undefined, notify: () => undefined } };
		const mention = await handler!({ toolName: "write", input: { path: "docs/setup.md", content: "Copy the example settings to .env, then start the app." } }, ctx);
		assert(mention?.block === true && words.contentPolicyPlainLine(mention.reason) === "Blocked: the text mentions a .env file", `a document that mentions .env, got ${mention && words.contentPolicyPlainLine(mention.reason)}`);
		const key = await handler!({ toolName: "write", input: { path: "notes.md", content: "api_key = \"abcd1234efgh5678ijkl9012mnop\"" } }, ctx);
		assert(key?.block === true && words.contentPolicyPlainLine(key.reason) === "Blocked: the text holds what looks like an API key", `a key-like string in the text, got ${key && words.contentPolicyPlainLine(key.reason)}`);
		const file = await handler!({ toolName: "read", input: { path: "config/.env" } }, ctx);
		assert(words.contentPolicyPlainLine(file.reason) === "Blocked: a .env file", "a .env path keeps its line");
	} finally {
		if (previous.HOME === undefined) delete process.env.HOME;
		else process.env.HOME = previous.HOME;
		if (previous.USERPROFILE === undefined) delete process.env.USERPROFILE;
		else process.env.USERPROFILE = previous.USERPROFILE;
		fs.rmSync(tempHome, { recursive: true, force: true });
	}
});

// An answer that streams is drawn in its top-level blocks (answer-blocks.ts); one that opens finished is drawn whole.
const answerBlocks = () => import(new URL("../../web-ui/src/components/answer-blocks.ts", import.meta.url).href);
const renderStreaming = (text: string): string => renderToStaticMarkup(createElement(markdown.MarkdownRenderer, { answer: true, streaming: true }, text)).replace(/ data-(?:fit|column)="[^"]*"/g, "");
// Whole and in blocks differ only in the line breaks the whole render puts between top-level elements.
const sameLook = (html: string) => html.replace(/>\n+/g, ">").trim();
const BLOCK_CORPUS = [
	"# Heading",
	"",
	"Setext title",
	"---",
	"",
	"A paragraph with **bold**, `code`, C:\\exxtest\\notes.md and \\(x^2 + 1\\) maths, __init__.py and 2*3*4.",
	"A second line of the same paragraph.",
	"",
	// A lone "#" starts an empty heading until the next character turns it back into the paragraph's second line.
	"The step that failed is",
	"#5 on the list.",
	"",
	"Maths left open at a block's end \\( x^2 + y",
	"",
	"- loose item",
	"",
	"- second loose item",
	"  - nested",
	"",
	"1. first",
	"2. second",
	"",
	"  ```",
	"  an indented fence",
	"  ```",
	"",
	"| Setting | Where |",
	"| --- | --- |",
	"| `capacity` | C:\\gateway\\limits.json |",
	"",
	"```ts",
	"const x = 1;",
	"",
	"const y = 2;",
	"```",
	"",
	"> a quote",
	"> on two lines",
	"",
	"See [the docs](https://example.com/docs).",
	"",
	"Text with a <b>bold tag</b> and more.",
	"",
	"<details><summary>More</summary>",
	"",
	"Inside the box.",
	"",
	"</details>",
	"",
	"The end, with \\[ a + b \\] last.",
].join("\n");

await check("an answer drawn in blocks looks the same as drawn whole, at every point of its writing", async () => {
	const { createAnswerSplitter } = await answerBlocks();
	const blocks = createAnswerSplitter()(BLOCK_CORPUS);
	assert(blocks.length > 10 && blocks.map((block: { raw: string }) => block.raw).join("") === BLOCK_CORPUS, `the corpus splits into blocks that join to the text, got ${blocks.length}`);
	// Line endings as a model may send them: LF, CR LF, or CR alone.
	for (const [ending, corpus] of [["LF", BLOCK_CORPUS], ["CR", BLOCK_CORPUS.replace(/\n/g, "\r")]]) {
		// The page keeps one splitter while the answer grows, so later prefixes reuse its settled blocks.
		const growing = createAnswerSplitter();
		for (let end = 1; end <= corpus.length; end++) {
			const text = corpus.slice(0, end);
			assert(JSON.stringify(growing(text)) === JSON.stringify(createAnswerSplitter()(text)), `${ending}: at ${end} characters the growing split differs from a fresh one`);
			// The block being written is drawn repaired (stream-repair-smoke.ts).
			const settled = growing(text).map((block: { raw: string }) => block.raw);
			const whole = sameLook(render(settled.slice(0, -1).join("") + markdown.repairAnswerTail(settled.at(-1) ?? ""), true));
			const drawn = sameLook(renderStreaming(text));
			assert(whole === drawn, `${ending}: at ${end} characters the split differs:\n whole  ${whole}\n blocks ${drawn}`);
		}
	}
	// A byte order mark is skipped only at the start of the answer: inside it, it is text.
	const marked = "Intro.\n\n\uFEFF# Literal";
	assert(sameLook(renderStreaming(marked)) === sameLook(render(marked, true)) && !renderStreaming(marked).includes("<h1"), `a byte order mark inside the answer stays text, got ${renderStreaming(marked)}`);
});

await check("a link definition or a footnote keeps the answer whole", async () => {
	const { createAnswerSplitter } = await answerBlocks();
	const withDefinition = "See [the guide][g].\n\nMore text.\n\n[g]: https://example.com/guide";
	const footnote = "A claim.[^1]\n\nMore.\n\n[^1]: The source.";
	for (const text of [withDefinition, footnote]) {
		assert(createAnswerSplitter()(text).length === 1, `${JSON.stringify(text)} stays one block`);
		assert(renderStreaming(text) === render(text, true), `${JSON.stringify(text)} draws as a whole answer, got ${renderStreaming(text)}`);
	}
	assert(renderStreaming(withDefinition).includes('href="https://example.com/guide"'), "the reference still links");
	const split = createAnswerSplitter();
	split(withDefinition);
	assert(split("").every((block: { raw: string }) => block.raw === ""), "after an answer kept whole, the same splitter follows an empty text");
	assert(JSON.stringify(split("Another answer.")) === JSON.stringify([{ raw: "Another answer.", start: 0 }]), "and then a new one");
	assert(createAnswerSplitter()("See [the guide](https://example.com/guide).\n\nMore text.").length === 2, "an inline link splits as any paragraph");
});

await check("splitting an answer costs time in step with its length", async () => {
	const { createAnswerSplitter } = await answerBlocks();
	// Counted in the processor time of this program, which a busy machine lengthens far less than the clock, and
	// ten short answers against one ten times as long: both take about equally long, so what else runs meets both.
	const cost = (text: string, times: number) => {
		const from = process.cpuUsage();
		for (let i = 0; i < times; i += 1) createAnswerSplitter()(text);
		const { user, system } = process.cpuUsage(from);
		return (user + system) / 1000;
	};
	const [short, long] = ["Paragraph.\n\n".repeat(4000), "Paragraph.\n\n".repeat(40000)];
	cost(short, 1);
	const pairs = [0, 1, 2].map(() => ({ ten: cost(short, 10), one: cost(long, 1) }));
	const best = pairs.reduce((least, pair) => (pair.one / pair.ten < least.one / least.ten ? pair : least));
	assert(best.one / best.ten < 2.5, `ten times the blocks took ${Math.round((10 * best.one) / best.ten)} times as long (${Math.round(best.ten / 10)} ms, ${Math.round(best.one)} ms)`);
});

/** Runs `body` against a live page: a JSDOM window and a React root. */
async function onLivePage(body: (root: any, container: HTMLElement, act: (work: () => Promise<void> | void) => Promise<void>) => Promise<void>): Promise<void> {
	const { JSDOM } = await import("jsdom");
	const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
	const globals = globalThis as any;
	const previous = { window: globals.window, document: globals.document };
	globals.window = dom.window;
	globals.document = dom.window.document;
	const ownNavigator = !("navigator" in globalThis);
	if (ownNavigator) globals.navigator = dom.window.navigator;
	globals.IS_REACT_ACT_ENVIRONMENT = true;
	try {
		const { createRoot } = pageRequire("react-dom/client");
		const { act } = pageRequire("react");
		const container = dom.window.document.getElementById("root")!;
		const root = createRoot(container);
		await body(root, container, act);
		await act(() => root.unmount());
	} finally {
		for (const key of ["window", "document"] as const) {
			if (previous[key] === undefined) delete globals[key];
			else globals[key] = previous[key];
		}
		if (ownNavigator) delete globals.navigator;
		delete globals.IS_REACT_ACT_ENVIRONMENT;
	}
}

await check("a finished block does not draw again when words arrive after it", async () => {
	// The page's components build their elements through the global React (the smoke compiles them that way), so counting its createElement counts their draws.
	const react = (globalThis as any).React;
	const drawn = new Map<unknown, number>();
	(globalThis as any).React = { ...react, createElement: (type: unknown, ...rest: unknown[]) => (drawn.set(type, (drawn.get(type) ?? 0) + 1), react.createElement(type, ...rest)) };
	try {
		await onLivePage(async (root, container, act) => {
			const head = "# Title\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nSee [the docs](https://example.com) and";
			const pieces = [" more", " words", " arrive", " here."];
			const draw = (text: string) => act(() => root.render(createElement(markdown.MarkdownRenderer, { answer: true, streaming: true }, text)));
			await draw(head);
			const first = { heading: drawn.get("h1"), table: drawn.get("table"), link: drawn.get("a") };
			assert(first.heading === 1 && first.table === 1 && first.link === 1, `the first draw shows each once, got ${JSON.stringify(first)}`);
			let text = head;
			for (const piece of pieces) await draw((text += piece));
			assert(drawn.get("h1") === 1 && drawn.get("table") === 1, `the heading and the table drew once while ${pieces.length} pieces arrived, got heading ${drawn.get("h1")}, table ${drawn.get("table")}`);
			assert(drawn.get("a") === 1 + pieces.length, `the block being written draws again with each piece, got ${drawn.get("a")}`);
			assert(container.textContent!.endsWith("See the docs and more words arrive here."), `the page shows the latest words, got ${container.textContent}`);
		});
	} finally {
		(globalThis as any).React = react;
	}
});

await check("a finished diagram fence is drawn, also with lone carriage returns or ended by its list item, and one cut off at the end stays code", () => {
	const drawn = (html: string) => html.includes("mermaid-diagram") && !html.includes("code-block");
	const carriageReturns = render("```mermaid\rflowchart LR\rA --> B\r```", true);
	assert(drawn(carriageReturns), `a fence with lone carriage returns is a diagram, got ${carriageReturns}`);
	const inItem = render("- First:\n\n  ```mermaid\n  flowchart LR\n  A --> B\n- Second", true);
	assert(drawn(inItem), `a fence its list item ends is a diagram, got ${inItem}`);
	const cut = render("Here:\n\n```mermaid\nflowchart LR\nA --> B", true);
	assert(!cut.includes("mermaid-diagram") && cut.includes("code-block"), `an answer that ended inside its fence keeps it as code, got ${cut}`);
});

await check("a finished answer draws as today", async () => {
	const text = "## Steps\n\n1. one\n2. two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```\n\n```mermaid\ngraph TD; A-->B\n```\n\nSee [the docs](https://example.com).";
	// One that opens finished: drawn whole, exactly as before.
	const opened = render(text, true);
	assert(opened.includes(">\n<") && renderToStaticMarkup(createElement(markdown.MarkdownRenderer, { answer: true, streaming: false }, text)).replace(/ data-(?:fit|column)="[^"]*"/g, "") === opened, "an answer that opens finished is drawn whole");
	await onLivePage(async (root, container, act) => {
		// The diagram is drawn after the answer renders; with no browser to draw in, it settles on its fallback, once the renderer has loaded: seconds, on a busy computer.
		const diagramSettled = async () => {
			for (let tries = 0; tries < 750 && !container.querySelector(".mermaid-diagram-svg, .mermaid-fallback"); tries++) await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
			assert(container.querySelector(".mermaid-diagram-svg, .mermaid-fallback"), `a finished answer hands its diagram to the diagram renderer, got ${container.innerHTML}`);
		};
		await act(() => root.render(createElement(markdown.MarkdownRenderer, { answer: true, streaming: true }, text)));
		// Its fence is closed, so the diagram goes to the diagram renderer while the answer still streams, never to a code block.
		await diagramSettled();
		assert(!container.querySelector("code.language-mermaid")?.closest(".code-block"), `while it streams a closed diagram goes to the diagram renderer, got ${container.innerHTML}`);
		await act(() => root.render(createElement(markdown.MarkdownRenderer, { answer: true, streaming: false }, text)));
		await diagramSettled();
		const ended = container.innerHTML;
		await act(() => root.render(createElement("div", null)));
		await act(() => root.render(createElement(markdown.MarkdownRenderer, { answer: true }, text)));
		await diagramSettled();
		assert(sameLook(ended) === sameLook(container.innerHTML), `an answer that streamed and ended looks as one that opened finished:\n streamed ${ended}\n opened   ${container.innerHTML}`);
	});
});

await check("a long line of dashes is read once", async () => {
	const { markdownWords }: any = await import(new URL("../../web-ui/src/components/file-peek.tsx", import.meta.url).href);
	const { splitFencedBrief }: any = await import(new URL("../../web-ui/src/card-answers.ts", import.meta.url).href);
	const dashes = "-".repeat(20_000), began = performance.now();
	assert(markdownWords(`Costs\n${dashes} x\n${dashes}\n| --- | :-: |\nEnd`) === `Costs\n${dashes} x\nEnd`, "a file's first lines: only a line of nothing but dashes goes");
	assert(splitFencedBrief(`Facts\n${"─".repeat(20_000)} x\n─── Brief ───\nDo it`)?.label === "Brief", "a card's fence is found");
	const ms = Math.round(performance.now() - began);
	assert(ms < 2_000, `it took ${ms} ms`);
});

await check("a failed step is named only where the room didn't go on without it", async () => {
	const { madeGood }: any = await import(new URL("../../web-ui/src/work-look.ts", import.meta.url).href);
	const step = (name: string, args: object, status: "done" | "error") => ({ item: { kind: "tool", id: `${name}${status}`, name, args, status } as any });
	const press = step("browser", { action: "click" }, "error"), open = step("browser", { action: "open", url: "https://a.example/" }, "error"), wrote = step("write", { path: "list.md" }, "done");
	const good = [[press, wrote], [wrote, press], [open, wrote]].map((steps) => madeGood(steps, steps.find(({ item }) => item.status === "error")!));
	assert(good.join() === "true,false,false", `a press it went on after is made good, one it ended on and a page it never read are not, got ${good}`);
});

await check("an opened step shows nothing meant for the AI", async () => {
	const { failureShown, guidePagesShown, pageShown, webSearchShown }: any = await import(new URL("../../web-ui/src/step-words.ts", import.meta.url).href);
	const { memoryRecallDisplayText }: any = await import(new URL("../../web-ui/src/memory-recall-display.ts", import.meta.url).href);
	const { pageTitle }: any = await import(new URL("../../web-ui/src/browser-words.ts", import.meta.url).href);
	const { guideAnswer } = await import("../src/exxperts-guide.js");
	const { AFTER_RESULTS } = await import("../../../pi-package/extensions/web-search/index.js");
	const { RECALL_NO_PROOF_LINE } = await import("../src/persistent-room-memory-recall-tool.js");
	const { READ_BESIDE_THE_BROWSER, toUse } = await import("../src/room-web-reader.js");
	const same = (got: unknown, want: unknown, what: string) => assert(JSON.stringify(got) === JSON.stringify(want), `${what}, got ${JSON.stringify(got)}`);

	const pages: string[] = guidePagesShown(guideAnswer("tick off a reminder"));
	assert(pages[0] === "Scheduled tasks › Tick off a reminder, or get it again later" && pages.every((name) => !/[#*]|Answer from it/.test(name)), `a look in the guide names its pages, got ${JSON.stringify(pages)}`);
	same(guidePagesShown(guideAnswer("zzzz qqqq")), [], "a look that found nothing names none");

	const found = "1. Prices [new]\n   URL: https://a.example/x\n   Snippet: From *5*\n\n2. B\n   URL: https://b.example/\n   Snippet: ";
	const named = "\nThe user's message names https://c.example/. Open it: fetch_url reads it, browser uses it.";
	same(webSearchShown(`${found}\n\n${AFTER_RESULTS}${named}`), "1. [Prices \\[new\\]](<https://a.example/x>)\\\n   From \\*5\\*\n2. [B](<https://b.example/>)", "a search shows its pages");
	same(webSearchShown("1. [Bank](https://c.example)\n   URL: https://a.example/x> y\n   Snippet: z"), "1. \\[Bank\\](https://c.example)\\\n   z", "one whose address is none is no link, and nothing in it becomes one");
	same(webSearchShown(`It costs **5**.\n\nPages:\n1. A\n   URL: https://a.example/\n\n${AFTER_RESULTS}`), "It costs **5**.\n\n1. [A](<https://a.example/>)", "a company's search shows its words and its pages");
	same(webSearchShown(`It costs **5**.\n\n${AFTER_RESULTS}${named}`), "It costs **5**.", "one without pages shows its words");

	const head = "# A\nSource: [https://a.example/](https://a.example/)\n_(truncated: characters 0 to 9 of 99.)_\n\n", form = toUse({ form: true, fields: ["Name"], finalUrl: "https://a.example/" }, "Fill in https://a.example/");
	assert(typeof form === "string", "the page has a form");
	for (const under of [READ_BESIDE_THE_BROWSER, form]) same(pageShown(`${head}Open\n\ndaily\n${under}`, true), "Source: [https://a.example/](https://a.example/)\n\nOpen\n\ndaily", "a page shows its address and its words");
	same(pageShown("Source: [https://a.example/a.txt](https://a.example/a.txt)\n\nOpen daily", false), "Open daily", "a text shows its words");

	same(memoryRecallDisplayText(`Nothing in this room's memory matches "x". ${RECALL_NO_PROOF_LINE}`), "Nothing in this room's memory matches \"x\".", "a look in memory that found nothing says only that");
	same(failureShown("Couldn't read page: the site answered 404 Not Found.\n\nWhat the site sent back:\n\nx"), "Couldn't read page: the site answered 404 Not Found.", "a failure says why");
	same(failureShown("Not kept: that name is taken. Give it another name."), "Not kept: that name is taken.", "a failure doesn't say what to do instead");
	same(pageTitle(`Bill\u202E ${"a".repeat(120)}`), `Bill ${"a".repeat(54)}…`, "a page's title is short, and nothing in it turns the line around");
});

await check("a whole drive is only \"the folder\", any other folder has its name", async () => {
	const { folderSays } = await import(new URL("../../web-ui/src/plain-step.ts", import.meta.url).href);
	const says = ["C:\\", "C:", "/", "", "C:\\Papers\\Holiday", "a"].map(folderSays).join();
	assert(says === "the folder,the folder,the folder,the folder,Holiday,a", `got ${says}`);
});

await check("a script a command made has a card where it is all the answer made, and none beside a document", async () => {
	const { toldTogether } = await import(new URL("../../web-ui/src/components/made-files.tsx", import.meta.url).href);
	const step = (...names: string[]) => [{ id: "s", files: names.map((name) => ({ path: name, did: "new" })) }];
	const told = (cards: object[], steps: object[]): string => { const { cards: shown, line } = toldTogether(cards, steps); return `${shown.map((file: { path: string }) => file.path).join()} ${line}`; };
	assert(told([], step("greet.py")) === "greet.py false", `a script alone has its card, got ${told([], step("greet.py"))}`);
	assert(told([{ path: "offer.docx", created: true }], step("offer.docx", "make.py")) === "offer.docx true", `beside a document the line tells it, got ${told([{ path: "offer.docx", created: true }], step("offer.docx", "make.py"))}`);
});

console.log("answer display smoke passed");
