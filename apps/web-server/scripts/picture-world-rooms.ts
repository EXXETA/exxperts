// The rooms of the made-up person in the pictures (picture-world.ts): what they know, what was said, and what they do by
// themselves. Every name, amount and address is invented; mail addresses end in example.org, which nobody can own.
import { samplePdf } from "./everyday-mail-stand-in.mjs";

export interface PictureRoom {
	name: string;
	/** Notes by topic. */
	notes: Record<string, string[]>;
	/** Open items. */
	open?: string[];
	/** What was said so far, oldest first: the person's words, the room's. */
	chat: Array<[string, string]>;
	/** How long ago the last answer came. */
	minutesAgo: number;
	/** A door picked by hand; without one the app gives the room a door that fits its name. */
	door?: { colour: string; sign: { is: string; name?: string; text?: string } };
	files?: Record<string, string>;
	/** Mail and calendar are on in this room. */
	mail?: boolean;
}

export const KITCHEN_COSTS = "Item,Planned,Now\nCupboards,11900,11900\nWorktop,3400,3400\nTiles and tiling,3900,3900\nPlumbing and power,6990,6990\nTotal,26190,26190\n";

export const ROOMS: PictureRoom[] = [
	{
		name: "Kitchen renovation",
		minutesAgo: 34,
		door: { colour: "#d2691e", sign: { is: "symbol", name: "cooking pot" } },
		notes: {
			Budget: ["The kitchen may cost €28,000 at most", "The tiler wants €3,900"],
			Plan: ["The tiler starts on Monday 11 January", "The plumber changes the shut-off valve before the tiles go on"],
			Choices: ["Oak worktop, matt white cupboards"],
		},
		open: ["Choose the lamp over the table"],
		chat: [
			["The plumber was here. The shut-off valve behind the sink leaks.", "Then the valve comes first. Ask him to change it this week, so the tiler can still start on 11 January."],
			["He comes tomorrow at 8. Oak for the worktop, by the way, and matt white cupboards.", "Good, both are settled. With oak you are at **€26,190** of your €28,000, and only the lamp over the table is still to choose."],
		],
		files: { "kitchen-costs.csv": KITCHEN_COSTS },
	},
	{
		name: "Lisbon in May",
		minutesAgo: 95,
		door: { colour: "#0f8285", sign: { is: "symbol", name: "airplane tilt" } },
		notes: {
			Trip: ["8 to 12 May, two people", "Flights are booked, landing at 14:20"],
			Hotel: ["A quiet street, with breakfast", "At most €140 a night"],
		},
		open: ["Book the room"],
		chat: [["Which part of town is quiet but still close to everything?", "Graça. It sits on the hill above Alfama, ten minutes by tram from the centre, and the streets behind the viewpoint are calm at night."]],
	},
	{
		name: "Weekly report",
		minutesAgo: 170,
		door: { colour: "#4a63d8", sign: { is: "symbol", name: "chart line up" } },
		notes: {
			Report: ["Goes to the board on Fridays at 10:00", "One page: sales first, then support"],
			"How you like it": ["Keep it to five sentences and one table"],
		},
		chat: [["Is the draft for Friday ready?", "Yes, one page. Sales are up 4 % on last week, support answered 212 tickets. Two numbers for the west region are still missing."]],
	},
	{
		name: "Client Harbour & Finch",
		minutesAgo: 260,
		mail: true,
		door: { colour: "#2a3a78", sign: { is: "letters", text: "HF" } },
		notes: {
			People: ["Nora Finch decides, Jules only reviews"],
			Work: ["New website, 12 pages, texts included", "They want everything as PDF"],
		},
		open: ["Send Nora the second draft"],
		chat: [["What did Nora want changed?", "Three things: a warmer photo on the start page, shorter texts under Services, and the phone number at the top of every page."]],
	},
	{
		name: "Mum's 70th birthday",
		minutesAgo: 60 * 21,
		door: { colour: "#c8508f", sign: { is: "symbol", name: "confetti" } },
		notes: { Party: ["Saturday 13 February, 34 guests", "Aunt Rosa can't climb stairs"] },
		open: ["Ask the restaurant about the ground floor"],
		chat: [["Who still has to answer?", "Six people: the two families from Basel, and Uncle Ben. I'd remind them this weekend, so the restaurant gets its number in time."]],
	},
	{
		name: "Tax return",
		minutesAgo: 60 * 27,
		door: { colour: "#1d8a57", sign: { is: "symbol", name: "coins" } },
		notes: { Tax: ["The deadline is 31 March", "Childcare receipts are in the blue folder"] },
		open: ["Get the interest statement from the bank"],
		chat: [["What is still missing?", "Only the interest statement from your bank. Everything else is in the folder, and the deductions are worked out."]],
	},
	{
		name: "Garden",
		minutesAgo: 60 * 52,
		door: { colour: "#74801c", sign: { is: "symbol", name: "flower tulip" } },
		notes: { Garden: ["The roses are cut in March", "The hedge may be 1.80 m high at most"] },
		chat: [["When do the tulip bulbs go in?", "By the end of the month, as long as the ground isn't frozen. Twice as deep as the bulb is high."]],
	},
	{
		name: "Learning Portuguese",
		minutesAgo: 60 * 74,
		door: { colour: "#8a55c7", sign: { is: "symbol", name: "graduation cap" } },
		notes: { Course: ["Exam A2 on 20 March", "Twenty minutes every morning"] },
		chat: [["Test me on ordering in a café", "Com certeza! You walk in and want a coffee and a custard tart. What do you say?"]],
	},
];

export const TASKS = [
	{ room: "Weekly report", name: "Draft the weekly report", schedule: "0 0 9 * * 5", prompt: "Draft this week's report from the notes and the newest numbers, one page." },
	{ room: "Client Harbour & Finch", name: "What needs an answer", schedule: "0 30 8 * * 1-5", prompt: "Look through the mails and say which ones need an answer today." },
	{ room: "Learning Portuguese", name: "Ten new words", schedule: "0 30 7 * * 1-5", prompt: "Give me ten new words with a sentence each." },
	{ room: "Garden", name: "Frost tonight?", schedule: "0 0 17 * * *", prompt: "Tell me only if there will be frost tonight." },
];

const me = (address: string) => `Robin <${address}>`;
export const MAILS = (now: number, address: string) => {
	const ago = (hours: number) => new Date(now - hours * 3_600_000);
	return [
		{ from: "Nora Finch <nora.finch@example.org>", to: me(address), subject: "Second draft", date: ago(4), messageId: "<draft-2@example.org>", text: "Hi Robin,\n\nwhen can we see the second draft? We'd like to show it to the team next week.\n\nNora", files: [] },
		{ from: "Jules Harbour <jules@example.org>", to: me(address), subject: "Photos for the start page", date: ago(9), text: "Hello Robin,\n\nhere are the three photos. Which one do you want to use?\n\nJules", files: [{ name: "Photos.pdf", type: "application/pdf", content: samplePdf(["Three photos for the start page"]) }] },
		{ from: "Paper & Pen <news@shop.example.org>", to: me(address), subject: "20% off until Sunday", date: ago(6), headers: { "List-Unsubscribe": "<https://shop.example.org/stop>", Precedence: "bulk" }, html: "<h1>Sale!</h1>" },
	];
};
export const SENT = (now: number, address: string) => [
	{ from: me(address), to: "Nora Finch <nora.finch@example.org>", subject: "First draft", date: new Date(now - 8 * 86_400_000), messageId: "<draft-1@example.org>", text: "Hi Nora,\n\nhere is the first draft.\n\nRobin" },
];
