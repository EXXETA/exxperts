import { useSyncExternalStore } from "react";
import { PHONE_MEDIA } from "./phone-viewport";

// Phone width, reactive: what stands on the page must follow when a rotation or a window resize crosses the
// breakpoint, not just as it is drawn. Without a window, where parts of the page are drawn outside a browser, it is wide.
const query = typeof window === "undefined" ? null : window.matchMedia(PHONE_MEDIA);
let phoneNow = query?.matches ?? false;
const listeners = new Set<() => void>();
const follow = () => {
	if (phoneNow === query?.matches) return;
	phoneNow = query?.matches ?? false;
	listeners.forEach((cb) => cb());
};
query?.addEventListener("change", follow);
// The window's new size is told before the query's change: what follows both must never see one without the other.
if (query) window.addEventListener("resize", follow);

export const isPhoneWidth = (): boolean => phoneNow;

/** Called in one step with every other listener, the first to ask first. */
export function onPhoneWidth(cb: () => void): () => void {
	listeners.add(cb);
	return () => listeners.delete(cb);
}

export function usePhoneWidth(): boolean {
	return useSyncExternalStore(onPhoneWidth, isPhoneWidth, isPhoneWidth);
}
