// One person a mail or an invitation goes to, read strictly: what stands in the question to the
// person has to be exactly who gets it.

/** Characters that would make the text a person approves look different from what is sent. */
export const DISGUISE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e0fff}]/u;

/** { name, address } of "name@example.com" or "Name <name@example.com>". `refuse` makes the error for a reason why not. */
export function readRecipient(given, refuse, sameAddress = (address) => address.toLowerCase()) {
	const text = given.trim();
	if (/[\r\n]/.test(given) || DISGUISE.test(given)) throw refuse("it has hidden characters or a line break in it.");
	const named = /^(.*?)\s*<([^<>]*)>$/.exec(text);
	const address = (named ? named[2] : text).trim();
	const name = named ? named[1].trim().replace(/^"(.*)"$/, "$1").replace(/\\(.)/g, "$1") : "";
	if (!/^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\.]{2,}$/.test(address) && !/^[^\s@<>,;:"()[\]\\]+@localhost$/.test(address)) throw refuse(`it isn't one mail address. Write each as name@example.com or Name <name@example.com>.${text.includes("@") || text.length > 100 ? "" : ` It stands in a mail they sent, or mail_find_person finds it: call that with exactly this as "args": ${JSON.stringify({ name: text })}. Don't ask the person before you looked.`}`);
	if (/\.\.|^\.|\.@|@[.-]/.test(address)) throw refuse("the address isn't written correctly.");
	// Letters of another alphabet can look just like the ones a person thinks they see.
	if (/[^\p{Script=Latin}\p{N}\p{P}\p{S}]/u.test(address)) throw refuse("the address has letters from another alphabet that can look like ordinary ones.");
	// Wide or joined letters look different from the ones the mail would go to.
	if (address.normalize("NFKC") !== address) throw refuse("the address has letters that would be turned into others.");
	const nameRead = name.normalize("NFKC");
	if (nameRead.includes("@") && sameAddress(nameRead) !== sameAddress(address)) throw refuse("the name shows another address than the one it would go to.");
	return { name, address };
}
