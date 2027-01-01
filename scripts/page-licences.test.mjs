// The licences file of the built page (scripts/page-licences.mjs), on a small page built by the same bundler: it names
// what went into the page and only that, a package that only a worker uses and a font's included, and the build stops at
// a package that says its terms nowhere. Then the app's own page, where it has been built.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { PACKED_INSIDE, licenceText } from "./licences.mjs";
import { PAGE_LICENCES_FILE, pageLicences } from "./page-licences.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { build } = await import(pathToFileURL(createRequire(path.join(root, "apps", "web-ui", "package.json")).resolve("vite")).href.replace(/index\.cjs$/, "dist/node/index.js"));

const pkg = (name, license, code, more = {}) => ({
	[`node_modules/${name}/package.json`]: JSON.stringify({ name, version: "1.2.3", license, type: "module", main: "index.js", sideEffects: false }),
	[`node_modules/${name}/index.js`]: code,
	...more,
});
const PAGE = {
	"index.html": '<script type="module" src="/main.js"></script>',
	"main.js": 'import { said } from "in-page";\nimport { dropped } from "not-used";\nimport font from "a-font/letters.ttf?url";\nimport "./taken/code.js";\ndocument.title = said + font;\nnew Worker(new URL("./worker.js", import.meta.url), { type: "module" });\n',
	"worker.js": 'import { counted } from "in-worker";\nimport "./stream.js";\nself.postMessage(counted);\n',
	"stream.js": 'import held from "holder";\nself.postMessage(held);\n',
	"taken/code.js": "document.body.append('taken in');\n",
	"taken/LICENSE.elsewhere": "Words of the code taken in.",
	"public/fonts/Own-OFL.txt": "Words of our own font.",
	...pkg("in-page", "MIT", '/*! Part of this is Copyright Someone Else */\nexport const said = "in the page";\n', { "node_modules/in-page/LICENSE": "Words of in-page.", "node_modules/in-page/LICENSES/MIT-inner.txt": "Words of what in-page holds.", "node_modules/in-page/license.js": "export const no = 'code';", "node_modules/in-page/THIRD-PARTY-NOTICES.md": "Words of the icons in in-page." }),
	...pkg("not-used", "MIT", 'export const dropped = "nowhere";\n', { "node_modules/not-used/LICENSE": "Words of not-used." }),
	...pkg("in-worker", "ISC", 'export const counted = "in the worker";\n', { "node_modules/in-worker/licence.md": "Words of in-worker." }),
	...pkg("holder", "MIT", 'export default "built with another inside";\n', { "node_modules/holder/LICENSE": "Words of holder." }),
	...pkg("held", "MIT", "", { "node_modules/held/LICENSE": "Words of held." }),
	...pkg("a-font", "OFL-1.1", "", { "node_modules/a-font/OFL.txt": "not found by its name", "node_modules/a-font/LICENSE": "Words of a-font.", "node_modules/a-font/letters.ttf": "x".repeat(9_000) }),
};

/** Builds a page of these files and gives back its licences file. */
async function built(files, options = {}) {
	// The folder's long name: Windows can hand out a short one (RUNNER~1), and the bundler then finds the page outside.
	const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-page-licences-")));
	try {
		for (const [name, text] of Object.entries(files)) {
			fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
			fs.writeFileSync(path.join(dir, name), text);
		}
		const licences = pageLicences({ holdsOthers: [{ name: "holder", holds: ["held"] }], ...options });
		await build({ root: dir, configFile: false, logLevel: "silent", plugins: [licences.inPage], worker: { format: "iife", plugins: () => [licences.inWorker()] } });
		return fs.readFileSync(path.join(dir, "dist", PAGE_LICENCES_FILE), "utf8");
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}
const named = (text) => [...text.matchAll(/^=+\n(.+)\n=+$/gm)].map(([, name]) => name);

test("the page's licences name what went in, wherever it is used, with its words", async () => {
	const text = await built(PAGE);
	assert.deepEqual(named(text).filter((name) => !name.startsWith("vite ")).map((name) => name.replace(/ into .*, /, ": ")), [
		"a-font 1.2.3 (OFL-1.1)", "Code taken: LICENSE.elsewhere", "held 1.2.3 (MIT)", "holder 1.2.3 (MIT)", "in-page 1.2.3 (MIT)", "in-worker 1.2.3 (ISC)", "Own (font)",
	]);
	for (const words of ["in-page.", "what in-page holds.", "the icons in in-page.", "in-worker.", "holder.", "held.", "a-font.", "the code taken in.", "our own font."]) assert.ok(text.includes(`Words of ${words}`), words);
	assert.match(text, /Copyright Someone Else/, "whose code a file says it holds is told too");
	assert.doesNotMatch(text, /not-used|export const no/);
});

test("a package that ships no words of its licence stops the build until they are kept here, as does one that leaves the choice to us", async () => {
	const bare = { ...PAGE, "node_modules/in-worker/licence.md": "" };
	delete bare["node_modules/in-worker/licence.md"];
	await assert.rejects(built(bare), /in-worker 1\.2\.3 \(ISC\) ships no words of its licence/);
	const kept = [{ name: "in-worker", license: "ISC", file: "scripts/licences/saxes.txt", from: "a test" }];
	assert.match(await built(bare, { wordsKeptHere: kept }), /in-worker 1\.2\.3 \(ISC\)\n=+\n\n--- a test\n\nThe ISC License/);
	await assert.rejects(built(bare, { wordsKeptHere: [{ ...kept[0], license: "MIT" }] }), /ships no words of its licence/, "words kept for one licence don't stand for another");
	const choice = { ...PAGE, ...pkg("in-page", "(MIT OR GPL-3.0)", 'export const said = "in the page";\n') };
	await assert.rejects(built(choice), /in-page 1\.2\.3 \(\(MIT OR GPL-3\.0\)\) leaves the licence to us/);
	await assert.rejects(built(PAGE, { wordsKeptHere: kept }), /in-worker 1\.2\.3 \(ISC\) ships the words of its licence now/);
});

test("NOTICE says where both lists of the app are, and the built page has its own", (t) => {
	const notice = fs.readFileSync(path.join(root, "NOTICE"), "utf8");
	for (const file of [`apps/web-ui/dist/${PAGE_LICENCES_FILE}`, "apps/web-server/dist/server.mjs.licenses.txt"]) assert.ok(notice.includes(file), file);
	const { version } = JSON.parse(fs.readFileSync(path.join(root, "node_modules", "elkjs", "package.json"), "utf8"));
	const source = `https://github.com/kieler/elkjs/tree/${version}`;
	assert.ok(notice.includes(`elkjs ${version},`) && notice.includes(source), "NOTICE says where the source of the version in use is; look that its tag is there before you change it");
	const file = path.join(root, "apps", "web-ui", "dist", PAGE_LICENCES_FILE);
	if (!fs.existsSync(path.dirname(file))) return t.skip("the page isn't built here");
	const text = fs.readFileSync(file, "utf8"), names = named(text).join("\n");
	assert.ok(text.includes(source));
	assert.match(text, /^jszip .*\n=+\n\nUsed here under the MIT license\.$/m);
	// The page's own library, one only a worker loads, the maths fonts' package, the Office engine with its fonts, and our font.
	for (const name of ["react", "saxes", "pako", "katex", "@betteroffice/docx", "@betteroffice/fonts"]) assert.match(names, new RegExp(`^${name} \\d`, "m"));
	assert.match(names, /^Sen \(font\)$/m);
	assert.match(names, /LICENSE\.t3code$/m);
});

test("the words of what is packed inside a package are those of the version in use", () => {
	const locked = ["package-lock.json", "apps/document-tools/package-lock.json"].map((file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8")).packages);
	for (const { name, version, file } of PACKED_INSIDE) {
		assert.deepEqual([...new Set(locked.map((packages) => packages[`node_modules/${name}`]?.version).filter(Boolean))], [version], `${name} changed: look at what its makers packed in, then at ${file}`);
		assert.match(licenceText([], [{ name, version, license: "MIT", texts: [] }]), new RegExp(`--- packed inside ${name} by its makers\\n\\n\\S+ .*\\(`));
	}
});
