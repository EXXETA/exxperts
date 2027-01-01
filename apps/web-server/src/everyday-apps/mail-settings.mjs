// The mail program's settings, and what a failed connection means for a person.
import net from "node:net";

/** The app hands the settings over in this variable: base64url of JSON. It holds the password, so its value is never logged. */
const SETTINGS_VARIABLE = "EXXPERTS_APP_SETTINGS";

/** A sentence for the person or the model; everything else that is thrown gets translated first. */
export class PlainError extends Error {}

/** Thrown when settings can't be used; its text names the setting, never its value. */
export class SettingsError extends PlainError {}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const isText = (value) => typeof value === "string" && value.trim() !== "" && !/[\u0000-\u001f\u007f]/.test(value);

function readServer(server, name) {
	if (!server || typeof server !== "object") throw new SettingsError(`The ${name} server is missing from the settings.`);
	if (!isText(server.host)) throw new SettingsError(`The ${name} server has no address.`);
	const host = server.host.trim().replace(/^\[(.*)\]$/, "$1").toLowerCase();
	if (/[\s/@]/.test(host) || (host.includes(":") && !net.isIPv6(host))) throw new SettingsError(`The address of the ${name} server isn't a server name.`);
	const port = Number(server.port);
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SettingsError(`The port of the ${name} server isn't a number from 1 to 65535.`);
	if (!["tls", "starttls", "none"].includes(server.security)) throw new SettingsError(`The ${name} server's security has to be tls, starttls or none.`);
	// A password must not cross a network in the clear; on this computer there is no network to cross.
	if (server.security === "none" && !LOCAL_HOSTS.has(host)) throw new SettingsError(`The ${name} server has to use an encrypted connection.`);
	return { host, port, security: server.security };
}

/** Reads the settings from the environment and takes the variable out of it, so nothing started later inherits the password. */
export function readSettings(env = process.env) {
	const encoded = env[SETTINGS_VARIABLE];
	delete env[SETTINGS_VARIABLE];
	if (!encoded) throw new SettingsError("The mail settings are missing.");
	let given;
	try {
		given = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
	} catch {
		throw new SettingsError("The mail settings can't be read.");
	}
	if (!given || typeof given !== "object" || given.v !== 1) throw new SettingsError("The mail settings are from another version of the app.");
	if (!isText(given.address) || !/^[^\s@<>]+@[^\s@<>]+$/.test(given.address.trim())) throw new SettingsError("The mail address in the settings isn't a mail address.");
	if (!isText(given.user)) throw new SettingsError("The user name is missing from the settings.");
	if (typeof given.password !== "string" || given.password === "") throw new SettingsError("The password is missing from the settings.");
	if (/[\u0000\r\n]/.test(given.password)) throw new SettingsError("The password has a line break in it.");
	if (given.may !== "read" && given.may !== "write") throw new SettingsError("The settings don't say what the mail app may do.");
	const reachDays = Number(given.reachDays ?? 0);
	if (!Number.isFinite(reachDays) || reachDays < 0) throw new SettingsError("The settings don't say how far back the mail app may read.");
	return {
		address: given.address.trim(),
		name: isText(given.name) ? given.name.trim() : "",
		user: given.user.trim(),
		password: given.password,
		imap: readServer(given.imap, "incoming mail (IMAP)"),
		// Someone who only reads needs no outgoing server.
		smtp: given.may === "write" || given.smtp ? readServer(given.smtp, "outgoing mail (SMTP)") : undefined,
		may: given.may,
		reachDays,
		// Only for trying the app: an address book on this computer. The real ones are known by the mail server (address-book.mjs).
		...(isText(given.addressBook) && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(given.addressBook) ? { addressBook: given.addressBook } : {}),
	};
}

/** The server's own words, on one line, without the password in any of the shapes it is sent in. */
export function serverWords(text, settings) {
	const fold = (given) => given.replace(/\s+/g, " ").trim();
	let words = String(text ?? "");
	if (settings?.password) {
		const { user, password } = settings;
		const shapes = [
			password,
			JSON.stringify(password).slice(1, -1),
			encodeURIComponent(password),
			Buffer.from(password).toString("base64"),
			Buffer.from(`\u0000${user}\u0000${password}`).toString("base64"),
		];
		// Taken out before the spaces are folded and after: a server may have folded those in the password itself.
		for (const shape of shapes) words = words.split(shape).join("[password]");
		words = fold(words);
		for (const shape of shapes) if (fold(shape)) words = words.split(fold(shape)).join("[password]");
	}
	words = fold(words);
	return words.length > 300 ? `${words.slice(0, 297)}...` : words;
}

const CERTIFICATE_CODES = /^(CERT_|ERR_TLS_CERT|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_(VERIFY|GET|DECRYPT|DECODE)|ERROR_IN_CERT|HOSTNAME_MISMATCH|INVALID_CA|INVALID_PURPOSE|PATH_LENGTH)/;
const NOT_ALLOWED_WORDS = /not enabled for|(imap|smtp|pop3?|app|mail client|third.party|external|basic auth\w*)[^.]{0,40}(is|are|has been|have been)? ?(disabled|turned off|switched off|deactivated|blocked|not (enabled|allowed|permitted|activated))|BasicAuthBlocked|SmtpClientAuthentication is disabled|log ?in via your web browser|LOGINDISABLED|less secure app/i;

/**
 * Says why a connection failed, in the kinds the app has words for.
 * `detail` is what the server or the system said; `closed`: something was
 * there and hung up. `security`: the encryption that was tried, where the
 * caller knows it.
 */
export function explainFailure(error, settings, security) {
	if (error instanceof SettingsError) return { why: "settings", detail: error.message };
	const chain = [error, error?.cause, error?._err, error?.cause?.cause].filter(Boolean);
	const codes = chain.flatMap((one) => [one.code, one.errno]).filter((code) => typeof code === "string");
	const response = chain.map((one) => one.responseText || (typeof one.response === "string" ? one.response : "")).find(Boolean);
	const detail = serverWords(response || error?.reason || error?.message || "No reason was given.", settings);
	const has = (test) => codes.some((code) => (test instanceof RegExp ? test.test(code) : test === code));
	const says = `${response ?? ""} ${error?.message ?? ""} ${chain.map((one) => one.serverResponseCode ?? "").join(" ")}`;
	if (has(/^(EPROTO|ERR_SSL_)/)) return { why: "encryption", detail: serverWords(`This port doesn't answer with the kind of encryption that is set. ${detail}`, settings) };
	if (/STARTTLS/.test(says) && !response) return { why: "encryption", detail: "The server doesn't offer an encrypted connection on this port." };
	if (has("TOO_SLOW")) return { why: "too-slow", detail };
	if (has(CERTIFICATE_CODES) || /certificate|altnames/i.test(error?.message ?? "")) return { why: "certificate", detail };
	if (error?.authenticationFailed || has("EAUTH")) {
		if (NOT_ALLOWED_WORDS.test(says)) return { why: "not-allowed", detail };
		// UNAVAILABLE is the server's own trouble: telling the person their password is wrong would send them the wrong way.
		if (/\bUNAVAILABLE\b|^\s*4\d\d/.test(says) || (error?.responseCode >= 400 && error.responseCode < 500)) return { why: "other", detail };
		return { why: "password", detail };
	}
	if (has("ENOTFOUND") || /ENOTFOUND/.test(error?.message ?? "")) return { why: "not-found", detail };
	// A server that waits for an encrypted hello says nothing to one who waits for its greeting.
	if (security && security !== "tls" && (has("GREETING_TIMEOUT") || /greeting never received/i.test(error?.message ?? ""))) return { why: "encryption", detail };
	if (has("GREETING_TIMEOUT") || /greeting never received/i.test(error?.message ?? "")) return { why: "too-slow", detail };
	// No name could be looked up at all, or there is no way out: this computer's connection, not the server.
	if (has(/^(EAI_AGAIN|ENETUNREACH|ENETDOWN|EDNS)$/)) return { why: "offline", detail };
	if (has(/^(ECONNRESET|EPIPE|EConnectionClosed|NoConnection|ClosedAfterConnect\w+)$/)) return { why: "unreachable", detail, closed: true };
	if (has(/^(ECONNREFUSED|EHOSTUNREACH|EHOSTDOWN|ETIMEDOUT|ETIMEOUT|CONNECT_TIMEOUT|ECONNECTION)$/) || /ECONNREFUSED/.test(error?.message ?? "")) {
		return { why: "unreachable", detail };
	}
	return { why: "other", detail };
}

/** The same kinds as a sentence, for a tool that failed on the way to the server. */
export function failureSentence(error, settings, server = "mail") {
	const { why, detail } = explainFailure(error, settings);
	const said = ` It said: ${detail}`;
	switch (why) {
		case "password": return `The ${server} server didn't accept the user name or password. The person can type a new one with New password, on this connector's page in Settings, Connectors.${said}`;
		case "not-allowed": return `The ${server} server doesn't let apps in for this account at the moment. That is switched on in the account's own settings.${said}`;
		case "not-found": return `The ${server} server's address couldn't be found. Is this computer online?`;
		case "offline":
		case "unreachable": return `The ${server} server couldn't be reached. Is this computer online?`;
		case "certificate": return `The ${server} server couldn't prove who it is, so nothing was sent to it. ${detail}`;
		case "too-slow": return `The ${server} server took too long to answer. Trying again later may help.`;
		case "encryption": return `The ${server} server answers with another encryption than the one that is set. It can be changed on the Connectors page.`;
		case "settings": return detail;
		default: return `The ${server} server refused this.${said}`;
	}
}

/** The name, in a call's and an answer's `_meta`, of what the app and this program tell each other about a mail that waited for a yes (mail-since.mjs). A model has no way to write one. */
export const WRITTEN_SINCE = "exxperts/written-since";
/** The addresses the mail server refused while it took the mail for the others. */
export const NOT_REACHED = "exxperts/not-reached";
/** What the mail program put into the folder it was given: each file's place there, and the name it came with. */
export const FILES_SAVED = "exxperts/files-saved";
