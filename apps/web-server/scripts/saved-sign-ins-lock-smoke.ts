// The AI keys, the connectors' keys and their sign-ins are locked with a key
// from the computer's key store (src/saved-sign-ins/), here a played one:
//
// - what lies there from before is read as it is and locked, nobody signed out;
// - a key store that is locked or silent loses nothing, and is asked again when a sign-in is needed;
// - a key that is gone leaves the app asking for the sign-in, not stuck;
// - an older version finds a file it can read, and what it writes counts;
// - a data folder two computers use in turn keeps a part for each;
// - off, as a service or without a key store, the files are as before the lock;
// - a stop in the middle leaves files that read, and no copy with a key in it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-saved-"));
process.env.HOME = process.env.USERPROFILE = home;
for (const name of ["EXXPERTS_KEY_STORE", "EXXPERTS_SERVICE", "DISPLAY", "WAYLAND_DISPLAY", "MCP_OAUTH_DIR", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) delete process.env[name];
process.once("exit", () => fs.rmSync(home, { recursive: true, force: true }));

const { AuthStorage, getAgentDir } = await import("@exxeta/exxperts-runtime");
const agent = getAgentDir();
assert.ok(agent.startsWith(home), agent);
process.env.PI_CODING_AGENT_DIR ??= agent;
const { keyNoteFile, playSignInsKeyStore, withoutBoxes } = await import("../src/saved-sign-ins/keys.js");
const { folderOf, setLockPolicy } = await import("../src/saved-sign-ins/texts.js");
const { aiIsClosed, fetchAtStart, lockSavedSignIns, openSavedAi, openSavedSignIns } = await import("../src/saved-sign-ins/start.js");
const { CONNECTOR_KEY_GONE, SIGN_INS_CLOSED_CODE } = await import("../src/saved-sign-ins/closed-words.js");
const { playedKeyStore } = await import("./played-key-store.js");
// As text put together, so that the type check leaves the library's own source alone.
const ADAPTER = "pi-mcp-adapter";
const adapterConfig = await import(`${ADAPTER}/config.ts`);
const adapterAuth = await import(`${ADAPTER}/mcp-auth.ts`);
const row = (text: string) => console.log(`✓ ${text}`);

type Store = ReturnType<typeof playedKeyStore>;
const authFile = path.join(agent, "auth.json"), mcpFile = path.join(agent, "mcp.json");
const tokensFile = (name: string) => path.join(agent, "mcp-oauth", folderOf(name), "tokens.json");
const read = (file: string) => fs.readFileSync(file, "utf8");
const json = (file: string) => JSON.parse(read(file));
const put = (file: string, value: unknown) => {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2), { mode: 0o600 });
};
const warnings: string[] = [];
let started = false;
/** The app starts, reads its files, and then locks what is open. */
async function start(store: Store, { locks = true } = {}): Promise<void> {
	playSignInsKeyStore(store.options);
	store.asked.length = 0;
	await (started ? fetchAtStart() : openSavedSignIns());
	started = true;
	if (locks) await lockSavedSignIns((line) => warnings.push(line));
}
const keyOf = (provider: string) => AuthStorage.create().getApiKey(provider);
const connectors = () => adapterConfig.loadMcpConfig().mcpServers as Record<string, any>;

// Nothing here is real. Each has a word of its own, to be looked for on the disk.
const LATER = Date.now() + 86_400_000;
const AUTH = {
	anthropic: { type: "api_key", key: "made-up-anthropic-4711" },
	"openai-codex": { type: "oauth", access: "made-up-access-4712", refresh: "made-up-refresh-4713", expires: LATER, clientId: "app" },
	"claude-code": { type: "claude_code" },
};
const SETTINGS = (secret: unknown) => Buffer.from(JSON.stringify({ kind: "mail", user: "robin@example.org", ...(secret ? { secret } : { password: "made-up-mail-4720" }) })).toString("base64url");
const MCP = {
	settings: { toolPrefix: "none" },
	mcpServers: {
		tracker: { url: "https://tracker.example.org/mcp", bearerToken: "made-up-bearer-4714", auth: "bearer" },
		notes: { url: "https://notes.example.org/mcp?key=made-up-query-4715", headers: { "X-Api-Key": "made-up-header-4716", Authorization: "Bearer ${NOTES_TOKEN}" } },
		files: { command: "node", args: ["files.mjs", "--token", "made-up-argument-4717", "--port", "8080"], env: { FILES_KEY: "made-up-env-4718", PLAIN: "${HOME}" } },
		design: { url: "https://design.example.org/mcp", oauth: { clientId: "design-app", clientSecret: "made-up-client-4719" } },
		mail: { command: "node", args: ["mail.mjs"], env: { EXXPERTS_APP_SETTINGS: SETTINGS(null) } },
		calendar: { command: "node", args: ["calendar.mjs"], env: { EXXPERTS_APP_SETTINGS: SETTINGS({ in: "secret-service", id: "calendar-1" }) } },
	},
};
const TOKENS = { tokens: { accessToken: "made-up-token-4721", refreshToken: "made-up-renewal-4722" }, serverUrl: "https://design.example.org/mcp" };
const files = () => (fs.readdirSync(home, { recursive: true }) as string[]).map((name) => path.join(home, name)).filter((file) => fs.statSync(file).isFile());
const showing = () => files().filter((file) => /made-up-|4720/.test(read(file)) || read(file).includes(SETTINGS(null))).map((file) => path.relative(home, file));
const before = () => {
	fs.rmSync(path.dirname(agent), { recursive: true, force: true });
	put(authFile, AUTH);
	put(mcpFile, MCP);
	put(tokensFile("design"), TOKENS);
};
async function allThere(): Promise<void> {
	assert.equal(await keyOf("anthropic"), "made-up-anthropic-4711");
	assert.deepEqual(AuthStorage.create().get("openai-codex"), AUTH["openai-codex"]);
	assert.deepEqual(AuthStorage.create().get("claude-code"), AUTH["claude-code"]);
	assert.deepEqual(connectors(), MCP.mcpServers);
	assert.deepEqual(adapterAuth.getAuthEntry("design"), TOKENS);
}

const store = playedKeyStore();
before();
await start(store, { locks: false });
assert.deepEqual(store.asked, [], "a start with nothing locked asks the key store");
await allThere();
await lockSavedSignIns((line) => warnings.push(line));
await allThere();
assert.deepEqual(showing(), [], "a key can still be read on the disk");
for (const file of [authFile, mcpFile, tokensFile("design"), keyNoteFile()]) if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600, file);
for (const key of store.kept.values()) for (const file of files()) assert.ok(!read(file).includes(key), `the key lies in ${file}`);
{
	const { mcpServers } = json(mcpFile);
	assert.equal(mcpServers.tracker.url, "https://tracker.example.org/mcp");
	assert.match(mcpServers.notes.url, /^https:\/\/notes\.example\.org\/\?locked-by-exxperts=[\w-]+$/, "an older version, or the page, can't tell the site");
	assert.deepEqual([withoutBoxes(mcpServers.notes.url), withoutBoxes(`node ${mcpServers.files.args.join(" ")}`)], ["https://notes.example.org", "node files.mjs --token ••• --port 8080"]);
	assert.equal(mcpServers.notes.headers.Authorization, "Bearer ${NOTES_TOKEN}");
	assert.deepEqual([mcpServers.files.args[0], mcpServers.files.args[1], mcpServers.files.args[4], mcpServers.files.env.PLAIN], ["files.mjs", "--token", "8080", "${HOME}"]);
	assert.equal(mcpServers.calendar.env.EXXPERTS_APP_SETTINGS, MCP.mcpServers.calendar.env.EXXPERTS_APP_SETTINGS, "what only points to the key store is read from outside too");
}
row("files from before are read as they are, then locked, and the same is read afterwards");

{
	const kept = [authFile, mcpFile, tokensFile("design")].map(read);
	await start(store);
	assert.deepEqual(store.asked, ["lookup"], "a start asks more than once for its key");
	await allThere();
	assert.deepEqual([authFile, mcpFile, tokensFile("design")].map(read), kept, "a start writes files that need nothing");
	row("a new start asks for one key once, without a window, and writes nothing");
}

{
	// New ones, changed ones and removed ones, through the app's own ways.
	AuthStorage.create().set("openai", { type: "api_key", key: "made-up-openai-4730" });
	AuthStorage.create().set("anthropic", { type: "api_key", key: "made-up-anthropic-4731" });
	adapterAuth.updateTokens("tracker", { accessToken: "made-up-token-4732" }, "https://tracker.example.org/mcp");
	assert.deepEqual(showing(), []);
	assert.deepEqual([await keyOf("openai"), await keyOf("anthropic"), adapterAuth.getAuthEntry("tracker")?.tokens?.accessToken], ["made-up-openai-4730", "made-up-anthropic-4731", "made-up-token-4732"]);
	AuthStorage.create().remove("openai");
	adapterAuth.clearAllCredentials("tracker");
	adapterAuth.removeAuthEntry("tracker");
	assert.equal(await keyOf("openai"), undefined);
	assert.equal(json(authFile).openai, undefined);
	assert.equal(adapterAuth.getAuthEntry("tracker")?.tokens, undefined);
	AuthStorage.create().set("anthropic", AUTH.anthropic as any);
	row("a new key is locked at once, a removed one is gone");
}

{
	// A box says whose it is: moved elsewhere it opens nothing.
	const kept = read(authFile);
	put(authFile, { ...json(authFile), openai: json(authFile).anthropic });
	assert.equal(await keyOf("openai"), undefined, "the key of one AI was given to another");
	put(authFile, kept);
	const design = read(tokensFile("design"));
	put(tokensFile("tracker"), design);
	assert.equal(adapterAuth.getAuthEntry("tracker")?.tokens, undefined, "a sign-in moved to another connector works there");
	fs.rmSync(path.dirname(tokensFile("tracker")), { recursive: true });
	row("a locked key copied to another place opens nothing there");
}

for (const [how, shut, open] of [
	["locked", () => { store.locked = true; }, () => { store.locked = false; }],
	["silent", () => { store.odd = () => ({ late: true }); }, () => { store.odd = null; }],
	["refusing", () => { store.odd = () => ({ code: 1, out: "" }); }, () => { store.odd = null; }],
] as const) {
	shut();
	const kept = [authFile, mcpFile, tokensFile("design")].map(read);
	await start(store);
	assert.deepEqual([authFile, mcpFile, tokensFile("design")].map(read), kept, `${how}: a start changes files it can't open`);
	const auth = AuthStorage.create();
	assert.equal(auth.hasAuth("anthropic"), true, `${how}: it counts as signed out`);
	assert.equal(auth.getAuthStatus("openai-codex").configured, true);
	await assert.rejects(keyOf("anthropic"), (error: any) => error.code === SIGN_INS_CLOSED_CODE && /^Your saved sign-ins can't be opened/.test(error.message));
	const ready = (globalThis as any).exxpertsSavedConnectors.ready;
	for (const name of ["tracker", "files", "design"]) await assert.rejects(ready(name, connectors()[name]), { code: SIGN_INS_CLOSED_CODE });
	assert.deepEqual(await ready("calendar", connectors().calendar), MCP.mcpServers.calendar, `${how}: a connector without a key waits too`);
	assert.deepEqual(["anthropic", "openai-codex", "groq"].map((provider) => aiIsClosed(AuthStorage.create(), provider)), [true, true, false], `${how}: Settings can't say which AI's key stays closed`);
	// Work goes on: another key is saved, a connector is signed in anew.
	auth.set("groq", { type: "api_key", key: "made-up-groq-4740" });
	assert.equal(await keyOf("groq"), "made-up-groq-4740");
	assert.deepEqual(json(authFile).anthropic, JSON.parse(kept[0]!).anthropic, `${how}: a key that couldn't be opened was written over`);
	open();
	assert.equal(await keyOf("anthropic"), "made-up-anthropic-4711", `${how}: the key isn't asked for again`);
	assert.equal(aiIsClosed(AuthStorage.create(), "anthropic"), false, `${how}: Settings goes on saying that the key can't be opened`);
	assert.deepEqual(await ready("tracker", JSON.parse(kept[1]!).mcpServers.tracker), MCP.mcpServers.tracker);
	await lockSavedSignIns((line) => warnings.push(line));
	assert.deepEqual(showing(), [], `${how}: what was saved meanwhile stays open`);
	auth.remove("groq");
	await allThere();
	assert.equal(store.kept.size, 1, `${how}: a second key was made`);
	row(`a ${how} key store signs nobody out, says so when a key is needed, and opens later without a new start`);
}

{
	// Slow, not closed: nothing is said until the key store has answered, at the start and at a later question.
	let answer!: (late: { late: true }) => void;
	const slowly = () => { const answered = new Promise<{ late: true }>((resolve) => { answer = resolve; }); store.odd = () => answered; };
	const said = () => aiIsClosed(AuthStorage.create(), "anthropic");
	slowly();
	const starts = start(store, { locks: false });
	assert.equal(said(), false, "a start that still waits says that the key can't be opened");
	answer({ late: true });
	await starts;
	assert.equal(said(), true);
	slowly();
	const asks = openSavedAi();
	assert.equal(said(), false, "a question on its way says that the key can't be opened");
	answer({ late: true });
	assert.equal((await asks as { code?: string } | undefined)?.code, SIGN_INS_CLOSED_CODE);
	store.odd = null;
	assert.equal(await openSavedAi(), undefined);
	assert.equal(said(), false);
	row("while the key store hasn't answered yet, no key is said to be closed");
}

{
	// Signed in anew while the key store was locked: the newer one counts, then and later.
	store.locked = true;
	await start(store);
	AuthStorage.create().set("anthropic", { type: "api_key", key: "made-up-newer-4741" });
	adapterAuth.updateTokens("design", { accessToken: "made-up-newer-4742" }, "https://design.example.org/mcp");
	assert.equal(await keyOf("anthropic"), "made-up-newer-4741");
	store.locked = false;
	await start(store);
	assert.equal(await keyOf("anthropic"), "made-up-newer-4741");
	assert.equal(adapterAuth.getAuthEntry("design")?.tokens?.accessToken, "made-up-newer-4742");
	assert.deepEqual(showing(), []);
	// And one signed out of while it was locked doesn't come back.
	store.locked = true;
	await start(store);
	AuthStorage.create().remove("anthropic");
	store.locked = false;
	await start(store);
	assert.equal(await keyOf("anthropic"), undefined, "a sign-in the person removed is back");
	row("what the person does while the key store is locked holds afterwards");
}

{
	// The key is gone for good: a new Keychain, or the folder on a new computer.
	before();
	await start(store);
	const older = json(authFile).anthropic.locked;
	store.kept.clear();
	await start(store);
	assert.equal(AuthStorage.create().hasAuth("anthropic"), false, "the app says it is connected, and never can be");
	assert.equal(await keyOf("anthropic"), undefined);
	assert.equal(adapterAuth.getAuthEntry("design")?.tokens, undefined);
	for (const name of ["tracker", "notes", "files"]) await assert.rejects((globalThis as any).exxpertsSavedConnectors.ready(name, connectors()[name]), { message: CONNECTOR_KEY_GONE }, `${name}: a locked key is sent as the key`);
	assert.equal(json(authFile).anthropic.locked, older, "what may be another computer's was thrown away");
	AuthStorage.create().set("anthropic", { type: "api_key", key: "made-up-again-4750" });
	await start(store);
	assert.equal(await keyOf("anthropic"), "made-up-again-4750");
	assert.deepEqual(showing(), []);
	row("a key store that lost the key leaves the app asking for a new sign-in, which is locked too");
}

{
	// Two computers, one folder in turn.
	before();
	const first = playedKeyStore(), second = playedKeyStore();
	await start(first);
	await start(second);
	assert.equal(await keyOf("anthropic"), undefined);
	AuthStorage.create().set("anthropic", { type: "api_key", key: "made-up-second-4751" });
	await start(first);
	assert.equal(await keyOf("anthropic"), "made-up-anthropic-4711", "the first computer has to sign in again");
	assert.deepEqual(AuthStorage.create().get("openai-codex"), AUTH["openai-codex"]);
	AuthStorage.create().set("anthropic", { type: "api_key", key: "made-up-first-4752" });
	await start(second);
	assert.equal(await keyOf("anthropic"), "made-up-second-4751");
	assert.deepEqual(showing(), []);
	row("a folder two computers use in turn asks each of them once");
}

{
	// Another program on the same folder made a key of its own in the meantime, as two that start together can.
	before();
	await start(store);
	const other = json(authFile);
	store.kept.set("other-program", "");
	const kept = new Map(store.kept);
	fs.rmSync(keyNoteFile());
	before();
	await start(store);
	assert.notEqual([...store.kept.keys()].filter((id) => !kept.has(id)).length, 0);
	put(authFile, other);
	assert.equal(AuthStorage.create().hasAuth("anthropic"), true);
	assert.equal(await keyOf("anthropic"), "made-up-anthropic-4711", "what another program locked with its key reads as signed out");
	assert.deepEqual(AuthStorage.create().get("openai-codex"), AUTH["openai-codex"]);
	row("what another program on the folder locked with a key of its own opens too");
}

{
	// Back to a version from before the lock, and forward again.
	before();
	await start(store);
	const locked = json(authFile);
	assert.deepEqual(Object.keys(locked.anthropic).sort(), ["key", "locked", "type"], "an older version can't read the entry");
	assert.deepEqual([locked["openai-codex"].access, locked["openai-codex"].refresh, locked["openai-codex"].expires], ["", "", 0]);
	// The older version keeps what it doesn't know, writes a new sign-in over one entry, and a new token file.
	put(authFile, { ...locked, "openai-codex": { ...locked["openai-codex"], access: "made-up-older-4760", refresh: "made-up-older-4761", expires: LATER } });
	put(tokensFile("design"), { ...json(tokensFile("design")), tokens: { accessToken: "made-up-older-4762" } });
	await start(store);
	assert.equal(await keyOf("anthropic"), "made-up-anthropic-4711");
	assert.equal((AuthStorage.create().get("openai-codex") as any).refresh, "made-up-older-4761", "the older version's newer sign-in is lost");
	assert.equal(adapterAuth.getAuthEntry("design")?.tokens?.accessToken, "made-up-older-4762");
	assert.deepEqual(showing(), []);
	row("an older version reads the file and signs in anew, and what it saved counts after the next update");
}

for (const [name, value, why] of [["EXXPERTS_KEY_STORE", "off", "switched off"], ["EXXPERTS_SERVICE", "1", "as a service"]] as const) {
	before();
	await start(store);
	process.env[name] = value;
	await start(store);
	assert.deepEqual([json(authFile), json(mcpFile), json(tokensFile("design"))], [AUTH, MCP, TOKENS], `${why}: the files are not as they were before the lock`);
	await allThere();
	AuthStorage.create().set("groq", { type: "api_key", key: "made-up-groq-4770" });
	assert.equal(json(authFile).groq.key, "made-up-groq-4770");
	delete process.env[name];
	await start(store);
	assert.deepEqual(showing(), []);
	row(`${why}, what was locked is put back as it was, and locked again later`);
}

{
	// No key store at all: as it always was.
	before();
	const none = playedKeyStore();
	none.options.run = async () => ({ missing: true });
	await start(none);
	assert.deepEqual([json(authFile), json(mcpFile), json(tokensFile("design"))], [AUTH, MCP, TOKENS]);
	await allThere();
	assert.equal(fs.existsSync(keyNoteFile()), false);
	row("without a key store everything stays as it was");
}

{
	// Stopped in the middle: one file locked, one not, copies of killed writes beside them.
	before();
	await start(store);
	put(mcpFile, MCP);
	put(`${authFile}.tmp-4711-1`, AUTH);
	put(`${mcpFile}.4712.tmp`, MCP);
	put(`${tokensFile("design")}.tmp-4713-1`, TOKENS);
	const young = `${authFile}.tmp-4711-2`;
	put(young, "{}");
	const longAgo = new Date(Date.now() - 3_600_000);
	for (const left of [`${authFile}.tmp-4711-1`, `${mcpFile}.4712.tmp`, `${tokensFile("design")}.tmp-4713-1`]) fs.utimesSync(left, longAgo, longAgo);
	put(`${authFile}.backup`, "the person's own copy");
	await start(store, { locks: false });
	await allThere();
	await lockSavedSignIns((line) => warnings.push(line));
	await allThere();
	assert.deepEqual(showing(), []);
	assert.ok(fs.existsSync(young) && fs.existsSync(`${authFile}.backup`), "a file that isn't a left-over was deleted");
	// A write that fails leaves the file it would have replaced.
	const kept = read(authFile);
	const damaged = `${read(mcpFile).slice(0, -20)}`;
	put(mcpFile, damaged);
	await start(store);
	assert.equal(read(mcpFile), damaged, "a file that can't be read was written over");
	assert.equal(read(authFile), kept);
	row("a stop in the middle leaves files that read, and copies with keys in them are cleared away");
}

{
	// Changed by hand: a new key typed over a box, and arguments in another order.
	before();
	await start(store);
	const root = json(mcpFile);
	root.mcpServers.tracker.bearerToken = "made-up-typed-4780";
	root.mcpServers.files.args = [...root.mcpServers.files.args.slice(3), ...root.mcpServers.files.args.slice(0, 3)];
	put(mcpFile, root);
	await start(store);
	assert.equal(connectors().tracker.bearerToken, "made-up-typed-4780");
	assert.deepEqual(connectors().files.args, ["--port", "8080", "files.mjs", "--token", "made-up-argument-4717"]);
	assert.deepEqual(showing(), []);
	row("a connector file changed by hand still reads, and what was typed is locked");
}

{
	// A key saved before there was one to lock with is locked a moment later.
	before();
	fs.rmSync(authFile);
	fs.rmSync(mcpFile);
	fs.rmSync(path.join(agent, "mcp-oauth"), { recursive: true });
	const fresh = playedKeyStore();
	await start(fresh);
	assert.deepEqual(fresh.asked, [], "a new installation asks the key store for nothing");
	AuthStorage.create().set("anthropic", AUTH.anthropic as any);
	for (let tries = 0; showing().length > 0 && tries < 100; tries++) await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual(showing(), []);
	assert.equal(await keyOf("anthropic"), "made-up-anthropic-4711");
	row("the first key ever saved is locked right after it is saved");
}

assert.deepEqual(warnings.filter((line) => !/could not be locked \(SyntaxError\)/.test(line)), []);
assert.ok(warnings.every((line) => !line.includes("made-up")));
setLockPolicy({ mayLock: () => false, storedOpen: () => {} });
console.log("saved-sign-ins-lock-smoke: all passed");
process.exit(0);
