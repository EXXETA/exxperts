import { McpAdminError } from "../mcp-admin.js";
import { app } from "../server-app.js";
import { listedRoomsFor } from "../room-routes.js";
import { isSharedServer } from "../server-hooks.js";
import { changeEverydayAccount, connectBySignIn, connectCalendar, connectMail, connectSlack, everydayAppNamed, findMail, keepMicrosoftKeysFresh, listEverydayAccounts, pointAccountsAtThisInstall, renewEverydayAccount, roomReader } from "./everyday-connect.js";
import { googleSignInNow, startGoogleSignIn } from "./google-sign-in.js";
import { microsoftSignInNow, startMicrosoftSignIn } from "./microsoft-sign-in.js";
import { roomsDid } from "./rooms-did.js";

type Reply = { code: (code: number) => { send: (body: unknown) => unknown } };

/** The log gets the kind of an unexpected error only: its text could hold what the person typed. */
async function answered<T>(reply: Reply, work: () => Promise<T>, failed: string) {
	try {
		return await work();
	} catch (error) {
		if (error instanceof McpAdminError) return reply.code(error.statusCode).send({ error: error.message });
		app.log.warn({ kind: (error as Error | null)?.name }, "everyday apps: a request failed");
		return reply.code(500).send({ error: failed });
	}
}

const body = (raw: unknown): Record<string, unknown> => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {});

const attemptOf = (query: unknown): string | undefined => { const { attempt } = body(query); return typeof attempt === "string" ? attempt : undefined; };

app.get("/api/everyday-apps", async (_req, reply) => answered(reply, listEverydayAccounts, "Couldn't load your apps."));
app.post("/api/everyday-apps/find-mail", async (req, reply) => answered(reply, () => findMail(body(req.body).address), "Couldn't look up this address."));
app.post("/api/everyday-apps/mail", async (req, reply) => answered(reply, () => connectMail(body(req.body)), "Couldn't connect your mail. Try again."));
app.post("/api/everyday-apps/calendar", async (req, reply) => answered(reply, () => connectCalendar(body(req.body)), "Couldn't connect your calendar. Try again."));
app.post("/api/everyday-apps/slack", async (req, reply) => answered(reply, () => connectSlack(body(req.body)), "Couldn't connect Slack. Try again."));
app.post("/api/everyday-apps/google", async (req, reply) => answered(reply, () => startGoogleSignIn(body(req.body)), "Couldn't start the sign-in with Google. Try again."));
app.get("/api/everyday-apps/google", async (req, reply) => answered(reply, async () => googleSignInNow(attemptOf(req.query)), "Couldn't look at the sign-in with Google."));
app.post("/api/everyday-apps/microsoft", async (req, reply) => answered(reply, () => startMicrosoftSignIn(body(req.body)), "Couldn't start the sign-in with Microsoft. Try again."));
app.get("/api/everyday-apps/microsoft", async (req, reply) => answered(reply, async () => microsoftSignInNow(attemptOf(req.query)), "Couldn't look at the sign-in with Microsoft."));
app.post("/api/everyday-apps/notion", async (_req, reply) => answered(reply, () => connectBySignIn("notion"), "Couldn't connect Notion. Try again."));
app.post("/api/everyday-apps/linear", async (_req, reply) => answered(reply, () => connectBySignIn("linear"), "Couldn't connect Linear. Try again."));
app.get("/api/everyday-apps/reader/:room", async (req, reply) => answered(reply, async () => roomReader(String((req.params as { room: string }).room)), "Couldn't look up this room's AI."));
app.get("/api/everyday-apps/:name/did", async (req, reply) => answered(reply, async () => {
	const name = String((req.params as { name: string }).name);
	const everyday = isSharedServer() ? null : await everydayAppNamed(name);
	if (!everyday) return { did: [], more: false };
	const rooms = [...(await listedRoomsFor(req))].sort((a, b) => (Date.parse(b.lastUsedAt ?? "") || 0) - (Date.parse(a.lastUsedAt ?? "") || 0));
	return roomsDid(rooms.map((row) => ({ id: row.id, name: row.displayName?.trim() || row.id, ...(row.activeThread?.threadId ? { threadId: row.activeThread.threadId } : {}) })), everyday, name);
}, "Couldn't load what your rooms did."));
app.put("/api/everyday-apps/:name/sign-in", async (req, reply) => answered(reply, () => renewEverydayAccount(String((req.params as { name: string }).name), body(req.body)), `Couldn't save the new ${"link" in body(req.body) ? "link" : "password"}. Try again.`));
app.put("/api/everyday-apps/:name", async (req, reply) => answered(reply, () => changeEverydayAccount(String((req.params as { name: string }).name), body(req.body)), "Couldn't save the change. Try again."));

if (!isSharedServer()) void pointAccountsAtThisInstall().catch((error: Error) => app.log.warn({ kind: error?.name }, "everyday apps: their programs' place couldn't be written")).then(keepMicrosoftKeysFresh);
