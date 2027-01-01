import { type RefObject, useLayoutEffect } from "react";

const EDGE = 8;

/**
 * Keeps a small menu that hangs from its button's right edge inside the box around it, `within`. In a narrow chat, with a
 * file beside it, the menu is wider than the space left of its button: it moves to the right by what is
 * missing, and is never wider than the box. Followed while it is open, as the window or the menu itself may change.
 */
export function useStaysInside(menuRef: RefObject<HTMLElement | null>, open: boolean, within: string): void {
	useLayoutEffect(() => {
		const menu = menuRef.current, box = open ? menu?.closest<HTMLElement>(within) : null;
		if (!menu || !box) return;
		const place = () => {
			menu.style.removeProperty("right");
			menu.style.maxWidth = `${Math.max(0, box.clientWidth - 2 * EDGE)}px`;
			const missing = box.getBoundingClientRect().left + EDGE - menu.getBoundingClientRect().left;
			if (missing > 0) menu.style.right = `${-Math.ceil(missing)}px`;
		};
		place();
		const seen = new ResizeObserver(place);
		seen.observe(box);
		seen.observe(menu);
		return () => seen.disconnect();
	}, [menuRef, open, within]);
}

/**
 * A menu of a button inside a box that scrolls and cuts off what is outside it, such as the chat: it lies over the page, under
 * the button or, without the room there, over it, and goes to `side`. It follows the button.
 */
export function useFloats(menuRef: RefObject<HTMLElement | null>, buttonRef: RefObject<HTMLElement | null>, side: "left" | "right" | undefined): void {
	useLayoutEffect(() => {
		const menu = menuRef.current, button = buttonRef.current;
		if (!side || !menu || !button) return;
		menu.setAttribute("popover", "manual");
		menu.showPopover?.();
		const place = () => {
			const by = button.getBoundingClientRect(), { offsetWidth: width, offsetHeight: height } = menu, page = document.documentElement;
			const left = side === "right" ? by.left : by.right - width, top = by.bottom + 6 + height > page.clientHeight - EDGE ? by.top - 6 - height : by.bottom + 6;
			Object.assign(menu.style, { position: "fixed", inset: "auto", margin: "0", left: `${Math.max(EDGE, Math.min(left, page.clientWidth - width - EDGE))}px`, top: `${Math.max(EDGE, Math.min(top, page.clientHeight - height - EDGE))}px` });
		};
		place();
		const seen = new ResizeObserver(place);
		seen.observe(menu);
		window.addEventListener("resize", place);
		document.addEventListener("scroll", place, true);
		return () => { seen.disconnect(); window.removeEventListener("resize", place); document.removeEventListener("scroll", place, true); };
	}, [menuRef, buttonRef, side]);
}
