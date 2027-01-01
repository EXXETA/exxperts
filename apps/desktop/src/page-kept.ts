// What stands only on a page is kept before the page ends: a word just typed in an open file, and a save on its way.
import type { WebContents } from "electron";

/** A page that answers nothing for so long hangs, and is not waited for. */
const HANGS_MS = 3_000;
/** Nor is one that answers waited for longer than this. */
const LONGEST_MS = 65_000;

const pause = (ms: number) => new Promise<false>((resolve) => setTimeout(() => resolve(false), ms));

/** Until this page has kept its files, as long as it answers. */
export async function pageKept(page: Pick<WebContents, "executeJavaScript">, hangs = HANGS_MS, longest = LONGEST_MS): Promise<void> {
  const kept = page.executeJavaScript("Promise.resolve(window.exxpertsFilesSaved?.()).then(() => true)").then(() => true, () => true);
  const end = Date.now() + longest;
  while (!(await Promise.race([kept, pause(hangs)])) && Date.now() < end) {
    if (!(await Promise.race([page.executeJavaScript("true").then(() => true, () => false), pause(hangs)]))) return;
  }
}
