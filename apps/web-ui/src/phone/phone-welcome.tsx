import { useNoConnection } from "./connection";
import { useState } from "react";
import { addToHomeScreen, useHomeScreenWay } from "./home-screen";
import { usePhoneNotices } from "./notifications";

/** What the person put away on this phone, for good. */
const AWAY_KEY = "exxperts.phoneWelcomeAway";
/** Until the page is opened again. */
let answeredHere = false;
type Step = "home-screen" | "notices" | "no-notices";

function readAway(): readonly Step[] {
	try {
		const kept = JSON.parse(localStorage.getItem(AWAY_KEY) ?? "[]") as unknown;
		return Array.isArray(kept) ? (kept as Step[]) : [];
	} catch {
		return [];
	}
}

/** On a phone paired a moment ago: adding exxperts to the home screen, then notifications, until both are done or put away. */
export function PhoneWelcome() {
	const way = useHomeScreenWay();
	const notices = usePhoneNotices(), lost = useNoConnection();
	const [away, setAway] = useState(readAway);
	/** One question a visit: the next one right after a "Not now" moved what stood there from under the finger. */
	const [answered, setAnswered] = useState(answeredHere);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const step: Step | null = way !== "added" && !away.includes("home-screen") ? "home-screen" : notices.state === "off" && !away.includes("notices") ? "notices"
		// Someone who sets a reminder here must know that this phone stays quiet.
		: (notices.state === "no padlock" || notices.state === "off at the computer") && !away.includes("no-notices") ? "no-notices" : null;
	// Without a connection neither can be done.
	const shows = step !== null && !lost && !answered;
	if (!shows) return null;

	function putAway(done: Step) {
		const next = [...away, done];
		setAway(next);
		setProblem(null);
		answeredHere = true;
		setAnswered(true);
		try { localStorage.setItem(AWAY_KEY, JSON.stringify(next)); } catch { /* it asks again next time */ }
	}
	async function add() {
		setBusy(true);
		setProblem(null);
		if (!(await addToHomeScreen())) setProblem("Your computer didn't answer. Try again.");
		setBusy(false);
	}

	return (
		<aside className="phone-welcome" aria-label={step === "home-screen" ? "Add to Home Screen" : "Notifications"} key={step}>
			<div className="phone-welcome-top">
				{step === "home-screen" ? <img src="/brand/apple-touch-icon.png" alt="" width={44} height={44} /> : (
					<span className="phone-welcome-bell" aria-hidden="true">
						<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21h4" /></svg>
					</span>
				)}
				<div>
					<strong>{step === "home-screen" ? "Keep exxperts on your Home Screen" : step === "notices" ? "Know when a room needs you" : "This phone doesn't notify you yet"}</strong>
					<p>{step === "no-notices" ? "Reminders and questions wait here until you open exxperts. To be told at once, open Settings, Phone access at your computer." : step === "notices" ? "When it asks something or finishes a job." : way === "menu" ? "Choose “Add to Home screen” in your browser's menu." : "It opens like any other app."}</p>
				</div>
			</div>
			{(problem ?? (step === "notices" ? notices.problem : null)) && <p className="phone-welcome-problem" role="alert">{problem ?? notices.problem}</p>}
			<div className="phone-welcome-actions">
				<button type="button" className="rs-btn rs-btn-quiet" onClick={() => putAway(step)}>{step === "no-notices" || (step === "home-screen" && way === "menu") ? "Got it" : "Not now"}</button>
				{step === "notices" ? <button type="button" className="rs-btn rs-btn-primary" disabled={notices.busy} onClick={() => notices.turnOn()}>Turn on</button>
					: step === "home-screen" && way !== "menu" && <button type="button" className="rs-btn rs-btn-primary" disabled={busy} onClick={() => void add()}>{way === "guide" ? "Show me how" : "Add"}</button>}
			</div>
		</aside>
	);
}
