import type { ReactNode } from "react";
import { ClockIcon, FolderIcon, GaugeIcon, MemoryIcon, PencilIcon } from "./icons";

const draw = (children: ReactNode): ReactNode => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;

/** The marks before each name in the settings windows' lists. */
export const SETTINGS_ICONS: Record<string, ReactNode> = {
	general: draw(<><path d="M2.5 5h5.2M11.3 5h2.2M2.5 11h2.2M8.3 11h5.2" /><circle cx="9.5" cy="5" r="1.8" /><circle cx="6.5" cy="11" r="1.8" /></>),
	accounts: draw(<><path d="M8 2.2 9.4 6.6 13.8 8 9.4 9.4 8 13.8 6.6 9.4 2.2 8 6.6 6.6z" /></>),
	instructions: <PencilIcon size={16} />,
	model: <GaugeIcon size={16} />,
	files: <FolderIcon size={16} />,
	skills: draw(<><path d="M3 3.4c0-.5.4-.9.9-.9h8.2c.5 0 .9.4.9.9v9.2c0 .5-.4.9-.9.9H3.9a.9.9 0 0 1-.9-.9z" /><path d="m5.6 8 1.6 1.6 3.2-3.4" /></>),
	connectors: draw(<><path d="M6 2.5v3M10 2.5v3M4 5.5h8v2.2a4 4 0 0 1-8 0z" /><path d="M8 11.7v1.8" /></>),
	memory: <MemoryIcon size={16} />,
	scheduled: <ClockIcon size={16} />,
	phone: draw(<><rect x="4.4" y="1.9" width="7.2" height="12.2" rx="1.6" /><path d="M7.2 11.9h1.6" /></>),
	profiles: draw(<><circle cx="8" cy="5.4" r="2.6" /><path d="M2.9 13.4c.5-2.5 2.5-4 5.1-4s4.6 1.5 5.1 4" /></>),
	end: draw(<><path d="M2.5 3.200h11v2.600h-11z" /><path d="M3.4 5.800v6.400c0 .6.4 1 1 1h7.200c.6 0 1-.4 1-1V5.800M6.6 8.400h2.8" /></>),
	more: draw(<><path d="M3.7 8h.01M8 8h.01M12.3 8h.01" /></>),
};
