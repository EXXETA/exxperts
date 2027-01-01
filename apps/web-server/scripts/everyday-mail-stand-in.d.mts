// The types of everyday-mail-stand-in.mjs beside it; the two change together.

export interface StandInMail {
	raw?: string;
	from?: string;
	to?: string | string[];
	cc?: string | string[];
	subject?: string;
	text?: string;
	html?: string;
	files?: Array<{ name: string; type: string; content: string | Uint8Array; inline?: boolean }>;
	date?: Date | string | number;
	messageId?: string;
	inReplyTo?: string;
	references?: string | string[];
	headers?: Record<string, string>;
	flags?: string[];
	folder?: string;
}

/** What makes the server refuse or stop answering; may be changed while it runs. */
export interface StandInFaults {
	imapLogin?: string;
	smtpLogin?: string;
	recipient?: string;
	data?: string;
	silent?: boolean;
	/** Refuses to search by day. */
	searchByDay?: boolean;
}

export interface MailStandInOptions {
	address: string;
	password: string;
	user?: string;
	messages?: Array<string | StandInMail>;
	sent?: Array<string | StandInMail>;
	folders?: Array<{ name: string; use?: string; container?: boolean }>;
	without?: Array<"MOVE" | "UIDPLUS" | "SPECIAL-USE" | "AUTH=PLAIN" | "UTF8-SEARCH">;
	gmail?: boolean;
	faults?: StandInFaults;
	uidValidity?: number;
}

export interface MailStandIn {
	imapPort: number;
	smtpPort: number;
	delivered: string[];
	envelopes: string[][];
	log: string[];
	faults: StandInFaults;
	mailbox(name: string): Array<{ uid: number; flags: string[]; raw: string; date: Date }>;
	addMessage(mail: string | StandInMail, name?: string): void;
	dropConnections(): void;
	close(): Promise<void>;
}

export declare function startMailStandIn(options: MailStandInOptions): Promise<MailStandIn>;
export declare function writeMail(mail: StandInMail): string;
/** A one-page PDF with these lines. */
export declare function samplePdf(lines: string[]): Buffer;
export declare function sampleDay(address?: string, now?: number): { address: string; messages: StandInMail[]; sent: StandInMail[] };
