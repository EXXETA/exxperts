import { useEffect, useState, type RefObject } from "react";

/** Marks a list that goes on past its upper or lower edge, for the style to let it fade there. */
export function useListEdges(list: RefObject<HTMLElement | null>): void {
	useEffect(() => {
		const box = list.current;
		if (!box) return;
		const look = () => {
			box.toggleAttribute("data-above", box.scrollTop > 1);
			box.toggleAttribute("data-below", box.scrollTop < box.scrollHeight - box.clientHeight - 1);
		};
		return watched(box, look);
	}, [list]);
}

/** Those of the rooms whose row the list doesn't show now, or doesn't have. */
export function useOutOfView(list: RefObject<HTMLElement | null>, ids: readonly string[]): readonly string[] {
	const [hidden, setHidden] = useState<readonly string[]>([]);
	const key = ids.join(" ");
	useEffect(() => {
		const box = list.current;
		if (!box || !key) return setHidden((was) => (was.length ? [] : was));
		const look = () => {
			const view = box.getBoundingClientRect();
			// A list that isn't drawn (a phone's closed drawer) hides nothing.
			const next = view.height === 0 ? [] : key.split(" ").filter((id) => {
				const row = box.querySelector(`[data-room="${CSS.escape(id)}"]`)?.getBoundingClientRect();
				return !row || row.top + row.height / 2 < view.top || row.top + row.height / 2 > view.bottom;
			});
			setHidden((was) => (was.join(" ") === next.join(" ") ? was : next));
		};
		return watched(box, look);
	}, [key, list]);
	return hidden;
}

/** A row that stood in view stays there when others above it grow, as a room does that begins to wait for the person. */
export function useStaysInView(list: RefObject<HTMLElement | null>, id: string | null, show: (list: HTMLElement | null, id: string) => void): void {
	useEffect(() => {
		const box = list.current;
		if (!box || !id) return;
		const seen = () => {
			const view = box.getBoundingClientRect(), row = box.querySelector(`[data-room="${CSS.escape(id)}"]`)?.getBoundingClientRect();
			return !!row && view.height > 0 && row.top >= view.top - 1 && row.bottom <= view.bottom + 1;
		};
		let was = seen(), top = box.scrollTop;
		return watched(box, () => {
			// The person's own scrolling may take it out of view.
			if (was && box.scrollTop === top && !seen()) show(box, id);
			was = seen();
			top = box.scrollTop;
		});
	}, [id, list]);
}

/** Looks now, when the list is scrolled, and when it or what it holds takes another size. */
function watched(box: HTMLElement, look: () => void): () => void {
	const sizes = new ResizeObserver(look);
	for (const one of [box, ...box.children]) sizes.observe(one);
	box.addEventListener("scroll", look, { passive: true });
	look();
	return () => { sizes.disconnect(); box.removeEventListener("scroll", look); };
}
