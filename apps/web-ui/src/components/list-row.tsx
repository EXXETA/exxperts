import type { MouseEvent, ReactNode } from "react";
import { followLink } from "../app-route";
import { RoomMenu } from "./room-menu";

/* ONE LIST, ONE ROW, for Scheduled, Usage and Settings (43-list-row.css): a list stands on the page without a frame,
   its label and then its rows. */

/** Something a row's right end can do: a mark under the pointer and by Tab, a line of the ⋯ menu where nothing hovers. */
export interface RowMark {
	label: string;
	icon: ReactNode;
	/** It destroys something. */
	danger?: boolean;
	disabled?: boolean;
	/** Why it is disabled, for the pointer and a screen reader. */
	why?: string;
	onPick: () => void;
}

/** A list under its label. `asks`: everything in it waits for the person. */
export function List({ label, quietLabel = false, side, asks = false, className, children }: { label: string; /** Only read out: a list whose one row says it already. */ quietLabel?: boolean; /** At the label's right end: a quiet link or button. */ side?: ReactNode; asks?: boolean; className?: string; children: ReactNode }) {
	return (
		<section className={`list${asks ? " is-asking" : ""}${className ? ` ${className}` : ""}`} aria-label={label}>
			{quietLabel && !side ? <h2 className="sr-only">{label}</h2> : <header className="list-head"><h2 className={quietLabel ? "sr-only" : undefined}>{label}</h2>{side}</header>}
			<ul className="list-rows">{children}</ul>
		</section>
	);
}

export interface ListRowProps {
	/** Pressed by itself, before the row: an open item's circle. */
	before?: ReactNode;
	/** The room's door or an icon: 28 beside two lines, 20 beside one. */
	lead?: ReactNode;
	title: ReactNode;
	/** Only where it says something the title doesn't. */
	second?: ReactNode;
	/** A time or a value; it gives way to the marks. */
	end?: ReactNode;
	/** Always there, at the very end: the one button or switch the row is about. */
	control?: ReactNode;
	marks?: readonly RowMark[];
	/** Where a press on the row goes, or what it does. Neither: the row is only read. */
	href?: string;
	onPress?: () => void;
	/** What a press does, where the title alone doesn't say it. */
	pressLabel?: string;
	/** The report a press opens: closed, the keys come back to this row (open-report.ts). */
	opensReport?: string;
	/** A press opens or closes what stands under the row, and this is how it is now. */
	expanded?: boolean;
	/** The words may take more than one line each. */
	whole?: boolean;
	className?: string;
	/** Under the row, from its text's edge on. */
	children?: ReactNode;
}

/** A row: one line of 36 px, or two of 48. A press anywhere but on its own buttons opens it. */
export function ListRow({ before, lead, title, second, end, control, marks = [], href, onPress, pressLabel, opensReport, expanded, whole = false, className, children }: ListRowProps) {
	const words = <><span className="list-row-title">{title}</span>{second != null && second !== "" && <span className="list-row-second">{second}</span>}</>;
	const press = { className: "list-row-words", "aria-label": pressLabel, "data-opens-report": opensReport };
	return (
		<li className={["list-row", second != null && second !== "" && "has-second", whole && "is-whole", marks.length > 0 && "has-marks", (href || onPress) && "is-pressed-whole", className].filter(Boolean).join(" ")}>
			<div className="list-row-line">
				{before}
				{lead && <span className="list-row-lead">{lead}</span>}
				{href ? <a {...press} href={href} draggable={false} onClick={onPress && ((event: MouseEvent<HTMLAnchorElement>) => followLink(event, onPress))}>{words}</a>
					: onPress ? <button type="button" {...press} aria-expanded={expanded} onClick={onPress}>{words}</button>
					: <div className="list-row-words">{words}</div>}
				{end != null && <span className="list-row-end">{end}</span>}
				{marks.length > 0 && (
					<>
						<span className="list-row-marks">{marks.map(({ label, icon, disabled, why, onPick }) => <button key={label} type="button" className="rs-btn rs-btn-icon rs-btn-sm rs-btn-quiet" aria-label={label} title={(disabled && why) || label} disabled={disabled} onClick={onPick}>{icon}</button>)}</span>
						<span className="list-row-menu"><RoomMenu label="More" items={marks} /></span>
					</>
				)}
				{control && <span className="list-row-control">{control}</span>}
			</div>
			{children && <div className="list-row-under">{children}</div>}
		</li>
	);
}
