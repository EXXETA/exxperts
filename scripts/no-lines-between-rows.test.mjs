/**
 * No line between the rows of a list: space, alignment and the ground under the pointer tell rows apart. A line stands only
 * where two different things would run together, such as a head that stays while the page scrolls under it.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../apps/web-ui/src/", import.meta.url));

/** Two fields in one frame. */
const KNOWN = [".first-run-key input + input"];

/** The selectors of rules that draw a line over each row but the first, by a border or by a mark one pixel high. */
export function rowLines(css) {
	const found = [];
	for (const [, prelude, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{([^{}]*)/g)) {
		const line = /border-(?:top|block-start|block):(?! *(?:0|none))/.test(body) || /(?:^|[\s;])height: 1px/.test(body);
		if (!line) continue;
		for (const selector of prelude.split(/,(?![^(]*\))/)) {
			const one = selector.trim().replace(/\s+/g, " ");
			const twice = /([.\w-]+) \+ ([.\w-]+)(?:::before)?$/.exec(one);
			if ((/:not\(:first-child\)\)?(?:::before)?$/.test(one) || (twice && twice[1] === twice[2])) && !KNOWN.includes(one)) found.push(one);
		}
	}
	return found;
}

test("the check sees a line between rows, and lets the others be", () => {
	for (const bad of [".row + .row { border-top: 1px solid red; }", ".rows > :not(:first-child)::before { content: \"\"; height: 1px; }", ".rows > :where(:not(:first-child)) { border-top: 1px solid red; }"]) assert.equal(rowLines(bad).length, 1, bad);
	for (const good of [".row + .row { margin-top: 1px; }", ".foot { border-top: 1px solid red; }", ".row + .row { border-top: 0; }"]) assert.deepEqual(rowLines(good), []);
});

test("no list has a line between its rows", () => {
	const files = readdirSync(src, { recursive: true }).filter((file) => file.endsWith(".css"));
	assert.ok(files.length > 40, `the style files are found, got ${files.length}`);
	assert.deepEqual(files.flatMap((file) => rowLines(readFileSync(src + file, "utf8")).map((selector) => `${file}: ${selector}`)), []);
});
