// What a room's notes say of its person (guessed-gender.ts, name-in-notes.ts, about-the-person.ts, notes-put-right.ts).
//
//   - No note calls someone "he" or "she" where nobody did: an English one is put right by code, one in another
//     language is asked for once more. Someone the chat does call "she" stays "she".
//   - A name the person corrected is put right in the notes a room wrote, never in someone else's name.
//   - Who the person is moves from General to "About the person"; the room's subject stays where it is.
//   - What the app puts right is one save with Undo, and what the person takes back is never done again. Notes they
//     wrote, edited or pinned stay as they are.
//   - Never where that name is a city, a country, a firm or a word for something else.
//   - A new room name leaves every note alone, and what an earlier version's rename changed comes back, with Undo.
//   - The learning call knows the room's and the person's name, and a note that only says the name is not kept.
//   - A learn made of one call says so, and a day reads as a person says it.
//   - A note the person told is theirs though the AI worked out its date.
//
// Offline: the local stand-in model of smoke-learn-model.ts, made-up names.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GENDER_TASK, learnRooms, startLearnModel, writeLearnModelSettings, type LearnCall } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "notes-on-the-person-home-"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const cwd = path.join(tempHome, "cwd");
fs.mkdirSync(cwd, { recursive: true });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXETA_HOME: repoRoot, LOG_LEVEL: "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
let passes = 0;
const pass = (label: string) => { passes += 1; console.log(`  ok  ${label}`); };
const same = (got: unknown, wanted: unknown, what: string) => assert(JSON.stringify(got) === JSON.stringify(wanted), `${what}\n  wanted ${JSON.stringify(wanted)}\n  got    ${JSON.stringify(got)}`);

const CHAT = { provider: "openai-compatible", model: "room-model" } as const;
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: "room-model", contextWindow: 200_000 }] });
const kit = await learnRooms({ root, cwd, chat: CHAT, model });
const { pa, learn, makeRoom, said, answered, readTool, notesOf, learnNow } = kit;
const { withoutAsides } = await import("../src/note-asides.js");
const { mainLanguage, notWrittenIn } = await import("../src/written-language.js");
const { GENDER_TRIGGER, mayGuessGender, withoutGuessAtStart, withoutGuessInEnglish } = await import("../src/guessed-gender.js");
const { withNameNow, withNameNowIn, wronglyCalled } = await import("../src/name-in-notes.js");
const { renamePersistentAgent } = await import("../src/persistent-agent-rename.js");
const { renameTheOldWay } = await import("./smoke-old-rename.js");
const { ABOUT_TOPIC, isAboutTopic, saysOnlyTheName, saysWhoThePersonIs } = await import("../src/about-the-person.js");
const { daysInWords } = await import("../src/memory-shown-words.js");
const { theOneCall } = await import("../src/call-span.js");
const { putNotesRight } = await import("../src/notes-put-right.js");
const { parseMemoryDocument } = await import("../src/memory-entries.js");
const { personNames, readYourName } = await import("../src/your-name.js");
const { readChangeSaves } = await import("../src/memory-changes.js");
const { createPersistentAgentInstance } = await import("../src/persistent-agent-store.js");
const { loadMemoryDocument, writeMemoryDocument } = await import("../src/memory-entries-store.js");
const { memoryChangeListRows, memoryTopicName } = await import("../../web-ui/src/memory-surface-copy.js");
await import("../src/room-settings-routes.js");
await import("../src/account-name.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
async function send(method: "GET" | "POST" | "PUT", url: string, payload?: object): Promise<any> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	assert(answer.statusCode < 300, `${method} ${url} answers, got ${answer.statusCode} ${answer.body}`);
	return answer.body ? JSON.parse(answer.body) : null;
}
type Room = ReturnType<typeof makeRoom>;
/** The room as if it was made for this person, before any name was chosen in Settings. */
function madeFor(room: Room, displayName: string, preferredAddress: string): void {
	const file = path.join(room.dir, "agent.json");
	const meta = JSON.parse(fs.readFileSync(file, "utf-8"));
	fs.writeFileSync(file, JSON.stringify({ ...meta, createdAt: 1_000_000, user: { ...meta.user, displayName, preferredAddress } }, null, 2));
}
/** Notes the room wrote earlier, by topic. */
function wrote(room: Room, notes: ReadonlyArray<readonly [topic: string, text: string, meta?: string]>): void {
	const file = path.join(room.dir, "L1b", "current.md");
	const topics = [...new Set(notes.map(([topic]) => topic))];
	const text = topics.map((topic) => `### ${topic}\n\n${notes.flatMap(([of, words, meta], at) => (of === topic ? [`<!-- e: id=m-${7000 + at} kind=fact saved=2026-12-01 ${meta ?? "origin=chat"} -->\n- ${words}\n`] : [])).join("\n")}`).join("\n");
	fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/^## Active Items/m, `${text}\n## Active Items`));
}
const topicOf = (room: Room, words: string) => parseMemoryDocument(fs.readFileSync(path.join(room.dir, "L1b", "current.md"), "utf-8")).topics.find((topic) => topic.entries.some((entry) => entry.text.includes(words)))?.title;
/** The notes, without the paragraph a new room starts with, which the first save of any kind drops. */
const texts = (room: Room) => notesOf(room.agentId).map((entry) => entry.text.replace(/^- /, "").trim()).filter((text) => !text.startsWith("Durable understanding"));
const ops = (list: object[]) => `\`\`\`json\n${JSON.stringify({ ops: list })}\n\`\`\``;

try {
	// --- He or she ------------------------------------------------------------------------------------------
	{
		const told = (said: string[] = [], language: string | null = "English") => ({ texts: said, names: ["Mia Berger", "Mia"], language });
		for (const [note, wanted] of [
			["Considers himself good at sailing and wants to keep growing his knowledge of boats.", "Considers themself good at sailing and wants to keep growing their knowledge of boats."],
			["Mia holds about 20 shares; he may have made further purchases he has not yet given.", "Mia holds about 20 shares; they may have made further purchases they have not yet given."],
			["Mia wants help assessing whether his savings plan is doing well.", "Mia wants help assessing whether their savings plan is doing well."],
			["Is a nurse. She works nights and she's been to Oslo; ask her every week.", "Is a nurse. They work nights and they've been to Oslo; ask them every week."],
			["Wants to try his luck; he always goes by train and he isn't fond of buses.", "Wants to try their luck; they always go by train and they aren't fond of buses."],
			["Marco Rossi sends his invoices late.", "Marco Rossi sends their invoices late."],
			["The choir meets on Tuesdays.", "The choir meets on Tuesdays."],
		]) same(withoutGuessInEnglish(note, told()), note === wanted ? note : wanted, "a guess goes, and the sentence still reads right");
		for (const [note, texts, language] of [
			["Odile manages the money; she is the person's sister.", ["My sister Odile manages the money"], "English"],
			["Marco Rossi sends his invoices late.", ["Marco sent it, he is always late"], "English"],
			["Considers himself lucky.", ["I'm a lucky man"], "English"],
			["Er wohnt in Bern, her damit.", [], "German"],
		] as const) same(withoutGuessInEnglish(note, told([...texts], language)), note, "what somebody did say stays, and so does another language");
		// Whoever the chat calls "he" is not the person.
		same(withoutGuessInEnglish("Considers himself good at sailing.", told(["My brother is no sailor, he hates boats."])), "Considers themself good at sailing.", "someone else's \"he\" makes the person none");
		const flagged = (text: string, language: string, said: string[] = []) => mayGuessGender([{ op: "add", topic: "x", text, sources: ["M1"] } as never], { texts: said, names: [], language }).length === 1;
		for (const [language, guesses, none] of [
			["German", ["Er sucht eine Stelle in Bern.", "Möchte sein Wissen in der Technik erweitern."], ["Der Vertrag endet im Mai.", "Wohnt in Bern und arbeitet bei der Post."]],
			["Spanish", ["Está interesado en los trabajos de Málaga.", "Se considera bueno en el diseño de la web.", "Interesada en trabajos de guía en Málaga.", "Busca trabajo como cocinera en Málaga.", "Bueno hablando con grupos grandes.", "Muy buena hablando con grupos.", "Orgullosa de su huerto."], ["Buena conexión de tren con Málaga.", "Está buscando trabajo en Málaga.", "Trabajo de guía en Málaga desde mayo.", "Interés en trabajos de guía.", "El contrato es para dos años."]],
			["French", ["Est intéressé par les postes de Lyon.", "Intéressée par un poste à Lyon.", "Très douée pour réparer les vieux livres.", "Vit à Lyon ; plutôt bonne en maths."], ["Sait très bien réparer les vieux livres.", "Intérêt pour un poste à Lyon.", "Cherche un poste à Lyon."]],
			["Italian", ["È interessato alla posizione di Milano.", "Interessato a posti di cucina a Trieste.", "Cerca posti come cuoco a Trieste.", "Interessata ai posti di cucina a Trieste.", "Abituato alle notti in cucina.", "Interessata all'orario serale.", "Brava a parlare in pubblico.", "Molto bravo con il pesce.", "Interessata/o ai posti di cucina a Trieste.", "Ottima nella cucina del pesce."], ["Buona cucina a Trieste.", "Ottima cucina a Trieste.", "Interesse per posti di cucina a Trieste.", "Cerca lavoro a Milano."]],
			["Portuguese", ["Está interessado em vagas no Porto.", "Interessada em vagas de guia no Porto."], ["Interesse em vagas no Porto.", "Procura trabalho no Porto."]],
			["Dutch", ["Hij zoekt een baan in Utrecht."], ["Zoekt een baan in Utrecht."]],
		] as const) {
			for (const note of guesses) assert(flagged(note, language), `${language}: "${note}" is asked for once more`);
			for (const note of none) assert(!flagged(note, language), `${language}: "${note}" is not`);
		}
		// Asked for once more and still guessed: the usual openings are said for everyone by code.
		for (const [language, note, wanted] of [
			["French", "Très douée pour réparer les vieux livres.", "Sait très bien réparer les vieux livres."], ["French", "Doué pour les langues.", "A un don pour les langues."],
			["French", "Est très intéressée par les postes de Lyon.", "Intérêt pour les postes de Lyon."], ["French", "Bonne en maths.", "Se débrouille bien en maths."],
			["Spanish", "Está interesado en los trabajos de Málaga.", "Interés en los trabajos de Málaga."], ["Spanish", "Muy buena hablando con grupos grandes.", "Se desenvuelve muy bien hablando con grupos grandes."],
			["Italian", "Interessata ai posti di cucina a Trieste.", "Interesse per i posti di cucina a Trieste."], ["Italian", "Interessata/o ai posti di cucina a Trieste.", "Interesse per i posti di cucina a Trieste."], ["Italian", "Ottima nella cucina del pesce.", "Se la cava bene nella cucina del pesce."], ["Italian", "Molto brava con il pesce.", "Se la cava molto bene con il pesce."], ["Italian", "Interessato all'orario serale.", "Interesse per l'orario serale."],
			["Portuguese", "Interessada em vagas de guia no Porto.", "Interesse em vagas de guia no Porto."],
			["French", "Intérêt pour un poste à Lyon.", "Intérêt pour un poste à Lyon."],
		] as const) same((withoutGuessAtStart([{ op: "add", topic: "x", text: note, sources: ["M1"] } as never], told([], language))[0] as { text: string }).text, wanted, "a guess left in the opening goes, and the note says the same");
		same((withoutGuessAtStart([{ op: "add", topic: "x", text: "Très douée pour réparer les livres.", sources: ["M1"] } as never], told(["Je suis très douée pour réparer les livres"], "French"))[0] as { text: string }).text, "Très douée pour réparer les livres.", "one the person said of themselves stays");
		// A short chat names no language by itself: the pattern is tried all the same.
		for (const note of ["Interessata a posti di cucina a Trieste", "Interesada en trabajos de guía en Málaga"]) assert(flagged(note, null as never), `"${note}" is asked for once more though no language is clear`);
		for (const note of ["Data in the sheet is from May.", "Trip to Porto, 3 to 7 May, with Lea.", "Works as a nurse in Bern."]) assert(!flagged(note, null as never), `"${note}" is not`);
		const italian = "Mi interessano i posti di cucina a Trieste e me la cavo bene con il pesce.";
		same([mainLanguage([italian, "Thanks, that's all for now."]), mainLanguage(["Bitte schreib mir das auf, ich brauche es für die Schule.", "Can you also send it to the team, please, and tell them when it is due?"]), mainLanguage(["Thanks, that's all for now, I'll be back.", `${"Der Vertrag ist für das Haus und wird im Mai fällig. ".repeat(20)}`])], ["Italian", null, "English"], "a chat is in the language most of it is typed in, whatever its thanks or a pasted text is in");
		assert(!flagged("Está interesada en los trabajos de Málaga.", "Spanish", ["Estoy interesada en los trabajos"]), "an ending the person used themselves is no guess");
		// The rule itself, talked over or half kept: "stess*", "interessato/a", a bracket on the form.
		const kept = (text: string, said: string[] = []) => (withoutAsides([{ op: "add", topic: "x", text, sources: ["M1"] } as never], said.map((words) => ({ text: words })) as never)[0] as { text: string }).text;
		for (const [note, wanted] of [
			["Interessa cercare posti di cucina a Trieste (interessato/a non indicato; usare la forma neutra: interessa cercare posti)", "Interessa cercare posti di cucina a Trieste"],
			["Se la cava bene con il pesce in cucina, come dice lei stess*.", "Se la cava bene con il pesce in cucina."],
			["Prefers the train (as he says himself).", "Prefers the train."],
			["Interesse per i posti di cucina a Trieste (annotato 2026-12-23).", "Interesse per i posti di cucina a Trieste."],
			["The meter was read (noted on 12.12.2026).", "The meter was read."],
			["The meter was read (12.12.2026).", "The meter was read (12.12.2026)."],
			["Affitto a Trieste (prezzo non indicato), usare la forma piccola per la torta.", "Affitto a Trieste (prezzo non indicato), usare la forma piccola per la torta."],
			["Meets the team (not the gender studies one) on Friday.", "Meets the team (not the gender studies one) on Friday."],
			["Come dice Lea, il treno è comodo.", "Come dice Lea, il treno è comodo."],
		]) same(kept(note), wanted, "what the AI says of its wording goes, a fact in a bracket stays");
		same(kept("La lettera usa la forma (forma neutra).", ["la lettera va scritta così (forma neutra)"]), "La lettera usa la forma (forma neutra).", "and so does what the chat itself says");
		for (const note of ["Interessato/a ai posti di cucina.", "Se la cava da sé stess* con il pesce.", "Interesad@ en trabajos de guía.", "Intéressé·e par un poste."]) assert(flagged(note, null as never), `"${note}" is asked for once more`);
		for (const note of ["Speaks **fluent** French and/or Italian.", "Paga 40 euro/anno.", "Mail: anna@example.com.", "Köch*in gesucht."]) assert(!flagged(note, null as never), `"${note}" is not`);
		pass("no note makes someone a man or a woman where nobody said so; what was said stays");
		for (const [language, note] of [["French", "Looking for bookbinder (relieur) jobs in Lyon"], ["Spanish", "Interested in tour guide work (guía) in Málaga"], ["Spanish", "Good at speaking to large groups"], ["French", "Bakes a three-tier lemon cake for neighbour Luc's wedding in June 2027"], ["Italian", "The key is with a neighbour in the red house"]] as const) assert(notWrittenIn(language, note) && !notWrittenIn("English", note), `"${note}" is not in ${language}`);
		for (const [language, note] of [["Italian", "Cerca un posto in cucina"], ["German", "Hat in Bern eine Werkstatt"], ["French", "Travaille sur Building Better Books"], ["French", "Luc a 3 chats"], ["Spanish", "Marta va a la feria"], ["Italian", "Marta va a casa"], ["German", "Marta war in Bern"], ["Dutch", "Kees is in Utrecht"], ["Norwegian", "Mads er på ferie i Bergen"], ["Portuguese", "A Marta é de Lisboa"]] as const) assert(!notWrittenIn(language, note), `"${note}" is in ${language}`);
		pass("a short English note in someone else's language is told from one in it");
	}

	// --- Names, topics, days, calls: the plain functions ------------------------------------------------------
	{
		const names = { name: "Mia Berger", calledBy: "Mia", was: ["Berger Mia", "Berger"] };
		for (const [note, wanted] of [
			["Mia Berger is called Berger and is based in Zürich.", "Mia Berger is called Mia and is based in Zürich."],
			["25 Norvane shares are held by Berger.", "25 Norvane shares are held by Mia."],
			["The wall was built by Berger.", "The wall was built by Berger."],
			["Berger holds shares; Berger's broker is Lucia Berger of Berger AG.", "Mia holds shares; Mia's broker is Lucia Berger of Berger AG."],
			["Berger Mia works on it.", "Mia Berger works on it."],
			["Orders from Berger & Sons in Bergeron.", "Orders from Berger & Sons in Bergeron."],
		]) same(withNameNow(note, names), wanted, "the person's old name goes, someone else's stays");
		const kim = (...was: string[]) => ({ name: "Kim Lind", calledBy: "Kim", was });
		for (const [was, note, wanted, beside] of [
			["Paris", "Lives in Paris.", "Lives in Paris."],
			["Paris", "Paris is the next stop, from 14 to 18 March.", "Paris is the next stop, from 14 to 18 March."],
			["Jordan", "Jordan is hot in May; Jordan's visa costs 40 euros.", "Jordan is hot in May; Jordan's visa costs 40 euros."],
			["San Marino", "Trip to San Marino in May.", "Trip to San Marino in May."],
			["Orange", "Orange has poor coverage at home.", "Orange has poor coverage at home.", ["The phone contract is from Orange."]],
			["Bishop", "The Bishop contract ends in May.", "The Bishop contract ends in May."],
			["Bishop", "Talks to the bank with Bishop on 3 May.", "Talks to the bank with Bishop on 3 May."],
			["Bishop", "Bishop lives in Bern; the dog is Bishop's youngest pet.", "Kim lives in Bern; the dog is Kim's youngest pet."],
			["Will", "Will you send the invoice?", "Will you send the invoice?"],
			["Hope", "Hope is not a strategy.", "Hope is not a strategy."],
			["May", "May's rent is due on the first.", "May's rent is due on the first."],
			["Baker", "Baker needed for the opening on 3 May.", "Baker needed for the opening on 3 May.", ["Look for a baker with me."]],
			["Ben Bishop", "Works at Ben Bishop.", "Works at Ben Bishop."],
		] as Array<[string, string, string, string[]?]>) same(withNameNow(note, kim(was), beside), wanted, "a place, a firm or a thing with the person's old name keeps it");
		same(withNameNow("Mia Berger Lind sails.", { name: "Mia Berger Lind", calledBy: "Mia", was: ["Mia Berger"] }), "Mia Berger Lind sails.", "a name made longer is not made longer twice");
		assert(saysOnlyTheName("The person's name is Mia.", ["Mia Berger", "Mia"]) && !saysOnlyTheName("Mia Berger is called Mia and lives in Bern.", ["Mia Berger", "Mia"]) && !saysOnlyTheName("The person's dog is called Rolo.", ["Mia"]), "only a note that says the name and nothing else is one");
		for (const note of ["Has worked with boats only during 2026 and has limited sailing experience.", "Lives in Bern.", "Mia Berger is based in Zürich.", "Prefers brief answers.", "The person is a nurse.", "Arbeitet als Pflegefachkraft."]) assert(saysWhoThePersonIs(note, ["Mia Berger", "Mia"]), `"${note}" says who the person is`);
		for (const note of ["Is looking at jobs in Bern.", "Wants to become a better sailor.", "The person is looking for a flat.", "Interview at Norvane on 2026-12-28.", "Odile lives in Bern."]) assert(!saysWhoThePersonIs(note, ["Mia Berger", "Mia"]), `"${note}" is about a subject, or about someone else`);
		assert(isAboutTopic("## About the person") && isAboutTopic("about you") && !isAboutTopic("About the project") && memoryTopicName(ABOUT_TOPIC) === "About you", "the page calls the topic About you");
		const now = new Date(2026, 11, 23);
		for (const [text, wanted] of [
			["Interview in the week of 2026-12-28.", "Interview in the week of 28 December."],
			["Umzug am 2027-02-06.", "Umzug am 6. Februar 2027."],
			["Cita el 2026-12-28 en Málaga", "Cita el 28 de diciembre en Málaga"],
			["file-2026-12-28.pdf, https://x.example/2026-12-28 and 2026-13-40", "file-2026-12-28.pdf, https://x.example/2026-12-28 and 2026-13-40"],
		]) same(daysInWords(text, now), wanted, "a day reads as a person says it, in the note's language; a file's name stays");
		const items = [{ kind: "system", ts: 1_000_000, call: { room: "r" } }, { kind: "user", ts: 1_005_000 }, { kind: "system", ts: 1_027_000, call: { room: "r", seconds: 27 } }];
		same(theOneCall(items, [1_005_000, 1_020_000]), { since: 1_000_000, seconds: 27 }, "words all said in one call belong to it");
		assert(theOneCall(items, [1_005_000, 1_300_000]) === null && theOneCall(items, []) === null && theOneCall([], [1_005_000]) === null, "with one typed outside it, they don't");
		pass("old names, who the person is, days in words and calls are told apart from what only looks like them");
	}

	// --- A learn --------------------------------------------------------------------------------------------
	{
		const room = makeRoom("Boats");
		madeFor(room, "Berger Mia", "Berger");
		await send("PUT", "/api/your-name", { name: "Mia Berger" });
		same(personNames(room.agentId), { name: "Mia Berger", calledBy: "Mia", was: ["Berger Mia", "Berger"] }, "the room's person has the name of today and the ones from before");
		said(room, "I'm good at sailing, I'd say. I have an interview at Norvane next week, can you look the firm up?");
		readTool(room, "Norvane builds boats with sails. Careers: an interview takes a day.", { name: "web_search", arguments: { query: "x" } });
		answered(room, "Berger, Norvane builds boats.");
		model.replyFor = (call: LearnCall) => ops([
			{ op: "add", topic: "About the person", text: "Considers himself good at sailing.", sources: ["M1"] },
			{ op: "add", topic: "Job search", text: "Berger has an interview at Norvane in the week of 2026-12-28.", sources: ["M1"] },
			{ op: "add", topic: "About the person", text: "The person's name is Mia.", sources: ["M1"] },
		]);
		const calls = await learnNow(room);
		assert(calls.length === 1, `an English guess costs no second call, got ${calls.length}`);
		const shown = JSON.parse(fs.readFileSync(path.join(room.dir, "agent.json"), "utf-8")).displayName;
		assert(calls[0].prompt.includes(`this room is for "${shown}"; what the person tells is kept whatever it is about.`) && calls[0].prompt.includes("The person's name is Mia Berger, whatever else the chat calls them"), "the call knows the room's and the person's name");
		same(texts(room).filter((text) => /sailing|Norvane|name is/.test(text)), ["Considers themself good at sailing.", "Mia has an interview at Norvane in the week of 2026-12-28."], "the notes guess nothing, call the person by the name of today, and the name alone is no note");
		assert(notesOf(room.agentId).find((entry) => entry.text.includes("Norvane"))?.origin === "chat", "a note the person told is not a page's because its date was worked out");
		const event = (await send("GET", `/api/persistent-agents/${room.agentId}/memory/history`)).history?.find((each: any) => each.kind === "chat-learn");
		assert(event?.conversationId === room.threadId && event.call === undefined, `All changes knows the conversation, got ${JSON.stringify(event && { c: event.conversationId, call: event.call })}`);

		const german = makeRoom("Boote");
		said(german, "Ich suche eine Stelle bei der Werft in Kiel und möchte mein Wissen erweitern.");
		model.replyFor = (call: LearnCall) => (call.prompt.includes(GENDER_TASK)
			? "```json\n{\"notes\": [{\"for\": \"L1\", \"texts\": [\"Interesse an einer Stelle bei der Werft in Kiel.\"]}]}\n```"
			: ops([{ op: "add", topic: "Stelle", text: "Er sucht eine Stelle bei der Werft in Kiel.", sources: ["M1"] }]));
		const since = model.learnCalls.length;
		await learnNow(german);
		same(texts(german).filter((text) => text.includes("Werft")), ["Interesse an einer Stelle bei der Werft in Kiel."], "a guess in another language is asked for once more");
		const all = model.learnCalls.slice(since);
		assert(!all.some((call) => call.prompt.includes("Boote")) && all[0]!.prompt.includes("The person's name is"), "a chat that read nothing tells the call no room's name: notes left out what was not about it");
		assert(all.every((call) => !call.prompt.includes("Take a guess out") || call.prompt.includes(GENDER_TRIGGER)) && all.length <= 2, `one more ask, got ${all.length}`);
		pass("a learn writes no guess, no old name and no note of the name alone, and tells its conversation");
	}

	// --- A learn of a call ------------------------------------------------------------------------------------
	{
		const room = makeRoom("Called");
		const at = Date.now() - 60_000;
		said(room, "FACT the boat is called Rolo.", 0, at);
		answered(room, "Rolo it is.", "stop", at + 1000);
		const thread = pa.getPersistentAgentThread(room.agentId, room.threadId)!;
		pa.writePersistentAgentThread(room.agentId, room.threadId, { ...thread, items: [{ kind: "system", id: "c", text: "Call", level: "info", ts: at - 5000, call: { room: room.agentId } }, ...thread.items, { kind: "system", id: "c_end", text: "Call ended, 27 s", level: "info", ts: at + 22_000, call: { room: room.agentId, seconds: 27 } }] } as never);
		model.replyFor = () => ops([{ op: "add", topic: "Boat", text: "The boat is called Rolo.", sources: ["M1"] }]);
		await learnNow(room);
		const event = (await send("GET", `/api/persistent-agents/${room.agentId}/memory/history`)).history?.find((each: any) => each.kind === "chat-learn");
		same(event?.call, { since: at - 5000, seconds: 27 }, "All changes knows the call a learn came from");
		pass("a learn of what was said in one call names that call");
	}

	// --- Notes from before --------------------------------------------------------------------------------------
	{
		await send("PUT", "/api/your-name", { name: "Ana Lind" });
		const room = makeRoom("Savings");
		madeFor(room, "Lind Ana", "Lind");
		wrote(room, [
			["Shares", "Lind holds 20 shares; he may have bought more."],
			["Shares", "Lind asks Marco Rossi before he sells."],
			["General", "Ana Lind is called Lind and is based in Bern."],
			["General", "Wants help with his savings plan."],
			["General", "The rent of the depot is due in March."],
			["Shares", "Lind sold his boat.", "origin=you"],
			["Shares", "Lind keeps his figures in one sheet.", "origin=chat pinned=true"],
			["Shares", "Lind likes his bank.", "origin=file source=ChatGPT"],
		]);
		const before = texts(room);
		assert(await putNotesRight(room.agentId) === 3, "the notes with the old name are put right, and the one on who they are has its topic");
		const now = texts(room);
		for (const wanted of ["Ana holds 20 shares; he may have bought more.", "Ana asks Marco Rossi before he sells.", "Ana Lind is called Ana and is based in Bern.", "Wants help with his savings plan.", "The rent of the depot is due in March.", "Lind sold his boat.", "Lind keeps his figures in one sheet.", "Lind likes his bank."]) assert(now.includes(wanted), `"${wanted}" stands, got ${JSON.stringify(now)}`);
		assert(now.length === before.length, `none is lost and none is new, got ${JSON.stringify(before)} then ${JSON.stringify(now)}`);
		assert(topicOf(room, "based in Bern") === ABOUT_TOPIC && topicOf(room, "savings plan") === "General" && topicOf(room, "20 shares") === "Shares", "who the person is moves to its topic, the rest stays");
		assert(await putNotesRight(room.agentId) === 0, "a second look finds nothing to do");
		const save = readChangeSaves(createPersistentAgentInstance(room.agentId)).at(-1)!;
		assert(save.record.entryOperation === "put_right", "it is one save of its own");
		const back = await send("POST", `/api/persistent-agents/${room.agentId}/memory/undo`, { saveId: save.saveId });
		assert(back.left.length === 0 && JSON.stringify(texts(room).sort()) === JSON.stringify([...before].sort()) && topicOf(room, "based in Bern") === "General", `one Undo puts all of it back, got ${JSON.stringify(texts(room))}`);
		assert(await putNotesRight(room.agentId) === 0 && texts(room).includes("Wants help with his savings plan."), "what the person took back is never done again");
		pass("old notes are put right in one save with Undo; the person's own, pinned and brought ones stay; an Undo is final");
	}

	// --- What a start leaves alone ------------------------------------------------------------------------------------
	const TLS = "The caterer contract requires a TLS certificate for the order page and renews for three years unless cancelled by 30 June.";
	const HALL = "The hall gives the key back when the lease expires on 30 June.";
	{
		const room = makeRoom("Garden");
		madeFor(room, "Robin Frei", "Robin");
		await send("PUT", "/api/your-name", { name: "Robin Frei" });
		wrote(room, [
			["General", TLS, "origin=file source=contract.pdf"],
			["General", HALL, "origin=web source=hall.example"],
			["General", "Robin uses he/him pronouns."],
			["You", "The user uses he/him pronouns."],
			["General", "Wants help with his savings plan."],
			["You", "The person is addressed as Robin."],
			["General", "API key \"laptop\" expires on 2026-12-24.", "origin=web source=console.example"],
			["General", "The entry code expires on Friday.", "origin=tool"],
		]);
		const before = texts(room);
		assert(await putNotesRight(room.agentId) === 0, "a start has nothing to do in it");
		same(texts(room), before, "it takes out no note and changes no pronoun");
		pass("a start deletes no note, whatever its words, and leaves he and she in old notes alone");
	}

	// --- What earlier builds took, given back ---------------------------------------------------------------------------
	{
		const KEY = "API key \"laptop\" expires on 2026-12-24.", STATED = "The user uses he/him pronouns.", PLAN = "Wants help with his savings plan.";
		/** The room as a start of those builds left it: two saves, one with the words changed and one with notes taken out. */
		const tookFrom = (name: string, ...notes: Parameters<typeof wrote>[1][number][]) => {
			const room = makeRoom(name);
			madeFor(room, "Robin Frei", "Robin");
			wrote(room, [["Hall", TLS, "origin=file source=contract.pdf"], ["Hall", HALL, "origin=web source=hall.example"], ["Hall", KEY, "origin=web source=console.example"], ["Hall", "The hedge is cut in March."], ...notes]);
			const before = texts(room);
			const changed = loadMemoryDocument(room.agentId).doc;
			const made: string[] = [];
			for (const entry of changed.topics.flatMap((topic) => topic.entries)) {
				const now = entry.text.replace("he/him", "they/them").replace(/\bhis\b/g, "their");
				if (now !== entry.text) made.push(entry.id);
				entry.text = now;
			}
			if (made.length > 0) writeMemoryDocument(room.agentId, changed, { why: "user_edit", operation: "put_right", snapshotLabel: "edit", made, duringTurn: true });
			const fewer = loadMemoryDocument(room.agentId).doc;
			for (const topic of fewer.topics) topic.entries = topic.entries.filter((entry) => ![TLS, HALL, KEY].some((text) => entry.text.includes(text)));
			writeMemoryDocument(room.agentId, fewer, { why: "user_edit", operation: "nothing_said", snapshotLabel: "edit", duringTurn: true });
			assert(texts(room).length === before.length - 3, "three notes are gone");
			return { room, before };
		};
		const lastSave = (room: Room) => readChangeSaves(createPersistentAgentInstance(room.agentId)).at(-1)!;
		const has = (room: Room, text: string) => texts(room).includes(text);

		const { room, before } = tookFrom("Hall", ["You", STATED], ["You", PLAN]);
		assert(await putNotesRight(room.agentId) === 4, `two notes and two pronouns come back, got ${JSON.stringify(texts(room))}`);
		same([...texts(room)].sort(), before.filter((text) => text !== KEY).sort(), "all as it was, but for a key that has ended");
		assert(topicOf(room, "caterer") === "Hall", "a note comes back to its topic");
		assert(await putNotesRight(room.agentId) === 0, "and once only");

		const unsaid = tookFrom("Unsaid", ["You", PLAN]).room;
		assert(await putNotesRight(unsaid.agentId) === 3 && has(unsaid, PLAN), "also where nobody is known to have said he");

		const edited = tookFrom("Edited", ["You", STATED]).room;
		const doc = loadMemoryDocument(edited.agentId).doc;
		const note = doc.topics.flatMap((topic) => topic.entries).find((entry) => entry.text.includes("they/them"))!;
		note.text = "- Uses they/them now.";
		writeMemoryDocument(edited.agentId, doc, { why: "user_edit", operation: "edit", snapshotLabel: "edit", entryId: note.id });
		assert(await putNotesRight(edited.agentId) === 2 && has(edited, "Uses they/them now."), "a note changed since stays as they made it");

		const decided = tookFrom("Decided").room;
		const taken = lastSave(decided).saveId;
		await send("POST", `/api/persistent-agents/${decided.agentId}/memory/undo`, { saveId: taken });
		const row = lastSave(decided);
		await send("POST", `/api/persistent-agents/${decided.agentId}/memory/undo`, { saveId: row.saveId, note: row.changes!.find((each) => each.what === "note")!.id });
		const left = texts(decided);
		assert(await putNotesRight(decided.agentId) === 0, "where the person used Undo already, theirs is the last word");
		same(texts(decided), left, "and nothing moves");

		const forgot = tookFrom("Forgot").room;
		said(forgot, "Please forget what I told you about the hall.", 0, Date.now() + 1000);
		const thread = pa.getPersistentAgentThread(forgot.agentId, forgot.threadId)!;
		pa.writePersistentAgentThread(forgot.agentId, forgot.threadId, { ...thread, items: [{ kind: "user", id: "asks", text: "Please forget what I told you about the hall.", ts: Date.now() + 1000 }] } as any);
		assert(await putNotesRight(forgot.agentId) === 0 && !has(forgot, HALL), "none comes back where they asked to forget something since");
		pass("notes a start took and pronouns it changed come back, and nothing the person did since is undone");
	}

	// --- A key read on the way ------------------------------------------------------------------------------------------
	{
		// The same in a learn, whatever the model writes.
		const learned = async (name: string, typed: string) => {
			const here = makeRoom(name);
			said(here, typed, 0, Date.now() - 60_000);
			answered(here, "Here it is.", "stop", Date.now() - 50_000);
			model.replyFor = () => ops([{ op: "add", topic: "General", text: "The token \"demo\" expires on 2026-12-24.", sources: ["M1"] }, { op: "add", topic: "Garden", text: "The hedge is cut in March.", sources: ["M1"] }, { op: "add", topic: "Hall", text: TLS, sources: ["M1"] }, { op: "add", topic: "Hall", text: HALL, sources: ["M1"] }]);
			await learnNow(here);
			return texts(here).filter((text) => /demo|hedge|caterer|hall/.test(text));
		};
		same(await learned("Hedge", "Look at the page and tell me when the hedge is cut."), ["The hedge is cut in March.", TLS, HALL], "a learn keeps no key read on the way, and what a contract or a hall asks for");
		same((await learned("Hedge two", "Note when my token ends, and that the hedge is cut in March.")).length, 4, "unless the person speaks of it");
		pass("a key read on the way is no note unless they ask for it; a contract that names one is");
	}

	await send("PUT", "/api/your-name", { name: "Ana Lind" });
	// --- A part of the name taken for how the person is called ---------------------------------------------------
	{
		const room = makeRoom("Invoices");
		madeFor(room, "Ana Lind", "Ana");
		wrote(room, [
			["About the person", "Ana Lind is called Lind."],
			["Invoices", "Lind pays the printer at the end of the month."],
			["Invoices", "The printer sends its bill to Lind & Sons."],
			["Invoices", "Marco Rossi is called Rossi."],
		]);
		await putNotesRight(room.agentId);
		same(texts(room), ["Ana Lind is called Ana.", "Ana pays the printer at the end of the month.", "The printer sends its bill to Lind & Sons.", "Marco Rossi is called Rossi."], "the name is put right, also in the notes that go on calling them that; a firm's and another person's stay, and no note goes");
		assert(await putNotesRight(room.agentId) === 0, "a second look finds nothing to do");
		const asked = makeRoom("Printer");
		madeFor(asked, "Ana Lind", "Ana");
		wrote(asked, [["About the person", "Ana Lind is called Lind."], ["Invoices", "Wants to be called Lind here."]]);
		await putNotesRight(asked.agentId);
		same(texts(asked), ["Ana Lind is called Lind.", "Wants to be called Lind here."], "what they asked to be called is no mistake");
		const long = { name: "Ana Lind Moreno", calledBy: "Ana", was: [] as string[] };
		assert(wronglyCalled(["Ana Lind is called Lind."], long).join() === "Lind" && withNameNow("Ana Lind is called Lind.", { ...long, was: ["Lind"] }) === "Ana Lind is called Ana.", "also where the note leaves out some of a long name");
		const abroad = makeRoom("Trip");
		madeFor(abroad, "Ana Lind", "Ana");
		wrote(abroad, [["About the person", "Ana Lind is called Lind and is based in Bern, Switzerland."], ["Trip", "Lind pays for the hotel and the train."], ["Trip", "The bill is made out to Lind."], ["Trip", "Code is in the repository of lind."]]);
		await putNotesRight(abroad.agentId);
		same(texts(abroad), ["Ana Lind is called Ana and is based in Bern, Switzerland.", "Ana pays for the hotel and the train.", "The bill is made out to Lind.", "Code is in the repository of lind."], "also where the note says more after the name");
		for (const beside of ["Asked for a bill made out to Lind.", "The lind tree is cut in March."]) same(withNameNow("Ana Lind is called Lind and is based in Bern.", { name: "Ana Lind", calledBy: "Ana", was: ["Lind Ana", "Lind"] }, [beside]), "Ana Lind is called Ana and is based in Bern.", "and whatever another note uses the word for");
		const first = { name: "Ana", calledBy: "Ana", was: [] as string[] };
		assert(wronglyCalled(["Ana Lind is called Lind and is based in Bern."], first).join() === "Lind" && withNameNow("Ana Lind is called Lind and is based in Bern.", { ...first, was: ["Lind"] }) === "Ana Lind is called Ana and is based in Bern.", "and where Settings holds the first name alone");
		assert(wronglyCalled(["Tom Ana Lind is called Lind.", "Ana Lind is called Lind & Sons.", "Ana Lind is called Lind Brothers."], first).length === 0, "a firm's name is none of theirs");
		assert(wronglyCalled(["Ana Lind is called Ana.", "Tom Lind is called Lind.", "The boat is called Lind."], long).length === 0, "nobody and nothing else's name counts");
		pass("a part of the name taken for how the person is called is put right");
	}

	// --- A room of 0.17.1 whose notes call their person by the name it was made with -------------------------------
	{
		const cris = (...was: string[]) => ({ name: "Robin Frei", calledBy: "Robin", was });
		const all = (notes: string[], names = cris("Cristiano")) => notes.map(withNameNowIn(notes, names));
		same(all([
			"Cristiano works in product at Norvane.", "**Cristiano** prefers short answers.", "The user's name is Cristiano.", "The user, Cristiano, reads German.", "The offer goes to Cristiano by 4 May.",
			"Lea and Cristiano agreed on 4,000 francs.", "Remind Cristiano to call the bank.", "When Cristiano asks for a plan, give three steps.", "Wants to be called Cristiano.", "Cristianos Budget ist klein.",
			"- Get to know Cristiano: current projects, priorities, and how they prefer to work.",
		]), [
			"Robin works in product at Norvane.", "**Robin** prefers short answers.", "The user's name is Robin.", "The user, Robin, reads German.", "The offer goes to Robin by 4 May.",
			"Lea and Robin agreed on 4,000 francs.", "Remind Robin to call the bank.", "When Robin asks for a plan, give three steps.", "Wants to be called Robin.", "Robins Budget ist klein.",
			"- Get to know Robin: current projects, priorities, and how they prefer to work.",
		], "where the notes call nobody else so, each of them takes the new name");
		const kept = ["The file is Cristiano_budget.xlsx in /data/Cristiano/plans.", "Write to cristiano@norvane.example.", "The letter opens \"Dear Cristiano\"."];
		same(all(["Cristiano works in product.", ...kept]), ["Robin works in product.", ...kept], "a file's name, an address and a quoted text keep the old one");
		for (const other of ["Lea's brother Cristiano lives in Porto.", "Cristiano Ferri joins as a supplier.", "The plumber is called Cristiano.", "Their old friend Cristiano is a cook.", "Cristiano from accounting sends the bill.", "Cristiano is Lea's brother.", "The client Cristiano pays late.", "Met Uncle Cristiano in May.", "The Cristiano contract ends in May.",
			"Is married to Cristiano.", "Reports to Cristiano.", "Doesn't trust Cristiano with the money.", "Has a son, Cristiano, aged 7.", "Two sons: Cristiano and Leo.", "Manager: Cristiano", "The landlord is Cristiano.", "Cristiano, a supplier, sends the bill.", "Cristiano (supplier) wants 400 francs.",
			"Cristiano and Robin share the car.", "Arbeitet mit Cristiano zusammen.", "Travaille avec Cristiano.", "Le voisin, Cristiano, a la clé.", "The user works for Cristiano.", "The person reports to Cristiano.", "Die Person arbeitet für Cristiano.", "L'utilisateur travaille pour Cristiano."]) {
			const notes = ["Cristiano works in product.", "The offer goes to Cristiano.", other];
			same(all(notes), notes, `with "${other}" nobody can tell which one a note means`);
			same(all([...notes, "The user's name is Cristiano."]).slice(2), [other, "The user's name is Robin."], "but one that says who the person is is about them");
		}
		for (const notes of [["Prefers short answers.", "Lives with Cristiano.", "Paid 400 francs to Cristiano."], ["Prefers the train.", "Met Cristiano in Porto."]]) same(all(notes), notes, "notes that never call their person so speak of somebody else");
		const florence = ["Florence works in product.", "Flight to Florence on 3 May."];
		same(all(florence, cris("Florence")), florence, "a town stays a town");
		same(all(["Cristiano Rossi owns the boat.", "The bill goes to Cristiano Rossi.", "Ask by mail; Cristiano is often away."], cris("Cristiano Rossi", "Cristiano")), ["Robin Frei owns the boat.", "The bill goes to Robin Frei.", "Ask by mail; Robin is often away."], "a whole name goes too");

		const room = makeRoom("Plans");
		madeFor(room, "Cristiano", "Cristiano");
		wrote(room, [["Cristiano's work", "Cristiano works in product; his team is in Bern."], ["Cristiano's work", "The offer goes to Cristiano by 4 May."], ["Cristiano's list", "Cristiano sold the boat.", "origin=you"], ["Trip", "Cristiano pays for the hotel.", "origin=chat pinned=true"]]);
		await send("PUT", "/api/your-name", { name: "Robin Frei" });
		for (let tries = 0; tries < 200 && !texts(room).some((text) => text.startsWith("Robin works")); tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
		same(texts(room), ["Robin works in product; his team is in Bern.", "The offer goes to Robin by 4 May.", "Cristiano sold the boat.", "Cristiano pays for the hotel."], "a name entered in Settings reaches them; the person's own and pinned notes stay");
		assert(topicOf(room, "The offer") === "Robin's work" && topicOf(room, "sold the boat") === "Cristiano's list", "the topic goes with its notes, and one with a note of the person's own stays");
		assert(await putNotesRight(room.agentId) === 0, "a second look finds nothing to do");

		// Since then the name is another person's.
		said(room, "Cristiano handles the invoices now, he's a colleague.");
		answered(room, "Good to know.");
		model.replyFor = () => ops([{ op: "add", topic: "Office", text: "Cristiano handles the invoices.", sources: ["M1"] }]);
		await learnNow(room);
		await putNotesRight(room.agentId);
		assert(texts(room).includes("Cristiano handles the invoices."), `somebody else who is called so later keeps the name, got ${JSON.stringify(texts(room))}`);

		const save = readChangeSaves(createPersistentAgentInstance(room.agentId)).find((each) => each.record.entryOperation === "put_right")!;
		await send("POST", `/api/persistent-agents/${room.agentId}/memory/undo`, { saveId: save.saveId });
		assert(texts(room).includes("The offer goes to Cristiano by 4 May.") && topicOf(room, "The offer") === "Cristiano's work" && await putNotesRight(room.agentId) === 0, "one Undo puts notes and topic back, for good");
		pass("notes of an older room take the name entered in Settings wherever they mean the person, with Undo; anybody else of that name keeps it");

		// The person's own name changes twice, and the colleague keeps his.
		const twice = makeRoom("Twice");
		madeFor(twice, "Cristiano", "Cristiano");
		wrote(twice, [["Work", "Cristiano works in product."], ["Work", "The offer goes to Cristiano by 4 May."]]);
		await send("PUT", "/api/your-name", { name: "Nuria Frei" });
		await putNotesRight(twice.agentId);
		said(twice, "Cristiano handles the invoices now, he's a colleague.");
		answered(twice, "Good to know.");
		model.replyFor = () => ops([{ op: "add", topic: "Office", text: "Cristiano handles the invoices.", sources: ["M1"] }]);
		await learnNow(twice);
		await send("PUT", "/api/your-name", { name: "Nando Frei-Lind" });
		await putNotesRight(twice.agentId);
		same(texts(twice), ["Nando works in product.", "The offer goes to Nando by 4 May.", "Cristiano handles the invoices."], "a second change follows the person and nobody else");
		said(twice, "Can you read the page on the invoices?");
		readTool(twice, "Cristiano sends the invoices on Mondays.", { name: "web_search", arguments: { query: "x" } });
		answered(twice, "Done.");
		model.replyFor = () => ops([{ op: "add", topic: "Office", text: "Cristiano sends the invoices on Mondays.", sources: ["M1"] }]);
		await learnNow(twice);
		assert(texts(twice).includes("Cristiano sends the invoices on Mondays."), `nor does what the room learns next, got ${JSON.stringify(texts(twice))}`);
		pass("a name changed twice reaches the person's notes both times, and never the colleague's");

		// A summary an older version left becomes notes only after her next message there, with the name of its time.
		const waits = makeRoom("Waits");
		madeFor(waits, "Cristiano", "Cristiano");
		wrote(waits, [["Work", "Cristiano works in product."]]);
		const file = path.join(waits.dir, "L1b", "current.md"), summary = "### RC-0001 | Offer | 2026-11-20\n\n- Cristiano wants the offer by 4 May.\n";
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/## Recent Context[\s\S]*$/, () => `## Recent Context\n\n${summary}`));
		assert(await putNotesRight(waits.agentId) === 1, "the notes take the new name at once");
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(summary, "No checkpointed sessions yet.\n").replace("## Active Items", "### Offer\n\n<!-- e: id=m-7001 kind=fact saved=2026-12-28 origin=chat -->\n- Cristiano wants the offer by 4 May.\n\n## Active Items"));
		await putNotesRight(waits.agentId);
		same(texts(waits), ["Nando works in product.", "Nando wants the offer by 4 May."], "and what the summary said takes it once it is a note");
		pass("the name reaches what an older version's summaries said too");

		await send("PUT", "/api/your-name", { name: "Cleo Frei" });
		await send("PUT", "/api/your-name", { name: "Ana Lind" });
		await new Promise((resolve) => setTimeout(resolve, 20));
		const later = makeRoom("Later");
		assert(personNames(later.agentId)!.was.includes("Cleo"), "Cleo is a name from before");
		said(later, "Cleo handles the invoices now, he's a colleague.");
		answered(later, "Good to know.");
		model.replyFor = () => ops([{ op: "add", topic: "Office", text: "Cleo handles the invoices.", sources: ["M1"] }]);
		await learnNow(later);
		await putNotesRight(later.agentId);
		assert(texts(later).includes("Cleo handles the invoices."), `a room made since tells nothing of them by it, got ${JSON.stringify(texts(later))}`);
		pass("a room made after the name changed keeps what it is told of somebody with the earlier name");
	}

	// --- The name changed in Settings -----------------------------------------------------------------------------
	{
		const room = makeRoom("Renamed");
		madeFor(room, "Ana Lind", "Ana");
		wrote(room, [["Boat", "Ana owns the boat Rolo."]]);
		await send("PUT", "/api/your-name", { name: "Anna Lind" });
		for (let tries = 0; tries < 200 && !texts(room).includes("Anna owns the boat Rolo."); tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
		assert(texts(room).includes("Anna owns the boat Rolo."), `the notes follow a corrected name by themselves, got ${JSON.stringify(texts(room))}`);
		assert(readYourName()?.name === "Anna Lind" && personNames(room.agentId)!.was.includes("Ana"), "and the name from before is kept to be found");
		pass("a name corrected in Settings reaches the old notes of every room by itself");
	}
	// --- The room renamed ------------------------------------------------------------------------------------------
	{
		const room = makeRoom("Lisbon trip");
		madeFor(room, "Anna Lind", "Anna");
		wrote(room, [
			["Lisbon trip", "The Lisbon trip is from 14 to 18 March, with Ana."],
			["Lisbon trip", "The budget for the Lisbon trip is 1,200 euros.", "origin=you"],
			["Hotels", "The hotel is booked for the Lisbon trip.", "origin=chat pinned=true"],
			["Hotels", "Breakfast is included."],
		]);
		const told = texts(room);
		renamePersistentAgent(room.agentId, "Portugal trip");
		same(texts(room), told, "a new room name changes no note");
		assert(topicOf(room, "14 to 18 March") === "Lisbon trip", "and no topic");
		assert(await putNotesRight(room.agentId) === 0, "so there is nothing to put back");
		renamePersistentAgent(room.agentId, "Lisbon trip");

		renameTheOldWay(room.agentId, "Lisbon trip", "Portugal trip");
		renameTheOldWay(room.agentId, "Portugal trip", "Spring trip");
		assert(texts(room)[0] === "The Spring trip is from 14 to 18 March, with Ana." && topicOf(room, "14 to 18 March") === "Spring trip", "an earlier version wrote the new name into them");
		const hotel = notesOf(room.agentId).find((entry) => entry.text.includes("hotel is booked"))!;
		await send("PUT", `/api/persistent-agents/${room.agentId}/memory/entries/${hotel.id}`, { text: "- The hotel for the Spring trip is the Ondine." });
		const changed = texts(room);
		assert(await putNotesRight(room.agentId) === 2, "the two notes still as those renames left them come back");
		same(texts(room), [told[0], told[1], "The hotel for the Spring trip is the Ondine.", told[3]], "with their first words, through both renames and the person's own too; one changed since stays");
		assert(topicOf(room, "14 to 18 March") === "Lisbon trip" && topicOf(room, "Breakfast") === "Hotels", "and so does the topic's name");
		assert(await putNotesRight(room.agentId) === 0, "a second look finds nothing to do");
		const save = readChangeSaves(createPersistentAgentInstance(room.agentId)).at(-1)!;
		assert(save.record.entryOperation === "words_back", "it is one save of its own");
		const event = (await send("GET", `/api/persistent-agents/${room.agentId}/memory/history`)).history[0];
		assert(memoryChangeListRows([{ ...event, changes: undefined }])[0].words === "Put back words the room's new name had changed", `All changes says what it was, got ${JSON.stringify(event)}`);
		await send("POST", `/api/persistent-agents/${room.agentId}/memory/undo`, { saveId: save.saveId });
		same(texts(room).sort(), [...changed].sort(), "one Undo takes it back");
		assert(await putNotesRight(room.agentId) === 0, "and it is never done again");
		pass("a new room name leaves notes and topics alone; what an earlier version changed comes back, with Undo");

		// The topic's note was changed since, so it keeps the new name: the topic keeps it too.
		const beside = makeRoom("Porto trip");
		madeFor(beside, "Anna Lind", "Anna");
		wrote(beside, [["Porto trip", "The budget for the Porto trip is 1,200 euros."], ["Hotels", "The Porto trip starts on a Friday."]]);
		renameTheOldWay(beside.agentId, "Porto trip", "Coast trip");
		const budget = notesOf(beside.agentId).find((entry) => entry.text.includes("budget"))!;
		await send("PUT", `/api/persistent-agents/${beside.agentId}/memory/entries/${budget.id}`, { text: "- The budget for the Coast trip is 1,400 euros." });
		assert(await putNotesRight(beside.agentId) === 1 && texts(beside).includes("The Porto trip starts on a Friday."), `the note as the rename left it comes back, got ${JSON.stringify(texts(beside))}`);
		assert(topicOf(beside, "1,400 euros") === "Coast trip", `a topic whose only note says the new name keeps that name, got ${topicOf(beside, "1,400 euros")}`);
		// As a build before left it: the topic's old name over that note.
		const retitle = (from: string, to: string, operation: "words_back" | "edit") => {
			const { doc } = loadMemoryDocument(beside.agentId, { migrate: "in-memory" });
			const topic = doc.topics.find((one) => one.title === from)!;
			Object.assign(topic, { title: to, heading: topic.heading!.replace(from, to) });
			writeMemoryDocument(beside.agentId, doc, { why: "user_edit", operation, snapshotLabel: "edit", made: topic.entries.map((entry) => entry.id), duringTurn: true });
			assert(topicOf(beside, "1,400 euros") === to, `the topic is called ${to}`);
		};
		retitle("Coast trip", "Porto trip", "words_back");
		assert(await putNotesRight(beside.agentId) === 1 && topicOf(beside, "1,400 euros") === "Coast trip", `it follows its note again, got ${topicOf(beside, "1,400 euros")}`);
		assert(await putNotesRight(beside.agentId) === 0, "a second look finds nothing to do");
		retitle("Coast trip", "Porto trip", "edit");
		assert(await putNotesRight(beside.agentId) === 0 && topicOf(beside, "1,400 euros") === "Porto trip", "a name the person gives the topic afterwards stands");
		pass("a topic never goes back to a name its notes don't say, and the person's own name for it stands");
	}
	await learn.learnsSettledForTests();
	console.log(`notes-on-the-person-smoke: ${passes} passed`);
} finally {
	model.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}
process.exit(0);
