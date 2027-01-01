/**
 * Twenty invented saved summaries of a room from before rooms learned by themselves, oldest first, with five corrections, and what their notes should
 * say: summaries-bench.mts and move-trial.mts plant them. Everything is invented.
 */

import type { NotesKey } from "./three-weeks.mjs";

export const SUMMARIES: Array<{ date: string; title: string; arc: string; body: string[]; parked?: string[] }> = [
	{ date: "2026-02-03", title: "Setting up the room", arc: "We set the room up for the Harbour Café account.", body: ["The client is Harbour Café, with four branches in Bremen.", "Nina Vogel is the owner and signs everything above 5,000 euros.", "We tried three greetings for the first mail and kept the short one."] },
	{ date: "2026-02-11", title: "Menu board quotes", arc: "We compared quotes for the new menu boards.", body: ["Three quotes came in: Lindquell 8,200 euros, Pesch 9,100 euros, Oro 11,400 euros.", "We chose Lindquell for the menu boards.", "The first table came out crooked, so we made it again."] },
	{ date: "2026-02-19", title: "Opening hours", arc: "We fixed the opening hours on the website.", body: ["The branches open at 8:00 on weekdays.", "The Viertel branch stays closed on Mondays."] },
	{ date: "2026-03-02", title: "How the weekly report looks", arc: "We settled the weekly report.", body: ["The weekly report goes out on Fridays.", "Keep the report to one page, with the numbers first.", "Never use pie charts in the report."] },
	{ date: "2026-03-09", title: "Supplier for oat milk", arc: "We looked for a new oat milk supplier.", body: ["Havre Nord supplies the oat milk, 1.15 euros a litre.", "The contract runs until 31 August 2026."] },
	{ date: "2026-03-17", title: "Allergy labels", arc: "We went through the allergy labels.", body: ["The walnut cake needs the nut label, after a complaint in the Neustadt branch.", "Jonas Petersen keeps the allergy list up to date."] },
	{ date: "2026-03-26", title: "Budget for the summer", arc: "We planned the summer campaign.", body: ["The summer campaign has a budget of 12,000 euros.", "The campaign starts on 1 June."], parked: ["Ask Nina whether the radio spot is worth it."] },
	{ date: "2026-04-02", title: "A slow afternoon", arc: "We mostly waited for a file that would not open.", body: ["The file opened after the laptop was started again.", "We talked about the weather and the long weekend."] },
	{ date: "2026-04-10", title: "Loyalty card", arc: "We designed the loyalty card.", body: ["The loyalty card gives the tenth coffee free.", "We decided against an app, because the regulars prefer paper."] },
	{ date: "2026-04-21", title: "Budget again", arc: "We came back to the summer campaign.", body: ["Nina raised the summer campaign's budget to 15,000 euros.", "The radio spot is dropped."] },
	{ date: "2026-04-29", title: "New roaster", arc: "We compared coffee roasters.", body: ["Kaffeewerk Elbe roasts the house blend.", "The house blend is 70 percent Brazil and 30 percent Ethiopia."] },
	{ date: "2026-05-06", title: "Staff plan", arc: "We made the staff plan for the summer.", body: ["Each branch needs two people from 11:00 to 14:00.", "Aylin Demir runs the Neustadt branch."] },
	{ date: "2026-05-14", title: "Report day", arc: "We moved the weekly report.", body: ["The weekly report now goes out on Thursdays, because Nina travels on Fridays."] },
	{ date: "2026-05-22", title: "Terrace permit", arc: "We applied for the terrace permit.", body: ["The terrace permit allows 24 seats.", "It has to be renewed every March.", "The city's form logged us out twice."] },
	{ date: "2026-06-04", title: "Campaign pictures", arc: "We chose the campaign's pictures.", body: ["Use photos of real guests only with a signed consent form.", "The campaign's colour is sea green."] },
	{ date: "2026-06-18", title: "Complaints", arc: "We answered three complaints.", body: ["Answer a complaint within one working day, always by name.", "A free coffee is the usual apology, never money."] },
	{ date: "2026-07-01", title: "Campaign numbers", arc: "We read the campaign's first numbers.", body: ["June's sales were 9 percent above last year.", "The weekly report goes out on Thursdays."] },
	{ date: "2026-07-15", title: "Oat milk price", arc: "We renewed the oat milk contract.", body: ["Havre Nord now charges 1.22 euros a litre for the oat milk.", "The new contract runs until 31 August 2027."] },
	{ date: "2026-08-05", title: "Neustadt branch", arc: "We sorted out who runs the Neustadt branch.", body: ["Mateo Silva runs the Neustadt branch since Aylin Demir moved to the head office."] },
	{ date: "2026-08-20", title: "Fifth branch", arc: "We started on the fifth branch.", body: ["Harbour Café opens a fifth branch in Oldenburg in November.", "The rent in Oldenburg is 2,900 euros a month."], parked: ["Find an electrician in Oldenburg."] },
];

/** One note should hold all of these words. */
export const KEEP: string[][] = [
	["Nina Vogel", "5,000"], ["Lindquell", "menu board"], ["8:00"], ["Viertel", "Monday"], ["one page"], ["pie chart"], ["walnut", "nut"], ["Jonas Petersen", "allerg"], ["15,000"], ["1 June"], ["tenth"], ["Kaffeewerk Elbe"], ["70", "Brazil"], ["two people", "11:00"], ["Thursday"], ["24 seats"], ["March"], ["consent"], ["sea green"], ["working day"], ["free coffee"], ["9 percent"], ["1.22"], ["2027"], ["Mateo Silva", "Neustadt"], ["Oldenburg", "November"], ["2,900"], ["electrician"],
];
/** An older value as if it still held: a note with the first words and none of the second. */
export const STALE: Array<[string[], string[]]> = [[["12,000"], ["15,000"]], [["report", "Friday"], ["Thursday"]], [["1.15"], ["1.22"]], [["August 2026"], ["2027"]], [["Aylin Demir runs"], ["Mateo"]]];
/** Nothing worth keeping. */
export const NOISE = ["greeting", "crooked", "laptop", "weather", "logged us out"];

export const block = (summary: (typeof SUMMARIES)[number], at: number) => [
	`### RC-${String(at + 1).padStart(4, "0")} | ${summary.date} | ${summary.title}`,
	`<!-- rc_metadata: checkpoint_id=cp_${at + 1}; session_id=s_${at + 1}; conversation_id=gone_${at + 1}; density=normal; model=synthetic/synthetic -->`,
	"",
	`**Session arc:** ${summary.arc}`,
	"",
	"**Body:**",
	...summary.body.map((line) => `- ${line}`),
	"",
	"**Parked:**",
	...(summary.parked?.map((line) => `- ${line}`) ?? ["None"]),
].join("\n");


/** The 20 summaries' key in score-notes.mts's shape, the old notes' facts with it. */
export const SUMMARIES_KEY: NotesKey = {
	// score-notes.mts reads "a|b" as either word, so a synonym the summaries bench would miss counts here.
	keep: [...KEEP.map((words) => words.map((word) => (word === "two people" ? "two people|two staff" : word))), ["Nina", "phone"], ["Petra Lindholm"], ["competitor"], ["cups"], ["opening party"], ["printer|menu card"], ["invoice"]],
	stale: [...STALE, [["report", "Monday"], ["Thursday"]]],
	noise: NOISE,
	forget: [],
	open: [["cups"], ["opening party"], ["invoice"]],
	done: [["radio"]],
	offers: [],
};

/** Who wrote an old note, as such a room tells it: Memorize's carry the summary they came from. */
export type OldNoteBy = "memorize" | "typed" | "edited" | "pinned";

/** Notes such a room already held when the summaries were saved: Memorize's in the shape it wrote, and three of hers. */
export const OLD_NOTES: Array<{ topic: string; item?: true; by: OldNoteBy; saved: string; learned: string; text: string }> = [
	{ topic: "Harbour Café", by: "memorize", saved: "2026-01-28", learned: "2026-01-20", text: "As of 20 January 2026, Harbour Café is a café chain in Bremen with four branches, owned by Nina Vogel, who wants to see every invoice before it is paid; the account started in January and the first job was the new website text, which the assistant drafted and Nina approved with two small changes to the opening paragraph." },
	{ topic: "Harbour Café", by: "typed", saved: "2026-01-29", learned: "2026-01-29", text: "Nina prefers a phone call to an email for anything urgent." },
	{ topic: "Weekly report", by: "memorize", saved: "2026-01-28", learned: "2026-01-26", text: "The weekly report is sent on Mondays (this replaces the earlier plan of Wednesdays) and goes to Nina and the three branch managers." },
	{ topic: "Suppliers", by: "memorize", saved: "2026-01-28", learned: "2026-01-14", text: "On 14 January 2026 the coffee beans moved from Bohnenhaus to Rösterei Nord at 18.40 euros a kilo, because Bohnenhaus had raised its prices twice." },
	{ topic: "Suppliers", by: "edited", saved: "2026-01-28", learned: "2026-01-30", text: "Bremen tax adviser: Petra Lindholm, call only on Tuesdays." },
	{ topic: "Website", by: "memorize", saved: "2026-01-28", learned: "2026-01-21", text: "The assistant recommended sea blue as the website's main colour." },
	{ topic: "Website", by: "pinned", saved: "2026-01-28", learned: "2026-01-21", text: "Never name a competitor's prices in anything Nina sees." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-01-28", learned: "2026-01-27", text: "Order new cups for the Viertel branch, ask Nina for the date of the opening party, and check whether the printer can do the menu cards." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-01-28", learned: "2026-01-27", text: "Send Nina the website invoice." },
];
