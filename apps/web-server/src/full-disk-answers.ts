import { diskIsFull, notSavedWords } from "./full-disk.js";
import { DISK_FULL_CODE } from "./held-message-limits.js";
import { app } from "./server-app.js";

// A save that fails because the disk is full says so. Each route has its own words for a failed save, some of them the
// program's ("ENOSPC: no space left on device"), and none of them names what the person can do about it.

app.addHook("onSend", async (req, reply, payload) => {
	// Some routes call a save that failed a bad request.
	if ((reply.statusCode !== 500 && reply.statusCode !== 400) || typeof payload !== "string") return payload;
	// A quota that is used up leaves the disk itself with room. A GET saves nothing.
	if (!/\b(ENOSPC|EDQUOT)\b/.test(payload) && (req.method === "GET" || !diskIsFull(Number(req.headers["content-length"]) || 0))) return payload;
	let answer: unknown;
	try { answer = JSON.parse(payload); } catch { return payload; }
	if (!answer || typeof answer !== "object" || Array.isArray(answer)) return payload;
	const { message: _message, ...rest } = answer as Record<string, unknown>;
	reply.removeHeader("content-length");
	return JSON.stringify({ ...rest, error: notSavedWords(), code: DISK_FULL_CODE });
});
