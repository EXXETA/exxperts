/**
 * The sites a job is about to need, so its first question can cover them all, and the questions a yes for the room has
 * already answered. A job on three shops otherwise stops three times, and a second job asks what was just allowed.
 *
 * Only pages whose whole address the person sees on the card are ever covered: the page sends back what it showed, and each
 * must still be one the job waits for (job-routes.ts).
 */
import { refusedWithoutLookup } from "../../../../pi-package/extensions/fetch_url/index.js";
import { type AlsoAllowedSite, coversSite, readAlsoAllowed } from "../room-box/also-allowed.js";
import { asksPerson, carriedQuestion, carriedTogether } from "../carried-question.js";
import { ANSWER_FLOOR_MS, commandAsShown, pagesCardQuestion } from "../room-box/card-text.js";
import { answerScheduledQuestion, type ScheduledAnswerer, scheduledQuestionsOf } from "../scheduled-run-questions.js";
import { addressKey } from "../room-web-reader.js";
import { running, sitesOpenFor } from "./jobs-running.js";
import type { RoomJob } from "./jobs-store.js";

const SITES_AHEAD_MAX = 8;
const REFUSED_KEPT = 40;

/** The sites a job got a no for and may still be told to open. */
export const refusedSites = (job: Pick<RoomJob, "refused">): AlsoAllowedSite[] => (job.refused ?? []).flatMap((each) => ("host" in each ? [each] : []));
/** The job with these sites, or this one step, among what it got a no for. */
export const notAllowed = (job: RoomJob, refused: readonly NonNullable<RoomJob["refused"]>[number][]): RoomJob => {
	const fresh = refused.filter((each) => !("host" in each) || !coversSite(refusedSites(job), each)).map((each) => ("host" in each ? { host: each.host, port: each.port } : each));
	return { ...job, refused: [...(job.refused ?? []), ...fresh].slice(-REFUSED_KEPT) };
};

export const cardSite = (card: Record<string, unknown>): AlsoAllowedSite | undefined => (card.kind === "site" && typeof card.host === "string" && typeof card.port === "number" ? { host: card.host, port: card.port } : undefined);
export const siteWords = ({ host, port }: AlsoAllowedSite): string => (port === 443 || port === 80 ? host.replace(/^www\.|\.$/g, "") : `${host}:${port}`);

/** The pages the job's AI asked for in its newest message, the ones whose turn hasn't come included. */
function pagesAskedFor(jobId: string): string[] {
	const newest = [...(running.get(jobId)?.session?.messages ?? [])].reverse().find((message) => message.role === "assistant") as { content?: unknown } | undefined;
	return (Array.isArray(newest?.content) ? newest.content : []).flatMap((part: { type?: unknown; name?: unknown; arguments?: { url?: unknown } }) => (part?.type === "toolCall" && part.name === "fetch_url" && typeof part.arguments?.url === "string" ? [part.arguments.url] : []));
}

/** Whether its newest message opens more than one page, whose first question then covers them all. */
export const severalPagesAskedFor = (jobId: string): boolean => pagesAskedFor(jobId).length > 1;

/** A page the job's AI has asked for beside the one its card is about, and its site. */
export interface PageAhead { address: string; site: AlsoAllowedSite }

/**
 * The pages this job waits for besides the one its card shows, on that site or another: each with its whole address, since a
 * yes opens them all at once and an address can carry data out. Only what its AI has really asked for. A site that is only
 * named in its instructions may be named as one to stay away from, and the AI wrote those instructions.
 */
export function pagesAhead(job: Pick<RoomJob, "id" | "roomId" | "refused" | "given">, card: Record<string, unknown>): PageAhead[] {
	const here = cardSite(card);
	if (!here) return [];
	const found: PageAhead[] = [];
	// What opens without a question needs no yes, and one already answered in this job, with a no above all, is not asked for again under another site's question.
	const known = [...readAlsoAllowed(job.roomId).sites, ...(running.get(job.id)?.askedSites ?? []), ...refusedSites(job), ...(job.given?.sites ?? []), ...sitesOpenFor(job.id)];
	const answered = running.get(job.id)?.askedPages ?? [];
	for (const address of pagesAskedFor(job.id)) {
		if (job.given?.addresses.some((given) => addressKey(given) === addressKey(address))) continue;
		try {
			const url = new URL(addressKey(address) ?? "");
			if (!/^https?:$/.test(url.protocol) || refusedWithoutLookup(url.href)) continue;
			const site = { host: url.hostname, port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80 };
			// As its own card would show it, with any hidden character spelled out.
			const shown = commandAsShown(url.href);
			// While pages open unasked, only one that holds a private word waits for a yes.
			const told = running.get(job.id)?.tells?.(url.href);
			if (told !== undefined && !asksPerson(told)) continue;
			if ((coversSite([here], site) || !coversSite(known, site)) && shown !== card.address && !answered.includes(shown) && !found.some((page) => page.address === shown)) found.push({ address: shown, site });
		} catch {}
	}
	// All of a site's pages or none: a yes for the site opens every one of them.
	const sites: AlsoAllowedSite[] = [];
	for (const { site } of found) if (!coversSite([here, ...sites], site)) sites.push(site);
	const shown = [here, ...sites.slice(0, SITES_AHEAD_MAX)];
	return found.filter(({ site }) => coversSite(shown, site));
}

/** The card's question once it covers these pages too: how many sites it is about, and every private word they would be told. */
export function titleWith(jobId: string, card: Record<string, unknown>, ahead: readonly PageAhead[]): string | undefined {
	if (ahead.length === 0 || typeof card.address !== "string") return undefined;
	const addresses = [...card.address.split("\n"), ...ahead.map((page) => page.address)];
	const hosts = addresses.map((address) => /^\w+:\/\/(?:www\.)?([^/?#]+)/.exec(address)?.[1] ?? address);
	const told = carriedTogether(addresses.flatMap((address) => running.get(jobId)?.tells?.(address) ?? []));
	return told ? carriedQuestion(hosts[0]!, told, new Set(hosts).size) : pagesCardQuestion(hosts);
}

/**
 * Says yes to each question of the room's jobs whose site the room now allows, or this job alone.
 * Tried again once the bridge takes another answer, which it doesn't right after one (ANSWER_FLOOR_MS).
 */
export function answerWhatIsAllowed(roomId: string, by: ScheduledAnswerer): void {
	const now = () => {
		const { sites } = readAlsoAllowed(roomId);
		for (const question of scheduledQuestionsOf(roomId, by)) {
			const site = question.job && cardSite(question.card);
			if (site && coversSite([...sites, ...sitesOpenFor(question.runId)], site)) answerScheduledQuestion(roomId, question.card.id, "once", by);
		}
	};
	now();
	setTimeout(now, ANSWER_FLOOR_MS + 100).unref();
}
