import type { WayOn, WaysOn } from "../ways-on";

/** A failed answer's ways on, the main one first (ways-on.ts). */
export function WaysOnButtons({ ways: { main, undo, other } }: { ways: WaysOn }) {
	return <>{main && <WayOnButton way={main} main />}{undo && <WayOnButton way={undo} />}{other && <WayOnButton way={other} />}</>;
}

export function WayOnButton({ way, main = false }: { way: WayOn; main?: boolean }) {
	const look = `rs-btn rs-btn-sm${main ? " rs-btn-primary" : ""}`; // not shown
	return way.href
		? <a className={look} href={way.href} target="_blank" rel="noopener noreferrer">{way.label}</a>
		: <button type="button" className={look} onClick={way.onPress}>{way.label}</button>;
}
