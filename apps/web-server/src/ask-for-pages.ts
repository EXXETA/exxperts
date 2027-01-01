/**
 * One question for every website an answer or a job needs. A model opens one page after another, and each new site stops it
 * until the person answers: ten programs to compare were ten questions. So it works out its pages first and asks for all of
 * them at once, on the card that any page's question has, with every address whole.
 *
 * What the yes opens is what the card shows and no more, for as long as a single page's yes would hold; a no covers all of it
 * as well. A site that wasn't on a card asks again. The long jobs' side is room-jobs/ask-to-open.ts, the chat's is here.
 */
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { Type } from "typebox";
import { asksPerson, carriedTogether, MADE_UP_ADDRESS } from "./carried-question.js";
import type { CarriedWords } from "./carried-words.js";
import { ASK_TO_OPEN_TOOL_NAME } from "./persistent-room-tool-policy.js";
import { addAlsoAllowedSite, type AlsoAllowedSite, type AnswerSites, coversSite, readAlsoAllowed } from "./room-box/also-allowed.js";
import { NOBODY_TO_OPEN_PAGE } from "./room-box/card-text.js";
import { judgeWebAddress, type NamesFrom, PAGES_ON_A_CARD, sentOnFrom, type WebAddressVerdict, type WebReaderQuestions } from "./room-web-reader.js";
import { QuestionDeclined } from "./web-ui-context.js";

type Branch = Parameters<typeof judgeWebAddress>[1];
export type Page = AlsoAllowedSite & { address: string };
export type AskQuestions = { canAsk?(): boolean; askSite(card: { host: string; port: number; lasting: boolean; address: string; others?: string[]; from?: string; carried?: CarriedWords; freeNow?: () => boolean }, apply: Parameters<WebReaderQuestions["askSite"]>[1], signal?: AbortSignal): ReturnType<WebReaderQuestions["askSite"]> };

/** What holds the answers: the running answer, or a long job. */
export interface PagesHolder {
	roomId: string;
	questions: AskQuestions;
	/** The room is on Auto, where pages open without a question. */
	free(): boolean;
	/** What an address tells its site that the person didn't, which asks also on Auto (room-carries.ts). */
	carries?(address: string, branch: Branch): CarriedWords | null;
	/** What the page is without a question, by the same rule as opening it. */
	judge(address: string, branch: Branch): WebAddressVerdict;
	/** Got a no here already. */
	refused(page: Page): boolean;
	/** The yes, for these sites and as long as this holder lasts. */
	open(pages: readonly Page[]): void;
	refuse(pages: readonly Page[]): void;
	/** Told of each call, before anything is asked. */
	called?(): void;
	/** Why no more cards may come now, in words for the model. */
	enough?(): string | undefined;
}

export function askForPagesTool(description: string, holder: PagesHolder): ToolDefinition<any, any> {
	return {
		name: ASK_TO_OPEN_TOOL_NAME,
		label: "ask to open pages",
		description,
		parameters: Type.Object({
			addresses: Type.Array(Type.String(), { minItems: 1, maxItems: PAGES_ON_A_CARD, description: "The whole https address of each page, one for each site at least, the most useful first" }),
		}),
		execute: async (_id: string, params: { addresses: string[] }, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: { sessionManager?: { getBranch?(): Branch } } | undefined) => {
			holder.called?.();
			const open: string[] = [], shut: string[] = [], never: string[] = [], ask: Page[] = [], told: CarriedWords[] = [];
			const branch = ctx?.sessionManager?.getBranch?.() ?? [];
			for (const raw of new Set(params.addresses.slice(0, PAGES_ON_A_CARD).map((address) => address.trim()))) {
				const verdict = holder.judge(raw, branch);
				if (verdict.kind === "refused") never.push(`${raw.slice(0, 200)}: ${verdict.reason}`);
				else if (verdict.kind === "free") open.push(raw);
				else {
					const carried = holder.free() ? holder.carries?.(raw, branch) ?? null : null;
					if (holder.refused(verdict)) shut.push(raw);
					else if (holder.free() && !carried) open.push(raw);
					else if (carried && !asksPerson(carried)) never.push(`${raw.slice(0, 200)}: ${MADE_UP_ADDRESS}`);
					else if (!ask.some((page) => page.address === verdict.address)) {
						if (carried) told.push(carried);
						ask.push({ host: verdict.host, port: verdict.port, address: verdict.address });
					}
				}
			}
			const [first, ...others] = ask;
			const nobody = holder.questions.canAsk?.() === false;
			const closed = first && (nobody ? NOBODY_TO_OPEN_PAGE : holder.enough?.());
			if (closed) never.push(...ask.map(({ address }) => `${address}: ${closed}`));
			else if (first) {
				const { choice } = await holder.questions.askSite({ host: first.host, port: first.port, lasting: true, address: first.address, ...(told.length > 0 ? { carried: carriedTogether(told) } : {}), freeNow: () => holder.free() && ask.every(({ address }) => !holder.carries?.(address, branch)), ...(others.length > 0 ? { others: others.map(({ address }) => address) } : sentOnFrom(branch, first.address)) }, (wanted, answeredBy) => {
					holder.open(ask);
					// Only the computer may give a yes that lasts, as for a single page.
					if (wanted !== "room" || answeredBy !== "computer") return "once";
					for (const { host, port } of ask) addAlsoAllowedSite(holder.roomId, host, port);
					return "room";
				}, signal).catch((error: unknown) => {
					// A message sent instead of an answer is a no; a Stop is none, and ends the call.
					if (error instanceof QuestionDeclined) return { choice: "decline" as const };
					throw error;
				});
				if (choice === "decline") holder.refuse(ask);
				(choice === "decline" ? shut : open).push(...ask.map(({ address }) => address));
			}
			const list = (words: string, addresses: string[]) => (addresses.length > 0 ? [`${words}\n${addresses.map((address) => `- ${address}`).join("\n")}`] : []);
			return {
				content: [{ type: "text" as const, text: [
					...list("You may open these now with fetch_url, and other pages of these sites when you need them:", open),
					...list("The person said no to these. Don't open them or variants of them, go on without, and say in the result what is missing:", shut),
					...list("These can't be opened:", never),
				].join("\n\n") }],
				// Read by the page, so its row says a no also after a reload.
				details: { asked: ask.length, ...(open.length > 0 ? {} : shut.length > 0 ? { notOpened: "declined" } : first && nobody ? { notOpened: "nobody" } : {}) },
			};
		},
	};
}

/* THE CHAT */

/** Cards with several pages in one answer; more than these are a loop. */
const CARDS_PER_ANSWER = 4;

/** What one answer has asked and been refused, gone with it. */
interface Asked { refused: AlsoAllowedSite[]; cards: number; nudges: number; /** The answer's message that was last told to ask for all pages: its other calls are told the same. */ toldIn?: string; /** A page got a card of its own since. */ single: boolean }
const askedIn = new WeakMap<AnswerSites, Asked>();
function askedOf(answer: AnswerSites): Asked {
	let asked = askedIn.get(answer);
	if (!asked) askedIn.set(answer, asked = { refused: [], cards: 0, nudges: 0, single: false });
	return asked;
}

/** Sites this answer got a no for on a card with several pages. */
export const refusedInAnswer = (answer: AnswerSites): readonly AlsoAllowedSite[] => askedOf(answer).refused;

/** A no on a card with several pages covers their sites, not only these addresses. */
export const refuseInAnswer = (answer: AnswerSites, sites: readonly AlsoAllowedSite[]): void => void askedOf(answer).refused.push(...sites.map(({ host, port }) => ({ host, port })));

const ASK_FOR_ALL = `Not opened yet: this page needs the person's yes. If this answer needs pages of other sites too, work out all of them now and ask for them in one ${ASK_TO_OPEN_TOOL_NAME} call, this one included, then open them. If it is only this page, call fetch_url with it once more.`;
const ASK_FOR_THE_REST = `Not opened yet: this is one more site that needs the person's yes, and each one stops them. Work out every page you still need and ask for all of them in one ${ASK_TO_OPEN_TOOL_NAME} call, this one included.`;

/**
 * What the chat reads in place of a card for one page, so that it asks for all of them together: at the answer's first such
 * page, and once more when it comes with a second one after a card of its own. Every other time the page gets its card.
 */
export function askForAllFirst(answer: AnswerSites, branch: Branch): string | undefined {
	const asked = askedOf(answer);
	const message = [...branch].reverse().find((entry) => entry.type === "message" && entry.message?.role === "assistant") as { id?: string } | undefined;
	const words = asked.nudges < 2 ? ASK_FOR_ALL : ASK_FOR_THE_REST;
	if (asked.toldIn !== undefined && asked.toldIn === (message?.id ?? "")) return words;
	if (asked.nudges === 0 || (asked.nudges === 1 && asked.single)) {
		asked.nudges += 1;
		asked.toldIn = message?.id ?? "";
		return asked.nudges < 2 ? ASK_FOR_ALL : ASK_FOR_THE_REST;
	}
	asked.toldIn = undefined;
	asked.single = true;
	return undefined;
}

/** The chat's tool. The yes is the running answer's, as a single page's is, and ends with it. Never made for a shared server, where a yes opens one call. */
export function createChatAskToOpenTool(input: { roomId: string; questions: AskQuestions; answer(): AnswerSites; free(): boolean; carries: PagesHolder["carries"] }): ToolDefinition<any, any> {
	const { roomId, questions, answer, free, carries } = input;
	return askForPagesTool(`Ask the person once for all web pages this answer needs. Pages they named and search results open without asking. When you need pages of several other sites, list them all here in one call before the first fetch_url, so they are asked once and not for each site. Then read them with fetch_url.`, {
		roomId,
		questions,
		free,
		carries,
		judge: (address, branch) => {
			const sites = answer(), after = sites.messagesAfter();
			const names: NamesFrom = after === undefined ? "last" : { after };
			const verdict = judgeWebAddress(address, branch, readAlsoAllowed(roomId).sites, names);
			// One got by an earlier yes in this answer is open, but not one that got a no.
			return verdict.kind === "card" && sites.pagesReach(verdict) && !sites.pageDeclined(verdict.address) ? { ...verdict, kind: "free", by: "site" } : verdict;
		},
		refused: (page) => answer().pageDeclined(page.address) || coversSite(refusedInAnswer(answer()), page),
		open: (pages) => { for (const page of pages) answer().give(page, "pages"); },
		refuse: (pages) => {
			for (const page of pages) answer().declinePage(page.address);
			refuseInAnswer(answer(), pages);
		},
		called: () => { const asked = askedOf(answer()); asked.nudges = Math.max(asked.nudges, 1); asked.toldIn = undefined; asked.single = false; },
		enough: () => (++askedOf(answer()).cards > CARDS_PER_ANSWER ? "The person was asked several times in this answer already. Go on without it, and say what is missing." : undefined),
	});
}
