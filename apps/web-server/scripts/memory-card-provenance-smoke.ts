// Where a note came from, as the memory cards read it through the entries
// route. On the desktop a note she wrote reads as hers and her Pin carries
// its day ("kept by you, ‹day›"). On a shared server "yours" and "kept by you"
// would name whoever reads the card, so neither reaches it there, while where
// read words came from still does. The marks stay in the file either way.
// In-process and offline: the route on a bare app, the shared server switched
// on by registering hooks, as an entry file does.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-card-provenance-home-"));
const root = path.join(tempHome, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(root, { recursive: true });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(tempHome, ".exxperts", "agent");
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = root;

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { registerMemoryEntryRoutes } = await import("../src/memory-entries-api.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
const Fastify = (await import("fastify")).default;
const { noteRowMeta } = await import("../../web-ui/src/memory-surface-copy.js");

try {
	const agentId = createPersistentAgentFromScaffoldInput({ displayName: "Card Provenance Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const l1bPath = path.join(root, agentId, "L1b", "current.md");
	const notes = [
		"## Deep Memory", "", "<!-- entries: next=10 -->", "", "### Supplier", "",
		"<!-- e: id=m-0001 kind=fact saved=2026-12-01 learned=2026-12-01 origin=you -->", "- Our contact at Nordwind is Anna Weber.", "",
		"<!-- e: id=m-0002 kind=fact saved=2026-12-02 pinned=true learned=2026-12-02 origin=email source=\"Nordwind Supplies\" pinnedOn=2026-12-06 -->", "- Nordwind's bank account is DE89 3704 0044 0532 0130 00.", "",
		"<!-- e: id=m-0003 kind=fact saved=2026-12-03 learned=2026-12-03 origin=chat -->", "- The deposit is paid in July.", "",
		"<!-- e: id=m-0004 kind=fact saved=2026-12-04 learned=2026-12-04 origin=chat -->", "- The Kestrel budget is 55,000 euros.", "",
	].join("\n");
	const before = fs.readFileSync(l1bPath, "utf-8");
	fs.writeFileSync(l1bPath, before.replace(/^## Deep Memory\s*$/m, notes), { mode: 0o600 });

	const app = Fastify();
	registerMemoryEntryRoutes(app, { usableRoom: (id) => ({ id }), errorReply: (reply, error) => reply.code(500).send({ error: String(error) }), history: () => ({ history: [] }) });
	await app.ready();
	const cards = async () => {
		const response = await app.inject({ method: "GET", url: `/api/persistent-agents/${agentId}/memory/entries` });
		assert(response.statusCode === 200, `the entries route answers, got ${response.statusCode} ${response.body.slice(0, 200)}`);
		const entries = (response.json().topics as Array<{ entries: Array<Record<string, unknown>> }>).flatMap((topic) => topic.entries);
		return (id: string) => entries.find((entry) => entry.id === id)!;
	};

	const desktop = await cards();
	assert(desktop("m-0001").origin === "you", `on the desktop her note reads as hers, got ${JSON.stringify(desktop("m-0001"))}`);
	assert(desktop("m-0002").pinnedOn === "2026-12-06" && desktop("m-0002").origin === "email" && desktop("m-0002").source === "Nordwind Supplies", `on the desktop her Pin carries its day beside where the words came from, got ${JSON.stringify(desktop("m-0002"))}`);
	assert(desktop("m-0003").origin === "chat", `a note from the chat says so, got ${JSON.stringify(desktop("m-0003"))}`);
	console.log("  ok  desktop: the card says yours, kept by you with its day, and where read words came from");

	// Her hand edit of a note the chat wrote: the line says she edited it, never that she added it.
	const edit = await app.inject({ method: "PUT", url: `/api/persistent-agents/${agentId}/memory/entries/m-0004`, payload: { text: "- The Kestrel budget is 60,000 euros." } });
	assert(edit.statusCode === 200, `her edit saves, got ${edit.statusCode} ${edit.body.slice(0, 200)}`);
	const edited = await cards();
	assert(edited("m-0004").origin === "you" && edited("m-0004").edited === true, `her edited note is hers and marked edited, got ${JSON.stringify(edited("m-0004"))}`);
	assert(noteRowMeta(edited("m-0004") as any) === "Edited by you", `her edited note's line says she edited it, got ${noteRowMeta(edited("m-0004") as any)}`);
	assert(edited("m-0001").edited === undefined && noteRowMeta(edited("m-0001") as any) === "Added by you", `allowed: a note of hers from a file without the mark reads as before, got ${JSON.stringify(edited("m-0001"))} ${noteRowMeta(edited("m-0001") as any)}`);
	assert(/id=m-0004 [^\n]*origin=you edited=true/.test(fs.readFileSync(l1bPath, "utf-8")), "the file keeps the edit's mark beside origin you");
	console.log("  ok  desktop: her hand edit reads edited by you; a note she added reads added by you");

	registerServerHooks({});
	const shared = await cards();
	assert(shared("m-0001").origin === undefined, `on a shared server no card says "yours", got ${JSON.stringify(shared("m-0001"))}`);
	assert(shared("m-0002").pinnedOn === undefined && shared("m-0002").pinned === true, `on a shared server a pin carries no "kept by you" day, and stays a pin, got ${JSON.stringify(shared("m-0002"))}`);
	assert(shared("m-0002").origin === "email" && shared("m-0002").source === "Nordwind Supplies" && shared("m-0003").origin === "chat", `allowed: on a shared server read words and the chat still say where they came from, got ${JSON.stringify([shared("m-0002"), shared("m-0003")])}`);
	const file = fs.readFileSync(l1bPath, "utf-8");
	assert(/id=m-0001 [^\n]*origin=you/.test(file) && /id=m-0002 [^\n]*pinnedOn=2026-12-06/.test(file), "the marks stay in the file, where they guard her notes all the same");
	console.log("  ok  shared server: no card says yours or kept by you; read words and the chat still say where they came from");
	await app.close();
	console.log("memory card provenance smoke passed");
} finally {
	fs.rmSync(tempHome, { recursive: true, force: true });
}
