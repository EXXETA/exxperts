import { Mark, type MarkType, type Node } from "prosemirror-model";
import { inOrder } from "../../../../web-server/src/line-changes";
import { isTableCell, marks, nodes } from "./markdown-schema";
import { apart, type Place, readMarkdown, type ReadMarkdown } from "./markdown-read";

/**
 * An edited document as Markdown again. A part nobody touched is given back letter for letter, so a changed word is one
 * changed line and nothing else in the file moves. In a part that was touched only the letters that changed are put in, in
 * the middle of what the file has there, so the other items of a list and the other cells of a table stay as they are.
 * What comes out is read once more, and only taken when it reads as what the person sees; else the signs in it are marked
 * as plain text, more of them each time, and at last the part is written anew.
 */

type Run = { text: string; marks: readonly Mark[]; kind: "text" | "soft" | "hard" | "written" };

/** How carefully signs in the text are kept from being read as Markdown. */
type Care = 0 | 1 | 2 | 3;
/**
 * `edge`: a letter that touches a sign from outside is written by its number, for a word that is bold only in part.
 * `apart`: bold that begins inside a link ends with it and begins again after the space, not before.
 * `closed`: an address standing alone goes into < >, for a sign right behind it that would be read as a part of it.
 */
interface Way { care: Care; em?: string; strong?: string; edge?: true; apart?: true; closed?: true }
const WAYS: Way[] = [{ care: 0 }, { care: 1 }, { care: 1, em: "_" }, { care: 1, em: "*", strong: "**" }, { care: 1, apart: true }, { care: 1, em: "*", strong: "**", edge: true, apart: true }, { care: 1, closed: true }, { care: 2, em: "*", strong: "**", edge: true, apart: true }, { care: 3, em: "*", strong: "**", edge: true, apart: true }, { care: 3, em: "_", strong: "**", edge: true, apart: true }];

/** Bold, italic and crossed out begin and end at a letter: `** word**` would show its stars. */
function trimmed(runs: Run[], type: MarkType, apart: boolean): Run[] {
	const out: Run[] = [];
	const linkOf = (run: Run) => marks.link.isInSet(run.marks);
	const without = (run: Run, text: string): Run => ({ ...run, text, marks: type.removeFromSet(run.marks) });
	runs.forEach((run, at) => {
		const has = (other: Run | undefined) => !!other && !!type.isInSet(other.marks) && (!apart || linkOf(other) === linkOf(run));
		if (!has(run)) { out.push(run); return; }
		if (run.kind === "soft" || run.kind === "hard") { out.push(has(runs[at - 1]) && has(runs[at + 1]) ? run : without(run, run.text)); return; }
		if (run.kind !== "text") { out.push(run); return; }
		const lead = has(runs[at - 1]) ? "" : /^[ \t]*/.exec(run.text)![0], rest = run.text.slice(lead.length);
		const trail = has(runs[at + 1]) ? "" : /[ \t]*$/.exec(rest)![0], middle = rest.slice(0, rest.length - trail.length);
		if (lead) out.push(without(run, lead));
		if (middle) out.push({ ...run, text: middle });
		if (trail) out.push(without(run, trail));
	});
	return out;
}

/** `inside`: only a stretch of a block, which may begin or end with a line end. */
const runsOf = (block: Node, apart = false, inside = false): Run[] => {
	let runs: Run[] = [];
	block.forEach((node) => {
		const kind = node.isText ? "text" : node.type === nodes.soft_break ? "soft" : node.type === nodes.hard_break ? "hard" : "written";
		runs.push({ kind, text: kind === "text" ? node.text! : kind === "soft" ? "\n" : kind === "hard" ? `${node.attrs.written}\n` : node.attrs.source, marks: node.marks });
	});
	// Two parts side by side that look the same are one, whichever sign each was written with.
	runs.forEach((run, at) => { run.marks = run.marks.map((mark) => (mark.attrs.sign ? runs[at - 1]?.marks.find((other) => other.type === mark.type) ?? mark : mark)); });
	// No break where a line begins or ends: Markdown has none there.
	while (!inside && runs.length && /^(soft|hard)$/.test(runs.at(-1)!.kind)) runs.pop();
	while (!inside && runs.length && /^(soft|hard)$/.test(runs[0]!.kind)) runs.shift();
	for (const type of [marks.strike, marks.strong, marks.em]) runs = trimmed(runs, type, apart);
	return runs.reduce<Run[]>((all, run) => {
		const last = all.at(-1);
		if (last?.kind === "text" && run.kind === "text" && Mark.sameSet(last.marks, run.marks)) last.text += run.text;
		else all.push({ ...run });
		return all;
	}, []);
};

/** An address standing alone is its own link, so its words are what counts, also after a letter of it was changed; not once a part of it is bold. */
function bareTo(runs: readonly Run[], at: number, mark: Mark): number | null {
	if (mark.attrs.written !== "bare") return null;
	let [from, to] = [at, at + 1];
	while (from > 0 && mark.isInSet(runs[from - 1]!.marks)) from -= 1;
	while (to < runs.length && mark.isInSet(runs[to]!.marks)) to += 1;
	return to - from === 1 && !/\s/.test(runs[at]!.text) ? to : null;
}

/** Whether the words of an address standing alone were typed into: what they say may be no address now. */
const changedBare = (run: Run): boolean => run.marks.some((mark) => mark.type === marks.link && mark.attrs.written === "bare" && !(mark.attrs.href as string).endsWith(run.text));

const LINE_STARTS = /^(#{1,6}(?=\s|$)|>|[-+*](?=\s|$)|={1,}(?=\s*$)|-{2,}(?=\s*$)|~{3}|\|)/;

function careful(text: string, care: Care, lineStart: boolean): string {
	if (care === 0) return text;
	if (care >= 2) {
		if (care === 2) return text.replace(/[\\`*_{}[\]<>#+\-.!|~$&:]/g, "\\$&");
		return text.replace(/[!-/:-@[-`{-~]/g, (sign) => `&#${sign.charCodeAt(0)};`);
	}
	let out = text.replace(/\\(?=[!-/:-@[-`{-~])|[`[\]]|<(?=[a-z/!?])|&(?=#?\w+;)|~~|\$/gi, "\\$&")
		.replace(/[*_]+/g, (signs, at: number, whole: string) => {
			const [before, after] = [whole[at - 1] ?? " ", whole[at + signs.length] ?? " "];
			const plain = /\s/.test(before) && /\s/.test(after) || (signs[0] === "_" && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after));
			return plain ? signs : signs.replace(/./g, "\\$&");
		});
	if (lineStart) out = out.replace(LINE_STARTS, "\\$&").replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
	return out;
}

const longestRun = (text: string, sign: string): number => { let most = 0; for (const [run] of text.matchAll(new RegExp(`\\${sign}+`, "g"))) most = Math.max(most, run.length); return most; };

function codeSpan(text: string): string {
	const fence = "`".repeat(longestRun(text, "`") === 1 ? 2 : text.includes("`") ? longestRun(text, "`") + 1 : 1);
	const pad = /^`|`$|^ .*[^ ].* $/.test(text) ? " " : "";
	return `${fence}${pad}${text}${pad}${fence}`;
}

/** `plain`: the words are only letters. With a sign among them they are no longer the label they point with. */
function linkEnd(mark: Mark, words: string, plain: boolean, labels: ReadonlySet<string>): string {
	const { href, title, written } = mark.attrs as { href: string; title: string | null; written: string | null };
	if (written?.startsWith("[") && labels.has(written.slice(1, -1).toLowerCase())) return plain && written.slice(1, -1).toLowerCase() === words.toLowerCase() ? "]" : `]${written}`;
	const address = href === "" || /[\s()<>]/.test(href) ? `<${href.replace(/[<>\n]/g, (sign) => encodeURIComponent(sign))}>` : href;
	return `](${address}${title ? ` "${title.replace(/["\\]/g, "\\$&")}"` : ""})`;
}

/** The words of one block with their signs. `inside`: a stretch from the middle of it, and whether that begins a line. */
function inline(block: Node, way: Way, labels: ReadonlySet<string>, inside?: { lineStart: boolean }): string {
	const runs = runsOf(block, way.apart, !!inside);
	const reach = (from: number, mark: Mark): number => { let to = from; while (to < runs.length && mark.isInSet(runs[to]!.marks)) to += 1; return to; };
	const wordsOf = (from: number, to: number): string => runs.slice(from, to).map((run) => run.text).join("");
	const sign = (mark: Mark): string => (mark.type === marks.em ? way.em ?? mark.attrs.sign : mark.type === marks.strong ? way.strong ?? mark.attrs.sign : "~~");
	let out = "", lineStart = inside?.lineStart ?? true;
	const open: { mark: Mark; close: string }[] = [];
	runs.forEach((run, at) => {
		const wanted = run.marks.filter((mark) => mark.type !== marks.code);
		// Closed from the inside out; one still wanted that stood inside a closed one is opened again below.
		const keep = open.findIndex(({ mark }) => !mark.isInSet(wanted));
		if (keep >= 0) {
			// Where bold and crossed out overlap, one of them is closed and opened again between two words: a space or a line end there stands outside of both signs.
			const space = /(?:\\?\n|[ \t])*$/.exec(out)![0];
			out = out.slice(0, out.length - space.length);
			for (const { close } of open.splice(keep).reverse()) out += close;
			out += space;
		}
		// The one that lasts longest goes outside, a link before what is said within it.
		const come = wanted.filter((mark) => !open.some((each) => each.mark.eq(mark))).sort((a, b) => reach(at, b) - reach(at, a) || (a.type === marks.link ? -1 : b.type === marks.link ? 1 : 0));
		const outside = come.length > 0 && run.kind !== "written" && !marks.code.isInSet(run.marks) && come.every((mark) => mark.type !== marks.link);
		const lead = !outside ? "" : run.kind === "text" ? /^[ \t]*/.exec(run.text)![0] : run.text;
		out += lead;
		const text = run.text.slice(lead.length);
		for (const mark of come) {
			if (mark.type !== marks.link) { out += sign(mark); open.push({ mark, close: sign(mark) }); continue; }
			const words = wordsOf(at, reach(at, mark));
			if (bareTo(runs, at, mark) !== null) {
				const close = way.closed && mark.attrs.href === words ? ">" : "";
				out += close && "<";
				open.push({ mark, close });
			}
			else if (mark.attrs.written === "angle" && (mark.attrs.href === words || mark.attrs.href === `mailto:${words}`)) { out += "<"; open.push({ mark, close: ">" }); }
			else { out += "["; open.push({ mark, close: linkEnd(mark, words, runs.slice(at, reach(at, mark)).every((each) => each.kind === "text" && each.marks.length === run.marks.length && !marks.code.isInSet(each.marks)), labels) }); }
		}
		const bare = open.some(({ mark, close }) => mark.type === marks.link && (close === "" || close === ">"));
		// The stroke of a line end right behind an address would be a part of it.
		if (run.kind === "hard" && text[0] === "\\" && /(?:https?:\/\/|www\.)\S*$/.test(out)) out += "  \n";
		else if (run.kind !== "text" || (bare && (way.care === 0 || !changedBare(run)))) out += text;
		else if (marks.code.isInSet(run.marks)) out += codeSpan(run.text);
		else {
			const signs = (other: Run | undefined): boolean => !!way.edge && !!other?.marks.some((mark) => mark.type !== marks.code && !mark.isInSet(run.marks));
			const [first, last] = [signs(runs[at - 1]), signs(runs[at + 1])];
			const each = [...text], end = each.length - 1;
			const head = first && each.length && !/\s/.test(each[0]!) ? `&#${each[0]!.codePointAt(0)};` : "";
			const tail = last && end >= 0 && (end > 0 || !head) && !/\s/.test(each[end]!) ? `&#${each[end]!.codePointAt(0)};` : "";
			out += head + careful(each.slice(head ? 1 : 0, tail ? end : undefined).join(""), way.care, lineStart && !head) + tail;
		}
		lineStart = run.kind === "soft" || run.kind === "hard";
	});
	for (const { close } of open.reverse()) out += close;
	return out;
}

/** Later lines of a part inside a list or a quote, with what stands before each of them. */
const led = (text: string, first: string, rest: string): string => text.split("\n").map((line, at) => (at === 0 ? first + line : line === "" ? rest.trimEnd() : rest + line)).join("\n");

const fenced = (text: string, info: string): string => {
	const fence = "`".repeat(Math.max(3, longestRun(text, "`") + 1));
	return `${fence}${info}\n${text}${text ? "\n" : ""}${fence}`;
};

const DASHES: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };
const SIGN = /^(?:[-+*]|\d{1,9}[.)])/;

const inCell = (words: string): string => words.replace(/\\?\|/g, "\\|").replace(/\s*\n\s*/g, " ");
const isList = (node: Node): boolean => node.type === nodes.bullet_list || node.type === nodes.ordered_list;
const childrenOf = (node: Node): Node[] => Array.from({ length: node.childCount }, (_, at) => node.child(at));
const same = (a: Node, b: Node): boolean => a === b || a.eq(b);

/** How far two texts are the same, from both ends. */
function alike(a: string, b: string): number {
	const most = Math.min(a.length, b.length, 60);
	let first = 0, last = 0;
	while (first < most && a[first] === b[first]) first += 1;
	while (last < most - first && a[a.length - 1 - last] === b[b.length - 1 - last]) last += 1;
	return first + last;
}

/** More pairs than this are told by their order alone. */
const MOST_PAIRS = 20_000;

/** Which of the parts `was` each part of `now` is, or was made from; null for a new one. The order stays. */
function partners(was: readonly Node[], now: readonly Node[]): (number | null)[] {
	const from: (number | null)[] = now.map(() => null);
	const places = new Map(was.map((node, at) => [node, at]));
	const known = now.flatMap((node, at) => { const place = places.get(node); return place === undefined ? [] : [{ at, place }]; });
	const kept = [...inOrder(known.map(({ place }) => place)).map((n) => known[n]!), { at: now.length, place: was.length }];
	let a = 0, b = 0;
	for (const { at, place } of kept) {
		between(a, place, b, at);
		if (at < now.length) from[at] = place;
		[a, b] = [place + 1, at + 1];
	}
	return from;

	function between(a0: number, a1: number, b0: number, b1: number): void {
		const wide = b1 - b0, high = a1 - a0;
		if (!wide || !high) return;
		if (wide * high > MOST_PAIRS) { for (let n = 0; n < Math.min(wide, high); n++) from[b0 + n] = a0 + n; return; }
		const olds = was.slice(a0, a1).map((node) => node.textContent), news = now.slice(b0, b1).map((node) => node.textContent);
		const worth = (i: number, j: number): number => { const [x, y] = [was[a0 + i]!, now[b0 + j]!]; return x.type !== y.type ? 1 : same(x, y) ? 400 : 200 + alike(olds[i]!, news[j]!); };
		const best = Array.from({ length: high + 1 }, () => new Array<number>(wide + 1).fill(0));
		for (let i = high - 1; i >= 0; i--) for (let j = wide - 1; j >= 0; j--) best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, best[i + 1]![j + 1]! + worth(i, j));
		for (let i = 0, j = 0; i < high && j < wide;) {
			if (best[i]![j] === best[i + 1]![j + 1]! + worth(i, j)) { from[b0 + j] = a0 + i; i += 1; j += 1; }
			else if (best[i]![j] === best[i + 1]![j]) i += 1;
			else j += 1;
		}
	}
}

/** An item with another sign in front. Where that is longer or shorter, what stands under the item moves with it. */
function signed(item: string, sign: string, lead: string): string {
	const its = SIGN.exec(item)?.[0] ?? "";
	if (its === sign || (parseInt(its, 10) === parseInt(sign, 10) && its.at(-1) === sign.at(-1))) return item;
	const [first, ...rest] = item.split("\n"), wider = sign.length - its.length;
	const moved = rest.map((line) => {
		if (!line.startsWith(lead) || line.slice(lead.length).trim() === "") return line;
		const own = line.slice(lead.length);
		return lead + (wider > 0 ? " ".repeat(wider) + own : own.startsWith(" ".repeat(-wider)) ? own.slice(-wider) : own);
	});
	return [sign + first!.slice(its.length), ...moved].join("\n");
}

/** How many ways of writing a part the whole file is asked about. */
const MOST_TRIED = 2;

/** One block of the file to be: `at` tells which of the file's it is or was made from, `was` what is put in its place. */
interface Block { node: Node; at: number | null; was: { node: Node; indent: string } | null; text: string }

class Writer {
	private readonly done = new WeakMap<Node, string>();
	/** What was tried in the place of a part before it was written anew. */
	private readonly tried = new WeakMap<Node, string[]>();
	private labels: ReadonlySet<string> = new Set();
	private notes = "";
	private notesKey = "";
	/** Nothing is taken over from the file, not even of the parts nobody touched. */
	private anew = false;
	/** The touched words themselves are written anew, in their place. */
	private allWords = false;

	constructor(private readonly from: ReadMarkdown) {}

	/** What the links and footnotes of a part point at, wherever in the file it stands: read alone, the part wouldn't know. */
	private look(doc: Node): void {
		const points: string[] = [];
		doc.forEach((node) => { if (node.type === nodes.as_written && /^ {0,3}\[[^\]]+\]:/.test(node.textContent)) points.push(node.textContent); });
		this.notes = points.join("\n\n");
		this.labels = new Set(points.flatMap((text) => text.split("\n")).flatMap((line) => /^ {0,3}\[([^\]^][^\]]*)\]:/.exec(line)?.[1]?.toLowerCase() ?? []));
	}

	private at(from: number, to: number): string { return this.from.text.slice(from, to); }

	/** A part of the file that stands somewhere else now, or in a list or quote that is written anew. */
	private kept(node: Node): string | null {
		const place = this.anew ? undefined : this.from.placed.get(node);
		return place ? apart(this.at(place.from, place.to), place.lead) : null;
	}

	// ── A part written anew ──

	private children(node: Node, way: Way, between: (before: Node, after: Node) => string): string {
		let out = "", before: Node | null = null;
		for (const child of this.shown(node)) {
			out += (before ? between(before, child) : "") + this.block(child, way);
			before = child;
		}
		return out;
	}

	/** Without the empty lines a person left standing, or with only a space in them: Markdown has none. */
	private shown(node: Node): Node[] {
		return childrenOf(node).filter((child) => !(child.type === nodes.paragraph && !child.textContent.trim() && !hasAtom(child) && node.childCount > 1));
	}

	private item(item: Node, sign: string, loose: boolean, way: Way): string {
		const box = item.attrs.checked === null ? "" : item.attrs.checked ? "[x] " : "[ ] ";
		const words = box + this.children(item, way, (before, after) => this.betweenParts(before, after, loose));
		return led(words, words ? `${sign} ` : sign, " ".repeat(sign.trimEnd().length + 1));
	}

	private betweenParts(before: Node, after: Node, loose: boolean): string {
		return !loose && after.type !== nodes.paragraph && before.type !== nodes.as_written ? "\n" : "\n\n";
	}

	/** The sign before each item. Items counted 1. 1. 1. go on so, and those counted one by one stay in step when one is put in or taken out. */
	private signs(was: readonly Node[], now: Node, from: readonly (number | null)[]): string[] {
		if (now.type === nodes.bullet_list) return childrenOf(now).map(() => now.attrs.marker);
		const start = now.attrs.start as number, marker = now.attrs.marker as string;
		const counted = (item: Node): number => { const place = this.from.placed.get(item); return place && !this.anew ? parseInt(this.at(place.from, place.from + 10), 10) : NaN; };
		const numbers = was.map(counted);
		const inStep = numbers.every((n, at) => n === numbers[0]! + at || Number.isNaN(n)), alwaysSame = numbers.length > 1 && numbers.every((n) => n === numbers[0]);
		const asTheyWere = from.length === was.length && from.every((at) => at !== null);
		let last = start - 1;
		return from.map((at, n) => {
			const its = at === null ? NaN : numbers[at]!;
			last = n === 0 || alwaysSame ? start : !Number.isNaN(its) && (asTheyWere || !inStep) ? its : last + 1;
			return `${last}${marker}`;
		});
	}

	private list(node: Node, way: Way): string {
		const items = childrenOf(node), loose = node.attrs.loose as boolean;
		const signs = this.signs(items, node, items.map((_, at) => at));
		return items.map((item, at) => {
			const kept = this.kept(item);
			return (at === 0 ? "" : item.attrs.apart ?? loose ? "\n\n" : "\n") + (kept === null ? this.item(item, signs[at]!, loose, way) : signed(kept, signs[at]!, ""));
		}).join("");
	}

	private table(node: Node, way: Way): string {
		const lines: string[] = [];
		const dashes: string[] = [];
		node.firstChild!.forEach((cell) => { dashes.push(DASHES[cell.attrs.align as string] ?? "---"); });
		const head = node.attrs.head as string | null;
		const signs = head?.replace(/^\||\|$/g, "").split("|").map((part) => part.trim());
		const sameHead = signs?.length === dashes.length && signs.every((part, at) => part.replace(/-+/, "---") === dashes[at]);
		node.forEach((row, _, at) => {
			lines.push(this.kept(row) ?? `| ${childrenOf(row).map((cell) => inCell(inline(cell, way, this.labels)).trim()).join(" | ")} |`);
			if (at === 0) lines.push(sameHead ? head! : `| ${dashes.join(" | ")} |`);
		});
		return lines.join("\n");
	}

	private block(node: Node, way: Way): string {
		const kept = this.kept(node);
		if (kept !== null) return kept;
		switch (node.type) {
			case nodes.paragraph: return inline(node, way, this.labels).replace(/^[ \t]+/, "");
			case nodes.heading: return `${"#".repeat(node.attrs.level)} ${inline(node, way, this.labels).replace(/(?:\\| *)\n/g, " ")}`.trimEnd();
			case nodes.rule: return node.attrs.written;
			case nodes.code_block: return fenced(node.textContent, node.attrs.info);
			case nodes.as_written: return node.textContent;
			case nodes.blockquote: return led(this.children(node, way, () => "\n\n"), "> ", "> ");
			case nodes.table: return this.table(node, way);
			default: return this.list(node, way);
		}
	}

	// ── A part changed where it stands ──

	/** `now` in the place of `was`: only what differs is put in. Its later lines begin as they do in the file. */
	private over(was: Node, now: Node, way: Way, loose = false): string {
		const place = this.from.placed.get(was)!;
		if (same(was, now)) return this.at(place.from, place.to);
		if (was.type === now.type) {
			const changed = now.isTextblock && !now.type.spec.code ? was.attrs.level === now.attrs.level && place.words ? this.words(was, now, place, way) : null
				: now.type.spec.code ? this.lines(was, now, place)
				: now.type === nodes.table ? this.overTable(was, now, place, way)
				: isList(now) ? this.overList(was, now, place, way)
				: now.type === nodes.rule ? now.attrs.written : this.overParts(was, now, place, way, loose);
			if (changed !== null) return changed;
		}
		return led(this.block(now, way), "", place.lead);
	}

	private words(was: Node, now: Node, place: Place, way: Way): string {
		const { from, to, pieces } = place.words!, before = was.content;
		let first = before.findDiffStart(now.content);
		if (first === null) return this.at(place.from, place.to);
		if (this.allWords) return this.at(place.from, from) + this.put(now, inline(now, way, this.labels), place.lead).trim() + this.at(to, place.to);
		let { a: lastWas, b: lastNow } = before.findDiffEnd(now.content)!;
		const over = first - Math.min(lastWas, lastNow);
		if (over > 0) { lastWas += over; lastNow += over; }
		// A bold word, a link or code is written as a whole.
		const across = (node: Node, at: number): [Node, Node] | null => {
			const { nodeBefore, nodeAfter } = node.resolve(at);
			return nodeBefore && nodeAfter && nodeBefore.marks.some((mark) => nodeAfter.marks.some((other) => other.type === mark.type)) ? [nodeBefore, nodeAfter] : null;
		};
		for (let at = -1; at !== first;) {
			at = first;
			const whole = pieces.find((piece) => !piece.cuts && piece.start < at && at < piece.start + piece.size);
			if (whole) first = whole.start;
			else first -= (across(now, first) ?? (was.resolve(first).textOffset || !across(was, first) ? null : across(was, first)))?.[0].nodeSize ?? 0;
		}
		for (let at = -1; at !== lastWas;) {
			at = lastWas;
			const whole = pieces.find((piece) => !piece.cuts && piece.start < at && at < piece.start + piece.size);
			const by = whole ? whole.start + whole.size - at : (across(now, lastNow) ?? across(was, lastWas))?.[1].nodeSize ?? 0;
			lastWas += by;
			lastNow += by;
		}
		const left = pieces.filter((piece) => piece.start < first!).at(-1), right = pieces.find((piece) => piece.start + piece.size > lastWas);
		const begins = !left ? from : left.cuts ? left.cuts[first - left.start]! : left.to;
		const ends = !right ? to : right.cuts ? right.cuts[Math.max(0, lastWas - right.start)]! : right.from;
		const line = pieces.find((piece) => piece.line);
		const lead = line ? this.at(line.from, line.to).split("\n").at(-1)! : place.lead;
		const middle = this.put(now, inline(now.cut(first, lastNow), way, this.labels, { lineStart: !left || left.line }), lead), after = this.at(ends, place.to);
		// Blanks where the words begin would make them code, and two at a line's end another line.
		const joined = (/^[ \t]*\n/.test(after) ? middle.replace(/[ \t]+$/, "") : middle) + after;
		return this.at(place.from, begins) + (left ? joined : joined.replace(/^[ \t]+/, ""));
	}

	private put(into: Node, words: string, lead: string): string { return isTableCell(into) ? inCell(words) : led(words, "", lead); }

	/** Code, or a part that shows how it is written. */
	private lines(was: Node, now: Node, place: Place): string | null {
		if (was.attrs.info !== now.attrs.info) return null;
		const source = this.at(place.from, place.to).split("\n");
		const fence = was.type === nodes.code_block ? /^(?:`{3,}|~{3,})/.exec(source[0]!)?.[0] : undefined;
		const closed = !!fence && source.length > 1 && source.at(-1)!.replace(/^[ \t>]*/, "").startsWith(fence);
		const written = source.slice(fence ? 1 : 0, closed ? -1 : undefined);
		const old = was.textContent || written.length ? was.textContent.split("\n") : [], next = now.textContent ? now.textContent.split("\n") : [];
		if (old.length !== written.length) return null;
		const indent = fence || !old[0] || !written[0]!.endsWith(old[0]) ? "" : written[0]!.slice(0, -old[0].length);
		let first = 0, last = 0;
		while (first < old.length && first < next.length && old[first] === next[first]) first += 1;
		while (last < old.length - first && last < next.length - first && old[old.length - 1 - last] === next[next.length - 1 - last]) last += 1;
		const put = next.slice(first, next.length - last).map((line, at) => (!fence && first + at === 0 ? indent + line : line === "" ? place.lead.trimEnd() : place.lead + indent + line));
		return [...source.slice(0, (fence ? 1 : 0) + first), ...put, ...source.slice(source.length - (closed ? 1 : 0) - last)].join("\n");
	}

	/** What stands between two parts of a list, an item or a quote: as it was where they stood so before, else an empty line or none. */
	private gap(was: readonly Node[], before: number | null, at: number | null, plain: string, lead: string): string {
		const [from, to] = at ? [this.from.placed.get(was[at - 1]!), this.from.placed.get(was[at]!)] : [];
		const its = from && to ? this.at(from.to, to.from) : null;
		return its !== null && (before === at! - 1 || its.split("\n").length > plain.split("\n").length - 1) ? its : led(`${plain}|`, "", lead).slice(0, -1);
	}

	/** What the file has behind the last part and still inside the whole, as an empty line of a quote. */
	private end(was: readonly Node[], from: readonly (number | null)[], place: Place): string {
		const last = this.from.placed.get(was.at(-1)!);
		return last && from.at(-1) === was.length - 1 ? this.at(last.to, place.to) : "";
	}

	private overParts(was: Node, now: Node, place: Place, way: Way, loose: boolean): string {
		const olds = childrenOf(was), news = this.shown(now), from = partners(olds, news);
		const first = this.from.placed.get(olds[0]!);
		let out = first ? this.at(place.from, first.from) : `${this.at(place.from, place.to).trimEnd()} `;
		if (was.attrs.checked !== now.attrs.checked) {
			const sign = SIGN.exec(out)![0];
			out = sign + (now.attrs.checked === null ? out.slice(sign.length).replace(/\[[ xX]\][ \t]+/, "") : was.attrs.checked === null ? ` [${now.attrs.checked ? "x" : " "}]${out.slice(sign.length)}` : out.slice(sign.length).replace(/\[[ xX]\]/, now.attrs.checked ? "[x]" : "[ ]"));
		}
		const lead = first?.lead ?? place.lead + (now.type === nodes.blockquote ? "> " : " ".repeat(SIGN.exec(out)![0].length + 1));
		news.forEach((child, n) => {
			const at = from[n]!;
			if (n) out += this.gap(olds, from[n - 1]!, at, now.type === nodes.blockquote ? "\n\n" : this.betweenParts(news[n - 1]!, child, loose), lead);
			out += at !== null && this.from.placed.has(olds[at]!) ? this.over(olds[at]!, child, way) : led(this.block(child, way), "", lead);
		});
		return out + this.end(olds, from, place);
	}

	private overList(was: Node, now: Node, place: Place, way: Way): string {
		const olds = childrenOf(was), from = partners(olds, childrenOf(now)), signs = this.signs(olds, now, from), loose = now.attrs.loose as boolean;
		const spaced = olds.length > 1 ? olds.some((item) => item.attrs.apart) : loose;
		// A new item stands as far from its sign as the others do.
		const space = /^(?:[-+*]|\d+[.)])( {1,4})(?=\S)/.exec(this.at(place.from, place.to))?.[1] ?? " ";
		return childrenOf(now).map((item, n) => {
			const at = from[n]!, gap = n ? this.gap(olds, from[n - 1]!, at, item.attrs.apart ?? spaced ? "\n\n" : "\n", place.lead) : "";
			const words = at === null ? led(this.kept(item) ?? this.item(item, signs[n]! + space.slice(1), loose, way), "", place.lead) : this.over(olds[at]!, item, way, loose);
			return gap + signed(words, signs[n]!, place.lead);
		}).join("") + this.end(olds, from, place);
	}

	private overTable(was: Node, now: Node, place: Place, way: Way): string | null {
		const olds = childrenOf(was), news = childrenOf(now), from = partners(olds, news), top = this.from.placed.get(olds[0]!)!;
		if (from[0] !== 0) return null;
		const under = this.at(top.to, place.to).split("\n", 2).join("\n");
		return news.map((row, n) => {
			const at = from[n]!, old = at === null ? null : olds[at]!;
			const words = old && same(old, row) ? this.at(this.from.placed.get(old)!.from, this.from.placed.get(old)!.to) : this.rowOver(old, row, way);
			if (n === 0) return words + this.dashes(olds[0]!, row, under);
			return (at === 1 ? this.at(top.to + under.length, this.from.placed.get(old!)!.from) : this.gap(olds, from[n - 1]!, at, "\n", place.lead)) + words;
		}).join("");
	}

	private rowOver(was: Node | null, now: Node, way: Way): string {
		const fresh = (cell: Node): string => ` ${inCell(inline(cell, way, this.labels)).trim()} `;
		const place = was && this.from.placed.get(was);
		if (!was || !place) return this.kept(now) ?? `|${childrenOf(now).map(fresh).join("|")}|`;
		const olds = childrenOf(was), from = partners(olds, childrenOf(now));
		const cells = childrenOf(now).map((cell, n) => {
			const old = from[n] === null ? null : olds[from[n]!]!, its = old && this.from.placed.get(old);
			// A row may have fewer cells than the head: it isn't filled up for that.
			if (old && !its && cell.content.size === 0) return null;
			return !its ? fresh(cell) : same(old!, cell) ? this.at(its.from, its.to) : its.words ? this.words(old!, cell, its, way) : fresh(cell);
		});
		while (cells.length > 1 && cells.at(-1) === null) cells.pop();
		return place.row!.open + cells.map((cell) => cell ?? " ").join("|") + place.row!.close;
	}

	/** The line under a table's head, `under` with the line end before it. */
	private dashes(was: Node, now: Node, under: string): string {
		const olds = childrenOf(was), news = childrenOf(now), from = partners(olds, news);
		if (olds.length === news.length && news.every((cell, n) => from[n] === n && cell.attrs.align === olds[n]!.attrs.align)) return under;
		const [, lead, open, inside, close] = /^(\n[ \t>]*)(\|?)(.*?)(\|?[ \t]*)$/.exec(under)!, parts = inside!.split("|");
		return lead! + open + news.map((cell, n) => (from[n] !== null && olds[from[n]!]!.attrs.align === cell.attrs.align ? parts[from[n]!] : undefined) ?? ` ${DASHES[cell.attrs.align as string] ?? "---"} `).join("|") + close;
	}

	/** Every way a touched part can be written, the one that moves least first. */
	private *ways(node: Node, was: Block["was"]): Generator<{ text: string; inPlace: boolean }> {
		const inPlace = (way: Way) => ({ text: was!.indent + this.over(was!.node, node, way), inPlace: true });
		if (was) for (const way of WAYS) yield inPlace(way);
		this.allWords = true;
		try { if (was) for (const way of WAYS) yield inPlace(way); } finally { this.allWords = false; }
		for (const way of WAYS) yield { text: this.block(node, way), inPlace: false };
		this.anew = true;
		try { for (const way of WAYS) yield { text: this.block(node, way), inPlace: false }; } finally { this.anew = false; }
	}

	/** A touched block's words: the first way of writing them that reads as what the person sees. */
	private touched(node: Node, was: Block["was"]): string {
		const known = this.done.get(node);
		if (known !== undefined) return known;
		const inPlace: string[] = [];
		const wanted = JSON.stringify(shape(node)), more = this.notes ? readMarkdown(this.notes)!.doc.childCount : 0, seen = new Set<string>();
		let text = "", last = "", found = false;
		let next: string | null = null;
		for (const each of this.ways(node, was)) {
			if (seen.has(each.text)) continue;
			seen.add(text = each.text);
			// Where nothing reads as it should, at least the parts beside it stay.
			if (each.inPlace || !was) last = text;
			if (each.inPlace && inPlace.length < MOST_TRIED) inPlace.push(text);
			if (node.type === nodes.as_written || node.type === nodes.rule) { found = true; break; }
			// With its line end: a last line without one is read as one still being written.
			const read = readMarkdown(this.notes ? `${text}\n\n${this.notes}\n` : `${text}\n`)?.doc;
			const alone = read && read.childCount === 1 + more ? read.child(0) : null;
			if (alone && JSON.stringify(shape(alone)) === wanted) { found = true; break; }
			// The words whole and only a sign of how they look lost is the next best.
			if (alone && next === null && alone.type === node.type && letters(alone) === letters(node)) next = text;
		}
		if (!found) text = next ?? last;
		if (inPlace.length && (!found || text !== last)) this.tried.set(node, inPlace);
		this.done.set(node, text);
		return text;
	}

	write(doc: Node): string {
		const { origins, tail } = this.from;
		if (doc.eq(this.from.doc)) return this.from.whole;
		this.look(doc);
		// A link that points at a line further down is written anew once those lines changed.
		const key = [...this.labels].join("\n");
		if (this.notesKey === "") this.notesKey = `=${this.originalLabels()}`;
		const pointsMoved = `=${key}` !== this.notesKey;
		const places = new Map(origins.map((origin, at) => [origin.node, at]));
		const news = childrenOf(doc).filter((node) => places.has(node) || node.textContent.trim() || hasAtom(node) || (node.type !== nodes.paragraph && node.type !== nodes.as_written));
		const from = partners(origins.map((origin) => origin.node), news);
		const blocks = news.map((node, n): Block => {
			const at = from[n]!, origin = at === null ? null : origins[at]!, place = origin && this.from.placed.get(origin.node);
			const own = origin && same(origin.node, node) ? origin : places.has(node) ? origins[places.get(node)!]! : null;
			const was = origin && place && origin.node.type === node.type ? { node: origin.node, indent: origin.source.slice(0, origin.source.length - (place.to - place.from)) } : null;
			return { node, at, was, text: own && !(pointsMoved && pointsByLabel(node)) ? own.source : this.touched(node, was) };
		});
		if (blocks.length === 0) return "";
		// A part can read in its file as it doesn't by itself, and so can two with only a line end between them. Before more is moved than was typed, the file is asked.
		const tried = blocks.map(({ node }) => this.tried.get(node)), first = this.joined(blocks, true);
		const asked = tried.some((texts) => texts)
			? Array.from({ length: MOST_TRIED }, (_, n) => () => this.joined(blocks.map((block, at) => ({ ...block, text: tried[at]?.[n] ?? tried[at]?.at(-1) ?? block.text })), true).text)
			: first.doubt ? [() => first.text] : [];
		let out: string | null = asked.length ? null : first.text;
		const wanted = asked.length ? JSON.stringify(shape(doc)) : "";
		for (let n = 0; n < asked.length && out === null; n++) {
			const text = asked[n]!();
			if (JSON.stringify(shape(readMarkdown(text)!.doc)) === wanted) out = text;
		}
		out ??= this.joined(blocks, false).text;
		// Of a file with nothing in it but blanks, what stood on the line that is written on is gone.
		return out + (origins.length ? tail : tail.replace(/^[ \t]+/, "") || "\n");
	}

	/** The blocks one after the other. `trusting`: a gap stays also where the two around it may read as one; `doubt` says so. */
	private joined(blocks: readonly Block[], trusting: boolean): { text: string; doubt: boolean } {
		const { origins } = this.from;
		let out = "", doubt = false;
		blocks.forEach(({ node, at, was, text }, i) => {
			const before = blocks[i - 1];
			if (!before) { out += (at === 0 ? origins[0]!.gap : "") + text; return; }
			const asItWas = at !== null && before.at === at - 1 ? origins[at]!.gap : null;
			const surely = asItWas !== null && (asItWas.split("\n").length > 2 || (origins[at!]!.source === text && origins[at! - 1]!.source === before.text) || this.standsApart(before, node, text, asItWas));
			if (surely || (asItWas !== null && trusting)) { doubt ||= !surely; out += asItWas + text; return; }
			// Two lists of one kind, or a list and indented code, would run together.
			if (isList(before.node) && node.type === before.node.type && before.node.attrs.marker === node.attrs.marker) {
				const other = node.type === nodes.bullet_list ? (node.attrs.marker === "-" ? "*" : "-") : node.attrs.marker === "." ? ")" : ".";
				out += `\n\n${this.touched(node.type.create({ ...node.attrs, marker: other }, node.content), was)}`;
				return;
			}
			if (node.type === nodes.code_block && /^( {4}|\t)/.test(text)) { out += `\n\n${fenced(node.textContent, node.attrs.info)}`; return; }
			out += `\n\n${text}`;
		});
		return { text: out, doubt };
	}

	/** Whether two blocks with only a line end between them still read as two. */
	private standsApart(before: { node: Node; text: string }, node: Node, text: string, gap: string): boolean {
		const read = readMarkdown(`${before.text}${gap}${text}${this.notes ? `\n\n${this.notes}` : ""}\n`)?.doc;
		return !!read && read.childCount >= 2 && JSON.stringify(shape(read.child(0))) === JSON.stringify(shape(before.node)) && JSON.stringify(shape(read.child(1))) === JSON.stringify(shape(node));
	}

	private originalLabels(): string {
		const now = [this.notes, this.labels] as const;
		this.look(nodes.doc.create(null, this.from.origins.length ? this.from.origins.map(({ node }) => node) : [nodes.paragraph.create()]));
		const found = [...this.labels].join("\n");
		[this.notes, this.labels] = now;
		return found;
	}
}

const letters = (node: Node): string => node.textContent.replace(/\s+/g, "");
const hasAtom = (node: Node): boolean => { let found = false; node.forEach((child) => { found ||= child.type === nodes.written; }); return found; };
const pointsByLabel = (node: Node): boolean => { let found = false; node.descendants((child) => { found ||= child.marks.some((mark) => mark.type === marks.link && (mark.attrs.written as string | null)?.startsWith("[") === true); return !found; }); return found; };

/** A document as a reader sees it: what Markdown can't hold, as an empty line or a space at a line's end, counts for nothing. */
export function shape(node: Node): unknown {
	if (node.type === nodes.code_block || node.type === nodes.as_written) return [node.type.name, node.attrs.info ?? "", node.textContent.replace(/\n+$/, "")];
	if (node.isTextblock) {
		const runs: [string, string][] = [];
		const add = (text: string, names: string) => { const last = runs.at(-1); if (last?.[1] === names) last[0] += text; else runs.push([text, names]); };
		const all = runsOf(node);
		all.forEach((run, at) => {
			// An address that stands there as itself looks the same in < > and without.
			const held = run.marks.filter((mark) => !(mark.type === marks.link && (mark.attrs.href === run.text || bareTo(all, at, mark) !== null)));
			const names = (kept: readonly Mark[]) => kept.map((mark) => (mark.type === marks.link ? `link ${mark.attrs.href} ${mark.attrs.title ?? ""}` : mark.type.name)).sort().join(",");
			if (run.kind === "hard") add("\n\n", "");
			else if (run.kind === "soft") add(node.type === nodes.heading || isTableCell(node) ? " " : "\n", "");
			else if (run.kind === "written" || marks.code.isInSet(run.marks)) add(run.text, names(held));
			// Whether a space is bold can't be seen.
			else for (const part of run.text.split(/(\s+)/)) if (part) add(part, /\s/.test(part) ? "" : names(held));
		});
		// Spaces around a line end aren't kept, and none at the block's own ends.
		const kept = runs.map(([text, names]) => [text.replace(/[ \t]*(\n+)[ \t]*/g, "$1"), names] as [string, string]);
		if (kept.length) { kept[0]![0] = kept[0]![0].replace(/^\s+/, ""); kept.at(-1)![0] = kept.at(-1)![0].replace(/\s+$/, ""); }
		return [node.type.name, node.attrs.level ?? node.attrs.align ?? "", kept.filter(([text]) => text)];
	}
	const children: unknown[] = [];
	node.forEach((child) => { if (!(child.type === nodes.paragraph && !child.textContent.trim() && !hasAtom(child))) children.push(shape(child)); });
	const own = node.type === nodes.list_item ? node.attrs.checked : node.type === nodes.ordered_list ? node.attrs.start : "";
	return [node.type.name, own, children];
}

/** Gives an edited document back as the file's text. Keep one per file: it remembers what it wrote. */
export function markdownWriter(from: ReadMarkdown): (doc: Node) => string {
	const writer = new Writer(from);
	return (doc) => writer.write(doc);
}
