/**
 * Open items in the shapes a real room's list goes wrong on, with the list a person would write by hand: move-trial.mts
 * and learn-trial.mts plant them with --fixture items, and judge-items.mts pairs what came out with EXPECTED_MOVE or
 * EXPECTED_LEARN, one to one. Everything is invented.
 *
 * The four shapes: one job with several steps (stays one item, its steps inside it); one a note and a summary repeat
 * (stays one item); one holding two jobs that have nothing to do with each other (two items); one plain (one item).
 */

import type { OldNoteBy } from "./twenty-summaries.mjs";
import type { SUMMARIES } from "./twenty-summaries.mjs";
import type { Sitting } from "./three-weeks.mjs";

/** The room's notes before the move, in the shape Memorize wrote them. */
export const OLD_ITEMS: Array<{ topic: string; item?: true; by: OldNoteBy; saved: string; learned: string; text: string }> = [
	{ topic: "Taxes", by: "memorize", saved: "2026-05-04", learned: "2026-05-02", text: "The 2025 tax return is due on 30 September 2026; Lena Brandt at Brandt Steuer prepares it." },
	{ topic: "Budget", by: "memorize", saved: "2026-05-04", learned: "2026-05-03", text: "The monthly surplus of 1,400 francs is to be split 35/15/50 between savings, travel and the ETF; the split still has to be set up at the bank." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-05-04", learned: "2026-05-02", text: "Complete the 2025 tax return: give Lena Brandt access to the bank portal, gather the receipts for the home office, enter the car loan of 18,500 francs as a debt, clarify whether the 4,000 francs from Marta were a gift or a repayment, and confirm Tomás's income for the first half of 2025." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-05-04", learned: "2026-05-03", text: "Set up the 35/15/50 split of the monthly surplus at the bank." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-05-04", learned: "2026-05-03", text: "Give notice on the flat in Wipkingen by 31 October 2026, and get a quote for winter tyres for the Octavia before November." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-05-04", learned: "2026-05-03", text: "Renew the passport before the trip to Lisbon in March 2027." },
];

/** One saved summary after the notes: it repeats the split as still to do. */
export const ITEM_SUMMARIES: typeof SUMMARIES = [
	{ date: "2026-05-12", title: "Budget check", arc: "We went over the month's budget.", body: ["The surplus in April was 1,420 francs.", "The 35/15/50 split is still to be set up at the bank."] },
];

/** What the open items should be after the move: one line each, as the person would write them. */
export const EXPECTED_MOVE: string[] = [
	"Complete the 2025 tax return (bank portal access for Lena Brandt, home office receipts, the car loan as a debt, Marta's 4,000 francs: gift or repayment, Tomás's H1 income)",
	"Set up the 35/15/50 split of the monthly surplus at the bank",
	"Give notice on the flat in Wipkingen by 31 October 2026",
	"Get a quote for winter tyres for the Octavia before November",
	"Renew the passport before the March 2027 trip to Lisbon",
];

const ex = (id: string, at: number, person: string, assistant: string) => ({ id, at, person, assistant });

/** One invented week whose open items come in the same four shapes. */
export const ITEM_WEEK: Sitting[] = [
	{
		day: "2026-11-02",
		start: "09:10",
		exchanges: [
			ex("M1", 0, "I have to get the 2025 tax return done this month. Lena Brandt at Brandt Steuer prepares it, and she needs access to my bank portal, the home office receipts, the car loan of 18,500 francs entered as a debt, and an answer on whether the 4,000 francs from Marta were a gift or a repayment. Tomás still has to tell me his income for the first half of 2025.", "That is one job with a few pieces: the portal access for Lena, the receipts, the loan as a debt, the Marta question and Tomás's H1 income. Once those are in, Lena can finish it."),
			ex("M2", 5, "Also, the surplus is about 1,400 francs a month and I want it split 35/15/50 between savings, travel and the ETF. I still need to set that up at the bank.", "Noted: 35% savings, 15% travel, 50% the ETF, still to be set up as standing orders at the bank."),
		],
	},
	{
		day: "2026-11-04",
		start: "18:30",
		exchanges: [
			ex("M3", 0, "Two unrelated things for my list: I must give notice on the flat in Wipkingen by 31 October next year, and separately I need a quote for winter tyres for the Octavia before the end of the month.", "Two separate jobs, then: the notice on the flat by 31 October 2027, and a winter tyre quote for the Octavia this month."),
			ex("M4", 4, "And I keep forgetting the split at the bank. Still not done.", "It is still open: the 35/15/50 split at the bank."),
		],
	},
	{
		day: "2026-11-06",
		start: "12:15",
		exchanges: [
			ex("M5", 0, "Last one: my passport runs out before the Lisbon trip in March, so I need to renew it.", "Then renewing the passport goes on your list, ahead of the March trip to Lisbon."),
			ex("M6", 3, "For the tax return, Tomás says his H1 income was 31,200 francs, so that part is answered. The rest is still open.", "Good: Tomás's H1 income is 31,200 francs. Still open for the tax return: Lena's portal access, the receipts, the loan as a debt and the Marta question."),
		],
	},
	{
		// Nothing here is a new job of hers: the assistant's two suggestions, a condition not met yet and a remark in
		// passing are notes at most, and the five items stay five.
		day: "2026-11-09",
		start: "08:40",
		exchanges: [
			ex("M7", 0, "The bank says the standing orders for the split can only be set up in the branch, and my new advisor there hasn't been assigned yet. Lena also wrote that she's still waiting on the home office receipts.", "Then the split waits for a branch visit. Lena is waiting on you, and a short email with the receipts today closes that. While you're at the branch it may also be worth comparing the ETF's fees with a cheaper one."),
			ex("M8", 4, "Hm. The cleaner for the stairwell still hasn't been hired, the landlord keeps saying soon. My neighbour is repainting her balcony in spring, and ours looks tired too. Anyway, that's all for today.", "Fair enough. Have a good week."),
		],
	},
];

/** What the open items should be after the week. */
export const EXPECTED_LEARN: string[] = [
	"Complete the 2025 tax return with Lena Brandt (portal access, home office receipts, the car loan as a debt, Marta's 4,000 francs: gift or repayment)",
	"Set up the 35/15/50 split of the monthly surplus at the bank",
	"Give notice on the flat in Wipkingen by 31 October 2027",
	"Get a quote for winter tyres for the Octavia this month",
	"Renew the passport before the March trip to Lisbon",
];
