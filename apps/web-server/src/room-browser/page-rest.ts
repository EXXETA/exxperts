import type { CDPSession, Page } from "playwright";

/**
 * Whether a page has come to rest: nothing in it was added, taken away, said
 * anew or switched for a moment. Asked of the page itself, so a page that needs
 * no time costs none, and one whose script is still busy answers only once it
 * is done. It looks from a world of its own beside the page's script, which can
 * neither stop its clock nor see it.
 */

const WORLD = "exxperts-rest";
/** What a change of these says is news to one who reads the page; a style that moves is not. */
const TELLING = ["aria-busy", "aria-checked", "aria-disabled", "aria-expanded", "aria-hidden", "aria-selected", "checked", "class", "disabled", "hidden", "open", "value"];

/** Runs in the page: resolves after `quiet` ms without a change, or after `most` of them on a page that never stops. True: nothing changed at all since it was asked. */
function rest(quiet: number, most: number, telling: string[]): Promise<boolean> {
	const page = globalThis as any;
	return new Promise((resolve) => {
		const began = page.performance.now();
		let changedAt = began;
		// The covers laid over secrets while a picture is taken (Playwright's own elements) are no change of the page's.
		const covers = (record: any) => record.type === "childList" && [...record.addedNodes, ...record.removedNodes].every((node: any) => /^x-pw-/i.test(node.nodeName));
		const watch = new page.MutationObserver((records: any[]) => { if (!records.every(covers)) changedAt = page.performance.now(); });
		watch.observe(page.document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: telling });
		const look = () => {
			const now = page.performance.now();
			if (now - changedAt < quiet && now - began < most) return void setTimeout(look, Math.max(4, quiet - (now - changedAt)));
			watch.disconnect();
			resolve(changedAt === began);
		};
		setTimeout(look, quiet);
	});
}

/** The compiler may wrap an inner function in its own `__name` helper, which a page doesn't have. */
const script = (quiet: number, most: number): string => `(() => { const __name = (fn) => fn; return (${rest.toString()})(${quiet}, ${most}, ${JSON.stringify(TELLING)}); })()`;

/** The page's own frame, by the name its session gives it. A page keeps it for as long as it is open. */
const frames = new WeakMap<Page, string>();

/** Waits until the page is at rest, and says whether it was so all along. "gone" where it couldn't be asked, as when it moved on to another document meanwhile. */
export async function pageAtRest(page: Page, session: CDPSession, quiet: number, most: number): Promise<"still" | "changed" | "gone"> {
	try {
		let frameId = frames.get(page);
		if (!frameId) frames.set(page, frameId = (await session.send("Page.getFrameTree")).frameTree.frame.id);
		const { executionContextId: contextId } = await session.send("Page.createIsolatedWorld", { frameId, worldName: WORLD });
		const { result, exceptionDetails } = await session.send("Runtime.evaluate", { expression: script(quiet, most), contextId, awaitPromise: true, returnByValue: true });
		return exceptionDetails ? "gone" : result.value === true ? "still" : "changed";
	} catch {
		return "gone";
	}
}
