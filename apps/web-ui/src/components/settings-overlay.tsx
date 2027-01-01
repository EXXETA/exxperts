import { useEffect, useMemo, useRef, type ComponentType, type ReactNode } from "react";
import { PagePlace, PaneBack, PaneHeader } from "./pane-header";
import { LanguageRow } from "./language-row";
import { SettingsDialog, usePhoneSized } from "./settings-dialog";
import { WalletIcon } from "./icons";
import { SETTINGS_ICONS } from "./settings-icons";
import { said, t } from "../words";

/** A section an edition adds before the page starts (addSettingsSection); the shared page adds none. */
export type AddedSettingsSection = `added-${string}`;

export type SettingsSection = "ai-setup" | "usage" | "instructions" | "skills" | "connectors" | "notes-by" | "web-search" | "privacy" | "general" | "your-name" | "appearance" | "awake" | "all-rooms-row" | "menu-bar" | "updates" | "voice" | "remote" | "copy" | "profile" | "rooms-may-do" | AddedSettingsSection;

export type SettingsOverlaySectionDef = { id: SettingsSection; label: string; title?: string; content: ReactNode; /** Its name was pressed while it is open. */ again?: () => void };

type AddedSectionDef = { id: AddedSettingsSection; label: string; title?: string; shows: () => boolean; Content: ComponentType };

const addedSections: AddedSectionDef[] = [];

/** Adds a section after the page's own, shown at each render while shows() says so. */
export function addSettingsSection(section: AddedSectionDef): void {
	addedSections.push(section);
}

/** The first page: the sections that are a row or two each, one card of them all. */
const GENERAL_ID: SettingsSection = "general";
const GENERAL: readonly SettingsSection[] = ["your-name", "all-rooms-row", "awake", "menu-bar", "updates"];

const ICONS: Partial<Record<SettingsSection, ReactNode>> = {
	"general": SETTINGS_ICONS.general,
	"appearance": SETTINGS_ICONS.appearance,
	"ai-setup": SETTINGS_ICONS.accounts,
	"usage": <WalletIcon size={16} />,
	"skills": SETTINGS_ICONS.skills,
	"connectors": SETTINGS_ICONS.connectors,
	"privacy": SETTINGS_ICONS.privacy,
	"voice": SETTINGS_ICONS.voice,
	"remote": SETTINGS_ICONS.phone,
	"copy": SETTINGS_ICONS.copy,
	"profile": SETTINGS_ICONS.profiles,
};

/** The pages that stand under another one, which has a row for each: few names in the list, each with something behind it. */
const UNDER: Partial<Record<SettingsSection, SettingsSection>> = { "instructions": "general", "notes-by": "ai-setup", "web-search": "ai-setup", "copy": "privacy", "profile": "privacy", "rooms-may-do": "privacy" };

const PAGE = {};
const PART = { part: true };

/**
 * The one Settings surface: the machine-level configuration pages behind a
 * navigation column, in the same dialog shell as Room settings. Closing
 * returns to the exact prior view because the dimmed view underneath never
 * changes.
 */
export function SettingsOverlay({ sections, active, onSelect, onClose, initialMobileNav = false, editAgain, foot }: { /** What stands under the list. */ foot?: ReactNode; sections: SettingsOverlaySectionDef[]; active: SettingsSection; onSelect: (section: SettingsSection) => void; onClose: () => void; initialMobileNav?: boolean; /** See SettingsDialog. */ editAgain?: number }) {
	const all = [...sections, ...addedSections.filter((section) => section.shows()).map(({ id, label, title, Content }) => ({ id, label, title, content: <Content /> }))].map((section) => ({ ...section, label: said(section.label), title: section.title && said(section.title) }));
	const parts = GENERAL.flatMap((id) => all.filter((section) => section.id === id));
	const pages: SettingsOverlaySectionDef[] = [
		{ id: GENERAL_ID, label: t("General"), content: <PagePlace.Provider value={PART}><div className="settings-general"><PagePlace.Provider value={PAGE}><PaneHeader title={t("General")} /></PagePlace.Provider><div className="settings-rows"><LanguageRow />{parts.map(({ id, content }) => <div key={id} className="settings-part" data-part={id}>{content}</div>)}</div></div></PagePlace.Provider> },
		...all.filter(({ id }) => id === "appearance"),
		...all.filter(({ id }) => id !== "appearance" && !GENERAL.includes(id)),
	];
	/** The page this one is reached from; none where that page isn't offered, and the page then stands in the list itself. */
	const over = (id: SettingsSection) => pages.find((section) => section.id === UNDER[id]);
	const shown = pages.filter((section) => !over(section.id));
	const page = pages.find((section) => section.id === (GENERAL.includes(active) ? GENERAL_ID : active)) ?? pages[0]!;
	const parent = over(page.id);
	const inList = parent?.id ?? page.id;
	const goBack = useRef(() => {});
	goBack.current = () => { if (parent) onSelect(parent.id); };
	// On a phone the window's bar names the page and leads back, so nothing on the page does it a second time.
	const phone = usePhoneSized();
	const place = useMemo(() => parent && !phone ? { back: <PaneBack aria-label={t("Back to {page}", { page: parent.label })} onClick={() => goBack.current()} /> } : PAGE, [parent?.label, phone]);
	// The row that was pressed goes with its page: the keys move to the way back, and from there to the row again.
	const was = useRef<{ page: SettingsSection; under: boolean }>({ page: page.id, under: false });
	useEffect(() => {
		const before = was.current;
		was.current = { page: page.id, under: parent !== undefined };
		if (before.page === page.id) return;
		const shell = document.querySelector(".settings-overlay");
		if (parent) shell?.querySelector<HTMLElement>(phone ? ".settings-dialog-back" : ".pane-head-back")?.focus({ preventScroll: true });
		else if (before.under) shell?.querySelector<HTMLElement>(`[data-opens="${before.page}"]`)?.focus();
	}, [page.id, parent, phone]);
	return (
		<SettingsDialog
			className="settings-overlay"
			label={t("Settings")}
			title={<><h1 className="settings-dialog-title">{t("Settings")}</h1><p className="settings-side-line">{t("For all rooms")}</p></>}
			navLabel={t("Settings sections")}
			nav={shown.map((section) => ({ ...section, icon: ICONS[section.id] ?? SETTINGS_ICONS.more }))}
			foot={foot}
			active={inList}
			page={page.id}
			under={parent && { label: page.label, back: t("Back to {page}", { page: parent.label }), onBack: () => goBack.current() }}
			onSelect={(section) => (section === page.id ? sections.find(({ id }) => id === section)?.again?.() : onSelect(section))}
			onClose={onClose}
			initialShowList={initialMobileNav}
			editAgain={editAgain}
		>
			<PagePlace.Provider value={place}>{page.content}</PagePlace.Provider>
		</SettingsDialog>
	);
}
