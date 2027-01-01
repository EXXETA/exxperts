/**
 * Puts the words of the page's files into t(), so that they can be said in other languages (apps/web-ui/src/words.ts).
 * It may run again at any time: a file that is done is left as it is, and what it can't do alone it names, to be done
 * by hand. In English nothing changes for anybody, since t() gives back the text it is given.
 *
 *   node scripts/move-words.mjs                    what it would do, file by file
 *   node scripts/move-words.mjs --write [part …]   does it, in the files whose path holds one of these parts, or in all
 *   node scripts/move-words.mjs --left <file>      writes the texts that have no translation yet, as a file of words/
 *
 * Files the server uses too are moved like the others: there t() says English, since nobody chose a language for it.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { bareIn, isWords, sources } from "./words-in-code.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "apps", "web-ui", "src");
const argv = process.argv.slice(2);
const write = argv.includes("--write"), leftTo = argv.includes("--left") ? argv[argv.indexOf("--left") + 1] : undefined;
const parts = argv.filter((word) => !word.startsWith("--") && word !== leftTo);

/** Files whose words are not the page's to translate: what is spoken and listened for is in several languages already, and lists of names, keys and file kinds are the same in all. */
/** Their words are said where they are shown, are heard rather than read, or are the same in every language. */
export const LEFT = /^(?:words|words-with-parts|words-load|start|room-name-from-words|door-symbol-words|finder-days|room-name-tongues|yes-question|question-words|skill-kind|written-words|model-names|turn-failure-line)\.tsx?$|^voice\/(?:answer-aloud|filler|goodbye|job-answer|job-lines|job-talk|more-time|read-aloud-lines|spoken-lines|spoken-text|talk-key|speakers|conversation|link|dictation|names)\b|^phone\/pairing|^components\/file-previews\/office\//;

const parse = (name, code) => ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const quoted = (text) => JSON.stringify(text);
/** Text between tags as React shows it: line breaks with the spaces around them are one space, and none at the ends. */
function shownText(raw) {
	const lines = raw.split(/\r?\n/).map((line, at, all) => (at > 0 ? line.replace(/^[ \t]+/, "") : line)).map((line, at, all) => (at < all.length - 1 ? line.replace(/[ \t]+$/, "") : line));
	return lines.filter((line) => line !== "").join(" ").replace(/&nbsp;/g, "\u00a0").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;|&#39;/g, "'");
}

/** A name for a value in a sentence, from the code that gives it: `room.displayName` is {displayName}. */
function namesFor() {
	const taken = new Map();
	return (code) => {
		if (/^[\w.]+$/.test(code) && taken.has(code)) return taken.get(code);
		const words = [...code.matchAll(/[A-Za-z_]\w*/g)].map(([word]) => word).filter((word) => !/^(?:String|Number|Math|t|plural|said|small|listOf|current|true|false|null|undefined|length|toString|toLocaleString|trim|en|US|GB|new|Date)$/.test(word));
		if (words[0]) words[0] = words[0].replace(/^(?:format|say|shown)(\p{Lu})/u, (_, first) => first.toLowerCase());
		let name = (/^[\w.]+$/.test(code) ? words.at(-1) : words[0]) ?? "value";
		if (/^\p{Ll}\w*Ref$/u.test(name)) name = words[1] ?? name.slice(0, -3);
		if (/\.length$/.test(code)) name = words.at(-1) ?? "count";
		const free = name; for (let n = 2; [...taken.values()].includes(name); n += 1) name = `${free}${n}`;
		taken.set(/^[\w.]+$/.test(code) ? code : `${code} ${taken.size}`, name);
		return name;
	};
}
/** A piece that is put before or behind another one. Other languages order a sentence differently, so it has to become a whole one first. */
const isPiece = (text) => /^[\s,;:.)]|[\s(]$/.test(text.split("|")[0]);
const valuesOf = (list) => (list.length === 0 ? "" : `, { ${list.map(([name, code]) => (name === code ? name : `${name}: ${code}`)).join(", ")} }`);

/** `${n} note${n === 1 ? "" : "s"}`: the ending that a count alone decides, with the count and the two endings. */
function ending(node, file) {
	while (ts.isParenthesizedExpression(node)) node = node.expression;
	if (!ts.isConditionalExpression(node) || !ts.isBinaryExpression(node.condition) || !ts.isStringLiteralLike(node.whenTrue) || !ts.isStringLiteralLike(node.whenFalse)) return null;
	const { left, right, operatorToken } = node.condition;
	if (!ts.isNumericLiteral(right) || right.text !== "1") return null;
	const same = operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken;
	if (!same && operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return null;
	const [one, several] = same ? [node.whenTrue.text, node.whenFalse.text] : [node.whenFalse.text, node.whenTrue.text];
	return { count: left.getText(file), one, several };
}

/** Whether the place takes only certain words, as `"on" | "off"` does: they are the code's, and a translation breaks it. */
function onlyCertainWords(node, types) {
	const wanted = types && ts.isExpression(node) && types.getContextualType(node);
	if (!wanted) return false;
	const each = wanted.isUnion() ? wanted.types : [wanted];
	return each.some((one) => one.isStringLiteral()) && !each.some((one) => one.flags & ts.TypeFlags.String);
}
/** Whether a value can stand in a sentence as it is: words or a number, always there, or with `mayMiss` there wherever the sentence is said. */
function fits(node, types, mayMiss = false) {
	if (!types) return true;
	const type = types.getTypeAtLocation(node), each = type.isUnion() ? type.types : [type];
	return each.every((one) => one.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.Any | (mayMiss ? ts.TypeFlags.Undefined | ts.TypeFlags.Null : 0)));
}

/** What a piece stands for without the brackets around it. */
const bared = (node) => { while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))) node = node.expression; return node; };
const isWhole = (text) => /^["“{]*[\p{Lu}\d{]/u.test(text.trim()) && /[.!?…:]["”)]*$/.test(text.trim());
/** `text`, `with ${values}` or any value, as the pieces of a sentence. */
const piecesOf = (node) => {
	const own = bared(node);
	if (ts.isStringLiteralLike(own)) return [own.text];
	if (ts.isTemplateExpression(own)) return [own.head.text, ...own.templateSpans.flatMap((span) => [span.expression, span.literal.text])];
	return [own];
};
const isText = (node) => ts.isStringLiteralLike(bared(node)) || ts.isTemplateExpression(bared(node));

/** `room.name ?? "this room"` and `on ? "Open" : "Closed"` as a condition with what stands there in each case. */
function choice(node, file) {
	const own = bared(node);
	if (ts.isConditionalExpression(own) && [own.whenTrue, own.whenFalse].some((each) => isText(each) || ts.isConditionalExpression(bared(each)))) return { when: own.condition.getText(file), yes: piecesOf(own.whenTrue), no: piecesOf(own.whenFalse) };
	if (ts.isBinaryExpression(own) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(own.operatorToken.kind) && isText(own.right) && !/=>|["'`]/.test(own.left.getText(file))) return { when: own.left.getText(file), yes: [own.left], no: piecesOf(own.right) };
	return null;
}

/** many(files, "file"): the count and the word in both its forms. */
function counted(node, file) {
	const own = bared(node);
	if (!ts.isCallExpression(own) || !/^(?:many|counted|countOf)$/.test(own.expression.getText(file)) || !own.arguments[1] || !own.arguments.slice(1).every(ts.isStringLiteralLike)) return null;
	const [count, one, several = { text: `${one.text}s` }] = own.arguments;
	return { count: count.getText(file), one: one.text, several: several.text };
}

/**
 * Whole sentences from words and the code between them, as an expression; null where a person has to do it. A word that
 * changes with a condition gives a sentence for each case, since the words around it may change with it elsewhere.
 */
function sentence(given, file, types, room = { left: 6 }) {
	const pieces = given.filter((piece) => piece !== "");
	const last = pieces.at(-1), before = pieces.at(-2);
	// "Saved." and, in some cases, one more sentence after it.
	if (pieces.length > 1 && typeof last !== "string" && typeof before === "string" && isWhole(`A${before}`)) {
		const own = bared(last);
		if (ts.isConditionalExpression(own)) {
			const branches = [own.whenTrue, own.whenFalse].map(piecesOf);
			const follows = (list) => (list.length === 1 && list[0] === "") || (typeof list[0] === "string" && /^ ["“]?(?:\p{Lu}|$)/u.test(list[0]));
			if (branches.every(follows)) {
				const first = sentence(pieces.slice(0, -1), file, types, room);
				const more = branches.map((list) => (list[0] === "" && list.length === 1 ? { call: '""', texts: [] } : (([made]) => made && { call: `" " + ${made.call}`, texts: made.texts })([sentence([list[0].slice(1), ...list.slice(1)], file, types, room)])));
				if (first && more.every(Boolean)) return { call: `\`\${${first.call}}\${${own.condition.getText(file)} ? ${more[0].call} : ${more[1].call}}\``, texts: [first, ...more].flatMap((each) => each.texts) };
				return null;
			}
		}
	}
	for (const piece of pieces) {
		const two = typeof piece === "string" || ending(piece, file) ? null : choice(piece, file);
		if (!two) continue;
		if ((room.left -= 1) < 0) return null;
		const inCase = (which) => sentence(pieces.flatMap((each) => { const other = typeof each === "string" ? null : choice(each, file); return other?.when === two.when ? other[which] : [each]; }), file, types, room);
		const yes = inCase("yes"), no = inCase("no");
		return yes && no && { call: `(${two.when} ? ${yes.call} : ${no.call})`, texts: [...yes.texts, ...no.texts] };
	}
	const name = namesFor(), values = [], texts = [];
	let one = "", several = "", count = null, withElements = false;
	const add = (code, wanted = code) => {
		const known = values.find(([, each]) => each === code)?.[0] ?? name(wanted);
		if (!values.some(([each]) => each === known)) values.push([known, code]);
		one += `{${known}}`; several += `{${known}}`;
	};
	for (const piece of pieces) {
		if (typeof piece === "string") { if (/[{}|]/.test(piece)) return null; one += piece; several += piece; continue; }
		const end = ending(piece, file), number = counted(piece, file);
		if (end && (count === null || count === end.count)) { count = end.count; one += end.one; several += end.several; continue; }
		if (number) {
			if (count === null || count === number.count) { count = number.count; one += `{n} ${number.one}`; several += `{n} ${number.several}`; continue; }
			const text = `{n} ${number.one}|{n} ${number.several}`;
			texts.push(text); add(`plural(${number.count}, ${quoted(text)})`, number.several.replace(/\W.*/, ""));
			continue;
		}
		const code = piece.getText(file).replace(/\.toLocaleString\("en(?:-US|-GB)?"\)$/, "");
		if (ts.isJsxElement(piece) || ts.isJsxSelfClosingElement(piece)) { withElements = true; add(code, partName(piece)); continue; }
		// A sentence that holds another text of the app is put together from pieces.
		if (holdsWords(piece)) return null;
		if (fits(piece, types)) add(code);
		else if (fits(piece, types, true)) add(`${code}!`, code);
		else return null;
	}
	const own = count === null ? undefined : values.find(([, code]) => code === count || code.startsWith(`${count}.`))?.[0];
	const [first, more] = [one, several].map((each) => (own ? each.replaceAll(`{${own}}`, "{n}") : each));
	const text = count === null ? first : `${first}|${more}`, rest = values.filter(([each]) => each !== own);
	texts.push(text);
	if (!/\p{L}{2}/u.test(text.replace(/\{\w+\}/g, ""))) return rest.length === 1 && text === `{${rest[0][0]}}` ? { call: rest[0][1], texts: [] } : null;
	if (withElements) return { call: `withParts(${quoted(text)}${valuesOf(rest)}${count === null ? "" : `, ${count}`})`, texts };
	return { call: count === null ? `t(${quoted(text)}${valuesOf(rest)})` : `plural(${count}, ${quoted(text)}${valuesOf(rest)})`, texts };
}

/** Whether the code of a value holds words of the app, or puts several together with "and". */
function holdsWords(node) {
	let found = false;
	(function look(each) {
		if ((ts.isStringLiteralLike(each) || ts.isTemplateExpression(each)) && (isWords(each.getText().slice(1, -1)) || /\b(?:and|or)\b/.test(each.getText()))) found = true;
		ts.forEachChild(each, look);
	})(node);
	return found;
}

const lettersIn = (node) => { let found = false; (function look(each) { if ((ts.isJsxText(each) && /\p{L}/u.test(each.text)) || (ts.isJsxExpression(each) && each.expression && !ts.isJsxAttribute(each.parent) && !/^(?:"\s*"|\/\*)/.test(each.expression.getText()))) found = true; ts.forEachChild(each, look); })(node); return found; };
/** <b>Try again</b> is {tryAgain} in its sentence, and a link without plain words {a}. */
function partName(node) {
	const words = (node.children ?? []).filter(ts.isJsxText).map((child) => child.text).join(" ").match(/[A-Za-z]+/g)?.slice(0, 3) ?? [];
	if (words.length === 0) return (node.openingElement ?? node).tagName.getText().replace(/\W/g, "");
	return words.map((word, at) => (at ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word.toLowerCase())).join("");
}

/** The sentences among the children of an element, each with what belongs to it. Icons and what follows a full stop stand by themselves. */
function sentencesIn(children, file) {
	const isPlain = (child) => ts.isJsxText(child) || (ts.isJsxExpression(child) && child.expression && !/^\s*(?:!|\(|\w)[\s\S]*(?:&&|\?)[\s\S]*</.test(child.expression.getText(file)));
	const textOf = (child) => (child && ts.isJsxText(child) ? shownText(child.text) : null);
	const runs = [[]];
	for (const [at, child] of children.entries()) {
		const before = textOf(children[at - 1]), after = textOf(children[at + 1]);
		const apart = !isPlain(child) && ((!ts.isJsxExpression(child) && !lettersIn(child)) || ts.isJsxExpression(child)
			|| ((before === null || before.trim() === "" || /[.!?…:]["”)]*\s*$/.test(before)) && (after === null || after.trim() === "" || /^\s*["“]?\p{Lu}/u.test(after))));
		if (apart) runs.push([]); else runs.at(-1).push(child);
	}
	return runs.map((run) => {
		while (run.length && textOf(run[0])?.trim() === "") run.shift();
		while (run.length && textOf(run.at(-1))?.trim() === "") run.pop();
		return run;
	}).filter((run) => run.some((child) => /\p{L}{2}/u.test(textOf(child) ?? "")));
}

/** What one file becomes: its changes, its new texts and what is left for a person. */
export function moved(name, code, file = parse(name, code), types = null) {
	const changes = [], byHand = [], inCode = [], texts = [], over = [];
	const lineAt = (from) => file.getLineAndCharacterOfPosition(from).line + 1;
	const line = (node) => lineAt(node.getStart(file));
	const change = (from, to, whole, said) => {
		if (said.some(isPiece)) { byHand.push({ line: lineAt(from), text: said.join(" / ") }); return; }
		changes.push([from, to, whole]); texts.push(...said);
	};
	/** Where the text really begins and ends: the spaces and line breaks around it stay in the code. */
	const begins = (node) => (ts.isJsxText(node) ? node.pos + /^\s*/.exec(node.text)[0].length : node.getStart(file));
	const ends = (node) => (ts.isJsxText(node) ? node.end - /\s*$/.exec(node.text)[0].length : node.end);
	const done = new Set();
	for (const node of bareIn(name, code, file)) {
		if (done.has(node) || over.some(([from, to]) => node.getStart(file) >= from && node.end <= to)) continue;
		const { parent } = node;
		if (ts.isJsxText(node)) {
			for (const run of sentencesIn([...parent.children], file)) {
				if (run.some((child) => done.has(child))) continue;
				run.forEach((child) => done.add(child));
				const pieces = run.map((child) => (ts.isJsxText(child) ? shownText(child.text) : ts.isJsxExpression(child) ? bared(child.expression) : child)).flatMap((piece) => (typeof piece !== "string" && ts.isStringLiteralLike(piece) ? [piece.text] : [piece]));
				if (typeof pieces[0] === "string") pieces[0] = pieces[0].trimStart();
				if (typeof pieces.at(-1) === "string") pieces[pieces.length - 1] = pieces.at(-1).trimEnd();
				const made = sentence(pieces, file, types);
				if (made) change(begins(run[0]), ends(run.at(-1)), `{${made.call.replace(/^\((.*)\)$/s, "$1")}}`, made.texts);
				else byHand.push({ line: line(run.find((child) => ts.isJsxText(child))), text: run.map((child) => (ts.isJsxText(child) ? shownText(child.text) : "…")).join("") });
				for (const child of run) if (!ts.isJsxText(child) && (!made || !ts.isJsxElement(child))) over.push([child.pos, child.end]);
			}
			continue;
		}
		if (onlyCertainWords(node, types)) { inCode.push({ line: line(node), text: node.getText(file) }); continue; }
		over.push([node.getStart(file), node.end]);
		let [, space, words, spaceAfter] = ts.isStringLiteralLike(node) ? /^(\s*)(.*?)(\s*)$/s.exec(node.text) : [null, "", null, ""];
		const isJoined = (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken) || ts.isTemplateSpan(parent) || (ts.isConditionalExpression(parent) && ts.isTemplateSpan(parent.parent));
		// "a" + b + "c", and a text inside `…`: the whole of it is the sentence, unless this is one by itself.
		if ((isJoined || space || spaceAfter) && !(words !== null && isWhole(words))) { byHand.push({ line: line(node), text: node.getText(file) }); continue; }
		const pieces = words !== null ? [words] : piecesOf(node);
		if (words === null && typeof pieces.at(-1) === "string" && /[.:?!] $/.test(pieces.at(-1))) { pieces[pieces.length - 1] = pieces.at(-1).slice(0, -1); spaceAfter = " "; }
		if (words === null && /^ ["“]?\p{Lu}/u.test(pieces[0])) { pieces[0] = pieces[0].slice(1); space = " "; }
		const made = sentence(pieces, file, types);
		if (!made) { byHand.push({ line: line(node), text: node.getText(file) }); continue; }
		const whole = `${space ? `${quoted(space)} + ` : ""}${made.call}${spaceAfter ? ` + ${quoted(spaceAfter)}` : ""}`;
		change(node.getStart(file), node.getEnd(), ts.isJsxAttribute(parent) ? `{${whole}}` : whole, made.texts);
	}
	// One change inside another, a text in the value of a sentence, waits for the next run.
	const outer = changes.filter(([from, to]) => !changes.some(([start, end]) => (start < from && end >= to) || (start <= from && end > to)));
	let after = code;
	for (const [from, to, whole] of [...outer].sort((a, b) => b[0] - a[0])) after = after.slice(0, from) + whole + after.slice(to);
	const uses = (names) => names.filter((each) => outer.some(([, , whole]) => new RegExp(`(?<![\\w.])${each}\\(`).test(whole)));
	const [plain, parts] = [uses(["plural", "t"]), uses(["withParts"])];
	if (plain.length) after = withImport(name, after, plain, "words");
	if (parts.length) after = withImport(name, after, parts, "words-with-parts");
	return { code: after, count: outer.length, texts, byHand, inCode };
}

const wordsFrom = (name, module = "words") => `${"../".repeat(name.split("/").length - 1) || "./"}${module}`;

/** Whether the file has something of its own by that name, which t() would then call. */
function namedHere(file, names) {
	const found = new Set();
	(function look(node) {
		if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isFunctionDeclaration(node) || ts.isBindingElement(node) || ts.isImportSpecifier(node)) && node.name && ts.isIdentifier(node.name) && names.includes(node.name.text)) found.add(node.name.text);
		ts.forEachChild(node, look);
	})(file);
	return found;
}

function withImport(name, code, uses, module) {
	const file = parse(name, code), imports = file.statements.filter(ts.isImportDeclaration);
	const own = imports.find((each) => each.moduleSpecifier.text === wordsFrom(name, module) && each.importClause?.namedBindings?.elements);
	const has = own ? own.importClause.namedBindings.elements.map((each) => each.getText(file)) : [];
	const all = [...new Set([...has, ...uses])].sort();
	const statement = `import { ${all.join(", ")} } from ${quoted(wordsFrom(name, module))};`;
	if (own) return code.slice(0, own.getStart(file)) + statement + code.slice(own.getEnd());
	const last = imports.at(-1);
	if (last) return `${code.slice(0, last.getEnd())}\n${statement}${code.slice(last.getEnd())}`;
	const first = file.statements[0], at = first ? first.getFullStart() + (ts.getLeadingCommentRanges(code, first.getFullStart())?.[0]?.end ?? 0) : 0;
	return `${code.slice(0, at)}${at ? "\n" : ""}${statement}\n${code.slice(at)}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const said = new Set(), hand = [];
	const catalogue = new Set(fs.readdirSync(path.join(src, "words")).flatMap((each) => Object.keys(JSON.parse(fs.readFileSync(path.join(src, "words", each), "utf8")))));
	let files = 0, changed = 0;
	const compared = [];
	const config = path.join(root, "apps", "web-ui", "tsconfig.json");
	const program = ts.createProgram([...sources(src), path.join(src, "vite-env.d.ts")], ts.parseJsonConfigFileContent(ts.readConfigFile(config, ts.sys.readFile).config, ts.sys, path.dirname(config)).options);
	const types = program.getTypeChecker();
	for (const file of sources(src)) {
		const name = path.relative(src, file).split(path.sep).join("/");
		if (LEFT.test(name) || (parts.length > 0 && !parts.some((part) => name.includes(part)))) continue;
		const code = fs.readFileSync(file, "utf8"), clash = namedHere(parse(name, code), ["t", "plural"]);
		const own = code.includes(`from "${wordsFrom(name)}"`) ? new Set() : clash;
		const made = moved(name, code, program.getSourceFile(file), types);
		if (own.size > 0 && made.count > 0) { hand.push(`${name}: has its own ${[...own].join(" and ")}(), rename it first (${made.count} texts wait)`); continue; }
		made.byHand.forEach(({ line, text }) => hand.push(`${name}:${line}: ${text.replace(/\s+/g, " ").slice(0, 160)}`));
		made.texts.forEach((text) => said.add(text));
		for (const [at, line] of code.split("\n").entries()) for (const [, text] of line.matchAll(/(?<!\b(?:key|code|tagName|nodeName) )[=!]== "([^"]*[A-Z ][^"]*)"/g)) compared.push([`${name}:${at + 1}`, text]);
		if (made.count === 0) continue;
		files += 1; changed += made.count;
		if (write) fs.writeFileSync(file, made.code);
	}
	const missing = [...said].filter((text) => !catalogue.has(text)).sort();
	if (leftTo) fs.writeFileSync(leftTo, `${JSON.stringify(Object.fromEntries(missing.map((text) => [text, { de: "", fr: "", es: "", it: "" }])), null, "\t")}\n`);
	// A text that the code also looks for would no longer be found in another language.
	for (const [at, text] of compared) if (said.has(text)) hand.push(`${at}: compares with "${text}", which is translated`);
	console.log(hand.join("\n"));
	console.log(`\n${changed} texts in ${files} files ${write ? "moved" : "would move"}, ${missing.length} of them without a translation. ${hand.length} places need a person.`);
}
