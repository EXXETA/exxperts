/**
 * A server's address as people type it: without "http://" in front. Pure, so
 * the web page completes it the same way the server does.
 */

/** This computer, or one on the network at home or at work: such servers rarely have the certificate that https needs. */
const NEARBY = /^(?:localhost|127(?:\.\d+){3}|\[::1\]|10(?:\.\d+){3}|192\.168(?:\.\d+){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2}|[^.:/[\]]+|[^:/]+\.(?:local|lan|home|internal))$/i;

/** Whether an address is this computer's, or one at home or at work, where an AI often asks for no key. */
export function isNearby(typed: string): boolean {
	return NEARBY.test(parsed(completeAddress(typed))?.hostname ?? "");
}

/** What stands in for the key of an AI that needs none: every call carries something, and it ignores this. */
export const NO_KEY = "none";

/** The address with its start: https, so that a key never crosses the internet in the open, unless the server is nearby. One that has a start stays as typed. */
export function completeAddress(typed: string): string {
	const address = typed.trim();
	if (!address || /^[a-z][a-z\d+.-]*:\/\//i.test(address)) return address;
	if (/^[:/?#]|\s/.test(address)) return address;
	// The host a request really goes to, not the one the text seems to name: "localhost:x@example.com" is example.com.
	const host = parsed(`https://${address}`)?.hostname ?? "";
	return `${NEARBY.test(host) ? "http" : "https"}://${address}`;
}

function parsed(address: string): URL | null {
	try {
		return new URL(address);
	} catch {
		return null;
	}
}

/** Why a completed address is refused, or null. One with a user name in it hides where it goes, and no request may carry it. */
export function addressRefusal(address: string): string | null {
	// Said without what was typed: it may be a key, or a whole note with one in it.
	if (/\s/.test(address)) return "That isn't an address. Put only the address here, and the key in its own field.";
	if (/^https?:\/\/sk-/i.test(address)) return "That looks like a key. Put the address here, and the key in its own field.";
	if (!/^https?:\/\//.test(address)) return "The address must start with http:// or https://.";
	const url = parsed(address);
	return url && (url.username || url.password) ? "The address can't hold a user name or password. Leave out the part before the @." : null;
}

/** Whether a text is an address rather than a key: it names http, a port, or a host with a dot in it, in small letters as people write them. */
export function looksLikeAddress(text: string): boolean {
	const typed = text.trim();
	return /^https?:\/\/\S+$/i.test(typed)
		|| /^(?:localhost|[a-z\d-]+(?:\.[a-z\d-]+)*):\d{2,5}(?:\/\S*)?$/i.test(typed)
		|| (typed.length < 80 && /^(?:\d+(?:\.\d+){3}|(?:[a-z\d-]+\.)+[a-z]{2,12})(?:\/\S*)?$/.test(typed));
}
