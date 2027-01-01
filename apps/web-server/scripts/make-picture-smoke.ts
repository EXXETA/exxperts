// A picture asked for in a room's chat (src/pictures/), against stand-ins for the companies, never a real one:
// - who makes it: the room's own company first, else another connected one; an account somebody signed in to with a plan
//   makes none; with nobody who can, nothing goes out and the room is told in one line;
// - what goes out: the words, and the pictures to change without what a camera wrote into them; nothing else of the room;
// - the question: before the first one, with its price; a no sends nothing; a yes for this time holds for what it was given
//   for, and one for the room for that account alone; a phone's yes never lasts;
// - the cost: each one counts on the usage list and in the monthly limit, the company's own figure where it says one, and
//   one that brought no picture too; at a reached limit none is made;
// - the file: a new one each time, the one it was made from as it was;
// - refusals, a wrong key, no credit, a line that breaks and a cut answer, each in its own words.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { pictureMakersStandIn, sizeOf } from "./smoke-picture-makers.js";

const row = (text: string) => console.log(`✓ ${text}`);
const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-make-picture-")), home = path.join(root, "home");
const appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[name];
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: path.resolve(import.meta.dirname, "..", "..", "..") });

const makers = await pictureMakersStandIn();
const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
const GATEWAY = "openai-compatible", KEY = "synthetic-key-9341";
write(path.join(agentDir, "models.json"), { providers: {
	openai: { baseUrl: makers.at("openai") }, google: { baseUrl: makers.at("google") }, openrouter: { baseUrl: makers.at("openrouter") },
	[GATEWAY]: { name: "Team gateway", baseUrl: makers.at("gateway"), api: "openai-completions", models: [{ id: "chat-large", name: "Chat large", contextWindow: 128_000, maxTokens: 4_096, cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } }] },
} });
write(path.join(appDir, "openai-compatible-ai-profile.json"), { profileId: GATEWAY, providerId: GATEWAY, label: "Team gateway", roomModels: [{ modelId: "chat-large", label: "Chat large" }], maintenanceModel: "chat-large" });
/** Who is connected from now on. */
const connect = (...who: string[]) => write(path.join(agentDir, "auth.json"), Object.fromEntries(who.map((provider) => [provider, provider === "openai-codex" || provider === "anthropic" ? { type: "oauth", access: "synthetic", refresh: "synthetic", expires: Date.now() + 86_400_000 } : { type: "api_key", key: KEY }])));

const agents = await import("../src/persistent-agents.js");
const { createMakePictureTool, PICTURES_PER_ANSWER } = await import("../src/pictures/make-picture-tool.js");
const { createRoomPictureTool } = await import("../src/pictures/room-pictures.js");
const { gatewayPictureModel } = await import("../src/pictures/makers.js");
const { notMadeLine } = await import("../src/pictures/picture-words.js");
const { picturesAllowedWith } = await import("../src/pictures/picture-yes.js");
const { listShelfFilesWithOrigin, persistentRoomShelfDirPath, renameShelfFile } = await import("../src/persistent-room-shelf.js");
const { loadUsage } = await import("../src/usage-log.js");
const limits = await import("../src/spending-limit.js");
const { usageSums } = await import("../src/usage-sums.js");

const room = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;
type Card = { title: string; prompt: string; lines: string[]; lasting: boolean };
/** A room's tool, with what the person presses at each question. */
function chat(roomId: string, provider: string, presses: Array<"once" | "room" | "decline" | "phone">) {
	const cards: Card[] = [];
	let answer = {};
	const tool = createRoomPictureTool({ roomId, provider: () => provider, sentBy: () => answer, kind: () => "chat", answer: () => "answer-1", questions: {
		canAsk: () => presses.length > 0,
		askPicture: async (card, apply) => {
			cards.push(card);
			const press = presses.shift()!;
			return press === "decline" ? "decline" : apply(press === "phone" ? "room" : press, press === "phone" ? "phone" as never : "computer") as never;
		},
	} });
	const make = async (params: Record<string, unknown>, signal?: AbortSignal) => {
		const result = await tool.execute("call", params, signal, undefined as never, undefined as never) as { content: Array<{ text: string }>; details: any; isError?: boolean };
		return { ...result, said: result.content[0]!.text };
	};
	return { cards, make, nextAnswer: () => { answer = {}; } };
}
const files = (roomId: string) => listShelfFilesWithOrigin(roomId);
const pictureRows = () => loadUsage().filter((each) => each.picture);
const last = () => makers.asked.at(-1)!;

try {
	// ── Who makes it ──
	connect("openai-codex", "anthropic");
	const nobody = room("Nobody");
	const none = chat(nobody, "openai-codex", ["once"]);
	const without = await none.make({ prompt: "A lake" });
	assert.equal(without.isError, true);
	assert.equal(without.details.line, notMadeLine("none", ""));
	assert.deepEqual([none.cards.length, makers.asked.length], [0, 0], "nothing is asked and nothing goes out");
	row("with only a ChatGPT or Claude plan connected, nobody makes pictures and the room is told");

	connect("openai", "google", "openrouter", GATEWAY);
	const first = room("Party");
	const own = chat(first, "google", ["once", "once"]);
	const byGoogle = await own.make({ prompt: "A lake at dawn", shape: "tall", name: "Lake" });
	assert.deepEqual([byGoogle.isError, byGoogle.details.by, byGoogle.details.madeFiles[0].roomFile], [undefined, "Google", "Lake.png"]);
	assert.ok(last().path.endsWith("/models/gemini-nano-banana-3:generateContent"));
	assert.equal(last().headers["x-goog-api-key"], KEY);
	assert.deepEqual(last().json, { contents: [{ role: "user", parts: [{ text: "A lake at dawn" }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "2:3", imageSize: "1K" } } }, "the words go, and nothing else of the room");
	assert.deepEqual(own.cards[0]!.lines, ["Each picture is charged to your account at Google, about $0.03 for one like this."], "its own company reads the chat anyway");
	const byName = await own.make({ prompt: "A lake", with: "OpenRouter" });
	assert.equal(byName.details.by, "OpenRouter");
	assert.deepEqual(last().json, { model: "google/gemini-nano-banana-3", prompt: "A lake", aspect_ratio: "1:1", resolution: "1K" });
	assert.ok(own.cards[1]!.lines[0]!.endsWith("OpenRouter gets the words above, nothing else of this chat."));
	const wrongName = await own.make({ prompt: "A lake", with: "Mistral" });
	assert.equal(wrongName.details.notMade, "none");
	assert.match(wrongName.said, /Mistral isn't connected.*Google, OpenAI, OpenRouter, Team gateway/s);
	row("the room's own company makes it, another only when the person names it, and only the words go out");

	// ── The question ──
	const asked = chat(room("Questions"), "anthropic", ["decline", "once", "once", "phone", "room"]);
	const before = makers.asked.length;
	const no = await asked.make({ prompt: "A lake" });
	assert.deepEqual([no.details.notMade, makers.asked.length], ["declined", before], "a no sends nothing");
	assert.equal((await asked.make({ prompt: "A lake again" })).details.notMade, "declined");
	assert.equal(asked.cards.length, 1, "and isn't asked again in the same answer");
	asked.nextAnswer();
	assert.equal((await asked.make({ prompt: "A lake", name: "One" })).details.by, "OpenAI", "nobody at the chat's own company: the next that can");
	await asked.make({ prompt: "A hill" });
	assert.equal(asked.cards.length, 2, "a yes for this time holds for the answer");
	await asked.make({ prompt: "A hill", large: true });
	assert.equal(asked.cards.length, 3, "a dearer one asks");
	assert.ok(asked.cards[2]!.lines[0]!.includes("about $0.11 for one like this"));
	assert.deepEqual([last().json.model, last().json.quality, last().json.size], ["gpt-image-2.6-sunburst", "high", "2048x2048"]);
	asked.nextAnswer();
	await asked.make({ prompt: "A hill" });
	assert.deepEqual([asked.cards.length, picturesAllowedWith("questions")], [4, []], "the next answer asks again, and a phone's yes doesn't last");
	asked.nextAnswer();
	await asked.make({ prompt: "A hill" });
	asked.nextAnswer();
	await asked.make({ prompt: "A hill" });
	assert.equal(asked.cards.length, 5, "allowed for the room, it asks no more");
	assert.deepEqual(picturesAllowedWith("questions"), ["openai"]);
	assert.equal((await asked.make({ prompt: "A hill", with: "Google" })).details.notMade, "nobody", "another account is another question");
	asked.nextAnswer();
	const many = await Promise.all(Array.from({ length: PICTURES_PER_ANSWER + 1 }, () => asked.make({ prompt: "A hill" })));
	assert.deepEqual(many.map(({ details }) => details.notMade ?? "made").sort(), [...Array(PICTURES_PER_ANSWER).fill("made"), "many"]);
	row("the question comes before the first, a dearer one and another account; a no sends nothing, and a phone's yes never lasts");

	// ── A change ──
	const party = persistentRoomShelfDirPath(first);
	// A photo held upright: the camera wrote its place and which way up into it.
	const photo = createCanvas(60, 40);
	photo.getContext("2d").fillRect(0, 0, 60, 40);
	const plain = photo.toBuffer("image/jpeg", 90);
	const tags = Buffer.concat([Buffer.from("Exif\0\0II*\0", "latin1"), Buffer.from([8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0]), Buffer.from("47.3769N 8.5417E")]);
	const head = Buffer.from([0xff, 0xe1, 0, 0]);
	head.writeUInt16BE(tags.length + 2, 2);
	const withPlace = Buffer.concat([plain.subarray(0, 2), head, tags, plain.subarray(2)]);
	fs.writeFileSync(path.join(party, "Garden.jpg"), withPlace);
	const changing = chat(first, "openai", ["once"]);
	const changed = await changing.make({ prompt: "Take the chair away", from: ["Garden.jpg"] });
	assert.equal(changed.details.madeFiles[0].roomFile, "Garden changed.png");
	assert.ok(changing.cards[0]!.title.startsWith("Change this picture"));
	assert.ok(changing.cards[0]!.lines[0]!.endsWith("for one like this. OpenAI gets Garden.jpg to change."), "which one goes stands there for the chat's own company too");
	assert.ok(last().path.endsWith("/images/edits"));
	assert.ok(!last().body.includes("47.3769N") && !last().body.includes("Garden.jpg"), "where it was taken and its name stay here");
	const sentAt = last().body.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
	assert.deepEqual(await sizeOf(last().body.subarray(sentAt)), [40, 60], "it goes the right way up");
	assert.match(last().body.toString("latin1"), /name="size"\r\n\r\n1024x1536/);
	assert.deepEqual(fs.readFileSync(path.join(party, "Garden.jpg")), withPlace, "the first one is as it was");
	const again = await changing.make({ prompt: "And the table", from: ["Garden.jpg"] });
	assert.equal(changing.cards.length, 1);
	assert.notEqual(again.details.madeFiles[0].roomFile, "Garden changed.png", "a new file each time");
	assert.equal(files(first).find(({ name }) => name === "Garden changed.png")!.from, "job", "its line in Files says that the room made it");
	assert.equal(files(first).find(({ name }) => name === "Garden changed.png")!.madeFrom, "Garden.jpg", "the way back to the earlier picture");
	const earlier = () => files(first).find(({ name }) => name === "Garden changed.png")!.madeFrom;
	renameShelfFile(first, "Garden.jpg", "Behind the house.jpg");
	assert.equal(earlier(), "Behind the house.jpg", "it is known by the file, not by its name");
	renameShelfFile(first, "Behind the house.jpg", "Garden.jpg");
	const huge = createCanvas(10, 10).toBuffer("image/png");
	huge.writeUInt32BE(8064, 16);
	huge.writeUInt32BE(6048, 20);
	fs.writeFileSync(path.join(party, "Finest.png"), huge);
	assert.equal((await changing.make({ prompt: "Change it", from: ["Finest.png"] })).details.line, '"Finest.png" has more than 40 megapixels, which is too many to change here. Use a smaller copy.');
	fs.writeFileSync(path.join(party, "notes.txt"), "Dear Alex");
	fs.writeFileSync(path.join(root, "secret.png"), createCanvas(10, 10).toBuffer("image/png"));
	fs.symlinkSync(path.join(root, "secret.png"), path.join(party, "link.png"));
	fs.linkSync(path.join(root, "secret.png"), path.join(party, "shared.png"));
	const out = makers.asked.length;
	for (const from of ["notes.txt", "link.png", "shared.png", "Nowhere.png", "../../../../secret.png", path.join(root, "secret.png")]) {
		const refused = await changing.make({ prompt: "Change it", from: [from] });
		assert.equal(refused.details.notMade, "file", `${from}: ${refused.said}`);
	}
	assert.equal(makers.asked.length, out, "none of them goes out");
	row("a changed picture goes without its place and name, comes back as a new file, and nothing outside the room can go along");

	// ── The cost ──
	const rows = pictureRows();
	const costs = (provider: string) => rows.filter((each) => each.provider === provider);
	assert.ok(rows.every((each) => each.authType === "api_key" && each.kind === "chat" && each.answer === "answer-1"));
	assert.deepEqual(costs("google").map(({ cost, told }) => [cost.toFixed(4), told]), [["0.0336", undefined]]);
	assert.deepEqual(costs("openrouter").map(({ cost, told }) => [cost, told]), [[0.0341, true]]);
	assert.equal(costs("openai")[0]!.cost.toFixed(4), "0.0423");
	const spent = (await limits.monthSpending()).rooms.get(first)!.cost;
	assert.equal(spent.toFixed(4), rows.filter(({ agent }) => agent === first).reduce((sum, { cost }) => sum + cost, 0).toFixed(4), "all of it is in the month");
	assert.equal((await usageSums()).sums.reduce((sum, { answers }) => sum + answers, 0), 0, "a picture is no answer of its own");
	limits.setSpendingLimit(first, 0.1);
	const stopped = await changing.make({ prompt: "One more" });
	assert.equal(stopped.details.notMade, "limit");
	assert.match(stopped.details.line, /limit/i);
	assert.equal(makers.asked.length, out);
	limits.setSpendingLimit(first, null);
	row("each one counts on the usage list and in the month, and at a reached limit none is made");

	// ── What the companies say no with ──
	const trouble = chat(room("Trouble"), "openai", ["room"]);
	await trouble.make({ prompt: "A lake" });
	trouble.nextAnswer();
	const was = files("trouble").length, paid = pictureRows().length;
	for (const [status, body, why] of [
		[400, { error: { code: "moderation_blocked", message: "Your request was rejected by the safety system." } }, "refused"],
		[403, { error: { message: "Your organization must be verified to use the model." } }, "unverified"],
		[401, { error: { code: "invalid_api_key", message: `Incorrect API key provided: ${KEY}` } }, "key"],
		[429, { error: { code: "insufficient_quota", message: "You exceeded your current quota." } }, "credit"],
		[404, { error: { message: "The model `gpt-image-1.5` has been deprecated." } }, "gone"],
		[400, { error: { message: "/images/generations: Invalid model name passed in model=team-pictures" } }, "gone"],
		[429, { error: { code: "rate_limit_exceeded", message: "Slow down." } }, "busy"],
		[503, { error: { message: "Overloaded" } }, "busy"],
		[500, { error: { message: "Oops" } }, "failed"],
		[200, { data: [{ b64_json: Buffer.from("<html>no picture</html>").toString("base64") }] }, "empty"],
	] as const) {
		makers.instead.push({ status, body });
		trouble.nextAnswer();
		const failed = await trouble.make({ prompt: "A lake" });
		assert.deepEqual([failed.details.notMade, failed.details.line], [why, notMadeLine(why, "OpenAI")], JSON.stringify(body));
		assert.ok(!JSON.stringify(failed).includes(KEY), "the key is never in what the room reads");
	}
	connect("google");
	const other = chat(room("Google trouble"), "google", ["room"]);
	makers.instead.push({ status: 200, body: { promptFeedback: { blockReason: "PROHIBITED_CONTENT" }, usageMetadata: { promptTokenCount: 40 } } });
	const blocked = await other.make({ prompt: "A lake" });
	assert.equal(blocked.details.notMade, "refused");
	assert.match(blocked.said, /Don't reword the picture to get around it/);
	assert.equal(files("trouble").length, was, "none of them leaves a file");
	assert.equal(pictureRows().length, paid + 2, "what was charged without a picture counts, and what wasn't doesn't");
	const { askMaker } = await import("../src/pictures/ask-maker.js");
	connect("openai");
	const counted = pictureRows().length;
	for (const [status, why] of [[0, "cut"], [504, "late"]] as const) {
		makers.instead.push({ status, body: {} });
		trouble.nextAnswer();
		const broken = await trouble.make({ prompt: "A lake" });
		assert.deepEqual([broken.details.notMade, broken.details.line], [why, notMadeLine(why, "OpenAI")]);
		assert.match(broken.said, /may still charge.*Don't start it again/s);
	}
	assert.deepEqual(pictureRows().slice(counted).map(({ cost, estimated }) => [cost, estimated]), [[0.044, true], [0.044, true]], "it was asked for, so it counts");
	const nobodyThere = http.createServer();
	await new Promise<void>((resolve) => nobodyThere.listen(0, "127.0.0.1", resolve));
	const closed = (nobodyThere.address() as AddressInfo).port;
	await new Promise<void>((resolve) => nobodyThere.close(() => resolve()));
	for (const baseUrl of [`http://127.0.0.1:${closed}`, "http://nowhere.invalid"]) await assert.rejects(askMaker({ provider: "openai", speaks: "openai", name: "OpenAI", model: "m", baseUrl, each: { usual: 1, large: 1, sent: 0 } }, KEY, { prompt: "A lake", large: false, pictures: 0 }, [], 1), (error: any) => error.why === "down" && error.more.usage === undefined, "one that never left costs nothing");
	row("a line that breaks on the way says that it may be charged, and counts; one that never stood doesn't");
	const elsewhere = http.createServer((_req, res) => { elsewhereAsked = true; res.end("{}"); });
	let elsewhereAsked = false;
	await new Promise<void>((resolve) => elsewhere.listen(0, "127.0.0.1", resolve));
	const sends = http.createServer((_req, res) => res.writeHead(307, { location: `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/` }).end());
	await new Promise<void>((resolve) => sends.listen(0, "127.0.0.1", resolve));
	await assert.rejects(askMaker({ provider: "openai", speaks: "openai", name: "OpenAI", model: "m", baseUrl: `http://127.0.0.1:${(sends.address() as AddressInfo).port}` }, KEY, { prompt: "A lake", large: false, pictures: 0 }, [], 1));
	assert.equal(elsewhereAsked, false, "the key never follows a redirect");
	for (const each of [elsewhere, sends]) { each.closeAllConnections(); each.close(); }
	row("a refusal, a wrong key, no credit, a limit and an answer without a picture each have their words, and the key stays out of them");

	// ── Stopped on the way ──
	connect("openai");
	trouble.nextAnswer();
	let go = () => {};
	makers.answers = new Promise((resolve) => { go = resolve; });
	const stop = new AbortController(), cut = trouble.make({ prompt: "A long one" }, stop.signal), sentNow = makers.asked.length, rowsNow = pictureRows().length;
	while (makers.asked.length === sentNow) await new Promise((resolve) => setTimeout(resolve, 20));
	stop.abort();
	await assert.rejects(cut);
	go();
	makers.answers = Promise.resolve();
	const [cutRow] = pictureRows().slice(rowsNow);
	assert.deepEqual([cutRow!.cost, cutRow!.estimated], [0.044, true], "a stopped one is most likely charged, so it counts at its price");
	row("one stopped on the way counts at its price, marked as an estimate");

	// ── A company's gateway ──
	connect(GATEWAY);
	const team = chat(room("Team"), GATEWAY, ["room"]);
	const byTeam = await team.make({ prompt: "A lake", shape: "wide" });
	assert.deepEqual([byTeam.details.by, byTeam.details.model], ["Team gateway", "team-pictures"], byTeam.said);
	assert.deepEqual(last().json, { model: "team-pictures", prompt: "A lake", n: 1, size: "1536x1024" }, "only what every model behind one knows");
	assert.ok(team.cards[0]!.lines[0]!.includes("Team gateway, about $0.06 for one like this."));
	assert.deepEqual([pictureRows().at(-1)!.cost, pictureRows().at(-1)!.told], [0.061, true], "the gateway's own figure");
	assert.deepEqual(gatewayPictureModel(null, { data: [{ id: "gpt-6.2-sol" }, { id: "image-embedding-3" }, { id: "azure/gpt-image-2.6" }] }), { model: "azure/gpt-image-2.6", graded: true }, "by its names alone");
	assert.equal(gatewayPictureModel({ data: [{ model_name: "my-image-reader", model_info: { mode: "chat" } }] }, { data: [{ id: "my-image-reader" }] }), null, "what it says each is for wins over a name");
	const perToken = { mode: "image_generation", input_cost_per_token: 5e-6, input_cost_per_image_token: 8e-6, output_cost_per_token: 1e-5, output_cost_per_image_token: 3.2e-5 };
	const older = gatewayPictureModel({ data: [{ model_name: "gpt-image-1.5", model_info: perToken }] }, null)!;
	assert.deepEqual([older.graded, older.each!.usual.toFixed(2), older.each!.large.toFixed(2), older.each!.sent], [true, "0.05", "0.20", 0.01], "its price is said ahead");
	assert.equal(gatewayPictureModel({ data: [{ model_name: "our-pictures", litellm_params: { model: "azure/gpt-image-1.5" }, model_info: perToken }] }, null)!.graded, true, "under the company's own name too");
	assert.equal(gatewayPictureModel(null, { data: [{ id: "gpt-image-1.5" }, { id: "gpt-image-2.6-flare" }] })!.model, "gpt-image-2.6-flare", "the newest of several");
	await askMaker({ provider: GATEWAY, speaks: "openai", name: "Team gateway", baseUrl: makers.at("gateway"), ...older }, KEY, { prompt: "A lake", large: false, pictures: 0 }, [], 1.5);
	assert.deepEqual([last().json.model, last().json.size, last().json.quality], ["gpt-image-1.5", "1536x1024", "medium"], "never left to draw at its finest, at four times the price");
	makers.gatewayTells = false;
	const priceless = { provider: GATEWAY, speaks: "openai" as const, name: "Team gateway", model: "team-pictures", baseUrl: makers.at("gateway") };
	const made = await askMaker(priceless, KEY, { prompt: "A small lake", large: false, pictures: 0 }, [], 1);
	assert.ok(made.usage!.input! > 0 && !made.usage!.cost, "without any price it still leaves a row, which Usage names as one without a price");
	row("a gateway makes them with its own picture model, and its own figure is what counts");
	connect("openai", GATEWAY);
	const meant = chat(room("Meant"), GATEWAY, ["once", "once"]);
	assert.deepEqual([(await meant.make({ prompt: "A lake", with: "OpenAI" })).details.by, meant.cards[0]!.title], ["OpenAI", "Make this picture with OpenAI?"], "the person's own account there, not an address whose kind has the name in it");
	assert.equal((await meant.make({ prompt: "A lake", with: "the team gateway" })).details.by, "Team gateway");
	connect(GATEWAY);
	assert.equal((await meant.make({ prompt: "A lake", with: "OpenAI" })).details.notMade, "none", "nor in its place");
	row("a company named by the person is never taken for a gateway");
	const paidFor = pictureRows().length;
	makers.instead.push({ status: 200, body: { data: [{ url: "https://pictures.example.org/made.png" }] } });
	team.nextAnswer();
	const link = await team.make({ prompt: "A lake" });
	assert.deepEqual([link.details.notMade, link.details.line, pictureRows().length], ["link", notMadeLine("link", "Team gateway"), paidFor + 1]);
	makers.gatewayModel = "later-pictures";
	team.nextAnswer();
	assert.equal((await team.make({ prompt: "A lake" })).details.model, "later-pictures", "its next one is asked, never the same again");
	row("a model that sends a link instead of the picture is paid for once");
	makers.instead.push({ status: 404, body: { error: { message: "The model `team-pictures` has been deprecated." } } });
	team.nextAnswer();
	assert.equal((await team.make({ prompt: "A lake" })).details.notMade, "gone");
	const cards = team.cards.length, sentBefore = makers.asked.length;
	team.nextAnswer();
	assert.equal((await team.make({ prompt: "A lake" })).details.notMade, "none");
	assert.deepEqual([team.cards.length, makers.asked.length], [cards, sentBefore], "nobody is asked for a price in vain");
	connect("openai", GATEWAY);
	assert.equal((await chat(room("Team two"), GATEWAY, ["once"]).make({ prompt: "A lake" })).details.by, "OpenAI", "and another account takes its place");
	row("a model the gateway lists and no longer has is asked once, then left out");

	// ── What the tool says ──
	const bare = createMakePictureTool({ roomId: first, questions: { canAsk: () => false, askPicture: async () => "decline" }, provider: () => "openai", registry: () => { throw new Error("not asked"); }, answer: () => ({}), spent: () => {} });
	assert.ok(!/\$|OpenAI|Google/.test(JSON.stringify([bare.description, bare.parameters])), "no price or company stands in what every message carries");
	console.log("make picture smoke passed");
} finally {
	makers.server.closeAllConnections();
	makers.server.close();
	fs.rmSync(root, { recursive: true, force: true });
}
process.exit(0);
