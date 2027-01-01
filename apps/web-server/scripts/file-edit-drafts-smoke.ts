// No word a person wrote in a file gets lost between the page and the file: the saver itself, against a made-up app.
//
// D1  closed while a save is on its way: all of it stands in the browser, also what was typed meanwhile, and nothing asks when it comes back
// D2  the app saved it and its answer never came: what was typed since goes over it without a question
// D3  the tick stands only while every letter is in the file
// D4  a browser without room: it is said that the words stand only on the page; with room for one text, that one is kept
// D5  "Take the other": what is typed while it is on its way is kept too; typed while the question stands, it is in the browser
// D6  "Take the other" where the person's text can't be kept as a version: nothing is let go before they say so again
// D7  two windows: one that saves leaves the other's words alone
// D8  a file with another name takes its unsaved words along
// D9  a save hangs: what is typed meanwhile is in the browser all the same
// D10 "Keep mine" where the other text can't be kept: nothing is written before they say so again
// D20 words of one profile's file never stand in another's, whose room may have the same name; those of a version before that
//     are the only profile's, and wait where there are several
// D11 a deleted file's words come back with it and go with it, a deleted room's go, and none stay longer than 30 days
// D12 a message goes only once a save on its way is done, what is said after it goes after it, and nothing waits for ever
// D1 to D11 are the saver as a skill has it, which saves by itself. A file is saved only when the person asks for it:
// D13 what is written waits in the browser and the file stays as it is; asked for, only what stood there then goes in
// D14 closed: kept and said, or let go; words the browser has no room for go into the file rather than being lost
// D15 somebody else saves meanwhile: both are together in the editor, and still nothing is written
// D16 a file with unsaved changes asks before something else takes its place, and one without doesn't
// D18 changes left twice come back once, and don't come back once they are saved
// Offline, no browser. Run: npm run smokes -- file-edit-drafts
import type { EditText } from "../src/room-folder-shapes.js";

const store = new Map<string, string>();
let room = Infinity;
const held = () => [...store].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
Object.assign(globalThis, {
	window: globalThis,
	addEventListener: () => {},
	matchMedia: () => ({ matches: false, addEventListener: () => {} }),
	document: { addEventListener: () => {}, documentElement: { dataset: {} } },
	location: new URL("http://127.0.0.1/"),
	localStorage: {
		get length() { return store.size; },
		key: (at: number) => [...store.keys()][at] ?? null,
		getItem: (key: string) => store.get(key) ?? null,
		removeItem: (key: string) => { store.delete(key); },
		setItem: (key: string, value: string) => {
			if (held() - (store.get(key)?.length ?? -key.length) + value.length > room) throw new DOMException("full", "QuotaExceededError");
			store.set(key, value);
		},
	},
});
const { FileSaver } = await import("../../web-ui/src/components/file-edit/file-saver.js");
const { draftsDeleted, draftsGone, draftsPutBack, draftStart, dropOldDrafts, dropRoomDrafts, keepFileDraft, moveFileDrafts, readFileDraft } = await import("../../web-ui/src/components/file-edit/file-draft.js");
type State = import("../../web-ui/src/components/file-edit/file-saver.js").SaveState;

const failures: string[] = [];
async function row(name: string, body: () => Promise<void>): Promise<void> {
	store.clear();
	room = Infinity;
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
function same(got: unknown, wanted: unknown, what: string): void {
	if (JSON.stringify(got) !== JSON.stringify(wanted)) throw new Error(`${what}: wanted ${JSON.stringify(wanted)}, got ${JSON.stringify(got)}`);
}
const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

const KEY = "room:Plan.md";

/** A file in the app: saves only over the version it has, as the server does. */
class File {
	saves: string[] = [];
	aside: string[] = [];
	/** What becomes of the next save: held until `go`, lost on its way there, or on its way back. */
	next: { held?: Promise<void>; lost?: "there" | "back" } = {};
	keepsAside = true;
	keepsOther = true;
	private count = 1;
	constructor(public text: string) {}
	get version() { return `v${this.count}`; }
	get now(): EditText { return { version: this.version, text: this.text }; }
	put(text: string) { this.text = text; this.count += 1; }
	async write({ from, text, aside, over }: { from: string; text: string; aside?: boolean; over?: boolean | "anyway" }): Promise<Response> {
		const { held: waits, lost } = this.next;
		this.next = {};
		await waits;
		if (lost === "there") throw new TypeError("no answer");
		let answer = Response.json({ version: this.version });
		if (aside) {
			if (this.keepsAside) this.aside.push(text);
			else answer = Response.json({ version: this.version, kept: false });
		} else if (text !== this.text) {
			if (from !== this.version) return Response.json({ code: "changed_meanwhile", now: this.now }, { status: 409 });
			if (over === true && !this.keepsOther) return Response.json({ code: "not_kept" }, { status: 409 });
			this.put(text);
			this.saves.push(text);
			answer = Response.json({ version: this.version });
		}
		if (lost === "back") throw new TypeError("no answer");
		return answer;
	}
}

/** One window with the file open for writing. */
function open(file: File, key = "room:Plan.md", onlyAsked = false, draft = readFileDraft(key)) {
	const now = file.now, states: State[] = [], left: boolean[] = [];
	let text = draft?.text ?? now.text;
	const saver = new FileSaver({
		place: { key, read: async () => file.now, write: (save) => file.write(save), changed: () => {}, leftUnsaved: (loose) => left.push(loose) },
		start: draftStart(now, draft), draft, read: () => text, show: (next) => { text = next; }, onState: (state) => states.push(state), onlyAsked,
	});
	saver.begin(now);
	return { saver, states, left, get text() { return text; }, set text(words: string) { text = words; }, get state() { return states.at(-1)?.state ?? "saved"; }, get last() { return states.at(-1); }, type(words: string) { text += words; saver.touched(); } };
}
const gate = () => {
	let go = () => {};
	return { held: new Promise<void>((resolve) => { go = resolve; }), go: () => go() };
};

await row("D1  closed while a save is on its way", async () => {
	const file = new File("One.");
	const one = open(file);
	one.type(" Two.");
	const first = gate();
	file.next = { held: first.held };
	void one.saver.save();
	await settle();
	same(readFileDraft("room:Plan.md")?.text, "One. Two.", "stopped in this moment, the browser has it");
	one.type(" Three.");
	const last = gate();
	file.next = { held: last.held };
	one.saver.pageGoes();
	same(readFileDraft("room:Plan.md")?.text, "One. Two. Three.", "closed, the browser has what was typed meanwhile");
	// The page is gone. Its first save arrived, the last one didn't.
	file.put("One. Two.");
	const again = open(file);
	same(again.text, "One. Two. Three.", "the words are back");
	await again.saver.save();
	same([file.text, again.states.some((each) => each.state === "asks")], ["One. Two. Three.", false], "saved without a question about the person's own words");
});

await row("D2  saved, and the answer never came", async () => {
	const file = new File("One.");
	const one = open(file);
	one.type(" Two.");
	file.next = { lost: "back" };
	await one.saver.save();
	same([file.text, one.state], ["One. Two.", "late"], "it is in the file, and the page can't know");
	one.type(" Three.");
	same(one.state, "late", "typing on doesn't make it look saved");
	await one.saver.save();
	same([file.text, one.state, one.states.some((each) => each.state === "asks"), store.size], ["One. Two. Three.", "saved", false, 0], "then all of it, without a question, and nothing left in the browser");
	one.saver.leave();
});

await row("D3  the tick stands only while every letter is in the file", async () => {
	const file = new File("One.");
	const one = open(file);
	one.type(" Two.");
	same(one.state, "writing", "from the first letter on it isn't saved");
	const first = gate();
	file.next = { held: first.held };
	const saving = one.saver.save();
	await settle();
	one.type(" Three.");
	const second = gate();
	first.go();
	file.next = { held: second.held };
	await settle();
	same([file.text, one.state], ["One. Two.", "writing"], "the first save arrived, and more was typed");
	same(readFileDraft("room:Plan.md")?.text.endsWith("Three."), true, "which is in the browser by now");
	second.go();
	await saving;
	same([file.text, one.state, store.size], ["One. Two. Three.", "saved", 0], "all saved");
	one.saver.leave();
});

await row("D4  a browser without room", async () => {
	const text = "a".repeat(1000);
	const file = new File(text);
	const one = open(file, "room:Large.md");
	room = 1500;
	one.type("!");
	file.next = { lost: "there" };
	await one.saver.save();
	same([one.state, (one.last as { loose?: boolean }).loose], ["late", false], "room for one text: that one is kept");
	same([readFileDraft("room:Large.md")?.text, readFileDraft("room:Large.md")?.base], [`${text}!`, null], "without the one it was written over");
	room = 500;
	store.clear();
	file.next = { lost: "there" };
	await one.saver.save();
	same([one.state, (one.last as { loose?: boolean }).loose], ["late", true], "no room: it is said");
	file.next = { lost: "there" };
	one.saver.leave();
	await settle(10);
	same(one.left, [true], "closed, it is said once more");
	await settle(3_200);
	same(file.text, `${text}!`, "and as long as the page stands, it goes on trying");
	// The text alone comes back over a file that is another by now: nothing tells what was changed, so it asks.
	room = 1500;
	const other = open(file, "room:Large.md");
	other.type("?");
	file.next = { lost: "there" };
	await other.saver.save();
	file.put("Short.");
	const again = open(file, "room:Large.md");
	same(again.state, "asks", "both texts are whole, and the person chooses");
	other.saver.leave();
	again.saver.leave();
});

async function clash(file: File) {
	const one = open(file);
	one.type(" Mine.");
	file.put("One. Theirs.");
	await one.saver.save();
	same(one.state, "asks", "both changed one line");
	return one;
}

await row("D5  words typed around the question", async () => {
	const file = new File("One.");
	const one = await clash(file);
	one.type(" More.");
	await settle(800);
	same(readFileDraft("room:Plan.md")?.text, "One. Mine. More.", "typed while the question stands");
	one.type(" Last.");
	one.saver.pageGoes();
	same(readFileDraft("room:Plan.md")?.text, "One. Mine. More. Last.", "closed while it stands");
	const way = gate();
	file.next = { held: way.held };
	one.saver.choose("theirs");
	await settle();
	one.type(" And this.");
	way.go();
	await settle(20);
	same([one.text, file.text, file.aside.at(-1)], ["One. Theirs.", "One. Theirs.", "One. Mine. More. Last. And this."], "the other text stands there, and every word of the person's is kept");
	await settle(800);
	same([one.state, readFileDraft("room:Plan.md")], ["saved", null], "nothing left in the browser");
	one.saver.leave();
});

await row("D6  the person's text can't be kept as a version", async () => {
	const file = new File("One.");
	file.keepsAside = false;
	const one = await clash(file);
	one.saver.choose("theirs");
	await settle(10);
	same([one.text, one.last], ["One. Mine.", { state: "asks", theirs: file.now, onlyHere: true }], "it stays, and it is said");
	one.saver.choose("theirs");
	await settle(10);
	same([one.text, one.state], ["One. Theirs.", "saved"], "let go once they said so again");
	one.saver.leave();
});

await row("D7  two windows on one file", async () => {
	const file = new File("One.");
	const first = open(file), second = open(file);
	first.type(" First.");
	file.next = { lost: "there" };
	await first.saver.save();
	second.type(" Second.");
	await second.saver.save();
	same([file.text, readFileDraft("room:Plan.md")?.text], ["One. Second.", "One. First."], "the second saved, and the first one's words still wait");
	first.saver.leave();
	second.saver.leave();
});

await row("D7b a second window begins with the first one's words", async () => {
	const file = new File("One."), key = "room:List.md";
	const first = open(file, key);
	first.type(" First.");
	file.next = { lost: "there" };
	await first.saver.save();
	const second = open(file, key);
	same(second.text, "One. First.", "it shows them");
	first.type(" More.");
	file.next = { lost: "there" };
	first.saver.pageGoes();
	await settle(5);
	await second.saver.save();
	same([file.text, readFileDraft(key)?.text], ["One. First.", "One. First. More."], "what the first wrote since still waits");
	const third = open(file, key);
	await third.saver.save();
	same([file.text, readFileDraft(key)], ["One. First. More.", null], "and goes once it is in the file");
	for (const one of [first, second, third]) one.saver.leave();
});

await row("D8  another name", async () => {
	const file = new File("One.");
	const one = open(file);
	one.type(" Two.");
	file.next = { lost: "there" };
	await one.saver.save();
	moveFileDrafts("room:Plan.md", "room:Trip.md");
	same([readFileDraft("room:Plan.md"), readFileDraft("room:Trip.md")?.text], [null, "One. Two."], "the words wait under the new name");
	same(readFileDraft("room:Trip"), null, "and under no name that only begins so");
});

await row("D9  a save that hangs", async () => {
	const file = new File("One.");
	const one = open(file);
	one.type(" Two.");
	const way = gate();
	file.next = { held: way.held };
	void one.saver.save();
	await settle();
	one.type(" Three.");
	await settle(900);
	same(readFileDraft("room:Plan.md")?.text, "One. Two. Three.", "in the browser, though no answer came");
	way.go();
	await settle(1_000);
	same([file.text, one.state, store.size], ["One. Two. Three.", "saved", 0], "and in the file once it came");
	one.saver.leave();
});

await row("D10 the other text can't be kept", async () => {
	const file = new File("One.");
	file.keepsOther = false;
	const one = await clash(file);
	one.saver.choose("mine");
	await settle(10);
	same([file.text, one.last], ["One. Theirs.", { state: "asks", theirs: file.now, theirsGoes: true }], "nothing is written, and it is said");
	one.saver.choose("mine");
	await settle(10);
	same([file.text, one.text, one.state], ["One. Mine.", "One. Mine.", "saved"], "written once they said so again");
	one.saver.leave();
	// Another one saved while it is asked: the question is about that one, and it is kept if it can be.
	const next = await clash(file);
	next.saver.choose("mine");
	await settle(10);
	file.keepsOther = true;
	file.put("One. Someone else's.");
	next.saver.choose("mine");
	await settle(10);
	same([file.text, next.last], ["One. Someone else's.", { state: "asks", theirs: file.now }], "a yes counts only for the text it was given for");
	next.saver.leave();
});

await row("D11 a deleted file, a deleted room, and words nobody came back to", async () => {
	const words = (text: string) => ({ by: "0123456789abcdef", version: "v1", base: "", text, sent: [] });
	keepFileDraft("room:C:\\Plans\\\"Trip\".md", words("mine"));
	draftsDeleted("room", "C:\\Plans\\\"Trip\".md", "t1");
	same(readFileDraft("room:C:\\Plans\\\"Trip\".md"), null, "another file by that name doesn't get them");
	draftsPutBack("room", "t1", "files/Trip.md");
	same(readFileDraft("room:files/Trip.md")?.text, "mine", "put back, they are there");
	draftsDeleted("room", "files/Trip.md", "t2");
	draftsGone("room", "t2");
	same(store.size, 0, "gone for good");
	for (const key of ["room:Plan.md", "room2:Plan.md", "skill:one"]) keepFileDraft(key, words("mine"));
	dropRoomDrafts("room");
	same([readFileDraft("room:Plan.md"), readFileDraft("room2:Plan.md")?.text, readFileDraft("skill:one")?.text], [null, "mine", "mine"], "only the deleted room's");
	store.set("another", "x");
	dropOldDrafts(Date.now() + 29 * 24 * 60 * 60 * 1000);
	same(store.size, 3, "a month they wait");
	dropOldDrafts(Date.now() + 31 * 24 * 60 * 60 * 1000);
	same([...store.keys()], ["another"], "not longer");
});

await row("D20 two profiles", async () => {
	const { fetchRemoteClientContext, refreshRemoteClientContext } = await import("../../web-ui/src/remote-client-context.js");
	const { markFileDrafts } = await import("../../web-ui/src/components/file-edit/file-draft.js");
	const words = (text: string) => ({ by: "0123456789abcdef", version: "v1", base: "", text, sent: [] });
	// As on a phone, which reads it again while its page stays open.
	const context = (onlyData: boolean) => Object.assign(globalThis, { fetch: async () => Response.json({ remote: true, capability: "full", sharedServer: false, data: "0123456789abcdef", ...(onlyData ? { onlyData } : {}) }) });
	const theirs = `exxperts:file-draft:fedcba9876543210:"room:Plan.md":t`;
	keepFileDraft("room:Plan.md", words("before"));
	store.set(theirs, JSON.stringify(words("the other profile's")));
	context(false);
	await fetchRemoteClientContext();
	markFileDrafts();
	same([store.size, readFileDraft("room:Plan.md")], [2, null], "among several profiles nobody's words are shown");
	context(true);
	await refreshRemoteClientContext();
	markFileDrafts();
	same([store.size, readFileDraft("room:Plan.md")?.text], [2, "before"], "with one profile they are its own");
	keepFileDraft("room:Plan.md", words("mine"));
	moveFileDrafts("room:Plan.md", "room:Trip.md");
	same([readFileDraft("room:Plan.md"), readFileDraft("room:Trip.md")?.text], [null, "mine"], "they go with the file's name");
	dropRoomDrafts("room");
	same([...store.keys()], [theirs], "a deleted room takes its own along, not the other profile's");
	dropOldDrafts(Date.now() + 31 * 24 * 60 * 60 * 1000);
	same(store.size, 0, "every profile's go after a month");
});

await row("D12 a message waits for the open files", async () => {
	const { filesFirst, filesSaved, openForWriting } = await import("../../web-ui/src/files-first.js");
	Object.assign(globalThis, { WebSocket: { OPEN: 1 } });
	const sent: string[] = [], line = { readyState: 1, send: (data: string) => { sent.push(data); } };
	const socket = filesFirst(line as unknown as WebSocket);
	const says = (type: string) => socket.send(JSON.stringify({ type, text: "a" }));
	says("prompt");
	same(sent.length, 1, "with nothing open it goes at once");
	const file = new File("One."), one = open(file, KEY, true);
	const closed = openForWriting({ key: KEY, name: "Plan.md", state: () => one.saver.state, unsaved: () => one.saver.asksFirst, saving: () => one.saver.goes, save: () => one.saver.save(), keep: () => {}, mayLeave: async () => true });
	says("prompt");
	same(sent.length, 2, "nor for a file that is saved");
	one.type(" Two.");
	says("prompt");
	same([sent.length, file.text], [3, "One."], "nor for one with changes nobody saved: they stay out of the file");
	sent.pop();
	says("ping");
	same(sent.length, 3, "and only messages wait");
	const way = gate();
	file.next = { held: way.held };
	void one.saver.save();
	await settle();
	says("steer");
	says("abort");
	await settle(20);
	same(sent.length, 3, "it waits");
	way.go();
	await settle(20);
	same([file.text, ...sent.slice(3).map((each) => JSON.parse(each).type)], ["One. Two.", "steer", "abort"], "the file first, then all in their order");
	one.type(" Three.");
	file.next = { held: new Promise(() => {}) };
	void one.saver.save();
	await settle();
	const at = Date.now();
	await filesSaved(50);
	same(Date.now() - at < 1_000, true, "an app that hangs holds no message for ever");
	closed();
	says("prompt");
	same(sent.length, 6, "closed, it holds nothing");
	line.readyState = 3;
	one.saver.leave();
});

await row("D13 saved only when asked", async () => {
	const file = new File("One."), one = open(file, KEY, true);
	one.type(" Two.");
	same(one.state, "unsaved", "it is said from the first letter on");
	await settle(900);
	same([file.saves, one.state, readFileDraft(KEY)?.text], [[], "unsaved", "One. Two."], "after a pause it is in the browser, and the file is as it was");
	const way = gate();
	file.next = { held: way.held };
	const saving = one.saver.save();
	await settle();
	same(one.state, "writing", "asked for, it goes");
	one.type(" Three.");
	way.go();
	same([await saving, file.saves, one.state], [true, ["One. Two."], "unsaved"], "only what stood there then is in the file");
	await settle(900);
	same([file.saves.length, readFileDraft(KEY)?.text], [1, "One. Two. Three."], "the rest waits");
	one.text = "One. Two.";
	one.saver.touched();
	await settle(900);
	same([one.state, readFileDraft(KEY), file.saves.length], ["saved", null, 1], "taken back, there is nothing to save");
	one.type(" Four.");
	file.next = { lost: "there" };
	await one.saver.save();
	same(one.state, "late", "an app that isn't reached is said");
	await settle(3_200);
	same([file.text, one.state], ["One. Two. Four.", "saved"], "and the save that was asked for is tried again");
	one.saver.leave();
	same(one.left, [], "saved, it closes without a word");
});

await row("D14 closed with unsaved changes", async () => {
	const file = new File("One.");
	const one = open(file, KEY, true);
	one.type(" Two.");
	one.saver.leave();
	await settle(20);
	same([one.left, file.text, readFileDraft(KEY)?.text], [[false], "One.", "One. Two."], "they wait in the browser, and it is said");
	const again = open(file, KEY, true);
	same([again.text, again.state], ["One. Two.", "unsaved"], "and are back the next time");
	again.saver.letGo();
	again.saver.leave();
	await settle(900);
	same([again.left, file.text, readFileDraft(KEY)], [[], "One.", null], "let go, nothing of them is left");
	const other = open(file, KEY, true);
	other.type(" Three.");
	const way = gate();
	file.next = { held: way.held, lost: "there" };
	void other.saver.save();
	await settle();
	other.saver.letGo();
	way.go();
	await settle(3_300);
	same([file.text, readFileDraft(KEY)], ["One.", null], "let go while a save was on its way that never arrived, it isn't tried again");
	room = 0;
	const full = open(file, KEY, true);
	full.type(" Four.");
	await settle(900);
	same(full.last, { state: "unsaved", loose: true }, "no room in the browser is said");
	full.saver.leave();
	await settle(20);
	same([file.text, full.left], ["One. Four.", []], "and rather than being lost they go into the file");
});

await row("D15 somebody else saves meanwhile", async () => {
	const file = new File("One.\n\nTwo.\n\nThree."), one = open(file, KEY, true);
	one.text = "One mine.\n\nTwo.\n\nThree.";
	one.saver.touched();
	file.put("One.\n\nTwo.\n\nThree theirs.");
	one.saver.begin(file.now);
	same([one.text, one.state, file.saves.length], ["One mine.\n\nTwo.\n\nThree theirs.", "unsaved", 0], "together in the editor");
	await one.saver.save();
	same([file.text, one.state], ["One mine.\n\nTwo.\n\nThree theirs.", "saved"], "and in the file once asked for");
	one.text = "One mine again.\n\nTwo.\n\nThree theirs.";
	one.saver.touched();
	file.put("One mine.\n\nTwo.\n\nThree theirs again.");
	await one.saver.save();
	same([file.text, one.state], ["One mine again.\n\nTwo.\n\nThree theirs again.", "saved"], "found out by the save itself, one press is enough");
	one.saver.leave();
	const clashed = open(file, KEY, true);
	clashed.type(" Mine.");
	file.put("Theirs.");
	await clashed.saver.save();
	same([clashed.state, clashed.saver.asksFirst, clashed.saver.stays], ["asks", true, true], "the same lines are asked about");
	clashed.saver.choose("mine");
	await settle(20);
	same([clashed.state, file.text.endsWith("Mine.")], ["saved", true], "and the answer saves");
	clashed.saver.leave();
});

await row("D16 before something else takes its place", async () => {
	const { asksFirst, openForWriting, openFiles, openFilesChanged } = await import("../../web-ui/src/files-first.js");
	const file = new File("One."), one = open(file, KEY, true), done: string[] = [];
	let answer = false, asked = 0;
	const closed = openForWriting({ key: KEY, name: "Plan.md", state: () => one.saver.state, unsaved: () => one.saver.asksFirst, saving: () => one.saver.goes, save: () => one.saver.save(), keep: () => {}, mayLeave: async () => { asked += 1; return answer; } });
	const go = () => { if (!asksFirst(go)) done.push("gone"); };
	go();
	same([done.length, asked], [1, 0], "with nothing unsaved it goes at once");
	one.type(" Two.");
	openFilesChanged();
	same(openFiles().filter((each) => each.unsaved).map(({ key, name }) => ({ key, name })), [{ key: KEY, name: "Plan.md" }], "the message box knows of it");
	go();
	await settle();
	same([done.length, asked], [1, 1], "asked, and the person stays");
	answer = true;
	go();
	await settle();
	same([done.length, asked], [2, 2], "asked once, and gone, though a save may still be on its way");
	closed();
	same(openFiles().length, 0, "closed, it is no open file any more");
	const { askedToLeave } = await import("../../web-ui/src/components/file-edit/may-leave.js");
	const held = open(new File("One."), KEY, true).saver;
	let ends = 0;
	same([await askedToLeave(Promise.resolve(true), held, () => { ends += 1; }), ends], [true, 0], "saved, the editor may stay");
	held.letGo();
	same([await askedToLeave(Promise.resolve(true), held, () => { ends += 1; }), ends], [true, 1], "its changes let go, it ends, wherever the person goes");
	one.saver.letGo();
	one.saver.leave();
});

await row("D18 left twice", async () => {
	const file = new File("One.");
	for (const words of [" Two.", " Three."]) {
		const one = open(file, KEY, true);
		one.type(words);
		one.saver.leave();
	}
	same(store.size, 1, "one draft, with all of it");
	const last = open(file, KEY, true);
	await last.saver.save();
	same([file.text, store.size], ["One. Two. Three.", 0], "and none once it is saved");
	last.saver.leave();
});

console.log(failures.length === 0 ? "file-edit-drafts-smoke: PASSED" : `file-edit-drafts-smoke: FAILED: ${failures.join("; ")}`);
process.exit(failures.length === 0 ? 0 : 1);
