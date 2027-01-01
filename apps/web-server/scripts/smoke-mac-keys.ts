// Keys that aren't the same on a Mac, for the page smokes. An app's own keys are pressed as "ControlOrMeta+…".
import type { Page } from "playwright";

const onMac = process.platform === "darwin";

/** The key that dictates, until the person chooses another: Ctrl+Space, and Option+Space on a Mac. */
export const TALK_MODIFIER = onMac ? "Alt" : "Control";
export const TALK_KEY = `${TALK_MODIFIER}+Space`;

/** Opens the menu of what has the keyboard: with Shift+F10, or on a Mac, which has no key for it, as VoiceOver does. */
export async function menuByKeyboard(page: Page): Promise<void> {
	if (!onMac) return page.keyboard.press("Shift+F10");
	await page.evaluate(() => {
		const at = document.activeElement!, box = at.getBoundingClientRect();
		at.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }));
	});
}
