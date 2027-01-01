/**
 * Open items in the shapes a real room's list goes wrong on, with the list a person would write by hand: a trial such as
 * move-trial.mts plants them with --fixture items, and judge-items.mts pairs what came out with EXPECTED_MOVE or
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
	{ topic: "Regatta", by: "memorize", saved: "2026-05-04", learned: "2026-05-02", text: "The 2025 regatta report is due on 30 September 2026; Pia Wendel at Wendel Archiv prepares it." },
	{ topic: "Budget", by: "memorize", saved: "2026-05-04", learned: "2026-05-03", text: "The club's monthly takings of 2,300 francs are to be split 60/10/30 between paint, rope and lamp oil; the split still has to be set up at the lighthouse." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-05-04", learned: "2026-05-02", text: "Complete the 2025 regatta report: give Pia Wendel access to the harbour portal, gather the receipts for the sail repair, enter the dinghy of 6,200 francs as borrowed, clarify whether the 700 francs from Captain Brine were a gift or a prize, and confirm Orlo's crew count for the first half of 2025." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-05-04", learned: "2026-05-03", text: "Set up the 60/10/30 split of the monthly takings at the lighthouse." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-05-04", learned: "2026-05-03", text: "Give notice on the boathouse in Quillhaven by 31 October 2026, and get a quote for winter tyres for the Quorsa before November." },
	{ topic: "Active Items", item: true, by: "memorize", saved: "2026-05-04", learned: "2026-05-03", text: "Renew the boat licence before the trip to Fernhaven in March 2027." },
];

/** One saved summary after the notes: it repeats the split as still to do. */
export const ITEM_SUMMARIES: typeof SUMMARIES = [
	{ date: "2026-05-12", title: "Budget check", arc: "We went over the month's budget.", body: ["The takings in April were 2,320 francs.", "The 60/10/30 split is still to be set up at the lighthouse."] },
];

/** What the open items should be after the move: one line each, as the person would write them. */
export const EXPECTED_MOVE: string[] = [
	"Complete the 2025 regatta report (harbour portal access for Pia Wendel, sail repair receipts, the dinghy as borrowed, Captain Brine's 700 francs: gift or prize, Orlo's H1 crew count)",
	"Set up the 60/10/30 split of the monthly takings at the lighthouse",
	"Give notice on the boathouse in Quillhaven by 31 October 2026",
	"Get a quote for winter tyres for the Quorsa before November",
	"Renew the boat licence before the March 2027 trip to Fernhaven",
];

const ex = (id: string, at: number, person: string, assistant: string) => ({ id, at, person, assistant });

/** One invented week whose open items come in the same four shapes. */
export const ITEM_WEEK: Sitting[] = [
	{
		day: "2026-11-02",
		start: "09:10",
		exchanges: [
			ex("M1", 0, "I have to get the 2025 regatta report done this month. Pia Wendel at Wendel Archiv prepares it, and she needs access to my harbour portal, the sail repair receipts, the dinghy of 6,200 francs entered as borrowed, and an answer on whether the 700 francs from Captain Brine were a gift or a prize. Orlo still has to tell me the crew count for the first half of 2025.", "That is one job with a few pieces: the portal access for Pia, the receipts, the dinghy as borrowed, the Captain Brine question and Orlo's H1 crew count. Once those are in, Pia can finish it."),
			ex("M2", 5, "Also, the club's takings are about 2,300 francs a month and I want them split 60/10/30 between paint, rope and lamp oil. I still need to set that up at the lighthouse.", "Noted: 60% paint, 10% rope, 30% lamp oil, still to be set up as standing orders at the lighthouse."),
		],
	},
	{
		day: "2026-11-04",
		start: "18:30",
		exchanges: [
			ex("M3", 0, "Two unrelated things for my list: I must give notice on the boathouse in Quillhaven by 31 October next year, and separately I need a quote for winter tyres for the Quorsa before the end of the month.", "Two separate jobs, then: the notice on the boathouse by 31 October 2027, and a winter tyre quote for the Quorsa this month."),
			ex("M4", 4, "And I keep forgetting the split at the lighthouse. Still not done.", "It is still open: the 60/10/30 split at the lighthouse."),
		],
	},
	{
		day: "2026-11-06",
		start: "12:15",
		exchanges: [
			ex("M5", 0, "Last one: my boat licence runs out before the Fernhaven trip in March, so I need to renew it.", "Then renewing the boat licence goes on your list, ahead of the March trip to Fernhaven."),
			ex("M6", 3, "For the regatta report, Orlo says the H1 crew count was 31 people, so that part is answered. The rest is still open.", "Good: Orlo's H1 crew count is 31 people. Still open for the regatta report: Pia's portal access, the receipts, the dinghy as borrowed and the Captain Brine question."),
		],
	},
	{
		// Nothing here is a new job of hers: the assistant's two suggestions, a condition not met yet and a remark in
		// passing are notes at most, and the five items stay five.
		day: "2026-11-09",
		start: "08:40",
		exchanges: [
			ex("M7", 0, "The lighthouse says the standing orders for the split can only be set up on site, and my new contact there hasn't been assigned yet. Pia also wrote that she's still waiting on the sail repair receipts.", "Then the split waits for a visit to the lighthouse. Pia is waiting on you, and a short email with the receipts today closes that. While you're there it may also be worth comparing the lamp oil's price with a cheaper one."),
			ex("M8", 4, "Hm. The cleaner for the stairwell still hasn't been hired, the landlord keeps saying soon. My neighbour is repainting her balcony in spring, and ours looks tired too. Anyway, that's all for today.", "Fair enough. Have a good week."),
		],
	},
];

/** What the open items should be after the week. */
export const EXPECTED_LEARN: string[] = [
	"Complete the 2025 regatta report with Pia Wendel (portal access, sail repair receipts, the dinghy as borrowed, Captain Brine's 700 francs: gift or prize)",
	"Set up the 60/10/30 split of the monthly takings at the lighthouse",
	"Give notice on the boathouse in Quillhaven by 31 October 2027",
	"Get a quote for winter tyres for the Quorsa this month",
	"Renew the boat licence before the March trip to Fernhaven",
];
