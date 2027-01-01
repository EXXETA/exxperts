/**
 * What the model reads of a page: Playwright's accessibility snapshot, made
 * shorter. Every control keeps its ref, the name a click or a typed text uses
 * for it; boxes that only hold other boxes go, and so do refs on plain text.
 * No code from elsewhere, so the rules can be tried on text alone.
 */

import { type Choice, isPartOfADay } from "./send-judge.js";
import { only } from "./when-written.js";

const CONTROLS = new Set(["link", "button", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "treeitem", "gridcell", "listbox"]);
/** Lines of plain words that may be pressed all the same, where the page says so. */
const PRESSED_TOO = new Set(["generic", "listitem", "paragraph", "cell"]);
const FIELDS = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);
// Boxes that say nothing themselves: without a name or a text of their own, only what is in them is kept.
const PLAIN_BOXES = new Set(["generic", "rowgroup", "group", "none", "presentation", "list", "paragraph"]);
const LINK_SHOWN_CHARS = 120;

/** One line of the snapshot: its depth in spaces, its role, and the rest as written. */
const LINE = /^(\s*)- ('?)([a-zA-Z]+)(.*)$/;

/** The page's snapshot as the model reads it. `alsoPressed`: the words of what can be pressed without being a button. */
export function shortenSnapshot(raw: string, alsoPressed: ReadonlySet<string> = new Set()): string {
	const out: string[] = [];
	// For each open line, the depth it had and the depth it is written at.
	const open: Array<{ was: number; now: number; name?: string }> = [];
	const plainly = (said: string) => said.replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim();
	/** Whether what is pressed around this line has said it already in its own name. */
	const saidAbove = (said: string): boolean => open.some(({ name }) => name !== undefined && name.includes(plainly(said)));
	for (const line of raw.split("\n")) {
		if (line.trim() === "") continue;
		const was = line.length - line.trimStart().length;
		while (open.length > 0 && open[open.length - 1].was >= was) open.pop();
		const depth = open.length > 0 ? open[open.length - 1].now + 1 : 0;
		const url = /^\s*- \/url: (.*)$/.exec(line);
		if (url) {
			const target = url[1].replace(/^"|"$/g, "");
			// A script's address is a button's work, not a place.
			if (!/^(javascript:|#|data:)/i.test(target)) out.push(`${" ".repeat(depth)}- /url: ${target.length > LINK_SHOWN_CHARS ? `${target.slice(0, LINK_SHOWN_CHARS)}…` : target}`);
			continue;
		}
		const parsed = LINE.exec(line);
		if (!parsed) {
			out.push(`${" ".repeat(depth)}${line.trimStart()}`);
			open.push({ was, now: depth });
			continue;
		}
		const [, , quote, role, restRaw] = parsed;
		const called = PRESSED_TOO.has(role) && alsoPressed.size > 0 ? (/^ "((?:[^"\\]|\\.)*)"/.exec(restRaw)?.[1] ?? /\]: "?(.*?)"?$/.exec(restRaw)?.[1])?.replace(/\\(.)/g, "$1") : undefined;
		const pressable = restRaw.includes("[cursor=pointer]") || (called !== undefined && alsoPressed.has(called));
		let rest = restRaw.replace(/ \[cursor=pointer\]/g, "").replace(/ \[active\]/g, "");
		if (!CONTROLS.has(role) && !pressable && role !== "iframe") rest = rest.replace(/ \[ref=\w+\]/g, "");
		// A row's name repeats its cells, which follow.
		if (role === "row") rest = rest.replace(/^ "(?:[^"\\]|\\.)*"/, "").replace(/^(.*)'(:?)$/, "$1$2");
		if (PLAIN_BOXES.has(role) && rest.trim() === ":") {
			open.push({ was, now: depth - 1 });
			continue;
		}
		if (PLAIN_BOXES.has(role) && rest.trim() === "") continue;
		// A picture nobody described, a line between two parts and an empty entry say nothing.
		if (["img", "separator", "listitem"].includes(role) && /^(?: \[[^\]]*\])*$/.test(rest)) continue;
		// The list under a field that offers what fits is there before anything is offered: a small AI pressed the empty one three times.
		if (role === "listbox" && /^(?: \[[^\]]*\])*$/.test(rest)) continue;
		// A box with only a text is that text.
		const text = role === "generic" || role === "paragraph" ? /^: (.+)$/.exec(rest)?.[1] : undefined;
		const words = text ?? (role === "text" ? /^: (.+)$/.exec(rest)?.[1] : undefined);
		if (words !== undefined && saidAbove(words.replace(/^"(.*)"$/, "$1"))) continue;
		// Boxes in a link or a button share its press: with its words again they are the same thing twice.
		const again = role === "generic" ? /^(?: "((?:[^"\\]|\\.)*)")?(?: \[[^\]]*\])*(?:: "?(.*?)"?)?$/.exec(rest) : null;
		if (again && (again[1] ?? again[2]) && saidAbove((again[1] ?? again[2])!)) continue;
		out.push(`${" ".repeat(depth)}- ${text !== undefined ? text : `${role === "row" ? "" : quote}${role}${rest}`}`);
		const name = ["link", "button", "tab", "menuitem", "option", "heading"].includes(role) ? /^ "((?:[^"\\]|\\.)*)"/.exec(rest)?.[1] : undefined;
		open.push({ was, now: depth, ...(name !== undefined ? { name: plainly(name) } : {}) });
	}
	// A control whose every line was said in its name ends with no colon to nothing.
	return withoutLoneEntries(rowsInOneLine(inTables(plainFields(out))).map((line, at) => (/^\s*- '?(?:link|button|tab|menuitem|option|heading) ".*(?:"|\])'?:$/.test(line) && (out[at + 1] ?? "").search(/\S/) <= line.search(/\S/) ? line.slice(0, -1) : line))).join("\n");
}

const UNNAMED = /^(\s*- '?)(textbox|searchbox|combobox|spinbutton|slider)((?: \[[^\]]*\])+.*)$/;
/** What stands in a list before anything is chosen: no name for it. */
const NOT_YET = /(?:\.\.\.|…)$|^(?:select|choose|please|pick|auswählen|bitte|wählen|choisir|sélectionner|elegir|seleccionar|scegli|seleziona)(?!\p{L})/iu;

/**
 * A field says what it holds in its own line, also where it has an example under it: read apart, a filled one seemed empty. One
 * that nobody named goes by the words right before it, and circles that all say "★" by their place.
 */
function plainFields(lines: string[]): string[] {
	const out: string[] = [], depthOf = (line: string) => line.search(/\S/);
	for (let at = 0; at < lines.length; at++) {
		let line = lines[at]!;
		const example = /^\s*- '?(?:textbox|searchbox|combobox|spinbutton) .*:$/.test(line) && /^\s*- \/placeholder: /.test(lines[at + 1] ?? "") ? lines[at + 1]! : null;
		const holds = example === null ? null : /^\s*- text: (.+)$/.exec(lines[at + 2] ?? "");
		if (holds && depthOf(lines[at + 2]!) > depthOf(line)) {
			line = `${line} ${holds[1]}`;
			at += 2;
		}
		const bare = UNNAMED.exec(line), first = bare?.[2] === "combobox" ? /^\s*- option "([^"]{2,12})"/.exec(lines[at + 1] ?? "")?.[1] : undefined;
		// Three lists for one birthday, with "Date of birth" before them all: each goes by its own first line.
		if (bare && first && isPartOfADay(first)) line = `${bare[1]}${bare[2]} ${JSON.stringify(first)}${bare[3]}`;
		else if (bare) {
			for (let before = out.length - 1; before >= Math.max(0, out.length - 3); before--) {
				const words = /^\s*- (?![a-z]+:$)(?:text: |[a-z]+: )?"?([^"[\]]{2,60}?)"?$/.exec(out[before]!)?.[1]?.replace(/[:*]\s*$/, "").trim();
				if (words === undefined) break;
				if (!/\p{L}{2}/u.test(words) || NOT_YET.test(words)) continue;
				// A list drawn by the page says its label and then what is chosen in it.
				const label = bare[2] === "combobox" && !/[:.]/.test(bare[3]!) ? /^\s*- (?:text: )?"?([^"[\]:.!?]{2,30})"?$/.exec(out[before - 1] ?? "")?.[1] : undefined;
				line = label !== undefined && before === out.length - 1 && /\p{L}{2}/u.test(label) ? `${bare[1]}${bare[2]} ${JSON.stringify(label)}${bare[3]}: ${words}` : `${bare[1]}${bare[2]} ${JSON.stringify(words)}${bare[3]}`;
				break;
			}
		}
		out.push(line);
	}
	return out;
}

/**
 * In a table a field or a circle has no name of its own: it goes by what stands before it in its row, and under a head by that too.
 * "Service: Good" is a circle of a survey, "Town" the box beside that word in an old form.
 */
function inTables(lines: string[]): string[] {
	const out = [...lines], depthOf = (line: string) => line.search(/\S/);
	const plain = (words: string | undefined) => (words ?? "").replace(/\\(.)/g, "$1").replace(/[\s:*]+$/, "").trim();
	let heads: string[] = [], table = -1;
	for (let at = 0; at < lines.length; at++) {
		const line = lines[at]!, depth = depthOf(line);
		if (depth <= table) [heads, table] = [[], -1];
		if (/^\s*- '?(?:table|grid)\b/.test(line)) [heads, table] = [[], depth];
		if (table < 0 || !/^\s*- '?row\b.*:$/.test(line)) continue;
		const cells: Array<{ words: string; from: number; to: number; head: boolean }> = [];
		for (let next = at + 1; next < lines.length && depthOf(lines[next]!) > depth; next++) {
			const cell = depthOf(lines[next]!) === depth + 1 ? /^\s*- '?(cell|gridcell|columnheader|rowheader)(?: "((?:[^"\\]|\\.)*)")?/.exec(lines[next]!) : null;
			if (cell) cells.push({ words: plain(cell[2]), from: next, to: next, head: cell[1] === "columnheader" });
			else if (cells.length > 0) cells.at(-1)!.to = next;
		}
		if (cells.length > 1 && cells.every(({ head }) => head)) {
			heads = cells.map(({ words }) => words);
			continue;
		}
		for (const [place, cell] of cells.entries()) for (let inner = cell.from + 1; inner <= cell.to; inner++) {
			const bare = /^(\s*- '?)(textbox|searchbox|combobox|spinbutton|radio|checkbox)((?: \[[^\]]*\])+.*)$/.exec(out[inner]!);
			if (!bare) continue;
			const row = cells.slice(0, place).filter(({ words, from, to }) => /\p{L}/u.test(words) && from === to), first = row[0]?.words ?? "", before = row.at(-1)?.words ?? "", head = heads.length === cells.length ? heads[place]! : "";
			const name = head && first ? `${first}: ${head}` : head || before;
			if (name && name.length <= 100) out[inner] = `${bare[1]}${bare[2]} ${JSON.stringify(name)}${bare[3]}`;
		}
	}
	return out;
}

/** A row that holds only words is one line, as a person reads it: a timetable took three lines for each train, and its end was four parts away. */
function rowsInOneLine(lines: string[]): string[] {
	const out: string[] = [], depthOf = (line: string) => line.search(/\S/);
	for (let at = 0; at < lines.length; at++) {
		const line = lines[at]!, depth = depthOf(line), cells: string[] = [];
		let next = at + 1;
		if (/^\s*- row:$/.test(line)) for (; next < lines.length && depthOf(lines[next]!) > depth; next++) {
			const cell = /^\s*- '?(?:cell|gridcell|columnheader|rowheader)(?: "((?:[^"\\]|\\.)*)")?'?$/.exec(lines[next]!);
			if (!cell) break;
			cells.push((cell[1] ?? "").replace(/\\(.)/g, "$1").trim());
		}
		if (cells.length < 2 || (next < lines.length && depthOf(lines[next]!) > depth)) {
			out.push(line);
			continue;
		}
		if (cells.some(Boolean)) out.push(`${" ".repeat(depth)}- row: ${cells.join(" | ")}`);
		at = next - 1;
	}
	return out;
}

/** What stands right before a control on the page, back to the last one of the same name: which "Cancel" of three it is. */
function besideOf(lines: readonly string[], control: NamedControl): string {
	const at = lines.findIndex((line) => line.includes(`[ref=${control.ref}]`)), said: string[] = [];
	for (let before = at - 1; before >= 0 && said.length < 3; before--) {
		const line = lines[before]!;
		if (/\[ref=/.test(line) && line.includes(` ${JSON.stringify(control.name)} `) && !/- '?link /.test(line)) break;
		const words = /^\s*- '?(?:(?:link|cell|heading|rowheader|gridcell) "((?:[^"\\]|\\.)*)".*|(?![a-z]+:$|\/)(?:[a-z]+(?: \[[^\]]*\])*: )?"?([^"[\]]+?)"?)$/.exec(line);
		const own = (words?.[1] ?? words?.[2] ?? "").replace(/\\(.)/g, "$1").trim();
		if (/[\p{L}\d]/u.test(own)) said.unshift(own.slice(0, 60));
	}
	return said.join(", ");
}

/** Circles that all say the same without a letter, as five stars do, go by their place among them. */
export function placedCircles(text: string): string {
	const lines = text.split("\n"), circle = /^(\s*- '?radio ")((?:[^"\\]|\\.)*)(".*)$/;
	for (let at = 0; at < lines.length; at++) {
		const first = circle.exec(lines[at]!);
		if (!first || /[\p{L}\d]/u.test(first[2]!)) continue;
		const all: number[] = [];
		for (let next = at; next < lines.length; next++) {
			const each = circle.exec(lines[next]!);
			if (each && each[2] === first[2] && each[1] === first[1]) all.push(next);
			else if (!/^\s*- (?:text: )?"?[^\p{L}\d]*"?$/u.test(lines[next]!)) break;
		}
		if (all.length < 3) continue;
		for (const [place, line] of all.entries()) lines[line] = lines[line]!.replace(circle, `$1${place + 1} of ${all.length} $2$3`);
		at = all.at(-1)!;
	}
	return lines.join("\n");
}

/**
 * A row of buttons of which one can be pressed in reads as the choice it is: a colour nobody had picked looked like nothing
 * at all, and the order was called filled in.
 */
export function asChoices(text: string, rows: ReadonlyArray<{ label: string; names: readonly string[] }>): string {
	const lines = text.split("\n"), button = /^(\s*- '?)button "((?:[^"\\]|\\.)*)"((?: \[[^\]]*\])*)/;
	for (const { label, names } of rows) {
		const at = names.map((name) => only(lines.flatMap((line, index) => (button.exec(line)?.[2]?.replace(/\\(.)/g, "$1") === name ? [index] : []))));
		if (at.some((each) => each === null)) continue;
		const all = at as number[], [first, last] = [Math.min(...all), Math.max(...all)], depth = lines[first]!.search(/\S/);
		// Only the row itself, with nothing else to press or to read between.
		if (all.some((each) => lines[each]!.search(/\S/) !== depth) || lines.slice(first, last + 1).some((line, index) => !all.includes(first + index) && line.search(/\S/) <= depth && !/^\s*- listitem/.test(line))) continue;
		for (const each of all) lines[each] = ` ${lines[each]!.replace(button, (_, start: string, name: string, marks: string) => `${start}radio "${name}"${marks.replace(" [pressed]", " [checked]")}`).replace(/^(\s*- '?radio "(?:[^"\\]|\\.)*"(?: \[[^\]]*\])*)'?:.*$/, "$1")}`;
		lines[first] = `${" ".repeat(depth)}- radiogroup ${JSON.stringify(label)}:\n${lines[first]}`;
	}
	return lines.join("\n");
}

/** An entry of a list that holds one thing is that thing. */
function withoutLoneEntries(lines: string[]): string[] {
	const out: string[] = [];
	const depthOf = (line: string) => line.search(/\S/);
	// The entries left out around the line being read, by the depth they had: what is in them moves up by as many.
	const left: number[] = [];
	for (const [at, line] of lines.entries()) {
		const depth = depthOf(line);
		while (left.length > 0 && depth <= left.at(-1)!) left.pop();
		if (/^\s*- listitem:$/.test(line)) {
			let within = 0;
			for (let next = at + 1; next < lines.length && depthOf(lines[next]!) > depth && within < 2; next++) if (depthOf(lines[next]!) === depth + 1) within++;
			if (within < 2) {
				left.push(depth);
				continue;
			}
		}
		out.push(line.slice(left.length));
	}
	return out;
}

/**
 * Gives the choices a page hides behind its own tiles a ref to be pressed by: the snapshot names them and has none, as nothing of
 * them is in sight. Those of one role and name are told apart by their order.
 */
export function withTileRefs(snapshot: string, tiles: ReadonlyArray<{ role: string; name: string; ref: string }>): string {
	if (tiles.length === 0) return snapshot;
	const left = [...tiles];
	return snapshot.split("\n").map((line) => {
		const found = /^(\s*- '?(radio|checkbox|switch) "((?:[^"\\]|\\.)*)")(?!.*\[(?:ref=|disabled\]))(.*)$/.exec(line);
		if (!found) return line;
		const at = left.findIndex(({ role, name }) => role === found[2] && name === found[3]!.replace(/\\(.)/g, "$1"));
		return at < 0 ? line : `${found[1]} [ref=${left.splice(at, 1)[0]!.ref}]${found[4]}`;
	}).join("\n");
}

const MENUS_LONG = 1_500;
/**
 * The page's own content before its menus, where long ones stand above it: a large site has ten thousand letters of them, and a
 * first look ended before the page had begun. What stood above comes after it, so nothing is left out.
 */
export function mainFirst(text: string): string {
	const lines = text.split("\n");
	const at = lines.findIndex((line) => /^\s*- main(?: "|:| \[)/.test(line));
	if (at < 0) return text;
	const before = lines.slice(0, at);
	if (before.join("\n").length < MENUS_LONG) return text;
	const depth = lines[at]!.search(/\S/);
	const rest = lines.slice(at + 1).findIndex((line) => line.search(/\S/) <= depth);
	const end = rest < 0 ? lines.length : at + 1 + rest;
	return [...lines.slice(at, end), ...before, ...lines.slice(end)].join("\n");
}

/** Whether a page says that what it is for is still on its way. */
export const saysLoading = (text: string): boolean => text.length < 6_000 && /^\s*- (?:(?:text|status|alert|progressbar)(?: \[[^\]]*\])*: )?"?(?:loading|please wait|searching|one moment|wird geladen|lädt|bitte warten|chargement|cargando|caricamento|laden)(?: [\p{L} ]{0,30})?\s*(?:…|\.{2,3})"?$|^\s*- (?:progressbar|status)(?: "(?:loading|lädt|chargement|cargando)[^"]*")(?: \[[^\]]*\])*$|^\s*- progressbar$|^\s*- (?:text: )?"?(?:redirecting|you (?:will be|are being) (?:redirected|taken)|sie werden weitergeleitet|vous allez être redirigé)(?!\p{L})[^"]{0,60}"?$/imu.test(text);

/** Takes the values of the fields that hold secrets out of the text, so a password someone typed never reaches the model. */
export function withoutSecretValues(snapshot: string, secrets: readonly string[]): string {
	const said = "(filled in, hidden from you)";
	const hidden = [...new Set(secrets.map((value) => value.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
	if (hidden.length === 0) return snapshot;
	// Long enough to be nothing else, it goes wherever the page repeats it. A short one, as a card's three digits, only where a field or the line under it holds just that.
	const long = hidden.filter((value) => value.length >= 4).flatMap((value) => [value, JSON.stringify(value).slice(1, -1)]);
	return snapshot.split("\n").map((line) => {
		const own = /^(\s*- '?(?:(?:textbox|searchbox|spinbutton|combobox)\b.*?\[ref=\w+\](?: \[[^\]]*\])*'?|text): )(.*)$/.exec(line);
		if (own) {
			let value = own[2].trim();
			if (value.startsWith('"')) {
				try { value = JSON.parse(value); } catch {}
			}
			if (hidden.includes(value.trim())) return `${own[1]}${said}`;
		}
		return long.reduce((text, value) => text.replaceAll(value, said), line);
	}).join("\n");
}

export const PART_CHARS = 14_000;

/** One part of a long page, cut between lines, with how many parts there are. */
export function partOf(text: string, wanted: number): { text: string; part: number; parts: number } {
	const parts: string[] = [];
	let from = 0;
	while (from < text.length) {
		let to = Math.min(text.length, from + PART_CHARS);
		const line = to < text.length ? text.lastIndexOf("\n", to) : -1;
		if (line > from) to = line;
		parts.push(text.slice(from, to));
		from = to === line ? to + 1 : to;
	}
	const part = Math.min(Math.max(1, Math.trunc(wanted) || 1), Math.max(1, parts.length));
	return { text: parts[part - 1] ?? "", part, parts: Math.max(1, parts.length) };
}

const FIND_AROUND = 2;

/** The lines that hold these words, with what stands around each and the headings above it; null when none do. */
export function linesAbout(text: string, words: string): string | null {
	const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
	if (wanted.length === 0) return null;
	const lines = text.split("\n");
	const lower = lines.map((line) => line.toLowerCase());
	const all = lower.flatMap((line, at) => (wanted.every((word) => line.includes(word)) ? [at] : []));
	const hits = all.length > 0 ? all : lower.flatMap((line, at) => (wanted.some((word) => word.length > 2 && line.includes(word)) ? [at] : []));
	if (hits.length === 0) return null;
	const kept = new Set<number>();
	// The heading over a hit, looked for down the page once: from each hit up again, a list of 40,000 lines took half a minute.
	let heading = -1, read = 0;
	for (const hit of hits) {
		for (let at = Math.max(0, hit - FIND_AROUND); at <= Math.min(lines.length - 1, hit + FIND_AROUND); at++) kept.add(at);
		for (; read <= hit; read++) if (/^\s*- '?heading\b/.test(lines[read])) heading = read;
		if (heading >= 0) kept.add(heading);
	}
	const out: string[] = [];
	let last = -1;
	for (const at of [...kept].sort((a, b) => a - b)) {
		if (last >= 0 && at > last + 1) out.push("…");
		out.push(lines[at]);
		last = at;
	}
	return out.join("\n");
}

/** What the page's fields hold and what its lists offer, read off its text: for a page whose fields stand in no form that a browser knows of. */
export function formOnPage(text: string): { form: Array<[string, string]>; lists: Choice[] } {
	const form: Array<[string, string]> = [], lists: Choice[] = [...countersIn(text)];
	const lines = text.split("\n"), plain = (said: string) => said.replace(/\\(.)/g, "$1");
	for (const [at, line] of lines.entries()) {
		const tick = /^\s*- '?checkbox "((?:[^"\\]|\\.)*)"((?: \[[^\]]*\])*)/.exec(line);
		if (tick && !tick[2]!.includes("[disabled]")) lists.push({ name: plain(tick[1]!), chosen: tick[2]!.includes("[checked]") ? "ticked" : "not ticked", options: [], tick: true });
		const found = /^(\s*)- '?(textbox|searchbox|combobox|spinbutton|radiogroup|group) "((?:[^"\\]|\\.)*)"((?: \[[^\]]*\])*)'?(?:: "?(.*?)"?)?$/.exec(line.replace(/:$/, ""));
		if (!found || found[4]!.includes("[disabled]")) continue;
		const name = plain(found[3]!), options: string[] = [], off: string[] = [];
		let chosen = "";
		for (let next = at + 1; next < lines.length && lines[next]!.search(/\S/) > found[1]!.length; next++) {
			const option = /^\s*- '?(?:option|radio) "((?:[^"\\]|\\.)*)"(.*)$/.exec(lines[next]!);
			if (!option || (found[2] === "group" && !/- '?radio /.test(lines[next]!))) continue;
			options.push(plain(option[1]!));
			if (/\[(?:selected|checked)\]/.test(option[2]!)) chosen = options.at(-1)!;
			if (option[2]!.includes("[disabled]")) off.push(options.at(-1)!);
		}
		if (options.length > 0) lists.push({ name, chosen, options, ...(off.length > 0 ? { off } : {}), ...(found[2]!.endsWith("group") ? { circles: true as const } : {}) });
		if (!found[2]!.endsWith("group")) form.push([name, options.length > 0 ? chosen : plain(found[5] ?? "")]);
	}
	return { form, lists };
}

const SETS_BACK = /(?<!\p{L})(?:cancel|reset|clear|back|close|remove|delete|previous|less|more|help|abbrechen|zurück|löschen|schliessen|schließen|annuler|retour|effacer|cancelar|volver|borrar|annulla|indietro|cancella)(?!\p{L})/iu;
/** The name of the one button that stands after a page's last field, which is the one that sends it; empty where several could be. */
export function lastButton(text: string): string {
	const all = controlsIn(text), last = all.reduce((at, { role }, index) => (FIELDS.has(role) || ["checkbox", "radio", "spinbutton", "combobox"].includes(role) ? index : at), -1);
	const after = all.slice(last + 1).filter(({ role, name }) => role === "button" && /\p{L}/u.test(name) && name.length <= 60 && !SETS_BACK.test(name));
	return last >= 0 && after.length === 1 && all.filter(({ role, name }) => role === "button" && name === after[0]!.name).length === 1 ? after[0]!.name : "";
}

/** The buttons that stand in one row with this one, without the page's last, which sends: "Blue, for paper", "Green, for the garden". Only itself where it stands alone. */
export function buttonsBeside(text: string, name: string): string[] {
	const all = controlsIn(text), at = all.findIndex((each) => each.role === "button" && each.name === name), last = lastButton(text);
	if (at < 0) return [];
	let from = at, to = at;
	while (all[from - 1]?.role === "button") from--;
	while (all[to + 1]?.role === "button") to++;
	return all.slice(from, to + 1).map((each) => each.name).filter((each) => each !== "" && each !== last);
}

/** A button that makes a number smaller, and one that makes it larger. */
const LESS = /^[-−–‒]$|(?<!\p{L})(?:less|fewer|minus|decrease|decrement|subtract|remove|weniger|verringern|moins|diminuer|menos|meno|diminuisci)(?!\p{L})/iu;
const MORE = /^\+$|(?<!\p{L})(?:more|plus|increase|increment|add|mehr|erhöhen|hinzufügen|augmenter|ajouter|más|mais|più|aumenta)(?!\p{L})/iu;

/** The numbers of a page that only two buttons beside them change: "Adults − 0 +". Each goes by the words that stand before it. */
function countersIn(text: string): Choice[] {
	const lines = text.split("\n"), said = (line: string | undefined, roles: string): string | null => {
		const found = new RegExp(`^\\s*- '?(?:${roles})(?: "((?:[^"\\\\]|\\\\.)*)")?[^:]*(?:: "?(.*?)"?)?$`).exec(line ?? "");
		return found ? (found[2] || found[1] || "").replace(/\\(.)/g, "$1").trim() : null;
	};
	const button = (line: string | undefined) => {
		const found = /^\s*- '?button(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)'?(?:: "?(.*?)"?)?$/.exec(line ?? ""), ref = /\[ref=(\w+)\]/.exec(found?.[2] ?? "")?.[1];
		return found ? { says: [found[1] ?? "", found[3] ?? ""], ref: ref ?? "" } : null;
	};
	return lines.flatMap((line, at): Choice[] => {
		const number = said(line, "text|generic|status|strong|paragraph|emphasis");
		const less = button(lines[at - 1]), more = button(lines[at + 1]);
		if (number === null || !/^\d{1,2}$/.test(number) || !less?.says.some((each) => LESS.test(each)) || !more?.says.some((each) => MORE.test(each)) || !more.ref) return [];
		for (let before = at - 2; before >= Math.max(0, at - 8) && !button(lines[before]); before--) {
			const name = said(lines[before], "text|generic|heading|strong|paragraph|term");
			// "Ages 13 or above" is said of the one it stands under.
			if (name && /\p{L}{3}/u.test(name) && !/\d/.test(name)) return [{ name: name.slice(0, 60), chosen: String(Number(number)), options: [], counter: { less: less.ref, more: more.ref } }];
		}
		return [];
	});
}

/** What stands to be chosen in this list: the names of its options that can be pressed. */
export function optionsIn(text: string, ref: string): string[] {
	const lines = text.split("\n"), at = lines.findIndex((line) => line.includes(`[ref=${ref}]`));
	if (at < 0) return [];
	const depth = lines[at]!.search(/\S/), rest = lines.slice(at + 1), end = rest.findIndex((line) => line.search(/\S/) <= depth);
	return (end < 0 ? rest : rest.slice(0, end)).flatMap((line) => /^\s*- '?option "((?:[^"\\]|\\.)*)".*\[ref=/.exec(line)?.[1]?.replace(/\\(.)/g, "$1") ?? []);
}

/** What a field offers for these words and what is still to be pressed: an option called just so, that isn't chosen. */
export function offeredFor(text: string, words: string): string | null {
	const wanted = words.trim().toLowerCase();
	const options = [...text.matchAll(/^\s*- '?option "((?:[^"\\]|\\.)*)"((?: \[[^\]]*\])*)/gm)].map(([, name, marks]) => ({ name: name!.replace(/\\(.)/g, "$1").trim(), marks: marks! }));
	const found = options.filter(({ name, marks }) => wanted !== "" && name.toLowerCase() === wanted && marks.includes("[ref=") && !/\[(?:selected|disabled)\]/.test(marks));
	return found.length === 1 ? found[0]!.name : null;
}

/** A control as the page's text names it. */
interface NamedControl { ref: string; role: string; name: string }

function controlsIn(text: string): NamedControl[] {
	return text.split("\n").flatMap((line) => {
		const found = /^\s*- '?([a-zA-Z]+)(?: "((?:[^"\\]|\\.)*)")?.*?\[ref=(\w+)\](?:.*?\]?: "?(.*?)"?$)?/.exec(line);
		// What is no control of its own is called by its words, where a field's would be what it holds.
		return found ? [{ role: found[1].toLowerCase(), name: (found[2] ?? (PRESSED_TOO.has(found[1]) ? found[4] : undefined) ?? "").replace(/\\(.)/g, "$1"), ref: found[3] }] : [];
	});
}

/**
 * The one control these words name, such as "button Add to basket" or only its
 * name: what a list of steps goes by, as a ref from before a step may be gone
 * after it. Names that fit whole win over ones that only hold the words; where
 * several fit alike nothing is guessed, and the result lists them.
 */
export function controlNamed(text: string, words: string, toFill = false): { ref: string } | { several: string[] } | null {
	const wanted = words.replace(/["“”]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
	if (!wanted) return null;
	const all = controlsIn(text);
	// Beside "Search" to write in stands "Search" to press: nobody types in a button.
	const controls = toFill && all.some((control) => FIELDS.has(control.role)) ? all.filter((control) => FIELDS.has(control.role) || control.role === "slider" || control.role === "generic") : all;
	const roleSaid = CONTROLS.has(wanted.split(" ")[0]) && wanted.includes(" ") ? wanted.split(" ")[0] : null;
	const nameSaid = roleSaid ? wanted.slice(roleSaid.length + 1) : null;
	// "searchbox City" for a textbox City: to one who reads the page they are the same.
	const family = (role: string) => (FIELDS.has(role) ? "field" : ["link", "button", "tab", "menuitem"].includes(role) ? "press" : role);
	const named = (control: NamedControl) => control.name.replace(/["“”]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
	const place = /^(?:radio )?([1-9]|10) (?:stars?|sterne?|étoiles?|estrellas?|stell[ae]|points?|punkte?)$/.exec(wanted)?.[1];
	const ways: Array<(control: NamedControl) => boolean> = [
		...(roleSaid ? [(control: NamedControl) => control.role === roleSaid && named(control) === nameSaid] : []),
		...(roleSaid ? [(control: NamedControl) => family(control.role) === family(roleSaid) && named(control) === nameSaid] : []),
		(control) => named(control) === wanted,
		...(roleSaid ? [(control: NamedControl) => control.role === roleSaid && named(control).includes(nameSaid!)] : []),
		...(roleSaid ? [(control: NamedControl) => family(control.role) === family(roleSaid) && named(control).includes(nameSaid!)] : []),
		(control) => named(control).includes(wanted),
		...(place ? [(control: NamedControl) => control.role === "radio" && named(control).startsWith(`${place} of `)] : []),
	];
	for (const fits of ways) {
		const found = controls.filter(fits);
		if (found.length === 1) return { ref: found[0].ref };
		// A choice and the words beside it that press it too are one and the same.
		const choices = found.filter((control) => ["radio", "checkbox", "switch"].includes(control.role));
		if (choices.length === 1 && found.every((control) => control === choices[0] || (PRESSED_TOO.has(control.role) && named(control) === named(choices[0]!)))) return { ref: choices[0]!.ref };
		if (found.length > 1) {
			const lines = text.split("\n");
			return { several: found.slice(0, 8).map((control) => {
				const beside = found.every((each) => each.name === control.name) && !FIELDS.has(control.role) ? besideOf(lines, control) : "";
				return `${control.role} "${control.name}" [ref=${control.ref}]${beside ? ` beside “${beside}”` : ""}`;
			}) };
		}
	}
	// "Cancel Haircut" for the "Cancel" that stands beside "Haircut, 14 January": every word has to be there, and only one may fit.
	const lines = text.split("\n"), each = wanted.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1);
	const fits = toFill || each.length < 2 ? [] : controls.filter((control) => ["button", "link", "checkbox", "switch", "radio"].includes(control.role) && named(control).length > 1 && named(control).split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((word) => each.includes(word))).filter((control) => {
		const there = new Set(`${named(control)} ${besideOf(lines, control).toLowerCase()}`.split(/[^\p{L}\p{N}]+/u));
		return each.every((word) => there.has(word) || word === control.role);
	});
	return fits.length === 1 ? { ref: fits[0]!.ref } : null;
}
