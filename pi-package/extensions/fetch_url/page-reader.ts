import { Worker } from "node:worker_threads";

import type { ExtractedContent } from "./page-words.js";

/**
 * Turns web pages into words beside the server. Every room shares the server's one thread, and a long page held them all
 * for as long as it took. A page that takes too long, or too much memory, gives its bare words instead.
 */

export type PageRead = ExtractedContent & { /** Its bare words, without its structure. */ bare?: true };

/** How long one page may take. A page of 5 MB, the most that is loaded, needs less on a slow computer. */
const PAGE_LIMIT_MS = Number(process.env.EXXPERTS_TEST_PAGE_LIMIT_MS) || 30_000;
const PAGE_HEAP_MB = 1_024;
/** Pages read side by side; the next ones wait. */
const PAGES_AT_ONCE = 2;
/** Its libraries take a moment to load, so a thread waits this long for the next page. */
const KEPT_MS = 60_000;

let free: { worker: Worker; taken(): void } | undefined;
let reading = 0;
const waiting: Array<() => void> = [];

function letGo(worker: Worker): void {
	if (free) return void worker.terminate();
	const taken = (): void => {
		clearTimeout(ends);
		worker.off("exit", taken).off("error", taken);
		free = undefined;
	};
	const ends = setTimeout(() => {
		taken();
		void worker.terminate();
	}, KEPT_MS);
	ends.unref();
	worker.unref();
	// One that ends by itself while it waits is not given out.
	worker.on("exit", taken).on("error", taken);
	free = { worker, taken };
}

type Answer = { page: ExtractedContent } | { failed: "start" | "page" | "stopped" };

function inThread(html: string, url: string, signal: AbortSignal | undefined): Promise<Answer> {
	return new Promise((resolve) => {
		let worker: Worker, ready = false;
		if (free) {
			({ worker } = free);
			free.taken();
			ready = true;
			worker.ref();
		} else {
			try {
				worker = new Worker(new URL("./page-worker.mjs", import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: PAGE_HEAP_MB } });
			} catch {
				return resolve({ failed: "start" });
			}
			// What a thread says as it is ended is no news to anyone.
			worker.on("error", () => {});
		}
		const settle = (answer: Answer, keep: boolean): void => {
			clearTimeout(late);
			signal?.removeEventListener("abort", stop);
			worker.off("message", heard).off("error", gone).off("exit", gone);
			if (keep) letGo(worker);
			else void worker.terminate();
			resolve(answer);
		};
		const stop = (): void => settle({ failed: "stopped" }, false);
		const gone = (): void => settle({ failed: ready ? "page" : "start" }, false);
		const heard = (said: { ready?: true; page?: ExtractedContent }): void => {
			if (said.ready) ready = true;
			else settle(said.page ? { page: said.page } : { failed: "page" }, true);
		};
		const late = setTimeout(() => settle({ failed: "page" }, false), PAGE_LIMIT_MS);
		signal?.addEventListener("abort", stop, { once: true });
		worker.on("message", heard).on("error", gone).on("exit", gone);
		worker.postMessage({ html, url });
	});
}

/** The words between a page's tags, in one pass however broken the page is. */
export function bareWords(html: string): string {
	const from = (what: RegExp, at: number): number => { what.lastIndex = at; return what.exec(html)?.index ?? -1; };
	let words = "", at = 0;
	while (at < html.length) {
		const open = html.indexOf("<", at);
		words += html.slice(at, open < 0 ? undefined : open);
		if (open < 0) break;
		const start = html.slice(open, open + 10).toLowerCase();
		const hidden = /^<(script|style|noscript|template|svg|!--)/.exec(start)?.[1];
		const end = hidden === "!--" ? html.indexOf("-->", open) : hidden ? from(new RegExp(`</${hidden}`, "gi"), open) : open;
		const close = end < 0 ? -1 : html.indexOf(">", end);
		// Nothing closes it any more, so the rest is no text.
		if (close < 0) break;
		words += /^<\/?(p|div|br|li|tr|h[1-6]|section|article|table|ul|ol)\b/.test(start) ? "\n" : " ";
		at = close + 1;
	}
	const signs: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", apos: "'", "#39": "'" };
	return words.replace(/&(amp|lt|gt|quot|nbsp|apos|#39);/g, (_, sign: string) => signs[sign]!).replace(/[^\S\n]+/g, " ").replace(/ ?\n[ \n]*/g, "\n").trim();
}

export async function readPage(html: string, url: string, signal?: AbortSignal): Promise<PageRead> {
	if (reading >= PAGES_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
	else reading += 1;
	try {
		signal?.throwIfAborted();
		const answer = await inThread(html, url, signal);
		if ("page" in answer) return answer.page;
		signal?.throwIfAborted();
		// Where no such thread starts, as in the command line's own loader, the page is read here.
		if (answer.failed === "start") return (await import("./page-words.js")).extractReadable(html, url);
		const markdown = bareWords(html);
		const title = bareWords(/<title[^>]{0,200}>([^<]{1,300})/i.exec(html)?.[1] ?? "");
		return { ...(title ? { title } : {}), markdown, textLength: markdown.replace(/\s+/g, "").length, bare: true };
	} finally {
		// Its place goes to the next that waits, or is free.
		const next = waiting.shift();
		if (next) next();
		else reading -= 1;
	}
}
