/** What stays as the address has it: no letter, one that isn't seen or looks like a sign, and those written from right to left, which change places with what stands beside them. */
const KEPT = /[^\p{L}\p{M}]|\p{Script=Inherited}|\p{Default_Ignorable_Code_Point}|[\u02B0-\u02FF\u0590-\u08FF\u3031-\u3035\uA4F8-\uA4FD\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/gu;

/**
 * An address as one reads it: "/wiki/Évora", not "/wiki/%C3%89vora". Only letters after the site's name are written out.
 * The name itself stays as the browser has it ("xn--…"), where letters of another alphabet could pass for a known site.
 * Opened as it is shown, it is the same address.
 */
export function readableAddress(address: string): string {
	const [, site, rest] = /^(https?:\/\/[^/?#]*)(.*)$/is.exec(address) ?? [];
	if (site === undefined) return address;
	return site + rest.replace(/(?:%[89a-f][\da-f])+/gi, (written) => {
		try {
			return decodeURIComponent(written).replace(KEPT, (sign) => encodeURIComponent(sign));
		} catch {
			return written;
		}
	});
}
