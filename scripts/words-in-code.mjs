/**
 * Finds the words that a person reads in the page's code: for the check that none is left without t()
 * (words.test.mjs) and for the script that puts them there (move-words.mjs).
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/** Attributes and fields that hold no words of the page, whatever is in them. */
const NO_WORDS = /^(?:class(?:Name)?|style|id|key|type|role|href|src|rel|target|name|htmlFor|autoComplete|inputMode|data-.*|aria-(?:keyshortcuts|live|current|haspopup|controls|labelledby|describedby|hidden|modal)|d|viewBox|fill|stroke.*|transform|method|headers|credentials|mode|lang|kind|code|event|query|selector|hour|day|month|year|weekday|dateStyle|numeric|section)$/;
/** Names and signs, which are the same in every language: also those of keys as the browser gives them, and of errors in the code. */
const NAMES = /^(?:Aa|exxperts|GitHub|Windows|Win|English|Deutsch|Français|Español|Italiano|Arrow\p{Lu}\p{L}+|Page(?:Up|Down)|Backspace|Escape|STARTTLS|\p{L}+Error|Apache-2\.0|Unlicense|Asana|ChatGPT|Claude|Copilot|Dockerfile|Dropbox|DuckDuckGo|Gemini|GraphQL|Grok|HubSpot|Java|JavaScript|Kotlin|Markdown|Notion|OneDrive|OrbStack|PowerShell|Python|Rust|Slack|Swift|Tailscale|TypeScript|Content-Security-Policy)$/u;

export function* sources(folder) {
	for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
		const file = path.join(folder, entry.name);
		if (entry.isDirectory()) yield* sources(file);
		else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) yield file;
	}
}

const textOf = (node) => (ts.isStringLiteralLike(node) ? node.text : null);
const calls = (node, ...names) => ts.isCallExpression(node) && ts.isIdentifier(node.expression) && names.includes(node.expression.text);
/** Part of a pattern to look for, a piece of a page or a file's inside, a place in the page: not a sentence. */
const PATTERN = /\(\?[:!=<]|\\[pbsdwSDWB]|\[\^|<[!?/]?[a-z][^>]*(?:>|=)|\[[a-z-]+[*^$]?=|\.xml$/i, NAMES_IN_CODE = /^(?:[\w{}]+-[\w-]+ )*[a-z]+-[a-z-]+$|\{ ?[a-z-]+: |^[a-z-]+: ?[^;]*;|^\.[a-z]+$/;
/** Words as a person reads them: a capital and small letters after it, or two words beside each other. */
export const isWords = (text) => !PATTERN.test(text) && !NAMES_IN_CODE.test(text) && (/^[^\p{L}]*\p{Lu}\p{Ll}/u.test(text) || /\p{L}{2,}[,;:.]? \p{L}/u.test(text)) && !NAMES.test(text.trim());

/** What one file says: its texts in t(), whether it says any, and those left without. */
export function wordsIn(name, code, file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)) {
	const lines = code.split("\n"), said = [], bare = [];
	let moved = false;
	const at = (node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line;
	const leave = (node, text) => {
		if (!/\/\/ not shown\s*$/.test(lines[at(node)])) bare.push({ line: at(node) + 1, text: text.replace(/\s+/g, " ").trim(), node });
	};
	/** Not a text of the page: an import, a type, a comparison, a place in an object, a call that shows nothing. */
	const quiet = (node) => {
		const { parent } = node;
		if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isLiteralTypeNode(parent) || ts.isElementAccessExpression(parent) || ts.isCaseClause(parent) || ts.isTaggedTemplateExpression(parent) || ts.isTypeOfExpression(parent)) return true;
		if ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent)) && parent.name === node) return true;
		if (ts.isBinaryExpression(parent) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.InKeyword].includes(parent.operatorToken.kind)) return true;
		for (let up = parent; up; up = up.parent) {
			// Which of its own words a part of the page takes, not the words.
			if (ts.isJsxAttribute(up) && /^(?:run|verbs)$/.test(up.name.getText(file))) return true;
			if (ts.isJsxAttribute(up) || ts.isPropertyAssignment(up)) return NO_WORDS.test(up.name.getText(file).replace(/^["']|["']$/g, ""));
			if (ts.isCallExpression(up) && /(?:^|\.)(?:querySelector(?:All)?|closest|matches|matchMedia|includes|startsWith|endsWith|replace|split|says|(?:get|set|remove)(?:Item|Attribute)|(?:add|remove)EventListener|apiFetch|fetch|fetchJson|error|warn|info|debug|log|dispatchEvent|test|useKeptState|import|mayLeaveForm|confirmDroppingForm|confirmLeavingGlobalInstructions|discussionKeptSentence|heldOnlyHeading)$/.test(up.expression.getText(file))) return true;
			if ((ts.isJsxExpression(up) && !ts.isJsxAttribute(up.parent)) || ts.isStatement(up)) return false;
		}
		return false;
	};
	(function look(node) {
		if (ts.isImportDeclaration(node)) {
			if (/(?:^|\/)words(?:-with-parts)?$/.test(node.moduleSpecifier.text) && node.importClause?.namedBindings?.elements?.some(({ name }) => ["t", "tAs", "plural", "withParts"].includes(name.text))) moved = true;
			return;
		}
		// The meaning stands beside the text: "Put back [done]".
		if (moved && calls(node, "tAs")) {
			said.push({ line: at(node) + 1, text: `${textOf(node.arguments[0])} [${textOf(node.arguments[1])}]`, plural: false });
			return;
		}
		if (moved && calls(node, "t", "plural", "withParts")) {
			const text = textOf(node.arguments[node.expression.text === "plural" ? 1 : 0]);
			// withParts() also takes a text that a list of texts has said with t() already.
			if (text === null && node.expression.text === "withParts" && !ts.isStringLiteralLike(node.arguments[0])) { ts.forEachChild(node, look); return; }
			if (text === null) leave(node, `${node.getText(file)} (its text must stand there whole, in quotes)`);
			else said.push({ line: at(node) + 1, text, plural: node.expression.text === "plural" || (node.expression.text === "withParts" && node.arguments.length > 2) });
			node.arguments.forEach((argument) => { if (!ts.isStringLiteralLike(argument)) look(argument); });
			return;
		}
		if (ts.isJsxText(node)) { if (/\p{L}{2}/u.test(node.text) && !NAMES.test(node.text.trim()) && !NAMES_IN_CODE.test(node.text.trim())) leave(node, node.text); }
		else if (ts.isStringLiteralLike(node)) { if (isWords(node.text) && !quiet(node)) leave(node, node.text); }
		else if (ts.isTemplateExpression(node)) {
			const text = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join("…");
			// "3 rooms deleted" is `${n} room${n === 1 ? "" : "s"} deleted`: the ending belongs to its word.
			if ((isWords(text) || isWords(text.replace(/(?<=\p{L})…(?= )/gu, ""))) && !quiet(node)) leave(node, text);
		}
		ts.forEachChild(node, look);
	})(file);
	return { said, bare, moved };
}

/** The places left without t(), as the code's own nodes. */
export const bareIn = (name, code, file) => wordsIn(name, code, file).bare.map(({ node }) => node).filter((node) => !ts.isCallExpression(node));
