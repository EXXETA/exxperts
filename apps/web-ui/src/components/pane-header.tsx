import { createContext, forwardRef, useContext, type ButtonHTMLAttributes, type ReactNode } from "react";
import { ROOM_READ_ONLY_LINE, useRoomReadOnly } from "../room-read-only";
import { BackArrowIcon } from "./icons";
import { said } from "../words";

/** The way back from a page inside a page: the arrow alone, named for a screen reader by its aria-label. */
export const PaneBack = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { "aria-label": string }>(function PaneBack({ className, ...button }, ref) {
	return <button type="button" ref={ref} className={`rs-btn rs-btn-icon rs-btn-sm pane-head-back${className ? ` ${className}` : ""}`} {...button}><BackArrowIcon size={16} /></button>;
});

/**
 * What a page of Settings stands in: under another page it gets that page's way back, and as a part of General it
 * draws no header, because its rows stand in one list with the others.
 */
export const PagePlace = createContext<{ back?: ReactNode; part?: boolean }>({});

/** A row that leads to another page: what it is about, and at its end where it leads or how it stands. */
export function PageRow({ tile, label, sub, value, opens, onOpen }: { /** Its icon, where the rows round it have one. */ tile?: ReactNode; label: string; sub?: string; value?: string; /** The page's id: coming back from it, the keys land here again. */ opens: string; /** `row`: where the keys go back to from a window over the page. */ onOpen: (row: HTMLElement) => void }) {
	return (
		<button type="button" className="settings-row settings-page-row" data-opens={opens} onClick={(event) => onOpen(event.currentTarget)}>
			{tile}
			<span className="settings-row-main">
				<span className="settings-row-label">{said(label)}</span>
				{sub && <span className="settings-row-sub">{said(sub)}</span>}
			</span>
			<span className="settings-page-row-end">{value}<span className="disclosure-chevron" aria-hidden="true" /></span>
		</button>
	);
}

/**
 * How every pane of Room settings and Settings opens: the title and the pane's
 * own actions on the right of the same row. The title line stays put while the
 * page scrolls; on a phone the window's bar names the page. `back` is a
 * `PaneBack`, `tile` stands before the title, `beside` is quiet words after it
 * and `tip` the whole of a title that may be cut.
 *
 * In Room settings shown read-only (room-read-only.ts) a second line says who
 * can change the pane; nowhere else.
 */
export function PaneHeader({ title, state, actions, back, tile, beside, tip }: { title: ReactNode; /** What is wrong with what the page shows, or what a step is about. */ state?: ReactNode; actions?: ReactNode; back?: ReactNode; tile?: ReactNode; beside?: ReactNode; tip?: string }) {
	const place = useContext(PagePlace);
	const readOnly = useRoomReadOnly() ? <p className="pane-lead pane-read-only">{said(ROOM_READ_ONLY_LINE)}</p> : null;
	if (place.part) return null;
	return (
		<div className={`pane-top${state || readOnly ? " with-line" : ""}`}>
			<header className="pane-head">
				{back ?? place.back}
				{tile}
				<div className="pane-head-text">
					<h2 title={tip}>{title}</h2>
					{beside && <span className="pane-head-beside">{beside}</span>}
				</div>
				{actions && <div className="pane-head-actions">{actions}</div>}
			</header>
			{state && <p className="pane-lead">{state}</p>}
			{readOnly}
		</div>
	);
}

/**
 * What a page has to say in words, in small grey under the card it is about. Every page has its name
 * alone at the top, so none looks different from the next.
 */
export function PaneFoot({ children }: { children: ReactNode }) {
	return <p className="pane-foot">{children}</p>;
}

/** A group inside a pane: its kicker, an optional line, and its actions. */
export function GroupHeader({ kicker, line, actions }: { kicker: string; line?: ReactNode; actions?: ReactNode }) {
	return (
		<div className="group-head">
			<div className="pane-head-text">
				<p className="settings-group-kicker">{kicker}</p>
				{line && <p className="group-head-line">{line}</p>}
			</div>
			{actions && <div className="pane-head-actions">{actions}</div>}
		</div>
	);
}
