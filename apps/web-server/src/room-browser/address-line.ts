// What the person writes in the browser's address line, and in the address of a page to watch.

const WEBSITES_ONLY = "The browser opens websites only, at addresses that begin with http or https.";
const ON_THIS_COMPUTER = "That is a place on your computer, and the browser opens websites only. To work with a file, add it in the chat.";
/** A place on this computer: a path or a file address on its own, quoted or not, or one into a person's own folder anywhere in the words. */
const LOCAL_PLACE = /^["']?(?:file:|\.{0,2}[\\/]|~[^\s\\/]*[\\/]|[a-z]:[\\/])|(?:^|[\s"'(=])(?:file:[\\/]|~[\\/]|\/(?:users|home|volumes)\/|[a-z]:[\\/])/i;
const OTHER_SCHEME = /^(?:[a-z][a-z0-9+.-]*:\/\/|(?:about|blob|chrome|data|javascript|mailto|tel|view-source):)/i;
const NUMBERED_HOST = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:.]+\])(?::\d+)?(?:[/?#]|$)/i;

/**
 * What the person wrote in the address line: an address, a name without its
 * scheme, or words to search for. What can only be an address of another kind
 * is refused in words: searching for it would send a path on this computer, or
 * what a link holds, to the search site.
 */
export function addressFrom(written: string): { url: string } | { refused: string } {
	if (/^https?:\/\//i.test(written)) return { url: written };
	if (LOCAL_PLACE.test(written)) return { refused: ON_THIS_COMPUTER };
	if (OTHER_SCHEME.test(written)) return { refused: WEBSITES_ONLY };
	if (/^[^\s/]+\.[a-z]{2,}(?:[:/?#]|$)/i.test(written) || /^localhost\b/i.test(written) || NUMBERED_HOST.test(written)) return { url: `https://${written}` };
	return { url: `https://duckduckgo.com/?q=${encodeURIComponent(written)}` };
}
