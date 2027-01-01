// Standard or high contrast (Settings, Appearance), per device. Where nobody chose, it follows the device's own setting,
// "Increase contrast" on a Mac or a contrast theme on Windows. styles/43-high-contrast.css draws it.
import { useSyncExternalStore } from "react";

export type Contrast = "standard" | "high";

const KEY = "exxperts.contrast";
const device = typeof matchMedia === "function" ? matchMedia("(prefers-contrast: more)") : undefined;
const heard = new Set<() => void>();

function chosen(): Contrast | null {
	try {
		const saved = localStorage.getItem(KEY);
		return saved === "standard" || saved === "high" ? saved : null;
	} catch {
		return null;
	}
}

let now: Contrast = "standard";
function show(next: Contrast): void {
	now = next;
	document.documentElement.dataset.contrast = next;
	for (const tell of heard) tell();
}
const follow = () => show(chosen() ?? (device?.matches ? "high" : "standard"));

// Set as this file loads, before the first render. Another window's choice is taken over too.
follow();
device?.addEventListener("change", follow);
window.addEventListener("storage", (event) => { if (event.key === KEY || event.key === null) follow(); });

export const useContrast = (): Contrast => useSyncExternalStore((tell) => { heard.add(tell); return () => { heard.delete(tell); }; }, () => now);

/** Without storage the choice holds until the page reloads. */
export function chooseContrast(next: Contrast): void {
	try {
		localStorage.setItem(KEY, next);
	} catch { /* no storage on this page */ }
	show(next);
}
