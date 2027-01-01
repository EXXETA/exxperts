import { PartBoundary } from "./app-error-boundary";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useEscapeKey } from "./use-escape-key";
import { containTab } from "./contain-tab";
import { BackArrowIcon, CloseIcon } from "./icons";
import { PHONE_MEDIA } from "../phone-viewport";
import { t } from "../words";

const phoneSized = () => typeof window.matchMedia === "function" && window.matchMedia(PHONE_MEDIA).matches;
const onPhoneSize = (changed: () => void) => { const query = window.matchMedia?.(PHONE_MEDIA); query?.addEventListener("change", changed); return () => query?.removeEventListener("change", changed); };
/** Whether the window fills the screen and shows its list and its page in turns. */
export const usePhoneSized = (): boolean => useSyncExternalStore(onPhoneSize, phoneSized, () => false);
/** Past two lines of help (18 each) and their gaps: a row this tall beside its control holds the control on its title's line. */
const TALL_ROW_WORDS = 42;

/** Said under a needed field its form found empty. */
export const NEEDED_FIELD_LINE = "Fill this in.";

/**
 * A settings form's check: its main button is never greyed
 * for an empty field. Pressed with a needed field empty, it marks each empty
 * one with the field's red edge and a line under it, and moves to the first;
 * a mark goes as its field is filled.
 */
export function useNeededFields() {
	const [pressed, setPressed] = useState(false);
	const formId = useId();
	return {
		/**
		 * One field's mark: `props` go on the field and `line` right under it. `key` tells the form's fields apart;
		 * `describedBy` is the id of another line that describes the field; `says` is the line under it.
		 */
		field(key: string, value: string, describedBy?: string, says = NEEDED_FIELD_LINE) {
			const marked = pressed && !value.trim();
			const lineId = `${formId}-${key}`;
			return {
				props: {
					"aria-invalid": marked || undefined,
					"aria-describedby": [marked && lineId, describedBy].filter(Boolean).join(" ") || undefined,
				},
				// Hidden from the label it can stand in, so it is read once, as the field's description, and never as part of its name.
				line: marked && <span id={lineId} className="settings-needed-line" aria-hidden="true">{says}</span>,
			};
		},
		/** True when every field holds something; otherwise marks the empty ones and focuses the first. */
		filled(fields: ReadonlyArray<readonly [value: string, field: HTMLElement | null]>): boolean {
			const empty = fields.find(([value]) => !value.trim());
			if (!empty) return true;
			// The marks are drawn before the focus moves, so a screen reader that follows the focus to the first field reads it with its line.
			flushSync(() => setPressed(true));
			empty[1]?.focus();
			return false;
		},
	};
}

export type SettingsDialogNavItem<Id extends string> = {
	id: Id;
	label: string;
	title?: string;
	danger?: boolean;
	icon?: ReactNode;
};

/**
 * The one shell both settings surfaces use (Room settings and Settings): a
 * header with an optional kicker, the title and one close control, then a
 * navigation column beside the pane. The dialog keeps one size on every pane
 * and sits centred; the pane scrolls inside, so switching panes moves nothing.
 *
 * On a phone the dialog is a full sheet that shows either the list of panes
 * or one pane with a way back to the list; Escape goes back to the list
 * first and closes from there.
 *
 * The window's name heads the navigation column, the kicker is no longer drawn but still starts the
 * window's spoken name, the close sits on the page's title line (on a phone,
 * one bar holds back, the page's name and close).
 */
export function SettingsDialog<Id extends string>({
	className,
	style,
	label,
	labelledBy,
	kicker,
	title,
	headNote,
	navLabel,
	nav,
	foot,
	active,
	page = active,
	under,
	onSelect,
	onClose,
	onEscape,
	children,
	initialShowList = false,
	editAgain = 0,
}: {
	/** The surface's own class, which scopes that surface's pane rules. */
	className: string;
	/** The room's colour, where the window is one room's (useRoomAccent). */
	style?: CSSProperties;
	label?: string;
	labelledBy?: string;
	kicker?: string;
	title: ReactNode;
	/** Lines under the title (a rename error, the rename preview). */
	headNote?: ReactNode;
	navLabel: string;
	nav: SettingsDialogNavItem<Id>[];
	/** Stands under the list, at the window's foot. */
	foot?: ReactNode;
	active: Id;
	/** The page shown, where it stands under the active one. */
	page?: Id;
	/** That page's own name and its way back, which a phone's bar then shows. */
	under?: { label: string; back: string; onBack: () => void };
	onSelect: (id: Id) => void;
	onClose: () => void;
	/** Ends what is begun inside the dialog, if anything that shows is: Escape then does nothing else. */
	onEscape?: () => boolean;
	children: ReactNode;
	/** Phone only: open on the list of panes instead of the active pane. */
	initialShowList?: boolean;
	/** Counts up each time the person was asked about unsaved words and chose to go on with them: the window goes back to those. */
	editAgain?: number;
}) {
	// Phone-sized screens only (CSS shows either the list or the pane); on
	// desktop both are visible and this flag has no effect.
	const [showList, setShowList] = useState(initialShowList);
	// A pane chosen from outside the nav (a failed save sends the dialog to
	// the pane that holds the draft) is shown on a phone too.
	const [shownPage, setShownPage] = useState(page);
	if (page !== shownPage) {
		setShownPage(page);
		setShowList(false);
	}
	useEscapeKey(() => {
		if (onEscape?.()) return;
		if (!showList && phoneSized()) setShowList(true);
		else onClose();
	});
	const kickerId = useId();
	const paneRef = useRef<HTMLDivElement>(null);
	const navRef = useRef<HTMLElement>(null);
	// Where the list and the page take turns, the keys go with them: to the page, which they then scroll, and back to the
	// row it was opened from.
	const listShown = useRef<boolean | null>(null);
	useEffect(() => {
		const was = listShown.current;
		listShown.current = showList;
		if (!phoneSized() || was === showList) return;
		if (showList) {
			if (was === false) navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
		} else if (!paneRef.current?.contains(document.activeElement)) paneRef.current?.focus({ preventScroll: true });
	}, [showList]);
	const lastField = useRef<HTMLElement | null>(null);
	const editedAgain = useRef(editAgain);
	useEffect(() => {
		if (editedAgain.current === editAgain) return;
		editedAgain.current = editAgain;
		setShowList(false);
		// Once the question has closed and the page shows: before that the field takes no keys.
		let frame = 0, tries = 0;
		const back = () => {
			const field = lastField.current?.isConnected ? lastField.current : paneRef.current?.querySelector<HTMLElement>("textarea");
			field?.focus();
			if (field && document.activeElement !== field && ++tries < 20) frame = requestAnimationFrame(back);
		};
		frame = requestAnimationFrame(back);
		return () => cancelAnimationFrame(frame);
	}, [editAgain]);
	// Each page opens from its top.
	useLayoutEffect(() => {
		if (paneRef.current) paneRef.current.scrollTop = 0;
	}, [page]);
	// A row's control sits in the row's middle; a row whose words below its
	// title run past two lines is marked data-tall, and its control sits on the
	// title's line instead (44-settings-look.css). Measured, since the words
	// wrap differently at each window width; read again as rows come and go.
	useLayoutEffect(() => {
		const pane = paneRef.current;
		if (!pane) return;
		const sizes = new ResizeObserver((entries) => {
			for (const { target: main } of entries) {
				const row = main.parentElement;
				if (!row || !main.getClientRects().length) continue;
				const words = main.getBoundingClientRect().height - (main.querySelector(".settings-row-label")?.getBoundingClientRect().height ?? 0);
				row.toggleAttribute("data-tall", words > TALL_ROW_WORDS);
			}
		});
		const watch = () => pane.querySelectorAll(".settings-row > .settings-row-main").forEach((main) => sizes.observe(main));
		watch();
		const added = new MutationObserver(watch);
		added.observe(pane, { childList: true, subtree: true });
		return () => {
			sizes.disconnect();
			added.disconnect();
		};
	}, []);
	const activeLabel = nav.find((item) => item.id === active)?.label;
	return (
		<div className="settings-dialog-backdrop" onClick={onClose}>
			<div
				className={`settings-dialog ${className} settings-look-next${showList ? " show-list" : ""}`}
				style={style}
				role="dialog"
				aria-modal="true"
				aria-label={label}
				aria-labelledby={labelledBy && kicker ? `${kickerId} ${labelledBy}` : labelledBy}
				onClick={(e) => e.stopPropagation()}
				// A menu or question opened from here stands elsewhere in the page and keeps its own Tab.
				onKeyDown={(e) => { if (!e.defaultPrevented && e.currentTarget.contains(e.target as Node)) containTab(e, e.currentTarget); }}
			>
				{kicker && <span id={kickerId} hidden>{kicker}</span>}
				<div className="settings-dialog-bar">
					<button type="button" className="settings-dialog-back" aria-label={under?.back ?? t("All settings")} onClick={() => (under ? under.onBack() : setShowList(true))}><BackArrowIcon size={16} /></button>
					<h2 className="settings-dialog-bar-title">{under?.label ?? activeLabel}</h2>
					<button type="button" className="rs-btn rs-btn-icon settings-dialog-close" onClick={onClose} aria-label={t("Close")} title={t("Close")}><CloseIcon size={16} /></button>
				</div>
				<div className="settings-dialog-body">
					<div className="settings-dialog-side">
						<header className="settings-dialog-head">
							<div className="settings-dialog-heading">
								{title}
								{headNote}
							</div>
						</header>
						<nav ref={navRef} className="settings-dialog-nav" aria-label={navLabel}>
							{nav.map((item) => (
								<button
									key={item.id}
									type="button"
									data-section={item.id}
									title={item.title}
									className={`settings-dialog-nav-item${item.danger ? " danger" : ""}${item.id === active ? " active" : ""}`}
									aria-current={item.id === active ? "page" : undefined}
									onClick={() => {
										onSelect(item.id);
										setShowList(false);
									}}
								>
									{item.icon}{item.label}
								</button>
							))}
						</nav>
						{foot}
					</div>
					<div className="settings-dialog-pane" ref={paneRef} tabIndex={-1} onFocus={(event) => { if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) lastField.current = event.target; }}>
						<PartBoundary what={t("This part of the settings")} drawnFrom={page}>{children}</PartBoundary>
					</div>
				</div>
			</div>
		</div>
	);
}
