import { useSyncExternalStore } from "react";

/** Which of its two looks the page has now, for what is painted by hand and not by the styles. App.tsx and the small windows set it on the page's root. */
export type PageTheme = "light" | "dark";
const pageTheme = (): PageTheme => (typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "light" : "dark");

/** One watch for all: a list of rooms has as many doors as rooms. */
const heard = new Set<() => void>();
let watch: MutationObserver | null = null;
function listen(tell: () => void): () => void {
	heard.add(tell);
	if (!watch) (watch = new MutationObserver(() => { for (const each of heard) each(); })).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
	return () => {
		heard.delete(tell);
		if (heard.size === 0) { watch?.disconnect(); watch = null; }
	};
}
export { pageTheme };
export const usePageTheme = (): PageTheme => useSyncExternalStore(listen, pageTheme);
