import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ensureProductAppStateRoot, productAppStatePath, stateHome } from "../../../pi-package/product-state-paths.js";
import { savedTextOrThrow } from "./saved-text.js";

let mark: string | null = null;

/**
 * This data's own mark, which says nothing about it: a browser keeps unsent words and unsaved file texts under it, as every
 * profile is open at the same address and two of them may have a room of the same id. It is made once and stays with the
 * data. A profile's folder counts too, so that one copied by hand has another. Null while it can't be read or kept: a page
 * then keeps such words for nobody, rather than for the wrong one.
 */
export function dataMark(): string | null {
	if (mark !== null) return mark;
	try {
		const file = productAppStatePath("data-mark");
		let made = savedTextOrThrow(file)?.trim();
		if (!made) {
			made = randomBytes(16).toString("hex");
			ensureProductAppStateRoot();
			writeFileAtomic(file, `${made}\n`, { mode: 0o600 });
		}
		const folder = path.basename(stateHome());
		return (mark = createHash("sha256").update(`${made} ${folder.startsWith(".exxperts-") ? folder : ""}`).digest("hex").slice(0, 16));
	} catch {
		return null;
	}
}
