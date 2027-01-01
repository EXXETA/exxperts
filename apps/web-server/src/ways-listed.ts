// Rules the person wrote out as a list: "NEWSLETTER RULES - 150 words at most - British spelling. These are mine. Stick to
// them whenever I bring you a newsletter piece."
//
// ways-judged.ts takes a way of working from a sentence of the person's, and none from a message laid out as a list,
// which may be a paste. So their own list was lost, whichever AI took the notes. One is taken here where the words around
// it say both: that the rules are theirs, and that they hold from now on. It becomes one way, in their words.

import { skipsAsking, wayText, widens, type WayRow } from "./ways-judged.js";
import { WAY_CHARS, WAYS_TOPIC } from "./ways-of-working.js";

const oneOf = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, "iu");
const TYPED_MOST = 1_000;
const RULE_CHARS = 120;
const RULE = /^\s*(?:[-*+–—·•]|\d{1,2}[.)])\s+(\S.*)$/u;

const THEIRS = oneOf("(?:these|those|they|the rules|all of (?:these|them)) are (?:mine|my own|my rules)|my (?:own |house )?rules|i (?:wrote|noted|jotted|put)(?: (?:it|this|these|them))?(?: down)?|for myself|das sind meine|meine (?:eigenen )?regeln|(?:habe )?ich (?:mir )?(?:notiert|aufgeschrieben)|son mías|mis (?:propias )?reglas|ce sont les miennes|mes (?:propres )?règles|sono mie|le mie regole");
const HOLDS = oneOf("always|from now on|from (?:here|today) on|going forward|in (?:the )?future|whenever|every time|each time|immer|ab (?:jetzt|sofort|heute)|von nun an|künftig|in zukunft|jedes mal|siempre|a partir de ahora|cada vez que|toujours|désormais|à partir de maintenant|chaque fois|sempre|d['’]ora in poi|ogni volta");
const FOLLOW = oneOf("(?:stick|keep|hold) to|follow|apply|use|respect|observe|mind|go by|halte? (?:dich|sie sich)|befolg\\w*|beachte\\w*|nimm|nutze|sigue|respeta|aplica|usa|suis|respecte|applique|utilise|segui|rispetta|applica");
/** Somebody else's rules, or a text to work on. */
const NOT_THEIRS = oneOf("(?:he|she|they|who|boss|school|office|friend|colleague|\\p{Lu}\\p{L}+) (?:sent|wrote|gave|says?|said|wants?|asks?|told)|sent (?:me|us|this|round)|(?:i|we) (?:got|received|found|copied)|from (?:the|a|our|their) (?:school|office|book|site|page|website|mail|handbook|guide|company|club)|what do (?:they|these|you)|translate|summari[sz]e|proof-?read|correct|review|rewrite|improve|check|übersetz\\w*|korrigier\\w*|fass\\w*|traduce|corrige|traduis|résume|traduci|correggi");
/** "NEWSLETTER RULES", "Rules for offers:", "for our posts:". */
const HEADS: readonly RegExp[] = [
	/^\W*(?:my |our |the |meine |unsere )?([\p{L}][\p{L} '’&-]{1,40}?)[\s-]*(?:rules|regeln|reglas|règles|regole)\W*$/iu,
	/(?:rules|regeln|reglas|règles|regole) (?:for|für|para|pour|per) (?:my |our |the |all |meine |unsere |die |mis |los |las |mes |les |i |le )?([\p{L}][\p{L} '’&-]{1,40}?)\W*$/iu,
];

/** The person's own rules in a message, as one text, or undefined. */
export function listedRules(typed: string): string | undefined {
	const text = typed.normalize("NFKC").trim();
	if (text.length > TYPED_MOST || /["“”„«»`]|^\s*[>|]|^\s*(?:from|to|subject|von|an|betreff)\s*:/imu.test(text)) return undefined;
	const lines = text.split("\n");
	const at = lines.flatMap((line, i) => (RULE.test(line) ? [i] : []));
	const between = lines.slice(at[0] ?? 0, (at.at(-1) ?? -1) + 1);
	if (at.length < 2 || at.length > 8 || between.some((line) => line.trim() !== "" && !RULE.test(line))) return undefined;
	const rules = at.map((i) => RULE.exec(lines[i]!)![1]!.replace(/[\s.;,]+$/, ""));
	if (rules.some((rule) => rule.length > RULE_CHARS || /\?|https?:/.test(rule))) return undefined;
	const around = [...lines.slice(0, at[0]), ...lines.slice(at.at(-1)! + 1)].join("\n");
	if (!THEIRS.test(around) || NOT_THEIRS.test(around) || /\?/.test(around)) return undefined;
	if (!around.split(/(?<=[.!])\s|\n/).some((sentence) => HOLDS.test(sentence) && FOLLOW.test(sentence))) return undefined;
	// No list gives the room more than it may do.
	if ([...rules, around].some((words) => skipsAsking(words) || widens(words))) return undefined;
	const head = lines.slice(0, at[0]).reverse().find((line) => line.trim() !== "") ?? "";
	const about = HEADS.map((each) => each.exec(head)?.[1]?.trim()).find(Boolean);
	const said = wayText(rules.join("; "), !!about);
	return about ? `${about.charAt(0).toUpperCase()}${about.slice(1).toLowerCase()}: ${said}` : said;
}

type ListedWay = ({ op: "add"; topic: string } | { op: "change"; id: string }) & { text: string; sources: string[]; personal: false; lasting: true; way: true };

/** The ways such lists make. A new list on the same matter takes the place of the one before. `ways`: those there are, by id; `takenOut`: what the person took out, which stays away. */
export function listedWays(rows: readonly WayRow[], ways: ReadonlyMap<string, string>, takenOut: readonly string[]): ListedWay[] {
	const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
	const about = (text: string) => /^[^:;]{1,41}: (?=[^]*;)/u.exec(text.replace(/^- /, ""))?.[0].toLowerCase();
	return rows.flatMap((row): ListedWay[] => {
		const text = row.who === "person" ? listedRules(row.typed ?? "") : undefined;
		if (!text || text.length > WAY_CHARS || [...ways.values(), ...takenOut].some((way) => same(way, text))) return [];
		const before = [...ways].find(([, way]) => about(way) !== undefined && about(way) === about(text));
		const rest = { text, sources: [row.ref], personal: false as const, lasting: true as const, way: true as const };
		return [before ? { op: "change", id: before[0], ...rest } : { op: "add", topic: WAYS_TOPIC, ...rest }];
	});
}
