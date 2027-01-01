/**
 * No style rule makes the browser style a whole chat anew. A rule like "* + *", "li + li" or "h2 + *" has nothing on its left
 * side the browser can go by, so each time any element is added anywhere, everything beside it that the rule could mean is
 * styled again, whatever page the rule is for. Four such rules had every turn added to a chat restyle all its 5,580 elements.
 * What to write in their place: ":where(:not(:first-child))" for "not the first", or a class or attribute on the left.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../apps/web-ui/src/", import.meta.url));

/** Known and cheap: a chat holds few or none of what stands on their right side. */
const KNOWN = [
	".copilot-signin-form input + button",
	".assistant-markdown p + :is(ul, ol)",
	".first-run-key input + input",
	".ask-panel .ask-facts:has(code + code)",
	".ask-panel .ask-fact:has(code + code)",
	".ask-panel .ask-fact:has(code + code) dt",
];

const TAGS = String.raw`(?:\*|[a-z][a-z0-9]*|:(?:is|where)\([a-z0-9*, ]+\))`;
/** Nothing but tags on the left of + or ~, and no class, id or attribute on its right. */
const BROAD = new RegExp(String.raw`(?:^|[\s>+~(,])${TAGS}\s*[+~]\s*${TAGS}(?![\w\-.#\[])`);

export function broadSelectors(css) {
	const found = [];
	for (const [, prelude] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{/g)) {
		if (prelude.trim().startsWith("@")) continue;
		// Commas inside brackets belong to one selector.
		for (const selector of prelude.split(/,(?![^(]*\))/)) {
			const one = selector.trim().replace(/\s+/g, " ");
			if (BROAD.test(one) && !KNOWN.includes(one)) found.push(one);
		}
	}
	return found;
}

test("the check sees such rules, and lets the others be", () => {
	for (const bad of [".a > * + *", ".a li + li", ".a :is(h1, h2) + *", ".a td + td > span", "& .b > * ~ *"]) assert.deepEqual(broadSelectors(`${bad} { margin: 0 }`), [bad]);
	for (const good of [".a > :where(:not(:first-child))", ".a + *", ".a .b + .b", "h2[data-anchor] + *", ".a > * + .b", ".a:nth-child(2n + 1)"]) assert.deepEqual(broadSelectors(`${good} { margin: calc(1px + 2px) }`), []);
});

test("no style rule makes the browser style a whole chat anew", () => {
	const files = readdirSync(src, { recursive: true }).filter((file) => file.endsWith(".css"));
	assert.ok(files.length > 40, `the style files are found, got ${files.length}`);
	const found = files.flatMap((file) => broadSelectors(readFileSync(src + file, "utf8")).map((selector) => `${file}: ${selector}`));
	assert.deepEqual(found, []);
});

test("no style rule asks the whole page what it holds", () => {
	// Once the browser has tried a html:has(), each button that comes or goes in the message box, so each first letter
	// too, has it style the chat's buttons and icons anew. page-marks.ts says on the page what it shows.
	const found = readdirSync(src, { recursive: true }).filter((file) => file.endsWith(".css")).flatMap((file) =>
		[...readFileSync(src + file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?:^|[\s,}])((?:html|:root)[^\s{,>+~]*:has\([^{]*)\{/g)].map(([, selector]) => `${file}: ${selector.trim()}`));
	assert.deepEqual(found, []);
});

test("every value a style names is one that exists", () => {
	// A name nothing sets voids the whole line without a word.
	const plain = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
	const files = readdirSync(src, { recursive: true });
	const styles = files.filter((file) => file.endsWith(".css")).map((file) => ({ file, css: plain(readFileSync(src + file, "utf8")) }));
	const code = files.filter((file) => /\.(?:tsx?|html)$/.test(file)).map((file) => readFileSync(src + file, "utf8")).join("\n");
	const set = new Set(styles.flatMap(({ css }) => [...css.matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name)));
	const found = styles.flatMap(({ file, css }) => [...css.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].filter(([, name]) => !set.has(name) && !code.includes(name)).map(([, name]) => `${file}: ${name}`));
	assert.deepEqual([...new Set(found)], []);
});
