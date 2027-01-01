/**
 * What the page takes from the server's and the runtime's folders runs in a browser too: words, shapes and rules, and
 * nothing that needs Node. The build says nothing of a "node:" import. The page only breaks where the line runs.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const page = path.join(root, "apps/web-ui/src");
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?"([^"]+)"/gm;

/** The file an import means: a page may leave the ending out, and the server says .js of a .ts. */
function meant(from, to) {
	const at = path.resolve(path.dirname(from), to);
	return [at, at.replace(/\.js$/, ".ts"), at.replace(/\.js$/, ".tsx"), `${at}.ts`, `${at}.tsx`, `${at}.mjs`, path.join(at, "index.ts"), path.join(at, "index.tsx")].find((file) => existsSync(file) && statSync(file).isFile());
}

test("nothing the page takes in needs Node", () => {
	const ways = readdirSync(page, { recursive: true }).filter((file) => /\.tsx?$/.test(file)).map((file) => [path.join(page, file)]);
	const seen = new Set(), found = [];
	for (let way = ways.pop(); way; way = ways.pop()) {
		const file = way.at(-1);
		if (seen.has(file)) continue;
		seen.add(file);
		if (!/\.(?:tsx?|mjs|js)$/.test(file)) continue;
		for (const [line, to] of readFileSync(file, "utf8").matchAll(IMPORT)) {
			// Only types: gone before a browser sees the file.
			if (/\{[^}]*\}/.test(line) && line.match(/\{([^}]*)\}/)[1].split(",").filter((one) => one.trim()).every((one) => /^\s*type\s/.test(one))) continue;
			if (to.startsWith("node:")) found.push(`${way.map((one) => path.relative(root, one)).join(" → ")} → ${to}`);
			else if (to.startsWith(".")) { const next = meant(file, to); if (next) ways.push([...way, next]); }
		}
	}
	assert.ok(seen.size > 600, `the page's files are found, got ${seen.size}`);
	assert.deepEqual(found, []);
});
