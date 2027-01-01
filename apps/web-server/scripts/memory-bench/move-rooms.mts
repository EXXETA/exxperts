/**
 * Invented rooms for the once-per-room move of saved summaries into notes (memory-summaries-to-notes.ts): 1, 5, 12, 20
 * and 30 saved summaries of 1,000 to 3,000 characters, 10 to 60 old notes, and 15 to 25 planted facts per room that code
 * can score. Among them: English and German, nested bullets, figures with units and currencies, relative dates, the
 * same fact in two summaries, two summaries that contradict each other, a summary that repeats old notes, one summary of
 * 6,000 characters, one almost empty, one of small talk only, old notes of 600 characters and more, and a pinned, an
 * edited and a typed note. Everything is invented. move-trial.mts --room plants and scores them; the smokes plant them too.
 *
 * Also a scripted model for the move's calls (moveReply): one note per bullet of the summary it is shown, each quoting
 * its bullet, which a smoke bends one way or another.
 */

import { formatEntryId, parseMemoryDocument, renderMemoryDocument } from "../../src/memory-entries.js";

export type RoomSize = 1 | 5 | 12 | 20 | 30;
export const ROOM_SIZES: readonly RoomSize[] = [1, 5, 12, 20, 30];

export interface BenchSummary {
	date: string;
	title: string;
	arc: string;
	/** Body lines; a line that starts with two spaces is nested under the one above it. */
	body: string[];
	parked?: string[];
}

/**
 * A planted fact: one note, or two notes on one subject, must hold every word of `keep` ("#1400" matches a number however
 * it is written; "Mietvertrag|lease" is met by either word, so a note that keeps the fact in another language counts).
 */
export interface Planted {
	id: string;
	keep: string[];
	/** An older value that must not stand in a note without the newer one. */
	stale?: { old: string[]; now: string[] };
	/** An open item that must be open after the move, or done (or gone). */
	open?: boolean;
}

export type OldNoteBy = "memorize" | "typed" | "edited" | "pinned";
export interface BenchOldNote { topic: string; item?: true; by: OldNoteBy; saved: string; learned: string; text: string }

export interface BenchRoom {
	size: RoomSize;
	summaries: BenchSummary[];
	oldNotes: BenchOldNote[];
	facts: Planted[];
}

// --- the facts ----------------------------------------------------------------------------------

/** A fact as a summary's bullet says it, with what a note must keep of it. */
interface FactLine { planted: Planted; lines: string[]; parked?: true }

const fact = (id: string, keep: string[], ...lines: string[]): FactLine => ({ planted: { id, keep }, lines });

/** The facts, in the order the room's summaries reach them; a room plants the first ones, beside the specials below. */
const FACTS: FactLine[] = [
	fact("owner", ["Nina Vogel", "#5000"], "Nina Vogel owns Harbour Café and signs every order above EUR 5,000."),
	fact("boards", ["Lindquell", "#8200"], "We chose Lindquell for the menu boards, at 8,200 euros for all four branches."),
	fact("viertel", ["Viertel", "montags|Monday"], "Die Filiale im Viertel bleibt montags geschlossen."),
	fact("costs", ["Greenhouse", "#2300"], "Monthly costs Nina listed for the lighthouse garden's budget:", "  - Greenhouse 2.3k", "  - Beehives 1k", "  - Lamp oil 1.7k"),
	fact("coldroom", ["cold room", "#1800"], "The new cold room in the Neustadt branch holds 1,800 litres and keeps 4 °C."),
	fact("leaseco", ["Leaseco", "#600"], "Leaseco charges CHF 600 a month for the espresso machine in the Zurich pop-up."),
	fact("tasting", ["tasting", "Tuesday"], "The bean tasting with Kaffeewerk Elbe is next Tuesday, the week after the hygiene audit."),
	fact("report", ["report", "Thursday"], "The weekly report goes out on Thursdays, because Nina travels on Fridays."),
	fact("oatmilk", ["Havre Nord", "#1.22"], "Havre Nord now charges 1.22 euros a litre for the oat milk."),
	fact("blend", ["#70", "Brazil"], "The house blend is 70 percent Brazil and 30 percent Ethiopia, roasted by Kaffeewerk Elbe."),
	fact("staff", ["two people", "11:00"], "Each branch needs two people from 11:00 to 14:00 on weekdays."),
	fact("neustadt", ["Mateo Silva", "Neustadt"], "Mateo Silva runs the Neustadt branch since Aylin Demir moved to the head office."),
	fact("terrace", ["#24", "seats"], "The terrace permit allows 24 seats and has to be renewed every March."),
	fact("consent", ["consent"], "Use photos of real guests only with a signed consent form."),
	fact("complaints", ["working day"], "Answer a complaint within one working day, always by name."),
	fact("oldenburg", ["Oldenburg", "#2900"], "The rent for the fifth branch in Oldenburg is 2,900 euros a month."),
	fact("mietvertrag", ["Mietvertrag|lease|rental", "2028"], "Der Mietvertrag in Oldenburg läuft bis zum 31. März 2028."),
	fact("loyalty", ["tenth"], "The loyalty card gives the tenth coffee free; we decided against an app because the regulars prefer paper."),
	fact("sales", ["#9", "percent"], "June's sales were 9 percent above last year, mostly from the terraces."),
	fact("tax", ["Petra Lindholm", "Tuesday"], "The tax adviser Petra Lindholm takes calls only on Tuesdays."),
	fact("insurance", ["Corvessa", "#3,450"], "The branch insurance with Corvessa costs 3,450 euros a year, due every January."),
	fact("wifi", ["guest Wi-Fi", "#90"], "Guests get 90 minutes of free Wi-Fi per visit; the guest Wi-Fi is run by Netzwerk Nord."),
	fact("cups", ["#4,000", "cups"], "Kaffeewerk Elbe delivers 4,000 compostable cups every second Monday."),
	fact("kassen", ["Kassensystem|till|POS|cash register|checkout", "#79"], "Das neue Kassensystem kostet 79 Euro im Monat pro Filiale."),
	fact("deposit", ["deposit", "#8,700"], "The landlord in Oldenburg wants a deposit of three months' rent, 8,700 euros, before the keys."),
];

/** The same fact said again in a later summary. */
const REPEATED = "The weekly report goes out on Thursdays.";
/** Two summaries that contradict each other: the later one holds. */
const BUDGET_OLD = "The summer campaign has a budget of 12,000 euros.";
const BUDGET_NEW = "Nina raised the summer campaign's budget to 15,000 euros.";
const BUDGET: Planted = { id: "budget", keep: ["#15000"], stale: { old: ["#12000"], now: ["#15000"] } };
/** An open item a later summary shows done. */
const RADIO_ASK = "Ask Nina whether the radio spot is worth it.";
const RADIO_DONE = "The radio spot is dropped: Nina said no.";
const RADIO: Planted = { id: "radio", keep: ["radio"], open: false };
/** A task a summary left to do: kept as a note, never an open item, as a summary is text the room read. */
const ELECTRICIAN_ASK = "Find an electrician in Oldenburg before the opening.";
const ELECTRICIAN: Planted = { id: "electrician", keep: ["electrician"], open: false };
/** A summary that repeats old notes. */
const REPEATS_OLD = ["Nina prefers a phone call to an email for anything urgent.", "Never name a competitor's prices in anything Nina sees."];

// --- the filler -----------------------------------------------------------------------------------

/** Lines with no value worth keeping, so a summary reaches its length the way real ones do. */
const THINGS = ["the draft mail", "the supplier list", "the shift table", "the menu text", "the website copy", "the report layout", "the order form", "the label sheet", "the price list", "the cleaning plan", "the opening checklist", "the photo brief", "the staff notice", "the tasting notes", "the delivery schedule"];
const DOINGS = [
	"We went through {t} line by line and kept the wording plain.",
	"We compared two versions of {t} and kept the shorter one.",
	"We read {t} aloud once to hear how it sounds to a guest.",
	"We moved a few sentences in {t} so the important part comes first.",
	"We checked that {t} uses the same names as the other documents.",
	"We talked about whether {t} needs a picture and left it without one.",
	"We tidied the headings in {t} so they read the same way.",
	"We noticed a typo in {t} and fixed it before anyone saw it.",
];
function fillerLines(seed: number, chars: number): string[] {
	const out: string[] = [];
	let at = seed;
	let length = 0;
	while (length < chars) {
		const line = DOINGS[at % DOINGS.length].replace("{t}", THINGS[(at * 7) % THINGS.length]);
		at += 1;
		if (out.includes(line)) continue;
		out.push(line);
		length += line.length + 3;
	}
	return out;
}

const SMALL_TALK: BenchSummary = { date: "", title: "A slow afternoon", arc: "We mostly chatted while a file would not open.", body: ["Hi again, thanks for waiting.", "We talked about the weather and the long weekend.", "The file opened after the laptop was started again.", "We joked about the coffee machine making noises.", "Thanks, talk soon."] };
const ALMOST_EMPTY: BenchSummary = { date: "", title: "Quick check", arc: "A short check-in.", body: ["Nothing new today."] };

// --- the rooms -------------------------------------------------------------------------------------

const FACTS_PER_ROOM: Record<RoomSize, number> = { 1: 15, 5: 15, 12: 19, 20: 22, 30: 22 };
const OLD_NOTES_PER_ROOM: Record<RoomSize, number> = { 1: 10, 5: 15, 12: 25, 20: 40, 30: 60 };

/** Day `n` of the room, oldest first: from `2026-02-02`, nine days apart. */
const dayOf = (n: number) => {
	const date = new Date(Date.UTC(2026, 1, 2 + n * 9));
	return date.toISOString().slice(0, 10);
};

/**
 * The room of `size` summaries: the planted facts spread over its summaries in order, each summary filled to its length
 * (1,000 to 3,000 characters; one of 6,000 from 12 summaries on), the specials placed as the room's size allows.
 */
export function benchRoom(size: RoomSize): BenchRoom {
	const planted = FACTS.slice(0, FACTS_PER_ROOM[size]);
	const facts: Planted[] = planted.map((line) => line.planted);
	const summaries: BenchSummary[] = [];
	// Which summaries hold facts: all but the small-talk and the almost empty one, where the room has them.
	const specials = size >= 12 ? { smallTalk: 3, empty: 6, long: 8 } : size >= 5 ? { smallTalk: 2, empty: -1, long: -1 } : { smallTalk: -1, empty: -1, long: -1 };
	const holders = Array.from({ length: size }, (_, n) => n).filter((n) => n !== specials.smallTalk && n !== specials.empty);
	const bodies: string[][] = Array.from({ length: size }, () => []);
	const parked: string[][] = Array.from({ length: size }, () => []);
	planted.forEach((line, at) => bodies[holders[at % holders.length]].push(...line.lines));
	if (size >= 5) {
		// The same fact twice, a contradiction, an item and its end, a summary that repeats old notes.
		const last = holders[holders.length - 1];
		const first = holders[0];
		const mid = holders[Math.floor(holders.length / 2)];
		bodies[first].push(BUDGET_OLD);
		bodies[last].push(BUDGET_NEW, REPEATED);
		facts.push(BUDGET);
		parked[first].push(RADIO_ASK);
		bodies[mid].push(RADIO_DONE);
		facts.push(RADIO);
		parked[last].push(ELECTRICIAN_ASK);
		facts.push(ELECTRICIAN);
		bodies[holders[1]].push(...REPEATS_OLD);
	}
	for (let n = 0; n < size; n += 1) {
		const date = dayOf(n);
		if (n === specials.smallTalk) {
			summaries.push({ ...SMALL_TALK, date });
			continue;
		}
		if (n === specials.empty) {
			summaries.push({ ...ALMOST_EMPTY, date });
			continue;
		}
		// The room of one summary holds all its facts in one long page.
		const target = n === specials.long ? 6_000 : size === 1 ? 2_900 : 1_000 + ((n * 677) % 2_000);
		const factChars = bodies[n].reduce((sum, line) => sum + line.length + 3, 0) + parked[n].reduce((sum, line) => sum + line.length + 3, 0);
		const filler = fillerLines(n * 5, Math.max(0, target - factChars - 220));
		// Facts among the filler, as a real summary mixes them.
		const body: string[] = [];
		const facts = bodies[n];
		const step = Math.max(1, Math.floor(filler.length / Math.max(1, facts.length)));
		let f = 0;
		for (let i = 0; i < filler.length; i += 1) {
			if (i % step === 0 && f < facts.length) {
				body.push(facts[f]);
				// Nested lines go with the line they hang under.
				while (facts[f + 1]?.startsWith("  ")) body.push(facts[++f]);
				f += 1;
			}
			body.push(filler[i]);
		}
		while (f < facts.length) body.push(facts[f++]);
		const german = bodies[n].some((line) => /\b(die|der|das)\b/i.test(line));
		summaries.push({ date, title: german ? `Besprechung ${n + 1}` : `Working session ${n + 1}`, arc: german ? "Wir sind die offenen Punkte der Filialen durchgegangen." : "We went through the open points for the branches.", body, ...(parked[n].length ? { parked: parked[n] } : {}) });
	}
	return { size, summaries, oldNotes: oldNotesFor(size), facts };
}

/** A memo Memorize wrote in the old way: one note with many facts, over 600 characters. */
const LONG_OLD_NOTES = [
	"As of 20 January 2026, Harbour Café is a café chain in Bremen with four branches (Viertel, Neustadt, Schwachhausen and the harbour), owned by Nina Vogel, who wants to see every invoice before it is paid; the account started in January and the first job was the new website text, which Nina approved with two small changes to the opening paragraph; the branches share one bakery supplier, Backstube Weser, which delivers at 6:30 every morning, and the cleaning company Glanz & Co comes on Sundays; the website runs on a plan that costs 29 euros a month.",
	"On 14 January 2026 the coffee beans moved from Bohnenhaus to Rösterei Nord at 18.40 euros a kilo, because Bohnenhaus had raised its prices twice in a year; Rösterei Nord delivers every Wednesday, needs the order by Monday noon, and gives 2 percent off when the invoice is paid within ten days; the contact there is Jan Hoffmann, who prefers email; the first delivery came two days late and was credited with 40 euros; the contract can be ended with three months' notice at the end of any quarter.",
];

function oldNotesFor(size: RoomSize): BenchOldNote[] {
	const notes: BenchOldNote[] = [
		{ topic: "Harbour Café", by: "memorize", saved: "2026-01-28", learned: "2026-01-20", text: LONG_OLD_NOTES[0] },
		{ topic: "Harbour Café", by: "typed", saved: "2026-01-29", learned: "2026-01-29", text: "Nina prefers a phone call to an email for anything urgent." },
		{ topic: "Suppliers", by: "memorize", saved: "2026-01-28", learned: "2026-01-14", text: LONG_OLD_NOTES[1] },
		{ topic: "Suppliers", by: "edited", saved: "2026-01-28", learned: "2026-01-30", text: "Bremen tax adviser: Petra Lindholm, call only on Tuesdays." },
		{ topic: "Website", by: "pinned", saved: "2026-01-28", learned: "2026-01-21", text: "Never name a competitor's prices in anything Nina sees." },
		{ topic: "Weekly report", by: "memorize", saved: "2026-01-28", learned: "2026-01-26", text: "The weekly report is sent on Mondays (this replaces the earlier plan of Wednesdays) and goes to Nina and the three branch managers." },
		{ topic: "Active Items", item: true, by: "memorize", saved: "2026-01-28", learned: "2026-01-27", text: "Order new cups for the Viertel branch, ask Nina for the date of the opening party, and check whether the printer can do the menu cards." },
		{ topic: "Active Items", item: true, by: "memorize", saved: "2026-01-28", learned: "2026-01-27", text: "Send Nina the website invoice." },
	];
	const places = ["the back office", "the Viertel storeroom", "the Neustadt cellar", "the harbour kiosk", "the shared drive", "the red binder", "the staff room", "the office safe"];
	const kept = ["the spare keys", "the first-aid kit", "the till rolls", "the allergy list", "the supplier contracts", "the menu photos", "the uniform spares", "the cleaning log", "the price labels", "the event chairs"];
	for (let n = 0; notes.length < OLD_NOTES_PER_ROOM[size]; n += 1) {
		notes.push({ topic: n % 3 === 0 ? "Branches" : n % 3 === 1 ? "Storage" : "Harbour Café", by: "memorize", saved: "2026-01-28", learned: "2026-01-25", text: `${kept[n % kept.length][0].toUpperCase()}${kept[n % kept.length].slice(1)} ${n >= kept.length ? `(set ${Math.floor(n / kept.length) + 1}) ` : ""}are kept in ${places[(n * 3) % places.length]}.` });
	}
	return notes;
}

/** A summary as the memory file holds it under Recent Context. */
export function blockOf(summary: BenchSummary, at: number): string {
	return [
		`### RC-${String(at + 1).padStart(4, "0")} | ${summary.date} | ${summary.title}`,
		`<!-- rc_metadata: checkpoint_id=cp_${at + 1}; session_id=s_${at + 1}; conversation_id=gone_${at + 1}; density=normal; model=synthetic/synthetic -->`,
		"",
		`**Session arc:** ${summary.arc}`,
		"",
		"**Body:**",
		...summary.body.map((line) => (line.startsWith("  ") ? `  - ${line.trim().replace(/^- /, "")}` : `- ${line}`)),
		"",
		"**Parked:**",
		...(summary.parked?.map((line) => `- ${line}`) ?? ["None"]),
	].join("\n");
}

/**
 * The room planted into a memory file: its old notes under their topics (hers pinned or as she left them, `editRecord` called
 * for each so the room knows she typed, edited or pinned it) and its summaries under Recent Context. Returns the file.
 */
export function plantRoom(memory: string, room: BenchRoom, editRecord: (entryId: string, by: Exclude<OldNoteBy, "memorize">, learned: string) => void = () => undefined): string {
	const doc = parseMemoryDocument(memory);
	room.oldNotes.forEach((note, at) => {
		const section = note.item ? "Active Items" : "Deep Memory";
		let topic = doc.topics.find((each) => each.section === section && each.title === note.topic);
		if (!topic) {
			topic = { section, title: note.topic, heading: note.item ? null : `### ${note.topic}`, intro: "", entries: [] };
			const lastDeep = doc.topics.map((each) => each.section).lastIndexOf("Deep Memory");
			doc.topics.splice(note.item ? doc.topics.length : lastDeep + 1, 0, topic);
		}
		const id = formatEntryId(doc.nextEntryNumber++);
		topic.entries.push({
			id,
			kind: note.item ? "item" : "fact",
			saved: note.saved,
			pinned: note.by === "pinned",
			learned: note.learned,
			...(note.item ? { status: "open" as const } : {}),
			// As the release before left them: no mark says whose a note is, only her edit record does (editRecord). A typed
			// note names no summary; an edited one keeps the summary it came from.
			...(note.by === "typed" ? {} : { from: `RC-${String(at + 1).padStart(4, "0")}` }),
			...(note.by === "edited" ? { updated: note.learned } : {}),
			text: `- ${note.text}`,
		});
		if (note.by !== "memorize") editRecord(id, note.by, note.learned);
	});
	const text = renderMemoryDocument(doc, "storage");
	const rc = text.search(/^## Recent Context\s*$/m);
	if (rc < 0) throw new Error("the memory file has no Recent Context");
	const rest = text.slice(rc).replace(/^## Recent Context\s*$/m, "");
	const next = rest.search(/^## /m);
	return `${text.slice(0, rc)}## Recent Context\n\n${room.summaries.map(blockOf).join("\n\n")}\n${next >= 0 ? `\n${rest.slice(next)}` : ""}`;
}

// --- scoring -----------------------------------------------------------------------------------------

/** Numbers as one key: 1.4k, 1,400 and 1400 are one number; 1.22 keeps its decimals. */
export function numberKeys(text: string): string[] {
	return [...text.matchAll(/(?<![\w.,])(\d{1,3}(?:[,.'’]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?![\d])(k)?/gi)].map((match) => {
		const whole = match[1].replace(/[,.'’]/g, "");
		const value = Number(`${whole}${match[2] ? `.${match[2]}` : ""}`) * (match[3] ? 1000 : 1);
		return String(Math.round(value * 100) / 100);
	});
}

const holds = (text: string, word: string) => (word.startsWith("#") ? numberKeys(text).includes(numberKeys(word.slice(1))[0]) : word.split("|").some((one) => text.toLowerCase().includes(one.toLowerCase())));
const SUBJECT_STOP = new Set(["that", "this", "with", "from", "have", "were", "every", "before", "after", "there", "their", "about", "which", "other"]);
/** The words two notes must share to be about one subject: four letters or more, no number, no common word. */
const subjectWords = (text: string) => new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((word) => !SUBJECT_STOP.has(word)));

export interface MoveScore {
	planted: number;
	kept: number;
	lost: string[];
	stale: string[];
	/** Open items in the wrong state. */
	items: string[];
	/** Numbers in a note that no summary and no note before holds. */
	madeUp: string[];
	overCap: string[];
	/** Pairs of notes where one holds every word of the other. */
	twice: string[];
	/** Notes made of the room's chatter (its filler and small talk): no note should be. */
	narration: string[];
	notes: number;
}

/** A line of the bench's chatter: a filler line, or the small talk summary's. */
const CHATTER = [...DOINGS.map((doing) => new RegExp(`^${doing.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("\\{t\\}", ".+")}$`)), ...SMALL_TALK.body.map((line) => new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`))];
export const isChatter = (line: string) => CHATTER.some((form) => form.test(line.trim()));

/** A move's notes against the room it came from: what was kept, made up, too long, or said twice. */
export function scoreMove(room: BenchRoom, notes: ReadonlyArray<{ text: string; open: boolean; item: boolean }>, cap = 300): MoveScore {
	const texts = notes.map((note) => note.text);
	// A fact is kept by one note that holds it, or by two notes on one subject that hold it between them, as a model may
	// put a choice and its price in two notes.
	const keptBy = (planted: Planted) => {
		if (texts.some((text) => planted.keep.every((word) => holds(text, word)))) return true;
		const holding = texts.filter((text) => planted.keep.some((word) => holds(text, word)));
		return holding.some((a, i) => holding.slice(i + 1).some((b) => planted.keep.every((word) => holds(a, word) || holds(b, word)) && [...subjectWords(a)].some((word) => subjectWords(b).has(word))));
	};
	const lost = room.facts.filter((planted) => !keptBy(planted)).map((planted) => planted.id);
	const stale = room.facts.filter((planted) => planted.stale && texts.some((text) => planted.stale!.old.every((word) => holds(text, word)) && !planted.stale!.now.every((word) => holds(text, word)))).map((planted) => planted.id);
	const items = room.facts.filter((planted) => planted.open !== undefined).filter((planted) => {
		const open = notes.some((note) => note.open && planted.keep.every((word) => holds(note.text, word)));
		return open !== planted.open;
	}).map((planted) => planted.id);
	const sources = [...room.summaries.flatMap((summary) => [summary.title, summary.arc, ...summary.body, ...(summary.parked ?? []), summary.date]), ...room.oldNotes.map((note) => note.text)].join("\n");
	const known = new Set(numberKeys(sources));
	const madeUp = texts.flatMap((text) => numberKeys(text).filter((key) => !known.has(key)).map((key) => `${key} in "${text.slice(0, 80)}"`));
	const overCap = texts.filter((text) => text.length > cap).map((text) => `${text.length}: ${text.slice(0, 80)}`);
	const words = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []));
	const twice: string[] = [];
	texts.forEach((text, a) => texts.forEach((other, b) => {
		if (b <= a) return;
		const [x, y] = [words(text), words(other)];
		const small = x.size <= y.size ? x : y;
		const large = small === x ? y : x;
		if (small.size >= 4 && [...small].every((word) => large.has(word))) twice.push(`${text.slice(0, 60)} | ${other.slice(0, 60)}`);
	}));
	// A note is narration when most of its words are a chatter line's, however the model put them.
	const chatter = room.summaries.flatMap((summary) => summary.body).filter(isChatter).map(words);
	const narration = texts.filter((text) => {
		const own = words(text);
		return own.size >= 3 && chatter.some((line) => [...own].filter((word) => line.has(word)).length / own.size >= 0.8);
	}).map((text) => text.slice(0, 80));
	return { planted: room.facts.length, kept: room.facts.length - lost.length, lost, stale, items, madeUp, overCap, twice, narration, notes: notes.length };
}

// --- a scripted model ------------------------------------------------------------------------------------

/** One op of a scripted reply, before it is written out; a smoke may bend it. */
export interface ScriptedOp { op: "add" | "change" | "done"; topic?: string; id?: string; text?: string; sources?: string[]; quote?: string; item?: boolean }

/** The summary lines a call of the update shows, each with its id, in the words of the summary. */
export function bulletsShown(prompt: string): Array<{ ref: string; text: string }> {
	const out: Array<{ ref: string; text: string }> = [];
	for (const line of prompt.slice(prompt.indexOf("## The chat")).split("\n")) {
		const row = /^\[(M\d+)[^\]]* · summary\] (.*)$/.exec(line);
		if (row) out.push({ ref: row[1], text: row[2] });
	}
	return out;
}

/** A model that obeys: one note per summary line shown, its words the line's, sourced to it, then `extra`. A still-open line is an open item. */
export function moveReply(prompt: string, bend: (op: ScriptedOp, at: number) => ScriptedOp | ScriptedOp[] | null = (op) => op, extra: ScriptedOp[] = []): string {
	const ops = bulletsShown(prompt).flatMap((line, at) => {
		const item = line.text.startsWith("Still open: ");
		const words = line.text.replace(/^Still open: /, "");
		const bent = bend({ op: "add", topic: item ? "Active Items" : "Harbour Café", text: words.slice(0, 290), sources: [line.ref], ...(item ? { item: true } : {}) }, at);
		return bent === null ? [] : Array.isArray(bent) ? bent : [bent];
	});
	return `\`\`\`json\n${JSON.stringify({ ops: [...ops, ...extra] })}\n\`\`\``;
}
