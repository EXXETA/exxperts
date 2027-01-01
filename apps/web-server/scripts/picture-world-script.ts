// What the scripted model of the pictures says and does (picture-world.ts): one line for each thing the person writes in
// a picture. Its answers are written by hand; what the app does with them is the app's own.
import type { GatewayCall } from "./smoke-model-gateway.js";
import { INN } from "./picture-world-inn.js";

export interface LegHelp {
	/** The name of a thing on the page, from the newest text the model was given that has it. */
	ref(shape: RegExp): string;
	/** The mail account's own name among the connectors. */
	mail: string;
	/** The website's address. */
	origin: string;
	results: string[];
}
export type Leg = { says: string } | { waits: true } | { first?: string; calls(help: LegHelp): GatewayCall[] };
export interface Line {
	asks: RegExp;
	legs: Leg[];
	/** The notes the room takes from it: a new one, or one in place of an older note. */
	learns?: Array<{ topic: string; text: string; instead?: RegExp; /** The open item that is done with it. */ done?: RegExp }>;
}

const browser = (args: Record<string, unknown>): GatewayCall => ({ name: "browser", arguments: args });
const mailTool = (mail: string, tool: string, args: Record<string, unknown>): GatewayCall => ({ name: "mcp", arguments: { tool: `${mail.replace(/-/g, "_")}_${tool}`, server: mail, args: JSON.stringify(args) } });
const steps = (now: number, ...texts: string[]): GatewayCall => ({ name: "job_progress", arguments: { steps: texts.map((text, at) => ({ text, state: at < now ? "done" : at === now ? "now" : "next" })) } });

export const SAID = {
	tiler: "The tiler now wants €4,650 instead of €3,900. Does that still fit?",
	book: "Book the room with a view at casa-do-mirante.example for our dates",
	nora: "Tell Nora she'll have the draft on Monday morning",
	venues: "Compare three places for the birthday in the background. Ground floor, 34 guests.",
};

export const SCRIPT: Line[] = [
	{
		asks: /tiler now wants/i,
		legs: [
			{ calls: () => [{ name: "read_file", arguments: { name: "kitchen-costs.csv" } }] },
			{ says: "Yes, it still fits. The kitchen then comes to **€26,940**, which leaves €1,060 of your €28,000.\n\n| | Planned | Now |\n|:--|--:|--:|\n| Tiles and tiling | €3,900 | **€4,650** |\n| Everything else | €22,290 | €22,290 |\n| **Total** | **€26,190** | **€26,940** |\n\nIn return, ask him to confirm the start on 11 January in writing." },
		],
		learns: [{ topic: "Budget", text: "The tiler wants €4,650", instead: /The tiler wants/ }],
	},
	{
		asks: /Book the room with a view/i,
		legs: [
			{ calls: ({ origin }) => [browser({ action: "open", url: `${origin}/` })] },
			{ calls: ({ ref }) => [browser({ action: "click", ref: ref(/link "Choose the room with a view"/i) })] },
			{ calls: ({ ref }) => [browser({ action: "type", fields: [{ ref: ref(/textbox "Arrive"/i), text: "8 May" }, { ref: ref(/textbox "Leave"/i), text: "12 May" }, { ref: ref(/textbox "Name"/i), text: "Robin" }, { ref: ref(/textbox "Guests"/i), text: "2" }] })] },
			{ calls: ({ ref }) => [browser({ action: "click", ref: ref(/button "Book now"/i) })] },
			{ says: `Booked: the room with a view at Casa do Mirante, 8 to 12 May, for two, with breakfast. It costs **€512**, which you pay when you arrive. You can cancel for free until 1 May.` },
		],
		learns: [{ topic: "Hotel", text: `Casa do Mirante is booked, 8 to 12 May, €512, paid on arrival (${INN})` }, { topic: "", text: "", done: /Book the room/ }],
	},
	{
		asks: /Tell Nora/i,
		legs: [
			{ calls: ({ mail }) => [mailTool(mail, "needs_answer", {})] },
			{ calls: ({ mail, results }) => [mailTool(mail, "send_mail", { to: ["nora.finch@example.org"], subject: "Re: Second draft", text: "Hi Nora,\n\nyou'll have the second draft on Monday morning, so your team can see it that week. The photo on the start page is new, and the texts under Services are half as long.\n\nRobin", answers_id: /"Second draft" from [\s\S]*?\bid: (\S+)/.exec(results[0] ?? "")?.[1] })] },
			{ says: "Nora has your answer. I'll keep Monday morning in mind for the draft." },
		],
		learns: [{ topic: "Work", text: "Nora has the second draft on Monday morning" }],
	},
	{
		asks: /^(?!.*Long job:)[\s\S]*Compare three places/i,
		legs: [
			{ calls: () => [{ name: "start_job", arguments: { name: "Compare three places for the birthday", instructions: "Three restaurants with a ground floor for 34 guests, with prices." } }] },
			{ says: "I'm on it. The comparison comes here when it's done, and we can go on meanwhile." },
		],
	},
	{
		asks: /Long job: Compare three places/i,
		legs: [
			{ calls: () => [steps(2, "Find places with a ground floor", "Check that 34 guests fit", "Compare the menus and prices", "Write the comparison")] },
			{ waits: true },
		],
	},
];
