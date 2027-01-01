import { useEffect } from "react";
import { createPortal } from "react-dom";
import { noConnectionNow, setLost, useNoConnection } from "./connection";
import { noteLost } from "./wake";

const LOOK_EVERY_MS = 8_000, LOOK_AGAIN_MS = 1_500, ANSWER_WITHIN_MS = 4_000;

/**
 * The phone's one line for a lost connection. A phone is out of reach every day, in a lift or on a train, and its page
 * is told nothing of it: so it asks the computer itself, and says so within seconds. Once the computer answers, the
 * rooms connect at once.
 */
export function NoConnection() {
	const lost = useNoConnection();
	useEffect(() => {
		let gone = false, failed = 0, timer = 0;
		const look = async () => {
			window.clearTimeout(timer);
			if (gone || document.hidden) return;
			const reached = navigator.onLine && await fetch("/healthz", { cache: "no-store", signal: AbortSignal.timeout(ANSWER_WITHIN_MS) }).then((answer) => answer.ok).catch(() => false);
			if (gone) return;
			failed = reached ? 0 : failed + 1;
			// One question can get lost on a good connection too; a phone that says it is offline is taken at its word.
			if (failed > 1 || !navigator.onLine) { noteLost(); setLost(true); }
			else if (reached && noConnectionNow()) { setLost(false); window.dispatchEvent(new Event("online")); }
			window.clearTimeout(timer);
			timer = window.setTimeout(() => void look(), failed > 0 ? LOOK_AGAIN_MS : LOOK_EVERY_MS);
		};
		const now = () => void look();
		now();
		window.addEventListener("offline", now);
		document.addEventListener("visibilitychange", now);
		return () => { gone = true; window.clearTimeout(timer); window.removeEventListener("offline", now); document.removeEventListener("visibilitychange", now); };
	}, []);
	return lost ? createPortal(<div className="phone-no-connection" role="status">No connection. What you send waits until it's back.</div>, document.body) : null;
}
