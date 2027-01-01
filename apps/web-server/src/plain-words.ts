import { scanInvisibleUnicode } from "./skills-import.js";

/** Words from outside this app, such as a file somebody sent, without what nobody would see in them. */

/** Signs that turn a name around or show as nothing: "invoice" could then end in something else than it seems to. */
const HIDDEN_SIGNS = /[\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g;
/** Words with every sign taken out that nobody would see. */
export const withoutHidden = (text: string): string => {
	const hidden = new Set(scanInvisibleUnicode(text).findings.map(({ codePoint }) => codePoint));
	return (hidden.size ? [...text].filter((sign) => !hidden.has(sign.codePointAt(0)!)).join("") : text).replace(HIDDEN_SIGNS, "");
};
export const plainWords = (text: string): string => withoutHidden(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
