/**
 * The light that runs round the door of a room at work (door-picture.tsx), in all doors at the same place. It is a round
 * light behind the line's opening that is only moved, so a browser moves it without drawing the door or the page again. Out of
 * sight it stands.
 */

const ROUND_MS = 3600, STEPS = 36;
/** Thirty pictures a second are enough for the eye, and half the work of sixty. */
const EASING = "steps(3)";

/** Where the light is on its way round, step by step; kept for every way, as most doors have the same. */
const kept = new Map<string, Keyframe[]>();
function placesOn(way: string): Keyframe[] {
	const known = kept.get(way);
	if (known) return known;
	const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
	path.setAttribute("d", way);
	const whole = path.getTotalLength();
	const places = Array.from({ length: STEPS + 1 }, (_, step) => { const { x, y } = path.getPointAtLength((whole * step) / STEPS); return { easing: EASING, transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)` }; });
	kept.set(way, places);
	return places;
}

/** Runs the light along the way until what comes back is called. */
export function runRound(light: SVGElement, way: string): () => void {
	if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
	const run = light.animate(placesOn(way), { duration: ROUND_MS, iterations: Number.POSITIVE_INFINITY });
	run.pause();
	// From the page's own beginning, so all are in step.
	const seen = new IntersectionObserver((entries) => { if (entries.at(-1)!.isIntersecting) run.startTime = 0; else run.pause(); });
	seen.observe(light.ownerSVGElement!);
	return () => { seen.disconnect(); run.cancel(); };
}
