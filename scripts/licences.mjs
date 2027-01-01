// The licence rules every build shares: which files of a package say its terms, and how they are written into the one
// text that goes out beside what was built.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Packages that name a licence and ship no words of it. `file`: the words, and where they are from. */
export const WORDS_KEPT_HERE = [
	{ name: "saxes", license: "ISC", file: "scripts/licences/saxes.txt", from: "the licence file its releases ship up to 4.0.2" },
	{ name: "lazy-val", license: "MIT", file: "scripts/licences/lazy-val.txt", from: "the MIT terms, with the author its package.json names" },
];

/** Packages whose makers packed others into theirs without naming them: the names and words of those, read from the `version` that is installed. */
export const PACKED_INSIDE = [
	{ name: "jiti", version: "2.7.0", file: "scripts/licences/inside-jiti.txt" },
	{ name: "node-html-parser", version: "9.0.20", file: "scripts/licences/inside-node-html-parser.txt" },
	{ name: "pdfjs-dist", version: "5.4.394", file: "scripts/licences/inside-pdfjs-dist.txt" },
	{ name: "@shikijs/core", version: "4.5.0", file: "scripts/licences/inside-shikijs-core.txt" },
	{ name: "mermaid", version: "12.2.0", file: "scripts/licences/inside-mermaid.txt" },
	{ name: "@mermaid-js/parser", version: "2.0.1", file: "scripts/licences/inside-mermaid-js-parser.txt" },
	{ name: "docx", version: "9.15.2", file: "scripts/licences/inside-docx.txt" },
];

/**
 * What a licence asks us to say, or leaves us to choose, said beside the package in every list. An entry holds for the
 * licence it names: a package that changes its terms is looked at again.
 */
const SAID_BESIDE = [
	{
		name: "elkjs",
		license: "EPL-2.0",
		says: (version) => `Under the Eclipse Public License 2.0, and unchanged by us but for being packed into the page. Its source code\nfor this version is at https://github.com/kieler/elkjs/tree/${version}. Its makers generate it from the Java code of the\nEclipse Layout Kernel, at https://github.com/eclipse-elk/elk.`,
	},
	{ name: "jszip", license: "(MIT OR GPL-3.0-or-later)", says: () => "Used here under the MIT license." },
	{ name: "@zone-eu/mailsplit", license: "(MIT OR EUPL-1.1+)", says: () => "Used here under the MIT license." },
	{ name: "dompurify", license: "(MPL-2.0 OR Apache-2.0)", says: () => "Used here under the Apache License 2.0." },
];
const saidBeside = ({ name, version, license }) => SAID_BESIDE.find((each) => each.name === name && each.license === license)?.says(version);

/** What a licence or notice file is called. The release's prune keeps the same ones (bundle-release-prune.mjs). */
export const LICENCE_FILE = /^(licen[cs]e|notice|copying|third-?party-?(notice|licen[cs]e))/i;

const CODE_FILE = /\.[cm]?[jt]sx?$/i;

/** The licence and notice files of a folder, by name, code that is only called so left out. A folder of them, such as LICENSES, counts with each of its files. */
export function licenceFiles(dir) {
	const found = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (!LICENCE_FILE.test(entry.name) || CODE_FILE.test(entry.name)) continue;
		if (entry.isDirectory()) found.push(...(/^licen[cs]es$/i.test(entry.name) ? fs.readdirSync(path.join(dir, entry.name)).map((name) => `${entry.name}/${name}`) : []));
		else found.push(entry.name);
	}
	return found.sort();
}

/** The folder of the package a file is in: the last node_modules segment of its path, on any system. Undefined for our own files. */
export const packageFolder = (file) => file.replaceAll("\\", "/").match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];

/**
 * The packages whose code a file holds already, packed in by its own makers, so that a bundler sees one file of one
 * package: the source map beside it names them. Each by the folder it is installed in.
 */
export function heldPackages(file) {
	const map = `${file}.map`;
	const own = packageFolder(file);
	if (!own || !fs.existsSync(map)) return [];
	const names = new Set((JSON.parse(fs.readFileSync(map, "utf8")).sources ?? []).map((source) => source?.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean));
	return [...names].map((name) => {
		for (let dir = own; ; dir = path.dirname(dir)) {
			const there = path.join(dir, "node_modules", name);
			if (fs.existsSync(path.join(there, "package.json"))) return there;
			if (dir === path.dirname(dir)) throw new Error(`${file} holds code of ${name}, which is not installed, so its licence can't be named`);
		}
	});
}

export function readPackage(dir) {
	const { name, version, license } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
	return { name, version, license, dir };
}

/** `packages`: each with its `dir`, or with `texts` where its words are not files of its own; `more` stands below them. */
export function licenceText(intro, packages) {
	const rule = "=".repeat(72);
	const parts = [...intro];
	const sorted = [...packages].sort((a, b) => a.name.localeCompare(b.name) || (a.version ?? "").localeCompare(b.version ?? ""));
	for (const pkg of sorted) {
		const texts = [
			...(pkg.texts ?? licenceFiles(pkg.dir).map((name) => ({ name, text: fs.readFileSync(path.join(pkg.dir, name), "utf8") }))),
			...(pkg.more ?? []),
			...PACKED_INSIDE.filter(({ name }) => name === pkg.name).map(({ file }) => ({ name: `packed inside ${pkg.name} by its makers`, text: fs.readFileSync(path.join(root, file), "utf8") })),
		];
		parts.push("", rule, pkg.version ? `${pkg.name} ${pkg.version} (${pkg.license ?? "no license field"})` : pkg.name, rule);
		const beside = saidBeside(pkg);
		if (beside) parts.push("", beside);
		if (texts.length === 0) parts.push("", "This package ships no licence file.");
		for (const { name, text } of texts) parts.push("", `--- ${name}`, "", text.trimEnd());
	}
	return `${parts.join("\n")}\n`;
}

/** A package with its words, from the list above where it ships none. The `problem` of one that has none, or needs the list no more, stops a build. */
export function withWords(pkg, kept = WORDS_KEPT_HERE) {
	const words = kept.find(({ name, license }) => name === pkg.name && license === pkg.license);
	// What it says of code of others in it is no word of its own terms.
	const ships = licenceFiles(pkg.dir).some((name) => !/^third/i.test(name));
	const said = `${pkg.name} ${pkg.version} (${pkg.license ?? "no license field"})`;
	if (/\bOR\b/.test(pkg.license ?? "") && !saidBeside(pkg)) return { pkg, problem: `${said} leaves the licence to us; choose one in SAID_BESIDE in scripts/licences.mjs` };
	if (ships) return { pkg, problem: words && `${said} ships the words of its licence now; drop it from WORDS_KEPT_HERE in scripts/licences.mjs` };
	if (!words) return { pkg, problem: `${said} ships no words of its licence; read its terms, then add it to WORDS_KEPT_HERE in scripts/licences.mjs` };
	return { pkg: { ...pkg, texts: [{ name: words.from, text: fs.readFileSync(path.resolve(root, words.file), "utf8") }] } };
}
