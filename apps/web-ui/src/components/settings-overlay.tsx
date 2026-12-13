import { useState, type ComponentType, type ReactNode } from "react";
import { PaneHeader } from "./pane-header";
import { SettingsDialog } from "./settings-dialog";
import { SETTINGS_ICONS } from "./settings-icons";
import { settingsLookOn } from "../settings-look";

/** A section an edition adds before the page starts (addSettingsSection); the shared page adds none. */
export type AddedSettingsSection = `added-${string}`;

export type SettingsSection = "ai-setup" | "instructions" | "skills" | "connectors" | "web-search" | "appearance" | "remote" | "profile" | AddedSettingsSection;

export type SettingsOverlaySectionDef = { id: SettingsSection; label: string; title?: string; content: ReactNode };

type AddedSectionDef = { id: AddedSettingsSection; label: string; title?: string; shows: () => boolean; Content: ComponentType };

const addedSections: AddedSectionDef[] = [];

/** Adds a section after the page's own, shown at each render while shows() says so. */
export function addSettingsSection(section: AddedSectionDef): void {
	addedSections.push(section);
}

/** The sections General shows on one page; the first stands for both in the list. */
const GENERAL: readonly SettingsSection[] = ["appearance", "web-search"];

const ICONS: Partial<Record<SettingsSection, ReactNode>> = {
	"appearance": SETTINGS_ICONS.general,
	"instructions": SETTINGS_ICONS.instructions,
	"ai-setup": SETTINGS_ICONS.accounts,
	"skills": SETTINGS_ICONS.skills,
	"connectors": SETTINGS_ICONS.connectors,
	"remote": SETTINGS_ICONS.phone,
	"profile": SETTINGS_ICONS.profiles,
};

/**
 * The one Settings surface: the machine-level configuration pages behind a
 * navigation column, in the same dialog shell as Room settings. Closing
 * returns to the exact prior view because the dimmed view underneath never
 * changes.
 */
export function SettingsOverlay({ sections, active, onSelect, onClose, initialMobileNav = false }: { sections: SettingsOverlaySectionDef[]; active: SettingsSection; onSelect: (section: SettingsSection) => void; onClose: () => void; initialMobileNav?: boolean }) {
	const all = [...sections, ...addedSections.filter((section) => section.shows()).map(({ id, label, title, Content }) => ({ id, label, title, content: <Content /> }))];
	const [grouped] = useState(settingsLookOn);
	const general = GENERAL.flatMap((id) => all.filter((section) => section.id === id));
	const shown = !grouped ? all : [
		{ id: GENERAL[0], label: "General", title: undefined, content: <div className="settings-general"><PaneHeader title="General" />{general.map(({ id, content }) => <section key={id} className="settings-part">{content}</section>)}</div> },
		...all.filter((section) => !GENERAL.includes(section.id)),
	];
	const activeSection = shown.find((section) => section.id === (grouped && GENERAL.includes(active) ? GENERAL[0] : active)) ?? shown[0];
	return (
		<SettingsDialog
			className="settings-overlay"
			label="Settings"
			title={<h1 className="settings-dialog-title">Settings</h1>}
			navLabel="Settings sections"
			nav={grouped ? shown.map((section) => ({ ...section, icon: ICONS[section.id] ?? SETTINGS_ICONS.more })) : shown}
			active={activeSection.id}
			onSelect={(section) => { if (section !== activeSection.id) onSelect(section); }}
			onClose={onClose}
			initialShowList={initialMobileNav}
		>
			{activeSection.content}
		</SettingsDialog>
	);
}
