// The ⋯ beside a message (web-ui's message-marks.tsx), as a person opens it: pointing at the message, or a tap on it on touch.
import type { Locator } from "playwright";

/** Opens the menu of the message in this row. */
export async function openMore(row: Locator): Promise<Locator> {
	const words = row.locator(".bubble").last(), menu = row.page().getByRole("menu", { name: "More", exact: true });
	if (await row.page().evaluate(() => matchMedia("(hover: none)").matches)) await words.tap({ position: { x: 12, y: 8 } });
	else {
		await words.hover();
		await row.getByRole("button", { name: "More", exact: true }).click();
	}
	await menu.waitFor();
	return menu;
}

export async function fromMore(row: Locator, name: string): Promise<void> {
	await (await openMore(row)).getByRole("menuitem", { name, exact: true }).click();
}

/** What the menu of this row's message offers; closed again. */
export async function inMore(row: Locator): Promise<string[]> {
	const menu = await openMore(row), offered = await menu.getByRole("menuitem").allInnerTexts();
	await row.page().keyboard.press("Escape");
	await menu.waitFor({ state: "detached" });
	return offered;
}
