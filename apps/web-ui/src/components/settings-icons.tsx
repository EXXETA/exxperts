import type { ReactNode } from "react";
import { BrainIcon, ClockIcon, FolderIcon, GaugeIcon, GlobeIcon, LockIcon, PencilIcon } from "./icons";

const draw = (children: ReactNode): ReactNode => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;

/** The marks before each name in the settings windows' lists. */
export const SETTINGS_ICONS: Record<string, ReactNode> = {
	general: draw(<><path d="M2.5 5h5.2M11.3 5h2.2M2.5 11h2.2M8.3 11h5.2" /><circle cx="9.5" cy="5" r="1.8" /><circle cx="6.5" cy="11" r="1.8" /></>),
	appearance: draw(<><circle cx="8" cy="8" r="5.6" /><path d="M8 2.4a5.600 5.600 0 0 1 0 11.200z" fill="currentColor" /></>),
	accounts: draw(<><path d="M8 2.2 9.4 6.6 13.8 8 9.4 9.4 8 13.8 6.6 9.4 2.2 8 6.6 6.6z" /></>),
	instructions: <PencilIcon size={16} />,
	model: <GaugeIcon size={16} />,
	files: <FolderIcon size={16} />,
	skills: draw(<><path d="M3 3.4c0-.5.4-.9.9-.9h8.2c.5 0 .9.4.9.9v9.2c0 .5-.4.9-.9.9H3.9a.9.9 0 0 1-.9-.9z" /><path d="m5.6 8 1.6 1.6 3.2-3.4" /></>),
	connectors: draw(<><path d="M6 2.5v3M10 2.5v3M4 5.5h8v2.2a4 4 0 0 1-8 0z" /><path d="M8 11.7v1.8" /></>),
	webSearch: <GlobeIcon size={16} />,
	privacy: <LockIcon size={16} />,
	memory: <BrainIcon size={16} />,
	scheduled: <ClockIcon size={16} />,
	voice: draw(<><rect x="5.9" y="1.9" width="4.2" height="7.4" rx="2.1" /><path d="M3.4 7.6a4.6 4.6 0 0 0 9.2 0M8 12.2v1.9" /></>),
	phone: draw(<><rect x="4.4" y="1.9" width="7.2" height="12.2" rx="1.6" /><path d="M7.2 11.9h1.6" /></>),
	copy: draw(<><path d="M2.5 9.600v2.900c0 .6.4 1 1 1h9c.6 0 1-.4 1-1V9.600M8 2.400v7.400M5.200 7l2.800 2.800L10.800 7" /></>),
	profiles: draw(<><circle cx="8" cy="5.4" r="2.6" /><path d="M2.9 13.4c.5-2.5 2.5-4 5.1-4s4.6 1.5 5.1 4" /></>),
	end: draw(<><path d="M2.5 3.200h11v2.600h-11z" /><path d="M3.4 5.800v6.400c0 .6.4 1 1 1h7.200c.6 0 1-.4 1-1V5.800M6.6 8.400h2.8" /></>),
	keys: draw(<><rect x="1.9" y="4" width="12.2" height="8" rx="1.4" /><path d="M4.500 6.600h.01M6.800 6.600h.01M9.200 6.600h.01M11.500 6.600h.01M5.200 9.400h5.600" /></>),
	more: draw(<><path d="M3.7 8h.01M8 8h.01M12.3 8h.01" /></>),
};
