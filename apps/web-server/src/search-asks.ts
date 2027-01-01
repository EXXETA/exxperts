/**
 * The question before a web search tells the search engine a word from the person's files, mail or notes. A search is no
 * page, so nothing asked before it: a job that had read a private file sent a word of it to the search engine six times,
 * and then asked before it opened a page with that same word.
 *
 * Asked once for each word. A yes holds for it in the whole chat, since the search engine has been told it by then, or
 * until the job is done; a no holds for the answer. Allow for this room ends the questions there (search-asks-setting.ts).
 *
 * It judges the room's own search (web_search) alone, whoever is asked (company-search.ts too). An AI whose company
 * searches inside its answer does so where no question reaches, so that search stands down once the chat holds something
 * private (native-provider-search.ts).
 */
import { resolveWebSearchSettings } from "../../../pi-package/extensions/web-search/index.js";
import type { SearchCompany } from "../../../pi-package/extensions/web-search/search-names.js";
import { searchEngineName, searchEnginesAhead } from "./carried-question.js";
import { type CarriedWords, searchKeys, wordsSearched } from "./carried-words.js";
import type { SiteChoice } from "./room-box/box-session.js";
import { isSharedServer } from "./server-hooks.js";
import { QuestionDeclined, type SiteApply } from "./web-ui-context.js";
import type { BranchEntry } from "./room-web-reader.js";

/** The words the person said yes or no to, as long as that holds. */
export interface SearchedWords { allowed: Set<string>; refused: Set<string> }
export const noSearchedWords = (): SearchedWords => ({ allowed: new Set(), refused: new Set() });
const byAnswer = new WeakMap<object, SearchedWords>();
/** Those of one answer in the chat. */
export function searchedWordsIn(answer: object): SearchedWords {
	const words = byAnswer.get(answer) ?? noSearchedWords();
	byAnswer.set(answer, words);
	return words;
}

export interface SearchQuestions {
	canAsk?(): boolean;
	askSearch(card: { engine: string; query: string; carried: CarriedWords; lasting: boolean }, apply: SiteApply): Promise<SiteChoice>;
}

const quoted = (words: readonly string[]): string => (words.length > 0 ? words.map((word) => `“${word}”`).join(", ") : "words that look like a code");
const without = (words: readonly string[]): string => `Search again without ${quoted(words)}, or say in your answer what you couldn't look up.`;
/** Said with a no of the person's: asked for the same search later, an AI wanted a yes in the chat, which nothing there can take. */
const AFTER_ALL = "Should they ask for this search in a later message, call web_search again: the app then asks them itself, so don't ask in the chat.";

/** Where the company's search stood down and the app's own is switched off: for the model, and through its answer for the person. */
export const NO_SEARCH_LEFT = "Not searched: this chat holds something private, so the AI's company doesn't search the web for it any more, and the app's own web search is switched off. Say so in your answer: it can be switched on under Settings, AI models, Web search.";

interface SearchApi { on(event: "tool_call" | "tool_result", handler: (event: any, ctx: any) => Promise<{ block: boolean; reason: string } | undefined>): void }

/**
 * `asks`: whether this room or job is one that asks, read at each search. `words`: what was answered so far. `inChat`:
 * words that went out in an earlier search of the chat don't ask again. `companyClosed`: the AI's
 * company searched for this chat and no longer may. `company`: web_search asks that company first, with its words alone. `allowInRoom`: keeps Allow for this room, where that is offered. `searched`: told of each search that
 * went out, also one that found nothing: its words were sent all the same.
 */
export function createSearchAsksExtension(options: { questions: SearchQuestions | null; asks: () => boolean; carries: (query: string, branch: readonly BranchEntry[]) => CarriedWords | null; words: () => SearchedWords; inChat?: boolean; companyClosed?: (branch: readonly BranchEntry[]) => boolean; company?: SearchCompany; allowInRoom?: () => void; searched?: (query: string, engine: string) => void }) {
	return function searchAsks(pi: SearchApi) {
		// Searches of one message are judged at the same time: the second waits for the first one's answer, which may be its own.
		let asking: Promise<unknown> = Promise.resolve();
		const judge = async (query: string, branch: readonly BranchEntry[]): Promise<{ block: boolean; reason: string } | undefined> => {
			const carried = options.carries(query, branch);
			if (!carried) return undefined;
			const { allowed: yeses, refused } = options.words();
			const allowed = options.inChat ? new Set([...yeses, ...wordsSearched(branch)]) : yeses;
			// A name of everyday words is remembered whole, and holds for a part of it as well.
			const has = (kept: Set<string>, part: string): boolean => kept.has(part) || (part.includes(" ") && [...kept].some((each) => ` ${each} `.includes(` ${part} `)));
			// A code has no word to remember: the search itself is what was answered.
			const telling = carried.words.length > 0 ? carried.words : [query];
			const no = telling.filter((word) => searchKeys(word).some((part) => has(refused, part)));
			if (no.length > 0) return { block: true, reason: `Not searched: the person didn't allow this search. ${without(no)} ${AFTER_ALL}` };
			const open = telling.filter((word) => !searchKeys(word).every((part) => has(allowed, part)));
			if (open.length === 0) return undefined;
			const { questions } = options;
			if (!questions || questions.canAsk?.() === false) return { block: true, reason: `Not searched: it would tell the search engine words from the person's files, mail or notes, and nobody is here to allow that. ${without(open)}` };
			const decline = () => { for (const part of open.flatMap(searchKeys)) refused.add(part); };
			const lasting = options.allowInRoom !== undefined && !isSharedServer();
			const choice = await questions.askSearch({ engine: searchEnginesAhead(resolveWebSearchSettings().provider, options.company), query, carried: carried.words.length > 0 ? { ...carried, words: open } : carried, lasting }, (wanted, answeredBy) => {
				for (const part of open.flatMap(searchKeys)) yeses.add(part);
				// Only the computer changes what the room may do; a phone's yes is for these words.
				if (wanted !== "room" || answeredBy !== "computer" || !lasting) return "once";
				options.allowInRoom!();
				return "room";
			}).catch((error: unknown) => {
				// A message sent instead of an answer is a no to it; a Stop or nobody left who can answer is not.
				if (error instanceof QuestionDeclined) decline();
				throw error;
			});
			if (choice !== "decline") return undefined;
			decline();
			return { block: true, reason: `Not searched: the person didn't allow this search. ${without(open)} ${AFTER_ALL}` };
		};
		pi.on("tool_call", async (event, ctx) => {
			if (event?.toolName !== "web_search") return undefined;
			const query = String(event.input?.query ?? ""), branch: BranchEntry[] = ctx?.sessionManager?.getBranch?.() ?? [];
			if (!options.company && resolveWebSearchSettings().provider === "disabled") return !isSharedServer() && options.companyClosed?.(branch) ? { block: true, reason: NO_SEARCH_LEFT } : undefined;
			if (!options.asks()) return undefined;
			if (!options.carries(query, branch)) return undefined;
			const turn = asking.then(() => judge(query, branch));
			asking = turn.catch(() => undefined);
			return turn;
		});
		pi.on("tool_result", async (event) => {
			const { sentTo } = (event?.details ?? {}) as { sentTo?: string[] };
			if (event?.toolName === "web_search" && sentTo?.length) options.searched?.(String(event.input?.query ?? ""), sentTo.map(searchEngineName).join(" and "));
			return undefined;
		});
	};
}
