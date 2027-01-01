// The types of everyday-calendar-stand-in.mjs beside it; the two change together.

export interface StandInCalendar {
	name: string;
	events?: string[];
	readOnly?: boolean;
}

export interface CalendarStandIn {
	/** The account's address, for CalDAV. */
	url: string;
	/** A private calendar link, which can only be read. */
	readonly linkUrl: string;
	/** Makes a new private link; the old one leads nowhere from then on. */
	newLink(): void;
	events(name: string): string[];
	/** What the service mailed by itself: to guests, and an answer to whoever invited. */
	mailed: Array<{ method: "REQUEST" | "CANCEL" | "REPLY"; to: string; from?: string; title?: string; answer?: string; date?: string }>;
	/** A guest answers. */
	reply(name: string, address: string, answer: "ACCEPTED" | "DECLINED" | "TENTATIVE"): void;
	/** The link's next files stop in the middle. */
	cutNext(count?: number): void;
	close(): Promise<void>;
}

export declare function startCalendarStandIn(options: { user: string; password: string; calendars: StandInCalendar[]; port?: number; invites?: boolean; unreachable?: string[]; addresses?: string[] }): Promise<CalendarStandIn>;
export declare function sampleCalendars(today?: Date, invited?: string): StandInCalendar[];
