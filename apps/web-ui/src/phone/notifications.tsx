/**
 * Notifications on a paired phone: what the phone's page offers, and the computer's own switch for them.
 *
 * The computer wakes the phone through the push service of its browser's maker, with nothing in the message; the
 * phone's service worker (public/phone-sw.js) then reads what happened from the computer and shows it.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { fetchJson } from "../api";
import { fetchRemoteClientContext } from "../remote-client-context";
import { pollWhileShown } from "../visible-poll";

/**
 * How notifications stand on this phone.
 * - "reading": not known yet; show nothing.
 * - "no padlock": the page came over plain http, where no browser allows them.
 * - "add first": an iPhone or iPad, where only an app on the home screen may notify. // not shown
 * - "off at the computer": the person has not switched them on in Phone access there.
 * - "not here": this browser has none.
 * - "no answer": the computer didn't say how it stands there.
 * - "blocked": the person, or the phone's settings, said no to this app.
 */
export type PhoneNoticesState = "reading" | "no padlock" | "add first" | "off at the computer" | "not here" | "no answer" | "blocked" | "off" | "on";

interface ServerView { offered: boolean; on: boolean; publicKey: string | null; phones: number; thisPhone: boolean }

const URL_OF_ALL = "/api/phone/notifications";
const URL_OF_THIS = "/api/phone/notifications/address";
const WORKER = "/phone-sw.js";
const LOOK_AGAIN_MS = 4_000;
const NOT_TURNED_ON = "Notifications couldn't be turned on. Try again.";

/** One state for every place that shows it. */
let now: { state: PhoneNoticesState; busy: boolean; problem: string | null } = { state: "reading", busy: false, problem: null };
const listeners = new Set<() => void>();
const say = (change: Partial<typeof now>) => { now = { ...now, ...change }; for (const listener of listeners) listener(); };

const applePhone = /iPhone|iPod|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const keyBytes = (key: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
const sameKey = (kept: ArrayBuffer | null | undefined, key: Uint8Array): boolean => !!kept && kept.byteLength === key.length && new Uint8Array(kept).every((byte, at) => byte === key[at]);

const sendAddress = (address: PushSubscription) => fetchJson<ServerView>(URL_OF_THIS, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(address) });

/** How it stands, read from the browser first: what it can't do needs no word from the computer. */
async function look(): Promise<void> {
	if (!window.isSecureContext) return say({ state: "no padlock" }); // not shown
	if (!("serviceWorker" in navigator)) return say({ state: "not here" }); // not shown
	const registration = await navigator.serviceWorker.register(WORKER).catch(() => null);
	if (!registration) return say({ state: "not here" }); // not shown
	try {
		const view = await fetchJson<ServerView>(URL_OF_ALL);
		if (!view.offered) return say({ state: "not here" }); // not shown
		if (!("PushManager" in window) || !("Notification" in window)) return say({ state: applePhone ? "add first" : "not here" }); // not shown
		if (!view.on || !view.publicKey) return say({ state: "off at the computer" }); // not shown
		if (Notification.permission === "denied") return say({ state: "blocked" });
		const address = await registration.pushManager.getSubscription();
		if (!address || !view.thisPhone || Notification.permission !== "granted") return say({ state: "off" });
		// The browser may have changed its address since; the computer takes the same one again for nothing.
		await sendAddress(address);
		say({ state: "on" });
	} catch {
		if (now.state === "reading") say({ state: "no answer" }); // not shown
	}
}

/** The browser's own question comes first, straight in the tap: an iPhone gives it to nothing later. */
async function turnOn(): Promise<void> {
	say({ busy: true, problem: null });
	try {
		const permission = await Notification.requestPermission();
		if (permission !== "granted") return say({ state: permission === "denied" ? "blocked" : "off" });
		const { publicKey } = await fetchJson<ServerView>(URL_OF_ALL);
		if (!publicKey) return say({ state: "off at the computer" }); // not shown
		const { pushManager } = await navigator.serviceWorker.ready;
		const key = keyBytes(publicKey);
		let address = await pushManager.getSubscription();
		// Made for a key the computer has since given up.
		if (address && !sameKey(address.options.applicationServerKey, key)) { await address.unsubscribe(); address = null; }
		await sendAddress(address ?? await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
		say({ state: "on" });
	} catch (error) {
		say({ state: "off", problem: error instanceof DOMException ? NOT_TURNED_ON : (error as Error).message || NOT_TURNED_ON });
	} finally {
		say({ busy: false });
	}
}

async function turnOff(): Promise<void> {
	say({ busy: true, problem: null });
	try {
		await fetchJson(URL_OF_THIS, { method: "DELETE" });
		await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
		say({ state: "off" });
	} catch {
		say({ problem: "Your computer didn't answer. Try again." });
	} finally {
		say({ busy: false });
	}
}

/** The app is in front of the person: what it notified of is on its pages now. */
async function clearShown(): Promise<void> {
	if (document.visibilityState !== "visible" || !("serviceWorker" in navigator)) return;
	const registration = await navigator.serviceWorker.getRegistration();
	for (const shown of (await registration?.getNotifications?.()) ?? []) shown.close();
}

/** Starts the phone's part once for the page's life, on a paired phone alone. */
let started = false;
function start(): void {
	if (started) return;
	started = true;
	void fetchRemoteClientContext().then(({ remote }) => {
		if (!remote) return;
		void look();
		void clearShown();
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState !== "visible") return;
			void clearShown();
			// Allowed or taken back in the phone's settings, or switched at the computer, meanwhile.
			if (!now.busy) void look();
		});
		navigator.serviceWorker?.addEventListener("message", (event) => {
			const { type, url } = (event.data ?? {}) as { type?: string; url?: string };
			if (type === "exxperts-open" && url) window.location.hash = new URL(url).hash || "#/";
		});
	});
}

/** The number on the app's icon, on a phone's home screen, in the Dock or the taskbar. */
export function showOnIcon(rooms: number): void {
	const icon = navigator as Navigator & { setAppBadge?(count: number): Promise<void>; clearAppBadge?(): Promise<void> };
	void (rooms > 0 ? icon.setAppBadge?.(rooms) : icon.clearAppBadge?.())?.catch(() => {});
}

/** How notifications stand on this phone, and the two things the person can do. `turnOn` must run in a tap. */
export function usePhoneNotices(): { state: PhoneNoticesState; busy: boolean; problem: string | null; turnOn(): void; turnOff(): void } {
	useEffect(start, []);
	const shown = useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => now);
	return { ...shown, turnOn: () => void turnOn(), turnOff: () => void turnOff() };
}

const WORDS: Record<Exclude<PhoneNoticesState, "reading">, string> = {
	"no padlock": "They need one setting first. Your computer says how, in Settings, Phone access",
	"add first": "Add exxperts to your Home Screen first, then open it from there",
	"off at the computer": "Switch them on at your computer first, in Settings, Phone access",
	"not here": "This browser can't show them",
	"no answer": "Your computer didn't answer yet",
	blocked: "Not allowed for exxperts in this phone's settings",
	off: "When a room needs your answer or finishes something",
	on: "You hear when a room needs your answer or finishes something",
};

/** The phone's own row, for its page under Settings. */
export function PhoneNoticesRow() {
	const { state, busy, problem, turnOn: on, turnOff: off } = usePhoneNotices();
	// The person goes to the computer, switches it on there and comes back to this page, which never went out of sight.
	const waits = state === "off at the computer" || state === "no answer";
	useEffect(() => (waits ? pollWhileShown(() => void look(), LOOK_AGAIN_MS) : undefined), [waits]);
	if (state === "reading") return null;
	const can = state === "on" || state === "off";
	const Row = can ? "label" : "div";
	return (
		<Row className="settings-row">
			<span className="settings-row-main">
				<span className="settings-row-label">Notifications</span>
				<span className="settings-row-sub">{WORDS[state]}</span>
				{problem && <span className="settings-row-sub remote-hint-degraded" role="alert">{problem}</span>}
			</span>
			{can && <input className="workspaces-tool-switch" type="checkbox" checked={state === "on"} disabled={busy} onChange={() => (state === "on" ? off() : on())} aria-label="Notifications" />}
		</Row>
	);
}

/** The computer's switch, a row of its Phone access page. */
export function ComputerNoticesRow({ secure }: { /** Whether the phone reaches this computer over https, without which it can show none. */ secure: boolean }) {
	const [view, setView] = useState<ServerView | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		let gone = false;
		const read = () => void fetchJson<ServerView>(URL_OF_ALL).then((next) => { if (!gone) setView(next); }).catch(() => {});
		read();
		// A phone that turns them on meanwhile is counted.
		const timer = window.setInterval(read, 5_000);
		return () => { gone = true; window.clearInterval(timer); };
	}, []);
	// What it needs first has a row of its own (secure-address.tsx); one that is on already can always be switched off.
	if (!view?.offered || (!secure && !view.on)) return null;
	async function change(on: boolean) {
		setBusy(true);
		setFailed(false);
		try {
			setView(await fetchJson<ServerView>(URL_OF_ALL, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) }));
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}
	return (
		<label className="settings-row">
			<span className="settings-row-main">
				<span className="settings-row-label">Notifications on your phone</span>
				<span className="settings-row-sub">{view.on && view.phones > 0 ? `On for ${view.phones === 1 ? "one phone" : `${view.phones} phones`}`
					: !secure ? "They wait for the setting in Tailscale below"
					: view.on ? "Now turn them on on the phone, under More, This phone"
					: "When a room needs your answer or finishes something"}</span>
				<span className="settings-row-sub">Your phone is woken through its maker's service (Apple, Google or Mozilla), which learns only that and when. What happened comes straight from this computer.</span>
				{failed && <span className="settings-row-sub remote-hint-degraded" role="alert">That wasn't saved. Try again.</span>}
			</span>
			<input className="workspaces-tool-switch" type="checkbox" checked={view.on} disabled={busy} onChange={(event) => void change(event.target.checked)} aria-label="Notifications on your phone" />
		</label>
	);
}
