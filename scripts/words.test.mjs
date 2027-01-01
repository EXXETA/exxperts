/**
 * The app's own words in all its languages (apps/web-ui/src/words.ts). Fails where
 *   - a text in t(), plural() has no translation, or one language of it is missing,
 *   - a translation names other values than its English, or lacks the form for several,
 *   - a translation stands for a text that nobody says any more,
 *   - a file that says its words with t() has one without it.
 *
 * A file is moved once it imports t: from then on every word in it goes through t(). PARTLY names those that are only
 * begun. A text that no person reads, and that this check takes for one, has `// not shown` at the end of its line.
 *
 *   node --test scripts/words.test.mjs   (from the repository root)
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { LEFT, moved } from "./move-words.mjs";
import { sources, wordsIn } from "./words-in-code.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "apps", "web-ui", "src");
const LANGUAGES = ["de", "fr", "es", "it"];

/** Files with some of their words moved: only their t() is looked at. */
const PARTLY = new Set(["components/product-shell.tsx"]);
/** Translations for texts that reach the page ready in English, for said(): they stand somewhere in the code, without t(). */
const PASSED_ON = "passed-on.json";
/** Where such a text is written: the page, the server and what it brings along. */
const WRITTEN_IN = ["apps/web-ui/src", "apps/web-server/src", "apps/desktop", "pi-package", "runtime/packages/coding-agent/src", "runtime/packages/ai/src"];

const pairsOf = (text) => { const words = text.match(/[\p{L}\d'’]+/gu) ?? []; return words.slice(1).map((word, at) => `${words[at]} ${word}`); };
/** Whether the code has a text it may put together from parts: most of its words stand there as they follow each other. */
function standsIn({ code, pairs: known }, text) {
	const parts = text.split(/\{\w+\}|\|/).map((part) => part.trim()).filter(Boolean);
	// Days a task comes on: "31st", "first Monday".
	if (/^\d+(?:st|nd|rd|th)$|^(?:first|second|third|fourth|last) \w+day$/.test(text)) return true;
	const pairs = parts.flatMap(pairsOf);
	// The whole code is read through only where its pairs of words don't tell.
	return pairs.length > 0 && pairs.filter((pair) => known.has(pair)).length * 2 >= pairs.length || code.includes(parts.toSorted((a, b) => b.length - a.length)[0] ?? "");
}
/** Code with its texts as they are read: no backslash before a quote. */
const plainly = (code) => code.replace(/\\(["'`])/g, "$1");
function* written(folder) {
	for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
		const file = path.join(folder, entry.name);
		if (entry.isDirectory()) { if (!/^(?:node_modules|dist|words)$/.test(entry.name)) yield* written(file); }
		else if (/\.(?:tsx?|m?js|cjs)$/.test(entry.name)) yield plainly(fs.readFileSync(file, "utf8"));
	}
}

const values = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name))].sort().join(", ");
/** What is wrong with one text's translations. */
export function wrongWith(english, own, isPlural = false) {
	const wrong = [];
	for (const language of LANGUAGES) {
		const words = own?.[language];
		if (typeof words !== "string" || !words.trim()) { wrong.push(`${language}: missing`); continue; }
		if (values(words) !== values(english)) wrong.push(`${language}: its values are {${values(words)}}, not {${values(english)}}`);
		if (isPlural && words.split("|").length !== 2) wrong.push(`${language}: needs one form for one and one for several, with | between`);
	}
	for (const language of Object.keys(own ?? {})) if (!LANGUAGES.includes(language)) wrong.push(`${language} is no language of the app`);
	return wrong;
}

const catalogue = new Map(), problems = [];
for (const name of fs.readdirSync(path.join(src, "words")).sort()) {
	for (const [english, own] of Object.entries(JSON.parse(fs.readFileSync(path.join(src, "words", name), "utf8")))) {
		if (catalogue.has(english)) problems.push(`"${english}" stands in ${catalogue.get(english).name} and in ${name}`);
		catalogue.set(english, { name, own });
	}
}
const files = [...sources(src)].map((file) => { const name = path.relative(src, file).split(path.sep).join("/"), code = fs.readFileSync(file, "utf8"); return { name, code, ...(/^words(?:-with-parts)?\.tsx?$/.test(name) ? { said: [], bare: [], moved: false } : wordsIn(name, code)) }; });

test("a mark for this check stands behind code, never as words on the page", () => {
	const shown = files.filter(({ name }) => name.endsWith(".tsx")).flatMap(({ name, code }) => {
		const found = [];
		(function look(node) {
			if (ts.isJsxText(node) && node.text.includes("// not shown")) found.push(name);
			ts.forEachChild(node, look);
		})(ts.createSourceFile(name, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX));
		return found;
	});
	assert.deepEqual(shown, [], "inside a tag // is text: put the line in ( ) of its own");
});

test("the check sees a text left out, and lets the others be", () => {
	const bare = (code) => wordsIn("a.tsx", `import { t } from "./words";\n${code}`).bare.length;
	for (const bad of ['const a = <p>Hello there</p>;', 'const a = <b title="Close" />;', 'const a = <p>{on ? "Switched on" : t("Off")}</p>;', 'const a = { label: "Wide" };', 'const a = `${n} rooms are left`;', 'const a = t(words);', 'const a = <p>{t("One")} and more</p>;']) assert.equal(bare(bad), 1, bad);
	for (const good of ['const a = <p className="Big one">{t("Hello there")}</p>;', 'if (a === "Not found") b();', 'const a = { type: "Sent now" };', 'document.querySelector(".a .b");', 'const a = <p>exxperts</p>;', 'const a = <p className={`Two words ${b}`} />;', 'throwAway("Only for us"); // not shown', 'type A = "One two";', 'const a = t("On {day}", { day: say(x) });']) assert.equal(bare(good), 0, good);
	assert.deepEqual(wrongWith("Hi {name}", { de: "Hallo {name}", fr: "Salut {nom}", es: " ", it: "Ciao {name}" }).length, 2);
	assert.equal(wrongWith("{n} room|{n} rooms", { de: "{n} Raum|{n} Räume", fr: "{n} salons", es: "{n} sala|{n} salas", it: "{n} stanza|{n} stanze" }, true).length, 1);
});

test("the script puts whole sentences into t(), and leaves to a person what it can't", () => {
	const after = (code) => moved("components/a.tsx", code).code.replace(/^import .*\n/, "");
	for (const [code, wanted] of [
		['const a = <p title="Close it">\n\tHello\n\tthere\n</p>;', 'const a = <p title={t("Close it")}>\n\t{t("Hello there")}\n</p>;'],
		["const a = `Saved in ${room.name}.`;", 'const a = t("Saved in {name}.", { name: room.name });'],
		["const a = <b>On {name} since {day(at)}</b>;", 'const a = <b>{t("On {name} since {day}", { name, day: day(at) })}</b>;'],
		['const a = `${n} room${n === 1 ? "" : "s"} deleted`;', 'const a = plural(n, "{n} room deleted|{n} rooms deleted");'],
		['const a = <p>Press <b>{key}</b> now</p>;', 'const a = <p>{withParts("Press {b} now", { b: <b>{key}</b> })}</p>;'],
		['const a = `The room ${on ? "is on" : "is off"}`;', 'const a = (on ? t("The room is on") : t("The room is off"));'],
		['const a = "Not saved: " + why;', 'const a = t("Not saved:") + " " + why;'],
	]) assert.equal(after(code), wanted);
	for (const code of ['const a = `${a ? "Two words" : ""} and ${b.map((x) => x.name)} go`;']) {
		const { count, byHand } = moved("a.tsx", code);
		assert.equal(count, 0, code); assert.ok(byHand.length > 0, code);
	}
	const once = moved("a.tsx", "const a = <p>Hello there</p>;").code;
	assert.equal(once, 'import { t } from "./words";\nconst a = <p>{t("Hello there")}</p>;');
	assert.equal(moved("a.tsx", once).code, once);
});

test("every text of the app has its words in every language", () => {
	for (const { name, said } of files) for (const { line, text, plural } of said) {
		const wrong = wrongWith(text, catalogue.get(text)?.own, plural);
		if (wrong.length > 0) problems.push(`${name}:${line}: "${text}"\n    ${wrong.length === LANGUAGES.length && !catalogue.has(text) ? "has no translation yet: add it to a file in apps/web-ui/src/words" : wrong.join("\n    ")}`);
	}
	for (const [english, { name, own }] of catalogue) if (name === PASSED_ON) for (const wrong of wrongWith(english, own)) problems.push(`words/${name}: "${english}": ${wrong}`);
	assert.deepEqual(problems, []);
});

// The page files are moved by scripts/move-words.mjs, all at once. Until then the translations wait for texts that stand there in
// plain English, and a few files are moved only in part.
const WAITS = { skip: "until the script has moved every screen" };

test("every translation is of a text the app says", WAITS, () => {
	const said = new Set(files.flatMap((file) => file.said.map(({ text }) => text)));
	const code = WRITTEN_IN.map((folder) => path.join(root, folder)).filter((folder) => fs.existsSync(folder)).flatMap((folder) => [...written(folder)]).join("\n"), all = { code, pairs: new Set(pairsOf(code)) }, left = [];
	for (const [english, { name }] of catalogue) if (name === PASSED_ON ? !standsIn(all, english) : !said.has(english)) left.push(`words/${name}: "${english}"`);
	assert.deepEqual(left, [], "nobody says these any more: take them out, or put the new text in their place");
});

test("a file that says its words with t() says them all with it", WAITS, () => {
	const left = files.filter(({ name, moved }) => moved && !PARTLY.has(name) && !LEFT.test(name)).flatMap(({ name, bare }) => bare.map(({ line, text }) => `${name}:${line}: ${text}`));
	assert.deepEqual(left, [], "put them in t(\"…\") and add their translations, or end the line with // not shown");
});
