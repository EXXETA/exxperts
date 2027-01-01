import { topEscapeLayer } from "../components/use-escape-key";

/**
 * A phone's own Back (the button, the swipe from the edge) closes what lies on top, as Escape does at a computer, and
 * leaves the page only with nothing on it. The history has moved by the time the page hears of it, so it is moved
 * forward again, and the app's own history (App.tsx) hears of neither. Loaded before it, so asked first.
 */
let returning = false;
/** The app itself moves its history (App.tsx, goWithoutRoute): that is nobody's Back, and closes nothing. */
export const appMoves = { now: false };
window.addEventListener("popstate", (event) => {
	if (returning) {
		returning = false;
		event.stopImmediatePropagation();
		return;
	}
	if (appMoves.now || !document.documentElement.classList.contains("phone-app")) return;
	const layer = topEscapeLayer(), to: unknown = event.state?.appIndex;
	// A report opened from the search stands on an entry of its own, and the one before it is the page it was opened from.
	if (!layer || layer.leaves() || typeof to !== "number" || typeof layer.openedAt !== "number" || to >= layer.openedAt) return;
	event.stopImmediatePropagation();
	returning = true;
	window.history.go(layer.openedAt - to);
	layer.fire();
});
