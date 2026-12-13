import { useId, useRef, useState, type CSSProperties, type Ref } from "react";

type EffortRung = { level: string; label: string };

// The providers name their efforts in their own tokens ("xhigh", Google's
// capitals): a person reads one word per effort, whoever made the model.
const EFFORT_DISPLAY_NAMES: Record<string, string> = {
	off: "Off",
	none: "Off",
	minimal: "Minimal",
	low: "Low",
	medium: "Medium",
	high: "High",
	xhigh: "Extra high",
	max: "Max",
};

/** The word a person reads for a provider's effort label; a word the table does not know in title case. */
export function effortDisplayName(label: string): string {
	const lower = label.trim().toLowerCase();
	// Own keys only: a provider's word is data, and "__proto__" or "constructor" must not reach Object's.
	return (Object.hasOwn(EFFORT_DISPLAY_NAMES, lower) ? EFFORT_DISPLAY_NAMES[lower] : undefined) ?? lower.split(/[\s_-]+/).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

/**
 * The panel's speedometer made small: the arc filled up to the rung in use and the needle on it. Only drawn for two
 * rungs or more.
 */
export function SpeedometerIcon({ index, count, size = 20 }: { index: number; count: number; size?: number }) {
	const at = count <= 1 ? 0.5 : Math.min(count - 1, Math.max(0, index)) / (count - 1);
	const end = (115 * Math.PI) / 180;
	const x = 7.6 * Math.sin(end);
	const y = 11 - 7.6 * Math.cos(end);
	const arc = `M${(10 - x).toFixed(2)} ${y.toFixed(2)}A7.6 7.6 0 1 1 ${(10 + x).toFixed(2)} ${y.toFixed(2)}`;
	return (
		<svg className="ui-icon speedometer-icon" width={size} height={size} viewBox="0 0 20 20" fill="none" strokeLinecap="round" aria-hidden="true" focusable="false" style={{ "--effort-at": at } as CSSProperties}>
			<path className="speedometer-track" d={arc} />
			<path className="speedometer-fill" d={arc} pathLength={100} />
			<g transform="translate(10 11)"><path className="speedometer-needle" d="M-1.5 0L-.35 -5.2Q0 -5.6 .35 -5.2L1.5 0A1.5 1.5 0 0 1 -1.5 0Z" /></g>
		</svg>
	);
}

// The dial's drawing box: the CSS sizes the box and the pointer maths scales from it.
// `endSlack` is how far past an end of the arc a press still picks that end.
const DIAL = { width: 264, height: 168, cx: 132, cy: 122, r: 100, span: 90, endSlack: 14 };
// Each level has its own place on the dial, whatever else the model offers, so Medium never moves when the model changes.
const LEVEL_PLACE: Record<string, number> = { Off: 0, Minimal: 0.1, Low: 0.2, Medium: 0.4, High: 0.6, "Extra high": 0.8, Max: 1 };
/** Where the rungs of a ladder stand, 0 to 1; evenly spread when a provider names a level we don't know. */
function placesOf(ladder: readonly EffortRung[]): number[] {
	const known = ladder.map((rung) => LEVEL_PLACE[effortDisplayName(rung.label)]);
	return known.every((place, i) => place !== undefined && (i === 0 || place > known[i - 1]!)) ? known as number[] : ladder.map((_, i) => i / Math.max(1, ladder.length - 1));
}
// The ring: sixty fine ticks, a tick apart; a level or an end of the arc is at the tick less than half of one away.
const RING_STEPS = 60;
const RING = Array.from({ length: RING_STEPS + 1 }, (_, tick) => tick / RING_STEPS);
const HALF_TICK = 1 / (2 * RING_STEPS + 1);
/** The angle of a share of the arc, 0 at its start and 1 at its end. */
function dialAngle(share: number): number {
	return -DIAL.span + 2 * DIAL.span * share;
}

/**
 * How the needle reaches a rung: a swing; on the pointer through a drag;
 * a settle at the drag's end, since they are already there. A drag keeps the way
 * it last went, for its settle to carry on that way.
 */
type DialMotion = "swing" | "follow-up" | "follow-down" | "settle-up" | "settle-down";

/**
 * The effort slider of the model panel, drawn as a speedometer: a ring of fine
 * ticks lit up to the level in use, a long one at each level this model has,
 * and a needle from the hub. The whole dial is one press area that snaps to the
 * level nearest the pointer's angle. Drag, click or the arrow keys (Home and
 * End too) move it; a drag commits once, on release, since every stop
 * crossed would otherwise be a frame on the wire and a write on the server.
 * While the needle moves, `onPreview` lets the panel's title follow. The ring's
 * light deepens towards the top, and the moves spring (see 16-composer.css).
 */
export function EffortSlider({ level, ladder, disabled = false, onSelect, onPreview, sliderRef }: { level: string; ladder: EffortRung[]; disabled?: boolean; onSelect: (level: string) => void; onPreview?: (level: string | null) => void; sliderRef?: Ref<HTMLDivElement> }) {
	// Where the thumb sits mid-drag; null means the level prop is the truth.
	const [draggingLevel, setDraggingLevel] = useState<string | null>(null);
	const draggingLevelRef = useRef<string | null>(null);
	const trackRef = useRef<HTMLDivElement | null>(null);
	const [motion, setMotion] = useState<DialMotion>("swing");
	const needleId = useId();

	const shownLevel = draggingLevel ?? level;
	const activeIndex = Math.max(0, ladder.findIndex((rung) => rung.level === shownLevel));
	const places = placesOf(ladder);

	function setDragging(next: string | null): void {
		draggingLevelRef.current = next;
		setDraggingLevel(next);
		onPreview?.(next);
	}

	function commitIndex(index: number): void {
		const next = ladder[Math.min(ladder.length - 1, Math.max(0, index))]?.level;
		if (next && next !== level) onSelect(next);
	}

	function endDrag(): void {
		const pending = draggingLevelRef.current;
		if (pending === null) return;
		setDragging(null);
		setMotion((now) => (now === "follow-up" ? "settle-up" : now === "follow-down" ? "settle-down" : "swing"));
		// A press is a pick even on the rung shown: that rung may stand for another stored level.
		onSelect(pending);
	}

	// The levels are named steps: a press on the dial takes its angle from the
	// hub, held to the arc's ends, and snaps to the nearest rung. The gap under
	// the hub, past the arc's ends, picks nothing: the level's name sits there,
	// and a press on it would otherwise jump to Low or Max by which half it hit.
	function levelFromPointer(clientX: number, clientY: number): string | null {
		const box = trackRef.current?.getBoundingClientRect();
		if (!box || box.width <= 0 || box.height <= 0) return null;
		const cx = box.left + (box.width * DIAL.cx) / DIAL.width;
		const cy = box.top + (box.height * DIAL.cy) / DIAL.height;
		const angle = (Math.atan2(clientX - cx, cy - clientY) * 180) / Math.PI;
		if (Math.abs(angle) > DIAL.span + DIAL.endSlack) return null;
		const ratio = (Math.min(DIAL.span, Math.max(-DIAL.span, angle)) + DIAL.span) / (2 * DIAL.span);
		return ladder[places.reduce((best, place, i) => (Math.abs(place - ratio) < Math.abs(places[best]! - ratio) ? i : best), 0)]?.level ?? null;
	}

	const valueText = effortDisplayName(ladder[activeIndex]?.label ?? shownLevel);
	return (
		<div
			ref={sliderRef}
			className={`effort-slider${disabled ? " is-disabled" : ""}`}
			role="slider"
			tabIndex={disabled ? -1 : 0}
			aria-label="Effort"
			aria-valuemin={1}
			aria-valuemax={ladder.length}
			aria-valuenow={activeIndex + 1}
			aria-valuetext={valueText}
			aria-disabled={disabled || undefined}
			onKeyDown={(event) => {
				if (disabled) return;
				if (event.key === "ArrowLeft" || event.key === "ArrowDown") { event.preventDefault(); commitIndex(activeIndex - 1); }
				else if (event.key === "ArrowRight" || event.key === "ArrowUp") { event.preventDefault(); commitIndex(activeIndex + 1); }
				else if (event.key === "Home") { event.preventDefault(); commitIndex(0); }
				else if (event.key === "End") { event.preventDefault(); commitIndex(ladder.length - 1); }
			}}
			onPointerDown={(event) => {
				if (disabled) return;
				// A press that picks nothing is not a pick: no drag, nothing sent.
				const pressed = levelFromPointer(event.clientX, event.clientY);
				if (pressed === null) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				setMotion("swing");
				setDragging(pressed);
			}}
			onPointerMove={(event) => {
				if (draggingLevelRef.current === null) return;
				const next = levelFromPointer(event.clientX, event.clientY);
				if (next && next !== draggingLevelRef.current) {
					const rungOf = (wanted: string) => ladder.findIndex((rung) => rung.level === wanted);
					setMotion(rungOf(next) > rungOf(draggingLevelRef.current) ? "follow-up" : "follow-down");
					setDragging(next);
				}
			}}
			onPointerUp={(event) => {
				try { event.currentTarget.releasePointerCapture(event.pointerId); } catch {}
				endDrag();
			}}
			// A gesture the browser takes away (a touch turning into a scroll)
			// ends the drag too, or the next hover would keep moving the level.
			onPointerCancel={() => endDrag()}
			onLostPointerCapture={() => endDrag()}
		>
			<div
				className={`effort-dial is-${motion}`}
				ref={trackRef}
				style={{ "--effort-at": places[activeIndex] ?? 0, "--effort-span": `${DIAL.span}deg` } as CSSProperties}
				onAnimationEnd={() => setMotion("swing")}
			>
				<span className="effort-ring-light" aria-hidden="true" />
				<svg viewBox={`0 0 ${DIAL.width} ${DIAL.height}`} aria-hidden="true" focusable="false">
					<defs><linearGradient id={needleId} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="-82"><stop className="effort-needle-root" offset="0" /><stop className="effort-needle-tip" offset=".6" /></linearGradient></defs>
					<g transform={`translate(${DIAL.cx} ${DIAL.cy})`}>
						{RING.map((share) => {
							const long = places.some((place) => Math.abs(place - share) < HALF_TICK);
							const outside = share < places[0]! - HALF_TICK || share > places[places.length - 1]! + HALF_TICK;
							return (
								<g key={share} transform={`rotate(${dialAngle(share).toFixed(2)})`}>
									<line className={`effort-ring-tick${outside ? " is-outside" : ""}`} style={{ "--share": share } as CSSProperties} y1={-DIAL.r} y2={(long ? 15 : 8) - DIAL.r} strokeWidth={long ? 2.8 : 1.8} />
								</g>
							);
						})}
						{/* Drawn pointing straight up from the hub: the CSS turns it with the level. */}
						<g className="effort-dial-hand"><path d="M-2 0L-.7 -80Q0 -82 .7 -80L2 0Z" fill={`url(#${needleId})`} /></g>
						<circle className="effort-ring-hub" r={3.2} />
					</g>
				</svg>
				<span className="effort-ring-end is-low" aria-hidden="true">Faster</span>
				<span className="effort-ring-end is-high" aria-hidden="true">Smarter</span>
			</div>
		</div>
	);
}
