// The words the app can show, read from its sources, so that guide.test.mjs
// can tell whether a button the guide names is still there. It reads the code
// as TypeScript does and not as text: a word in a comment, a class name or
// half of another label doesn't count as something on the screen.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/** Where words on a screen come from: the page, the server's cards and lines, the desktop app's menus, the terminal. */
const SOURCES = ["apps/web-ui/src", "apps/web-server/src", "apps/desktop/src", "bin", "pi-package/extensions", "scripts/check-install.mjs"];
/** Sample data for looking at parts of the page alone: nobody sees it. */
const NOT_SHOWN = /[\\/](?:fixtures|node_modules|dist)[\\/]|\.d\.ts$|\.test\.[cm]?[jt]sx?$/;
/** Attributes that hold names for the code, never words for a person. */
const NOT_WORDS = new Set(["className", "class", "id", "key", "type", "href", "src", "htmlFor", "role", "style", "d", "viewBox", "data-testid"]);

function filesUnder(root, place) {
	const full = path.join(root, place);
	if (fs.statSync(full).isFile()) return [full];
	return fs.readdirSync(full, { recursive: true })
		.map((file) => path.join(full, String(file)))
		.filter((file) => /\.[cm]?[jt]sx?$/.test(file) && !NOT_SHOWN.test(file));
}

/** One way to write what looks the same: spaces, quotes, and an ending the guide leaves out. */
export function plain(words) {
	return words.replace(/\s+/g, " ").replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").trim().replace(/(?:…|\.{3}|[.:])$/, "").trim();
}

const HOLE = "\u0000";

/** A text with what the app fills in at `HOLE`, as a pattern. Undefined when hardly a word of it is fixed, since that would match anything. */
function patternOf(text) {
	const fixed = plain(text.replaceAll(HOLE, " "));
	if (fixed.replace(/[^\p{L}]/gu, "").length < 4) return undefined;
	return new RegExp(`^${plain(text).split(HOLE).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+?")}$`, "u");
}

/** The English in t("Saved {name}") and plural(n, "{n} note|{n} notes"), one text for each form (apps/web-ui/src/words.ts). */
function saidIn(node) {
	if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return [];
	const text = node.arguments[{ t: 0, plural: 1, withParts: 0 }[node.expression.text]];
	if (!text || !ts.isStringLiteralLike(text)) return [];
	return text.text.split("|").map((form) => form.replace(/\{\w+\}/g, HOLE));
}

/** What an element shows, read across the bold words and values inside it: `<p>Press <b>Save</b> now</p>`. */
function wordsOf(node) {
	if (ts.isJsxText(node)) return node.text;
	if (ts.isJsxExpression(node)) return node.expression ? (ts.isStringLiteralLike(node.expression) ? node.expression.text : saidIn(node.expression)[0] ?? HOLE) : "";
	if (ts.isJsxElement(node) || ts.isJsxFragment(node)) return node.children.map(wordsOf).join("");
	return "";
}

/** Every text the app can show or tell a room: `exact` whole, `patterns` with places the app fills in, `said` each one with its file. */
export function appLabels(root) {
	const exact = new Set();
	const patterns = new Map();
	const said = [];
	const add = (text, file) => {
		said.push({ file: path.relative(root, file), text: text.replaceAll(HOLE, "…") });
		if (!text.includes(HOLE)) return void exact.add(plain(text));
		const pattern = patternOf(text);
		if (pattern) patterns.set(pattern.source, pattern);
	};
	for (const file of SOURCES.flatMap((place) => filesUnder(root, place))) {
		const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : undefined);
		const visit = (node) => {
			if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
			if (ts.isJsxAttribute(node) && NOT_WORDS.has(node.name.getText(source))) return;
			// The guide may name such a text by its beginning, as in "Go back to {name}".
			for (const form of saidIn(node)) for (const text of new Set([form, form.split(HOLE)[0]])) add(text, file);
			if (ts.isStringLiteralLike(node)) add(node.text, file);
			else if (ts.isTemplateExpression(node)) add(node.head.text + node.templateSpans.map((span) => HOLE + span.literal.text).join(""), file);
			else if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
				add(wordsOf(node), file);
				node.children.filter(ts.isJsxText).forEach((child) => add(child.text, file));
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
	}
	exact.delete("");
	return { exact, patterns: [...patterns.values()], said };
}

/** Whether the app shows these words, as they stand. */
export function isShown(labels, words) {
	const asked = plain(words);
	return labels.exact.has(asked) || labels.patterns.some((pattern) => pattern.test(asked));
}

/** The names in a list of pages, `{ id: "voice", label: "Voice" }`, by their id. A label kept in a constant is looked up in `constants`. */
export function pageNames(file, constants = "") {
	const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const names = new Map();
	const text = (node) => {
		if (!node) return undefined;
		if (ts.isAsExpression(node)) return text(node.expression);
		if (ts.isStringLiteralLike(node)) return node.text;
		// said(MAY_DO): a name kept in English, said on the page.
		if (ts.isCallExpression(node)) return node.expression.getText(source) === "said" ? text(node.arguments[0]) : saidIn(node)[0];
		if (ts.isIdentifier(node)) return new RegExp(`\\b${node.text} = (?:t\\()?"([^"]+)"`).exec(constants)?.[1];
		if (ts.isConditionalExpression(node)) return text(node.whenFalse);
		return undefined;
	};
	const visit = (node) => {
		if (ts.isObjectLiteralExpression(node)) {
			const value = (name) => text(node.properties.find((one) => ts.isPropertyAssignment(one) && one.name.getText(source) === name)?.initializer);
			const id = value("id"), label = value("label");
			if (id && label) names.set(id, label);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return names;
}
