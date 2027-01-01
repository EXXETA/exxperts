// What the person reads when the computer's key store keeps their saved
// sign-ins closed, for the server and the page alike. The first sentence says
// what happened, the rest what to do.

/** The code of a call that failed for it. */
export const SIGN_INS_CLOSED_CODE = "sign_ins_closed";

/** The code of a connector whose saved key never opens here. */
export const CONNECTOR_KEY_GONE_CODE = "connector_key_gone";

/** The key is another computer's, or gone from this one's key store, so it never opens here. */
export const CONNECTOR_KEY_GONE = "This connector's saved key can't be opened on this computer. Give it the key again in Settings, Connectors, or add the connector again.";

/** `platform`: the server's, as Node names it. `where`: where to sign in again; empty in Settings itself. */
export function signInsClosedSentence(platform: string, where = " in Settings"): string {
	if (platform === "darwin") return `Your saved sign-ins can't be opened on this Mac right now. Unlock the Keychain in the Keychain Access app and try again, or sign in again${where}.`;
	if (platform === "win32") return `Your saved sign-ins can't be opened on this computer right now. Try again, or sign in again${where}.`;
	return `Your saved sign-ins can't be opened on this computer right now. Unlock the keyring and try again, or sign in again${where}.`;
}

/** The same of one AI, on its row in Settings, in small letters like the row's other states. `away`: read on a phone, not at the computer itself. */
export const savedClosedState = (what: "key" | "sign-in", away: boolean): string => `saved ${what} can't be opened on ${away ? "the" : "this"} computer right now`;

/** The same of every AI there is, above the rooms. */
export const allClosedLine = (away: boolean): string => `Your saved sign-ins can't be opened on ${away ? "the" : "this"} computer right now, so your rooms can't answer.`;
