import fs from "node:fs";
import { askerLeftSignal } from "./memorize-discussion-keep.js";
import { isSharedServer } from "./server-hooks.js";

/** The longest one request is held for a file that stays the same; the page then asks again. */
const HELD_MS = 20_000;
const LOOK_MS = 500;

/** Which save of the file this is; null while it isn't there. Never through a link. */
async function versionOf(file: string): Promise<string | null> {
	try {
		const stat = await fs.promises.lstat(file, { bigint: true });
		return `"${stat.ino}-${stat.mtimeNs}-${stat.size}"`;
	} catch {
		return null;
	}
}

/**
 * How the side panel learns that the file it shows was saved again. Each answer names the file's version (its ETag); the
 * panel asks for the file again with that version and `Prefer: wait`, and the request is held until the file is another,
 * and its save has ended, or for HELD_MS. Nothing is kept between requests.
 *
 * True when the file is still the one the page has: the answer is then "not modified". A shared server holds nothing.
 */
export async function stillTheShownFile(req: { headers: Record<string, unknown> }, reply: { raw: Parameters<typeof askerLeftSignal>[0]; header(name: string, value: string): unknown }, file: string): Promise<boolean> {
	if (isSharedServer()) return false;
	const has = req.headers["if-none-match"];
	let now = await versionOf(file);
	if (typeof has === "string" && req.headers.prefer === "wait") {
		const left = askerLeftSignal(reply.raw);
		const until = Date.now() + HELD_MS;
		let before = has;
		// A file being saved is missing or half written for a moment: it counts as another once two looks agree.
		while (!left.aborted && Date.now() < until && (now === null || now === has || now !== before)) {
			before = now ?? has;
			await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
			now = await versionOf(file);
		}
	}
	if (now !== null) reply.header("etag", now);
	return typeof has === "string" && (now === null || now === has);
}
