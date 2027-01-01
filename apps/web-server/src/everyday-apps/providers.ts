/**
 * The mail and calendar services exxperts knows by name: their servers, and
 * where a person makes the password an app may use. The connect window and the
 * server read the same list, so this file imports nothing.
 *
 * Every server here is the service's own published one. A service that is not
 * listed still works: its servers are looked up from its domain, or typed.
 */

export type MailSecurity = "tls" | "starttls" | "none";

export interface MailServer {
	host: string;
	port: number;
	security: MailSecurity;
}

export interface MailServers {
	imap: MailServer;
	smtp: MailServer;
}

export interface MailProvider {
	id: string;
	/** The service as people call it; the connector gets this name. */
	name: string;
	/** The address endings that are always this service's. */
	domains: readonly string[];
	/** The endings of the mail servers (MX) a domain of its own points at when this service runs its mail. */
	mx?: readonly string[];
	servers?: MailServers;
	/** The calendar that opens with the same address and password. */
	caldav?: string;
	/** Where the person makes the password. */
	passwordPage?: string;
	/** What the service calls that password. */
	passwordName: string;
	/** What to do on that page, one short line each. */
	steps: readonly string[];
	/** Shown when the service refuses the password: what is most often wrong. */
	refusedHint?: string;
	/** The service shows the password in groups with spaces that are not part of it. */
	passwordHasNoSpaces?: true;
	/** Set when this service can't be connected with a password: what to say instead. */
	cannot?: string;
	/** The app whose own sign-in opens this mail. */
	instead?: { app: "microsoft"; line: string };
}

const tls = (host: string, port: number): MailServer => ({ host, port, security: "tls" });
const starttls = (host: string, port: number): MailServer => ({ host, port, security: "starttls" });

export const MAIL_PROVIDERS: readonly MailProvider[] = [
	{
		id: "gmail",
		name: "Gmail",
		domains: ["gmail.com", "googlemail.com"],
		mx: ["google.com", "googlemail.com"],
		servers: { imap: tls("imap.gmail.com", 993), smtp: tls("smtp.gmail.com", 465) },
		passwordPage: "https://myaccount.google.com/apppasswords",
		passwordName: "app password",
		steps: ["Open Google's page and type a name, such as exxperts.", "Press Create. Google shows 16 letters.", "Copy them here."],
		refusedHint: "Use the 16 letters Google showed you, not your usual password. The page for them needs 2-Step Verification switched on. A work or school account may not allow them.",
		passwordHasNoSpaces: true,
	},
	{
		id: "icloud-mail",
		name: "iCloud Mail",
		domains: ["icloud.com", "me.com", "mac.com"],
		mx: ["icloud.com"],
		servers: { imap: tls("imap.mail.me.com", 993), smtp: starttls("smtp.mail.me.com", 587) },
		caldav: "https://caldav.icloud.com",
		passwordPage: "https://account.apple.com/account/manage",
		passwordName: "app-specific password",
		steps: ["Sign in on Apple's page and open App-Specific Passwords.", "Add one and name it, such as exxperts.", "Copy the password here, dashes included."],
		refusedHint: "Use the app-specific password from Apple's page, not the password of your Apple Account.",
	},
	{
		id: "fastmail",
		name: "Fastmail",
		domains: ["fastmail.com", "fastmail.fm"],
		mx: ["messagingengine.com"],
		servers: { imap: tls("imap.fastmail.com", 993), smtp: tls("smtp.fastmail.com", 465) },
		caldav: "https://caldav.fastmail.com",
		passwordPage: "https://app.fastmail.com/settings/security",
		passwordName: "app password",
		steps: ["Open Fastmail's Privacy & Security settings.", "Add an app password that covers mail, calendars and contacts.", "Copy it here."],
		refusedHint: "Use an app password from Fastmail's settings, not your usual password.",
	},
	{
		id: "yahoo-mail",
		name: "Yahoo Mail",
		domains: ["yahoo.com", "yahoo.de", "yahoo.fr", "yahoo.it", "yahoo.es", "yahoo.co.uk", "ymail.com", "rocketmail.com"],
		mx: ["yahoodns.net"],
		servers: { imap: tls("imap.mail.yahoo.com", 993), smtp: tls("smtp.mail.yahoo.com", 465) },
		passwordPage: "https://login.yahoo.com/account/security",
		passwordName: "app password",
		steps: ["Open Yahoo's Account Security page.", "Make an app password and name it, such as exxperts.", "Copy it here."],
		refusedHint: "Use an app password from Yahoo's page, not your usual password. Yahoo doesn't offer them on every account.",
		passwordHasNoSpaces: true,
	},
	{
		id: "gmx",
		name: "GMX",
		domains: ["gmx.net", "gmx.de", "gmx.ch", "gmx.at"],
		servers: { imap: tls("imap.gmx.net", 993), smtp: tls("mail.gmx.net", 465) },
		passwordName: "password",
		steps: ["In GMX, open the settings for POP3 and IMAP.", "Allow other programs to open your mail.", "Type your GMX password here, or an app password if you use two-factor sign-in."],
		refusedHint: "GMX keeps other programs out until you allow them in its settings for POP3 and IMAP. With two-factor sign-in it wants an app password.",
	},
	{
		id: "gmx-com",
		name: "GMX",
		domains: ["gmx.com", "gmx.us", "gmx.co.uk"],
		servers: { imap: tls("imap.gmx.com", 993), smtp: tls("mail.gmx.com", 465) },
		passwordName: "password",
		steps: ["In GMX, open the settings for POP3 and IMAP.", "Allow other programs to open your mail.", "Type your GMX password here, or an app password if you use two-factor sign-in."],
		refusedHint: "GMX keeps other programs out until you allow them in its settings for POP3 and IMAP. With two-factor sign-in it wants an app password.",
	},
	{
		id: "web-de",
		name: "WEB.DE",
		domains: ["web.de"],
		servers: { imap: tls("imap.web.de", 993), smtp: starttls("smtp.web.de", 587) },
		passwordName: "password",
		steps: ["In WEB.DE, open the settings for POP3 and IMAP.", "Allow other programs to open your mail.", "Type your WEB.DE password here, or an app password if you use two-factor sign-in."],
		refusedHint: "WEB.DE keeps other programs out until you allow them in its settings for POP3 and IMAP. With two-factor sign-in it wants an app password.",
	},
	{
		id: "infomaniak",
		name: "Infomaniak Mail",
		domains: ["ikmail.com", "ik.me", "etik.com"],
		mx: ["infomaniak.ch", "infomaniak.com"],
		servers: { imap: tls("mail.infomaniak.com", 993), smtp: tls("mail.infomaniak.com", 465) },
		passwordName: "mail password",
		steps: ["In Infomaniak Mail, open the settings of this address.", "Make a password for a device or program.", "Copy it here."],
		refusedHint: "Use the password Infomaniak makes for one address, not the one you sign in to Infomaniak with.",
	},
	{
		id: "outlook",
		name: "Outlook",
		domains: ["outlook.com", "outlook.de", "outlook.fr", "hotmail.com", "hotmail.de", "hotmail.fr", "hotmail.ch", "hotmail.co.uk", "live.com", "live.de", "live.fr", "msn.com"],
		mx: ["outlook.com", "protection.outlook.com"],
		passwordName: "password",
		steps: [],
		cannot: "Microsoft no longer lets apps open mail with a password, and exxperts can't sign in with Microsoft yet. The room's browser can open Outlook on the web instead.",
		instead: { app: "microsoft", line: "Microsoft lets no app open mail with a password. Connect your Microsoft account instead: its mail comes with it." },
	},
	{
		id: "proton-mail",
		name: "Proton Mail",
		domains: ["proton.me", "protonmail.com", "protonmail.ch", "pm.me"],
		mx: ["protonmail.ch"],
		passwordName: "password",
		steps: [],
		cannot: "Proton keeps mail locked to its own apps, so exxperts can't open it yet.",
	},
];

/** The part after the @, in small letters; null when this isn't a mail address yet. */
export function mailDomain(address: string): string | null {
	const match = /^[^\s@<>"]+@([^\s@<>"]+\.[^\s@<>".]{2,})$/.exec(address.trim());
	return match ? match[1].toLowerCase() : null;
}

/** The service an address is always with, by its ending. */
export function providerOfAddress(address: string): MailProvider | null {
	const domain = mailDomain(address);
	return domain ? (MAIL_PROVIDERS.find((provider) => provider.domains.includes(domain)) ?? null) : null;
}

/** The service that runs a domain's mail, by the mail servers the domain names. */
export function providerOfMailServers(hosts: readonly string[]): MailProvider | null {
	const names = hosts.map((host) => host.toLowerCase().replace(/\.$/, ""));
	return MAIL_PROVIDERS.find((provider) => provider.mx?.some((ending) => names.some((name) => name === ending || name.endsWith(`.${ending}`)))) ?? null;
}

export const providerById = (id: unknown): MailProvider | null => MAIL_PROVIDERS.find((provider) => provider.id === id) ?? null;

const ON_THIS_COMPUTER = /^(localhost|127\.0\.0\.1|::1)$/;
const inAscii = (name: string): string => {
	try {
		return new URL(`http://${name}`).hostname;
	} catch {
		return name.toLowerCase();
	}
};

/**
 * The servers whose name says nothing about the address: neither under its own
 * domain nor on this computer. A domain names its servers over DNS, which
 * whoever runs the network can answer, so the person looks at these first.
 */
export function serversElsewhere(address: string, servers: MailServers): string[] {
	const domain = inAscii(mailDomain(address) ?? "");
	const hosts = [servers.imap.host, servers.smtp.host].map((host) => host.trim().toLowerCase().replace(/\.$/, ""));
	return [...new Set(hosts)].filter((host) => host !== domain && !host.endsWith(`.${domain}`) && !ON_THIS_COMPUTER.test(host));
}
