// On a person's own computer rooms take their notes by themselves, and no screen starts Remember, Memorize or Review any
// more. A page left open from an older version, a paired phone or a program could still ask for one here: this one door says
// no. A shared server, whose rooms don't learn by themselves, keeps all three.
//
// Only what starts work is refused. Reading, Cancel, and saving or changing a card that was finished before the update go
// on, and the finished card stays on disk, though no screen of a person's own computer opens it; learning, Undo and Forget
// never pass here.
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

export const BY_HAND_GONE_CODE = "memory_by_hand_gone";
export const BY_HAND_GONE_SENTENCE = "Rooms take their notes by themselves now, so this can't be started any more. Reload the page to go on.";

// Learning, Undo and Forget share much of their code with these runs, and older checks reach it through them on a server like
// a person's own (scripts/smoke-server-start.ts).
const STARTED_BY_CHECKS = process.env.EXXPERTS_TEST_MEMORY_BY_HAND === "1";

const STARTS: ReadonlySet<string> = new Set([
	"checkpoint/propose",
	"absorb/assess", "absorb/discuss", "absorb/discuss/signoff", "absorb/propose", "absorb/runs/:runId/resume",
	"review/assess", "review/discuss", "review/discuss/signoff", "review/runs", "review/runs/:runId/resume",
].map((path) => `POST /api/persistent-agents/:id/${path}`));

/** Whether the request starts Remember, Memorize or Review. `body`: a first read's own Cancel comes to the address that starts it. */
export function startsMemoryByHand(method: string, routeUrl: string | undefined, body?: unknown): boolean {
	if (!STARTS.has(`${method} ${routeUrl}`)) return false;
	return !(routeUrl!.endsWith("/assess") && (body as { cancel?: unknown } | null | undefined)?.cancel === true);
}

// Callback style, as the stop's door: it adds no await to any other request. After the checks of a paired phone
// (remote-routes.ts), so a hidden room and a device for viewing only get the answer they always get.
app.addHook("preHandler", (req, reply, done) => {
	if (isSharedServer() || STARTED_BY_CHECKS || !startsMemoryByHand(req.method, req.routeOptions.url, req.body)) return done();
	reply.code(409).send({ error: BY_HAND_GONE_SENTENCE, code: BY_HAND_GONE_CODE });
});
