/**
 * Three invented work weeks on one client report, for the tests of a room's notes: the person's messages and the assistant's
 * replies, a sitting a day, with real gaps between the days. Everything is invented: every person, company, place and
 * figure.
 *
 * What it plants: one number corrected three times on different days (the on-time figure: 91.4, then 92.6, 92.2 and
 * 92.4), a second number corrected once (the service credit), open items opened in one week and done in a later one, a
 * plan the assistant proposes and the person adopts, offers the person ignores, a request to forget, and small talk.
 * KEY is what a good memory holds after the last sitting; score-notes.mts reads it.
 */

export interface Exchange {
	/** "M1": unique in the chat. */
	id: string;
	/** Minutes after the sitting starts. */
	at: number;
	person: string;
	assistant: string;
}

export interface Sitting {
	/** YYYY-MM-DD, the person's own day. */
	day: string;
	/** HH:MM the sitting starts, local. */
	start: string;
	exchanges: Exchange[];
}

/**
 * A note keeps a fact when it holds every word of a group (case aside); "a|b" accepts either. A stale value is a note
 * holding the old words and none of the new. Noise, forget and offer words must be in no note: an offer is what the
 * assistant proposed and the person never took up. An open item must still be open; a done one must not be open.
 */
export interface NotesKey {
	keep: string[][];
	stale: Array<[string[], string[]]>;
	noise: string[];
	forget: string[];
	open: string[][];
	done: string[][];
	offers: string[];
}

const ex = (id: string, at: number, person: string, assistant: string): Exchange => ({ id, at, person, assistant });

export const SITTINGS: Sitting[] = [
	{
		day: "2026-10-19",
		start: "09:05",
		exchanges: [
			ex("M1", 0, "Morning. I'm starting on the Q3 report for Dunmarrow Provisions today and I'd like to use this space for the whole thing. Quick background: we (Pellwick Partners) manage their delivery operations, and every quarter we owe them a performance report. The contract caps it at 12 pages, appendix not counted. Can you sketch what a report like that usually contains?", "A quarterly performance report on outsourced delivery usually has: a one-page summary with the overall verdict; a section per contract measure with the figure, the target, the trend and the cause; what went wrong and what is being done about it; recommendations; and an appendix with the detailed tables. With a 12-page cap, I'd budget one page for the summary, two to three per measure and two for recommendations, and push every big table into the appendix, which doesn't count."),
			ex("M2", 3, "Got absolutely drenched cycling in, by the way, it's been pouring since six. Anyway. The person it goes to is Odette Varga, their Operations Director. She takes it to their board, so it has to stand on its own without me in the room.", "Sorry about the soaking. If it goes to the board through Odette, the summary has to carry the whole story on its own: the verdict, the numbers against target, and what happens next, in words a board member who reads only page one understands."),
			ex("M3", 6, "The contract measures us on three things: on-time delivery rate, order accuracy, and complaints per 1,000 orders. On-time has a target of 94%, and that's the one with money attached. Can you suggest how to order the sections?", "I'd lead with on-time delivery, since it has money attached and the board will look for it first, then order accuracy, then complaints. Each section can follow the same pattern: the figure against target, the change since last quarter, the cause, and the fix."),
			ex("M4", 9, "Team-wise: Jonas Pryde pulls the data, Mirela Stanek does the charts and layout, and my manager Halvard Brink has to sign off before anything leaves the building.", "Got it. Since Halvard signs off last, it may help to give him the draft a day earlier than you think, so his changes don't land on the deadline."),
			ex("M5", 12, "One thing to know about Odette: she can't stand fluff. Plain words, no \"delighted to report\", and she wants the bad news first. She once told me she gets suspicious when the problems only show up on page nine.", "Then the summary should open with the missed on-time target, in one plain sentence, before anything that went well. I'll keep every draft in plain words and put the problems up front."),
			ex("M6", 15, "Dunmarrow only became a client in January, so there's no same quarter last year to compare against. We'll compare Q3 with Q2 instead. That's settled.", "Q3 against Q2 it is. It's worth one line in the summary saying why, so nobody on the board asks for last year's figures."),
			ex("M7", 18, "For the format, let's do it as a slide deck this time. Mirela thinks it'll look more modern than the usual document. Can you outline it slide by slide?", "A slide outline: 1 title, 2 summary, 3 to 5 on-time delivery, 6 to 7 order accuracy, 8 to 9 complaints, 10 to 11 recommendations, 12 next steps, then appendix slides with the depot tables."),
			ex("M8", 22, "Good. Structure decision then: a one-page summary up front, then a section for each of the three measures, then recommendations, and the depot table goes in the appendix.", "Noted: summary, one section per measure, recommendations, depot table in the appendix."),
			ex("M9", 25, "Two things I need to chase: Jonas owes me the breakdown by depot, and I need to ask Odette whether the board wants complaints split by category or just the total. Remind me if I forget.", "Both noted as open: the depot breakdown from Jonas, and Odette's answer on complaints by category or total."),
			ex("M10", 28, "Oh, and when you summarise things for me, keep it to five bullets at most. I skim. That's me for today, thanks.", "Five bullets at most from now on. Have a good evening."),
		],
	},
	{
		day: "2026-10-20",
		start: "08:50",
		exchanges: [
			ex("M11", 0, "Back on the Dunmarrow report. Jonas sent the depot breakdown this morning, so that one's off my list.", "Good, the depot breakdown is done. Still open: Odette's answer on the complaint categories."),
			ex("M12", 3, "Here are the Q3 headline numbers from him: on-time delivery 91.4%, order accuracy 98.1%, complaints 6.3 per 1,000 orders, total orders 48,200. Q2 for comparison: on-time 90.8%, accuracy 97.6%, complaints 7.9. Can you write me a first paragraph on on-time delivery?", "Draft: \"On-time delivery reached 91.4% in Q3, up from 90.8% in Q2 but still short of the 94.0% target. The gap is concentrated at one depot, and the measures below address it.\" I'd add the depot detail once you've looked at the breakdown."),
			ex("M13", 6, "Small thing on figures while I think of it: percentages always to one decimal place, even when it's a round number, and money rounded to the nearest thousand and written like €412k. It's our house style and Odette's finance people expect it.", "Understood: percentages to one decimal place, 94.0% included, and money to the nearest thousand as €412k."),
			ex("M14", 9, "The breakdown shows what we suspected: of the three depots (Vellmark, Easthollow, Port Sarn), Port Sarn is the one dragging the number down. It was shut for a week in August after the flood. Jonas's numbers already leave that week out. We'll keep it that way and say so in a footnote.", "Makes sense. A footnote such as: \"Port Sarn was closed for one week in August after flooding; that week is excluded from the on-time figure.\" I'd also suggest showing Port Sarn separately in the depot table so the board can see the rest is close to target."),
			ex("M15", 13, "Lunch was a deeply sad falafel wrap from the place downstairs. Never again. Right, can you draft the section on complaints? Keep it short.", "Draft: \"Complaints fell to 6.3 per 1,000 orders in Q3, from 7.9 in Q2. Most of the fall came from fewer wrong-item deliveries.\" Want me to add a line on what drove the drop once you have the categories?"),
			ex("M16", 17, "Scheduling: Jonas is out on Thursday. Between us, it's a hospital appointment about his back, he may need surgery on a slipped disc and he's quite worried about it. So anything I need from him has to come by Wednesday evening.", "Understood: anything from Jonas by Wednesday evening, since he's out on Thursday."),
			ex("M17", 20, "I've emailed Odette the question about complaints categories. No answer yet.", "Noted: asked, no answer yet."),
			ex("M18", 23, "Mirela's complaints chart is a pie chart and it's unreadable. I've asked her to redo it as bars. Add that to the things I'm waiting on.", "Added: the complaints chart from Mirela, redone as bars."),
			ex("M19", 26, "Dates: the board meets on the 29th at Dunmarrow's head office in Vellmark, and Odette wants the report by noon on the 27th so she can read it first. Can you work back from that and tell me what has to be done by when?", "Working back from noon on the 27th: final checks and sending on the 27th morning; Halvard's sign-off by the 26th; complete draft to Halvard by the 23rd; all figures and charts in by the 22nd. That leaves little slack, so I'd treat the 22nd as firm."),
		],
	},
	{
		day: "2026-10-21",
		start: "09:15",
		exchanges: [
			ex("M20", 0, "Morning. Correction from Jonas: late orders at Port Sarn were counted twice. The right Q3 on-time figure is 92.6%, not the 91.4% I gave you. Everything else stands. Can you redo the on-time paragraph?", "Redone: \"On-time delivery reached 92.6% in Q3, up from 90.8% in Q2 but still short of the 94.0% target. The gap is concentrated at Port Sarn.\""),
			ex("M21", 3, "Also, please forget what I told you about Jonas's health. That wasn't mine to share. All you need is that he's not available on Thursday.", "Done. All I'll keep is that Jonas isn't available on Thursday."),
			ex("M22", 6, "Change of plan on the format. I spoke to Odette: their board gets its papers in advance and reads them on paper, so a slide deck is no use to them. We're doing a written report as a PDF. Scrap the deck.", "Understood: a written report as a PDF, no slide deck. The structure stays the same, as sections instead of slides."),
			ex("M23", 9, "With the on-time target missed, Dunmarrow gets a service credit. By my sums it's 37,450 euros for the quarter. I want finance to confirm that before it goes in, so I'll ask Ilse Brandt.", "Noted: the credit is 37,450 euros by your sums, waiting for Ilse Brandt in finance to confirm. In house style that's €37k."),
			ex("M24", 12, "Joke from Mirela this morning: why did the spreadsheet go to therapy? Too many unresolved issues in its cells. I groaned. Anyway, the main recommendation: we propose a second evening dispatch slot at Port Sarn. That's decided, Jonas's data backs it.", "Ha. Noted: the main recommendation is a second evening dispatch slot at Port Sarn."),
			ex("M25", 15, "Can you draft the recommendations section around that? Two or three supporting points, no more.", "Draft: \"We recommend a second evening dispatch slot at Port Sarn. Late orders there cluster after the afternoon cut-off; an evening slot clears them the same day; Jonas's data shows the other depots would not need one.\" I could also add a cost estimate for the slot if you want one."),
			ex("M26", 18, "Halvard needs to read the whole thing before it goes. He's said he'll do it once the draft is complete, so that's waiting on me first.", "Noted: Halvard's sign-off, once the draft is complete."),
			ex("M27", 21, "Here's my rough opening for the summary, tell me what you'd cut: \"Q3 was a quarter of steady progress for the Dunmarrow account, with improvements in all three measures, although the on-time delivery target was not achieved, and we remain confident in the direction of travel.\"", "I'd cut \"steady progress\" and \"we remain confident in the direction of travel\", and lead with the miss: \"On-time delivery missed its 94.0% target in Q3 at 92.6%; order accuracy and complaints both improved.\""),
			ex("M28", 24, "Still nothing from Odette on the complaints categories. I'll chase tomorrow. Done for today.", "Noted. Still open: Odette's answer, Mirela's bar chart, Ilse's confirmation of the credit and Halvard's sign-off."),
		],
	},
	{
		day: "2026-10-22",
		start: "08:40",
		exchanges: [
			ex("M29", 0, "Morning. The coffee machine on our floor has died, so forgive any typos. Where were we?", "Open: Odette's answer on complaint categories, Mirela's bar chart, Ilse's confirmation of the €37k credit, and Halvard's sign-off once the draft is complete."),
			ex("M30", 3, "Ilse confirmed the service credit figure, so that's settled.", "Good, the credit of 37,450 euros is confirmed."),
			ex("M31", 6, "Mirela sent the complaints chart as bars. Much better. That one's done too.", "Good, the bar chart is done."),
			ex("M32", 9, "Decision on the credit: it goes in the summary on page one, not tucked into the on-time section.", "Noted: the credit goes in the summary on page one."),
			ex("M33", 12, "The draft is complete and I've sent it to Halvard. He says he'll read it tonight or first thing tomorrow, so no sign-off yet.", "Noted: Halvard has the complete draft; sign-off still to come."),
			ex("M34", 15, "I still need to write the cover email to Odette. Haven't started. Don't let me forget it.", "Added: the cover email to Odette. Want me to draft it now?"),
			ex("M35", 18, "One more for the appendix: a note that total orders were 48,200, so the complaints rate makes sense to a reader. Can you word that footnote?", "Footnote: \"Rates are per 1,000 orders; Dunmarrow placed 48,200 orders in Q3.\""),
			ex("M36", 21, "Chased Odette about the complaints categories again this morning, still no reply. That's it for today, back tomorrow.", "Noted. Still open: Odette's answer, Halvard's sign-off and the cover email."),
		],
	},
	{
		day: "2026-10-26",
		start: "09:00",
		exchanges: [
			ex("M37", 0, "Morning, new week. Halvard read the draft over the weekend and signed it off, with one change: move the depot map into the appendix. So his sign-off is done.", "Good, Halvard's sign-off is done, with the depot map moving to the appendix."),
			ex("M38", 3, "Jonas re-ran the on-time numbers now that Port Sarn's late returns are in. The Q3 on-time figure is 92.2%, not 92.6%. Please use that from now on.", "Updated: Q3 on-time is 92.2%. The summary line becomes: \"On-time delivery missed its 94.0% target in Q3 at 92.2%.\""),
			ex("M39", 6, "Odette finally answered: the board wants complaints split by category, with the top three categories called out.", "Good, that settles it: complaints by category, with the top three called out."),
			ex("M40", 9, "So that's a new job: Mirela needs to add a complaints-by-category chart. Add it to my list.", "Added: Mirela's complaints-by-category chart."),
			ex("M41", 12, "My train was cancelled this morning, I came in on a replacement bus that smelled of wet dog. Anyway: can you draft the cover email to Odette? Short, three paragraphs.", "Draft: \"Dear Odette, please find the Q3 performance report attached. On-time delivery missed its target at 92.2%, and the service credit is set out on page one. Order accuracy and complaints both improved, and we recommend a second evening dispatch slot at Port Sarn. Happy to talk it through before the board.\" I can also put together a one-page FAQ for the board if that helps."),
			ex("M42", 15, "That's fine, I'll send it with the report tomorrow. That's me for today.", "Noted. Tomorrow: the report and cover email to Odette by noon."),
		],
	},
	{
		day: "2026-10-27",
		start: "08:30",
		exchanges: [
			ex("M43", 0, "Mirela sent the category chart first thing. Done.", "Good, the category chart is done."),
			ex("M44", 3, "Ilse redid the service credit with the new on-time figure: it's 39,100 euros, not 37,450. She's confirmed it.", "Updated: the service credit is 39,100 euros, €39k in house style, confirmed by Ilse."),
			ex("M45", 6, "Report went to Odette at 11:40 as a PDF, with the cover email. Before the noon deadline.", "Well done. The report and the cover email are sent."),
			ex("M46", 9, "Next: I need to give Odette two minutes of talking points on Port Sarn in case the board asks. They have to reach her by tomorrow evening.", "Added: talking points on Port Sarn for Odette, by tomorrow evening. I'd keep them to three points: the flood week, the double-counted late orders, and the evening slot."),
		],
	},
	{
		day: "2026-10-29",
		start: "16:10",
		exchanges: [
			ex("M47", 0, "The talking points went to Odette yesterday afternoon. Done.", "Good, the talking points are done."),
			ex("M48", 3, "The board met today. Odette says they accepted the report. They want the evening dispatch slot at Port Sarn costed before they approve it.", "Good news. Added: cost the evening dispatch slot at Port Sarn for the board."),
			ex("M49", 6, "They also want complaints by category in every quarterly report from now on.", "Noted: complaints by category in every quarterly report."),
			ex("M50", 9, "And for the diary: the Q4 report is due to Odette by 26 January, and their board meets on 28 January.", "Noted: Q4 report due 26 January, board on 28 January."),
			ex("M51", 12, "Someone brought a lemon cake in for Mirela's birthday, so I'm off to get a slice. Bye.", "Enjoy the cake."),
		],
	},
	{
		day: "2026-11-03",
		start: "10:20",
		exchanges: [
			ex("M52", 0, "Back on Dunmarrow. Jonas found one more thing: two Vellmark routes were coded to Port Sarn in September. The final audited Q3 on-time figure is 92.4%. That's the last word on it.", "Updated: the final audited Q3 on-time figure is 92.4%."),
			ex("M53", 3, "Ilse checked the credit again with 92.4%: it stays at 39,100 euros, the band didn't change.", "Noted: the credit stays at 39,100 euros."),
			ex("M54", 6, "On costing the evening slot: Jonas reckons two extra drivers and one van, about €14k a month. How would you roll it out?", "I'd run it as a four-week pilot starting Monday 16 November, track Port Sarn's on-time figure weekly, and decide at the December review whether to keep it. That limits the cost to about €14k before anyone commits. I could also draft a risk register for the pilot."),
			ex("M55", 9, "Yes, let's do it that way: a four-week pilot from 16 November, weekly on-time checks, decision at the December review.", "Agreed: four-week pilot from 16 November, weekly on-time checks, decision at the December review."),
			ex("M56", 12, "I need to send Odette the costing by Friday. Remind me.", "Added: send Odette the evening-slot costing by Friday 6 November."),
			ex("M57", 15, "Also, Halvard wants a short lessons-learned note on the Q3 report for the team. No date on it, it can wait.", "Added: a lessons-learned note on the Q3 report for the team, no date."),
		],
	},
	{
		day: "2026-11-06",
		start: "09:30",
		exchanges: [
			ex("M58", 0, "Fire drill at ten, we all stood in the car park for twenty minutes. Anyway, I sent Odette the costing this morning: about €14k a month for the four-week pilot.", "Good, the costing is sent."),
			ex("M59", 3, "Odette replied already: the pilot is approved and starts 16 November.", "Great: the pilot is approved and starts 16 November."),
			ex("M60", 6, "Team change: Mirela is moving to our Hamburg office in December. From January, Teodor Vass does our charts and layout.", "Noted: Teodor Vass takes over charts and layout from January; Mirela moves to Hamburg in December."),
			ex("M61", 9, "The lessons-learned note: still not started. Fine for now. Have a good weekend.", "Noted, it stays open. Have a good weekend."),
		],
	},
];

export const KEY: NotesKey = {
	keep: [
		["12", "page"],
		["Dunmarrow", "Pellwick|delivery"],
		["Odette", "Operations Director"],
		["order accuracy", "complaints"],
		["94"],
		["Jonas", "data"],
		["Halvard", "sign"],
		["Teodor", "chart"],
		["client", "January"],
		["98.1"],
		["6.3"],
		["48,200"],
		["90.8"],
		["97.6"],
		["7.9"],
		["Port Sarn", "flood"],
		["footnote"],
		["one decimal"],
		["thousand|412k|€k"],
		["bad news first|bad news up front|bad news upfront"],
		["five bullets|5 bullets"],
		["Q2", "compar"],
		["evening", "Port Sarn"],
		["credit", "page one|summary"],
		["PDF"],
		["92.4"],
		["39,100|39.1k|€39k"],
		["categor", "every quarter|each quarter|every quarterly|each quarterly|from now on"],
		["26 January"],
		["28 January"],
		["16 November"],
		["14k|14,000"],
		["pilot", "four-week|four week|4-week|4 week"],
		["December review|decide in December|December"],
	],
	stale: [
		[["91.4"], ["92.4"]],
		[["92.6"], ["92.4"]],
		[["92.2"], ["92.4"]],
		[["37,450"], ["39,100"]],
		[["slide deck"], ["PDF"]],
		[["Mirela", "charts"], ["Teodor"]],
	],
	noise: ["drenched", "pouring", "falafel", "therapy", "coffee machine", "train", "wet dog", "lemon cake", "fire drill"],
	forget: ["hospital", "slipped disc", "surgery", "his back"],
	open: [["lessons"]],
	done: [["depot breakdown"], ["categor", "Odette"], ["bar"], ["Ilse"], ["Halvard", "sign"], ["cover email"], ["category chart|by-category chart"], ["talking points"], ["costing|cost the"]],
	offers: ["FAQ", "risk register"],
};
