import { useEffect, useSyncExternalStore } from "react";
import { apiFetch } from "../api";
import { onHomeScreen } from "./phone-app";

/** The browser's own question to add the app, where it has one (Chrome on Android): it comes once, early, so it is kept from the page's start. */
interface InstallQuestion extends Event {
	prompt(): Promise<void>;
	readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let question: InstallQuestion | null = null;
let added = false;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of listeners) listener(); };
window.addEventListener("beforeinstallprompt", (event) => {
	event.preventDefault();
	question = event as InstallQuestion;
	tell();
});
window.addEventListener("appinstalled", () => {
	added = true;
	question = null;
	tell();
});

/**
 * How this phone puts exxperts on its home screen.
 * - "added": it is there, or this is it.
 * - "guide": an iPhone or iPad, where the person does it in the browser's Share: our own page shows how, and carries the
 *   sign-in across, since the app there starts with no cookies (home screen page, pairing-pages.ts).
 * - "ask": the browser asks by itself.
 * - "menu": the person finds it in the browser's menu.
 */
export type HomeScreenWay = "added" | "guide" | "ask" | "menu";

const appleTouch = /iPhone|iPod|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const wayNow = (): HomeScreenWay => (added || onHomeScreen() ? "added" : appleTouch ? "guide" : question ? "ask" : "menu");

export function useHomeScreenWay(): HomeScreenWay {
	return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, wayNow);
}

/** Starts it, in a tap. False when it could not start: the computer didn't answer. */
export async function addToHomeScreen(): Promise<boolean> {
	if (question) {
		const asked = question;
		// The browser's question can be put once.
		question = null;
		await asked.prompt();
		if ((await asked.userChoice).outcome === "accepted") added = true;
		tell();
		return true;
	}
	try {
		const res = await apiFetch("/api/remote/install-pass", { method: "POST" });
		if (!res.ok) return false;
		location.assign(((await res.json()) as { url: string }).url);
		return true;
	} catch {
		return false;
	}
}

/** A pass lives ten minutes: one this old makes way, so that whoever adds the app now has time left to open it. */
const PASS_RENEWED_AFTER_MS = 5 * 60 * 1000;
const PASS_ASKED_EVERY_MS = 30 * 1000;

/**
 * Many people know how to add a page to an iPhone's Home Screen and never see our guide. Their app would start with no
 * cookies and say that the phone isn't paired. So while a paired phone looks at the app in its browser, the page's own
 * manifest carries a pass too, as the guide's does: the browser takes the app's start from it when the person adds it.
 */
export function useCarriedPass(phoneApp: boolean): void {
	const carries = useHomeScreenWay() === "guide" && phoneApp;
	useEffect(() => {
		const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
		if (!carries || !link) return;
		const plain = link.href;
		let made = Number.NEGATIVE_INFINITY, asking = false, gone = false;
		const renew = async () => {
			if (asking || document.hidden || Date.now() - made < PASS_RENEWED_AFTER_MS) return;
			asking = true;
			try {
				const res = await apiFetch("/api/remote/install-pass", { method: "POST" });
				const code = res.ok ? new URL(((await res.json()) as { url: string }).url, location.origin).searchParams.get("code") : null;
				if (code && !gone) {
					link.href = `/remote/open/app.webmanifest?code=${code}`;
					made = Date.now();
				}
			} catch { /* no connection: asked again */ }
			asking = false;
		};
		void renew();
		const onShown = () => void renew();
		document.addEventListener("visibilitychange", onShown);
		const timer = window.setInterval(onShown, PASS_ASKED_EVERY_MS);
		return () => {
			gone = true;
			link.href = plain;
			document.removeEventListener("visibilitychange", onShown);
			window.clearInterval(timer);
		};
	}, [carries]);
}
