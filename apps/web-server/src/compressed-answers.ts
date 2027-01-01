import { promisify } from "node:util";
import zlib from "node:zlib";
import { app } from "./server-app.js";

/* Answers go compressed, for a phone or a laptop on a slow line: the list of 25 rooms is 73 KB, and 4 KB so. */

/** Under this, compressing saves no packet. */
const WORTH_IT_BYTES = 1_400;
const gzip = promisify(zlib.gzip);

/** Whether the browser takes this coding; one it names with q=0 it refuses. */
export function takesCoding(accepts: unknown, coding: "br" | "gzip"): boolean {
	return String(accepts ?? "").split(",").some((one) => {
		const [name, ...more] = one.trim().toLowerCase().split(";").map((part) => part.trim());
		return name === coding && !more.some((part) => /^q=0(\.0*)?$/.test(part));
	});
}

/** A page of another site can make the browser ask, but must not learn from an answer's size what is in it. */
const askedElsewhere = (site: unknown): boolean => site === "cross-site" || site === "same-site";

// Static files compress themselves, once each (static-files.ts); a file of a room goes as it is.
app.addHook("onSend", async (req, reply, payload) => {
	if (!req.url.startsWith("/api/") || (typeof payload !== "string" && !Buffer.isBuffer(payload))) return payload;
	if (payload.length < WORTH_IT_BYTES || reply.hasHeader("content-encoding") || !/^application\/json\b/.test(String(reply.getHeader("content-type") ?? ""))) return payload;
	if (askedElsewhere(req.headers["sec-fetch-site"]) || !takesCoding(req.headers["accept-encoding"], "gzip")) return payload;
	const small = await gzip(payload, { level: 1 });
	reply.header("content-encoding", "gzip").header("vary", "accept-encoding").removeHeader("content-length");
	return small;
});
