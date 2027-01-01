/**
 * How often a growing answer is drawn. On a quick computer that is every frame. On a slow one each step takes longer than
 * a frame, and drawing the next at once would leave no time for the person's own keys, scrolls and presses: so after a
 * step that ran over, the page rests for as long as the step took. The words keep their pace, since a step shows all that
 * is due by then.
 */

/** Work that fits in a frame, with room for the browser to paint it. */
const FITS_MS = 12;
/** No rest is longer, so the words never seem to stop. */
const LONGEST_REST_MS = 120;

export interface StreamPace {
	/** A step was drawn, and held the page for `took` milliseconds. */
	stepped: (now: number, took: number) => void;
	/** How much longer the page rests from its last step, in milliseconds; 0 when the next may come. */
	rest: (now: number) => number;
}

export function createStreamPace(): StreamPace {
	let restsUntil = 0;
	return {
		stepped: (now, took) => { restsUntil = took > FITS_MS ? now + Math.min(took, LONGEST_REST_MS) : 0; },
		rest: (now) => Math.max(0, restsUntil - now),
	};
}

/** Runs `then` once what was just changed is drawn into the page: React posts its work first, and this comes behind it. */
export function afterDrawn(then: () => void): void {
	const { port1, port2 } = new MessageChannel();
	port1.onmessage = () => { port1.close(); then(); };
	port2.postMessage(null);
}
