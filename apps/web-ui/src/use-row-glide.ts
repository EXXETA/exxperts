import { type RefObject, useLayoutEffect } from "react";

/** Where each row stood when the column was last drawn, from the top of its list: kept over the screens, each of which draws a column of its own. */
let stood: { order: string; tops: ReadonlyMap<string, number> } | null = null;

/** Rows whose order changed glide from where they stood, so the eye follows the one it was on. A row carried by the pointer moves at once. */
export function useRowGlide(list: RefObject<HTMLElement | null>, ids: readonly string[], carried: boolean): void {
	const order = ids.join("\n");
	// On every drawing: a row also moves as a line above it comes or goes, and glides only where the order did it.
	useLayoutEffect(() => {
		const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-room]") ?? [])];
		const tops = new Map(rows.map((row) => [row.dataset.room!, row.offsetTop]));
		const before = stood;
		stood = { order, tops };
		if (!before || before.order === order || carried || rows.length === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const style = getComputedStyle(rows[0]!), duration = Number.parseFloat(style.getPropertyValue("--move-large")) || 0;
		for (const row of rows) {
			const from = before.tops.get(row.dataset.room!), to = tops.get(row.dataset.room!)!;
			if (from !== undefined && from !== to) row.animate([{ transform: `translateY(${from - to}px)` }, { transform: "none" }], { duration, easing: style.getPropertyValue("--move-ease").trim() || "ease-out" });
		}
	});
}
