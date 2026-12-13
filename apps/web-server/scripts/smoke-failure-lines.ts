import type { Page } from "playwright";
import { authedFetch } from "./smoke-server-process.js";

// The failure lines of a room's chat, read for a smoke (not a smoke itself):
// as the page draws them, where an older line reads "Not answered", and as
// the room stored them, each by its cause.

/** Each stored failure line's cause, oldest first, the closed parts of a long chat included. */
export async function storedFailureCauses(baseUrl: string, roomId: string): Promise<string[]> {
	const conversation = (await (await authedFetch(`${baseUrl}/api/persistent-agents/${encodeURIComponent(roomId)}/status`)).json())?.activeThread?.threadId;
	const thread = `${baseUrl}/api/persistent-agents/${encodeURIComponent(roomId)}/threads/${encodeURIComponent(String(conversation))}`;
	const stored: any[] = (await (await authedFetch(thread)).json())?.thread?.items ?? [];
	for (let before = ""; ;) {
		const earlier = await (await authedFetch(`${thread}/earlier${before}`)).json();
		if (!earlier?.segment) break;
		stored.unshift(...(earlier.segment.items ?? []));
		if (!earlier.more) break;
		before = `?before=${earlier.segment.seq}`;
	}
	return stored.filter((item) => item?.kind === "system" && item.level === "error").map((item) => String(item.parts?.cause ?? item.text ?? "").replace(/\s+/g, " ").trim());
}

/**
 * The chat's failure lines, oldest first: the newest in its whole words, an older one as it reads. With `since`, only
 * those drawn after markLines: every line past the count it noted, folded or not, so a second line can't hide by
 * folding; and before that count, a full line without its mark, as a try that fails right after another takes that
 * one's place. A line that only folded is drawn anew without its mark, and is not counted.
 */
function readLines(page: Page, since: boolean): Promise<string[]> {
	return page.locator(".failure-line").evaluateAll((lines, since) => {
		const noted = Number(document.body.dataset.smokeLines ?? 0);
		const drawn = since ? lines.filter((line, at) => at >= noted || (!line.hasAttribute("data-smoke-seen") && !line.classList.contains("is-folded"))) : lines;
		// An older line hides under the pointer, so its words are read whether it shows or not.
		return drawn.map((line) => (line.classList.contains("is-folded") ? line.textContent ?? "" : (line.querySelector(".system-line-text") as HTMLElement | null)?.innerText ?? "").replace(/\s+/g, " ").trim());
	}, since);
}

/** The chat's failure lines as the page draws them. */
export async function failureLines(page: Page): Promise<string[]> {
	return readLines(page, false);
}

/** Marks the failure lines on the page now, and notes how many there are, so linesSince reads only what comes after. */
export async function markLines(page: Page): Promise<void> {
	await page.locator(".failure-line").evaluateAll((lines) => {
		lines.forEach((line) => line.setAttribute("data-smoke-seen", ""));
		document.body.dataset.smokeLines = String(lines.length);
	});
}

/** The failure lines drawn since markLines (readLines says which). */
export async function linesSince(page: Page): Promise<string[]> {
	return readLines(page, true);
}
