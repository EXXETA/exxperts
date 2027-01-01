// What the Usage page of a shared server, Scheduled and the Usage page draw with alike.
import { createContext, useContext, useState, type KeyboardEvent, type ReactNode } from "react";
import { appRouteHash } from "../app-route";
import { clockHour } from "../clock";
import { counted, shortWeekday, WEEKDAYS } from "../usage-view";
import { WalletIcon } from "./icons";
import { PaneBack } from "./pane-header";
import { t } from "../words";

/** Opens Settings, whose list holds Usage: the page has no line of its own in the sidebar. Null where Usage stands beside Settings, as in the phone app. */
export const UsageBack = createContext<(() => void) | null>(null);

export function UsageTitle() {
	const back = useContext(UsageBack);
	return <span className="use-title">{back && <PaneBack aria-label="Back to Settings" title="Back to Settings" onClick={back} />}<h1>Usage</h1></span>;
}

/** The mark of what is no room: an icon on a quiet tile, as large as a door. */
export function UsageMark({ size = 28, children }: { size?: number; children: ReactNode }) {
	return <span className="usage-mark" style={{ width: size, height: size }} aria-hidden="true">{children}</span>;
}

/** Nothing to show: a mark, a line that says why, and the way on. */
export function UsageEmpty({ line, children }: { line: string; children?: ReactNode }) {
	return (
		<div className="usage-empty">
			<UsageMark size={56}><WalletIcon size={24} /></UsageMark>
			<p>{line}</p>
			{children}
		</div>
	);
}

/** The way on from an empty page. */
export const ToRooms = () => <a className="rs-btn" href={appRouteHash({ screen: "home" })}>Go to your rooms</a>;

/** The page's coming shape while its numbers are on their way. */
export function UsagePlaceholder({ cards = ["is-main", "is-side", "is-half", "is-half"] }: { cards?: readonly string[] }) {
	return <div className="usage-cards usage-waiting" aria-hidden="true">{cards.map((card, i) => <div key={i} className={`usage-coming ${card}`}><i /><i /><i /></div>)}</div>;
}

export interface Bar { start: number; name: string; short?: string; count: number }
/** The next round number above the tallest bar, so the lines behind the bars stand at numbers people read. */
function topOf(most: number): number {
	const step = Math.max(2, 2 * 10 ** (Math.floor(Math.log10(Math.max(1, most))) - 1) * (most >= 10 ? 1 : 10));
	return Math.ceil(most / step) * step;
}

/** A bar for each stretch of time. `words` says a count under the pointer, `mark` beside its line. */
export function BarsChart({ bars, label, words, mark = (count) => count.toLocaleString() }: { bars: readonly Bar[]; label: string; words: (bar: Bar) => string; mark?: (count: number) => string }) {
	const [shown, setShown] = useState<number | null>(null);
	const top = topOf(Math.max(...bars.map((bar) => bar.count)));
	const every = bars.length <= 8 ? 1 : bars.length <= 31 ? 7 : Math.ceil(bars.length / 5);
	const tip = shown === null ? undefined : bars[shown];
	const at = shown === null ? 0 : ((shown + 0.5) / bars.length) * 100;
	const onKeyDown = (event: KeyboardEvent) => {
		const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
		if (!by) return;
		event.preventDefault();
		setShown((now) => Math.min(bars.length - 1, Math.max(0, (now ?? bars.length - 1) + by)));
	};
	return (
		<div className="usage-chart" role="group" aria-label={label} tabIndex={0} onKeyDown={onKeyDown} onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setShown(bars.length - 1); }} onBlur={() => setShown(null)} onPointerLeave={(event) => { if (event.pointerType !== "touch") setShown(null); }}>
			<div className="usage-lines" aria-hidden="true">{[top, top / 2, 0].map((value) => <span key={value}>{mark(value)}</span>)}</div>
			<div className="usage-bars">
				{tip && <div className="usage-tip" role="status" style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}><strong>{words(tip)}</strong> {tip.name}</div>}
				<ol>
					{bars.map((bar, i) => (
						<li key={bar.start} className={shown === i ? "is-shown" : undefined} onPointerEnter={() => setShown(i)}>
							{bar.count > 0 && <span className="usage-bar" style={{ height: `${(bar.count / top) * 100}%`, animationDelay: `${Math.round((i / bars.length) * 260)}ms` }} />}
							{bar.short && (bars.length - 1 - i) % every === 0 && <span className="usage-day" aria-hidden="true">{bar.short}</span>}
							<span className="sr-only">{`${bar.name}: ${words(bar)}`}</span>
						</li>
					))}
				</ol>
			</div>
		</div>
	);
}

/**
 * When it is asked: a row per weekday, a dot per hour, the larger the more. Size says it, not colour, so a glance finds
 * the working hours; an hour with nothing keeps a speck, so the hours can be counted off.
 */
export function Rhythm({ week, words = (count) => counted(count) }: { week: readonly (readonly number[])[]; words?: (count: number) => string }) {
	const [at, setAt] = useState<{ day: number; hour: number } | null>(null);
	// Judged by the busy hours, not the single busiest: one wild hour doesn't make specks of all others.
	const busy = week.flat().filter((count) => count > 0).sort((a, b) => a - b), most = Math.max(1, busy[Math.floor(busy.length * 0.96)] ?? 1);
	return (
		<div className="use-rhythm" aria-hidden="true" onPointerLeave={() => setAt(null)}>
			{week.map((hours, day) => (
				<div className="use-rhythm-day" key={day}>
					<span>{shortWeekday(day)}</span>
					<div>
						{hours.map((count, hour) => <i key={hour} className={`${count ? "" : "is-none"}${at?.day === day && at.hour === hour ? " is-shown" : ""}`} onPointerEnter={() => setAt({ day, hour })}>{count > 0 && <b style={{ scale: String(Math.sqrt(Math.min(1, count / most)) * 0.78 + 0.22) }} />}</i>)}
						{at?.day === day && <span className="use-tip" style={{ left: `${((at.hour + 0.5) / 24) * 100}%`, transform: `translateX(-${((at.hour + 0.5) / 24) * 100}%)` }}><strong>{words(hours[at.hour]!)}</strong> {t("{day}, {from} to {to}", { day: WEEKDAYS[day]!, from: clockHour(at.hour), to: clockHour(at.hour + 1) })}</span>}
					</div>
				</div>
			))}
			<div className="use-rhythm-day is-hours"><span /><div>{[0, 6, 12, 18].map((hour) => <span key={hour} style={{ gridColumn: `${hour + 1} / span 6` }}>{clockHour(hour)}</span>)}</div></div>
		</div>
	);
}

/** The heading and the coming shape while the usage is on its way. */
export function UsageWaiting() {
	return <div className="use-page" aria-busy="true"><header className="use-top"><UsageTitle /></header></div>;
}
