// Writes one text beside the built page with every package that went into it: its name, version, licence and the full
// words of it. Read from what the bundler put in, the page's own workers included, never from package.json: a package
// whose code was dropped is not named, and one that only a worker, a WebAssembly file or a font comes from is. Code and
// fonts that were taken into our own folders are named by the licence file that lies beside them there.
//
// The build stops at a package that says its terms nowhere, and at a file nobody can tell the origin of.
// Used by apps/web-ui/vite.config.ts, tested by scripts/page-licences.test.mjs.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { licenceFiles, licenceText, packageFolder, readPackage, withWords } from "./licences.mjs";

export const PAGE_LICENCES_FILE = "licenses.txt";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Packages whose own build already holds code of others, which the bundler can't tell apart: each of those is named as well. */
export const HOLDS_OTHERS = [
	{ name: "jszip", holds: ["immediate", "lie", "pako", "setimmediate"] },
	{ name: "roughjs", holds: ["hachure-fill", "path-data-parser", "points-on-curve", "points-on-path"] },
];

/** A comment in a package's file that says whose the code is: some carry code of others, which their licence file leaves out. */
const NOTICE = /\/\*[!*\s][\s\S]*?\*\//g;
const noticesIn = (code) => (code.match(NOTICE) ?? []).filter((comment) => /copyright|\(c\)|@licen[cs]e|\blicen[cs]e:|licen[cs]ed under/i.test(comment));

/** Vite puts a few helpers of its own and of a plugin it carries into the page. Its licence file also covers all it only builds with. */
function buildHelpers() {
	const dir = path.dirname(createRequire(path.join(root, "apps", "web-ui", "package.json")).resolve("vite/package.json"));
	const words = fs.readFileSync(path.join(dir, "LICENSE.md"), "utf8");
	const [own, carried] = words.split(/^# Licenses of bundled dependencies$/m);
	const plugin = carried?.split(/^(?=## )/m).find((part) => /^## .*@rollup\/plugin-commonjs/.test(part));
	if (!plugin) throw new Error("vite's LICENSE.md no longer says the terms of the helpers it puts into the page; look at buildHelpers in scripts/page-licences.mjs");
	return { ...readPackage(dir), texts: [{ name: "LICENSE.md, for its own helpers", text: own }, { name: "LICENSE.md, for the helpers of a plugin it carries", text: plugin.replace(/\n-{3,}\s*$/, "") }] };
}

/** Where a package's own dependency is installed: beside it, or further up. */
function folderOf(name, from) {
	for (let dir = from; ; dir = path.dirname(dir)) {
		const there = path.join(dir, "node_modules", name);
		if (fs.existsSync(path.join(there, "package.json"))) return there.replaceAll("\\", "/");
		if (dir === path.dirname(dir)) throw new Error(`${from} no longer comes with ${name}; look at HOLDS_OTHERS in scripts/page-licences.mjs`);
	}
}

/** Our own fonts, which the page's public folder holds: each family has its licence beside it (shipped-fonts.test.mjs). */
function publicFonts(dir) {
	if (!dir || !fs.existsSync(dir)) return [];
	return fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith("-OFL.txt")).map((name) => ({ name: `${path.basename(name, "-OFL.txt")} (font)`, texts: [{ name: path.basename(name), text: fs.readFileSync(path.join(dir, name), "utf8") }] }));
}

/** One of these for each build of the page. `inWorker` goes to the workers' builds, which are builds of their own. */
export function pageLicences({ wordsKeptHere, holdsOthers = HOLDS_OTHERS } = {}) {
	/** By folder. */
	const packages = new Map();
	const ownFolders = new Set();
	/** What a build put out whose origin it knew: the page's build gets a worker's files without it. */
	const known = new Set();
	let helpers = false;
	let base = process.cwd();
	let publicDir;

	const packageAt = (dir) => {
		if (packages.has(dir)) return packages.get(dir);
		const pkg = { ...readPackage(dir), notices: new Map() };
		packages.set(dir, pkg);
		for (const name of holdsOthers.find((each) => each.name === pkg.name)?.holds ?? []) packageAt(folderOf(name, dir));
		return pkg;
	};
	const read = (name) => {
		const file = path.resolve(base, name);
		const dir = packageFolder(file);
		if (!dir) return void ownFolders.add(path.dirname(file));
		const pkg = packageAt(dir);
		if (/\.(m?js|cjs|css)$/.test(file)) for (const notice of noticesIn(fs.readFileSync(file, "utf8"))) if (!pkg.notices.has(notice)) pkg.notices.set(notice, path.relative(dir, file).replaceAll("\\", "/"));
	};
	/** A module by its id: a file, one with a mark before or after its path, or words of the bundler's own under a name that is no file. */
	const readModule = (id) => {
		const file = id.replace(/^\0/, "").split("?")[0];
		if (path.isAbsolute(file)) read(file);
		else helpers = true;
	};
	const collect = (bundle) => {
		for (const file of Object.values(bundle)) {
			if (file.type === "chunk") {
				known.add(file.fileName);
				// A style sheet leaves no code in the chunk that asks for it.
				for (const [id, { renderedLength }] of Object.entries(file.modules)) if (renderedLength > 0 || /\.css($|\?)/.test(id)) readModule(id);
			} else if (file.originalFileNames.length > 0) {
				known.add(file.fileName);
				for (const name of file.originalFileNames) read(name);
			}
		}
	};
	const configResolved = (config) => { base = config.root; publicDir = config.publicDir; };

	return {
		inWorker: () => ({ name: "page-licences-worker", apply: "build", enforce: "post", configResolved, generateBundle(_options, bundle) { collect(bundle); } }),
		inPage: {
			name: "page-licences",
			apply: "build",
			enforce: "post",
			configResolved,
			generateBundle(_options, bundle) {
				collect(bundle);
				const problems = Object.values(bundle).filter(({ type, fileName }) => type === "asset" && !known.has(fileName) && !fileName.endsWith(".css")).map(({ fileName }) => `${fileName} is in the page, and nothing says which package it is from`);
				const listed = [...publicFonts(publicDir), ...(helpers ? [buildHelpers()] : [])];
				for (const { notices, ...pkg } of packages.values()) {
					const { pkg: worded, problem } = withWords(pkg, wordsKeptHere);
					if (problem) problems.push(problem);
					listed.push({ ...worded, more: [...notices].map(([text, file]) => ({ name: `said in ${file}`, text })) });
				}
				for (const dir of ownFolders) {
					for (const name of licenceFiles(dir)) listed.push({ name: `Code taken into ${path.relative(root, dir).replaceAll("\\", "/")}, ${name}`, texts: [{ name, text: fs.readFileSync(path.join(dir, name), "utf8") }] });
				}
				if (problems.length > 0) this.error(`the page's licences:\n  - ${problems.join("\n  - ")}`);
				this.emitFile({ type: "asset", fileName: PAGE_LICENCES_FILE, source: licenceText(["Software and fonts of others in this page, its workers included, with the full words of", "each licence. Written by scripts/page-licences.mjs when the page is built."], listed) });
			},
		},
	};
}
