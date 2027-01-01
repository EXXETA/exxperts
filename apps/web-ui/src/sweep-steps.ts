/**
 * The light that sweeps over what a room does now (.wk-sweep, 42-work-card.css) moves twelve times a second. A browser
 * asks after such an animation at every frame all the same, and goes through the whole page for it, for as long as the room
 * works: a third of a quick processor's time, and all of a slow one's. So the page holds it still and moves it on itself,
 * step by step. Where this script doesn't run, the style alone moves it as before.
 */

const NAME = "wk-sweep";
/** One of the thirty steps of a pass, which takes 2.4 s. */
const STEP_MS = 80;

export function installSweepSteps(): void {
	const sweeps = new Map<CSSAnimation, Element>();
	let timer: number | undefined;
	const step = () => {
		for (const [sweep, words] of sweeps) {
			// Words that stopped sweeping, or left the page.
			if (sweep.playState === "idle" || !words.isConnected) sweeps.delete(sweep);
			else if (!document.hidden && !words.closest("[data-offscreen]")) sweep.currentTime = Number(sweep.currentTime ?? 0) + STEP_MS;
		}
		if (sweeps.size > 0) return;
		window.clearInterval(timer);
		timer = undefined;
	};
	document.addEventListener("animationstart", ({ animationName, target }) => {
		if (animationName !== NAME || !(target instanceof Element)) return;
		for (const animation of target.getAnimations()) {
			if (!(animation instanceof CSSAnimation) || animation.animationName !== NAME) continue;
			animation.pause();
			sweeps.set(animation, target);
		}
		if (sweeps.size > 0) timer ??= window.setInterval(step, STEP_MS);
	});
}
