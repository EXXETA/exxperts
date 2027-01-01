// What the chat shows of a call (web-ui/src/voice/call-fold.ts) and what may stand on its line (src/call-title.ts):
// what is to be read, as it comes, and one line for everything said, under it once the call is over. The conversation is
// never changed by it. No page and no AI: messages in, messages out.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-call-fold-"));
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: path.join(tempHome, "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: path.join(tempHome, "rooms") });
// The drawing files take React from the page.
(globalThis as any).React = createRequire(new URL("../../web-ui/package.json", import.meta.url))("react");
type Item = import("../../web-ui/src/types.js").ChatItem;
const { calledAbout, foldCalls, spoken, unfolded } = await import("../../web-ui/src/voice/call-fold.js");
const { replyCopyTargets } = await import("../../web-ui/src/reply-copy.js");
const { callClock, withCallLines, withCallTitle } = await import("../../web-ui/src/voice/call-line.js");
const { titleIn, wordsOfCall } = await import("../src/call-title.js");
const row = (text: string) => console.log(`✓ ${text}`);

const SINCE = 1_700_000_000_000;
let made = 0;
const me = (text: string, call?: number): Item => ({ kind: "user", id: `u${++made}`, text, ts: SINCE + made * 1000, ...(call ? { call } : {}) });
const room = (text: string): Item => ({ kind: "assistant", id: `a${++made}`, text, ts: SINCE + made * 1000 });
const step = (name: string, more: object = {}): Item => ({ kind: "tool", id: `t${++made}`, callId: `c${made}`, name, status: "done", args: {}, ...more }) as Item;
/** The drawn chat in short: a call as its first words and how much it holds. Where no line shows, nothing (components/call-entry.tsx). */
const drawn = (items: Item[]) => items.filter((item) => !(item.kind === "system" && item.call?.on)).map((item) => (item.kind === "system" && item.call ? `[${item.call.title ?? calledAbout((item.call.said ?? item.call.words)!)} ${item.call.seconds} ${(item.call.said ?? item.call.words)!.length}]` : item.kind === "tool" ? item.name : "text" in item ? item.text : item.kind));
const over = (items: Item[], since = SINCE, unheard = false) => withCallLines(items, { room: "Party", since, seconds: 60, unheard });
const TABLE = "| Who | What |\n|---|---|\n| Jonas | Drinks |";

const typed = [me("What did we book?"), room("The garden.")].map((item) => ({ ...item, ts: SINCE - 60_000 }) as Item);
assert.equal(foldCalls(typed), typed, "a chat without a call is handed on as it is");
const talk = [me("Hi there.", SINCE), room("Hello."), me("What is still open for the party?", SINCE), step("read_file"), room("The music, and the number of guests.")];
const before = JSON.stringify([...typed, ...talk]);
const ended = over([...typed, ...talk]);
assert.deepEqual(drawn(foldCalls(ended)), ["What did we book?", "The garden.", "[What is still open for the party? 60 5]"]);
assert.equal(JSON.stringify([...typed, ...talk]), before, "and the messages are as they were");
assert.deepEqual(foldCalls(foldCalls(ended)).map((item) => item.id), foldCalls(ended).map((item) => item.id), "drawn twice it is the same");
assert.deepEqual(unfolded(foldCalls(ended)).map((item) => item.id), [...typed, ...talk].map((item) => item.id), "and everything in it can still be found, once and in order");
assert.deepEqual(drawn(foldCalls(withCallTitle(ended, SINCE, "Music still open"))).at(-1), "[Music still open 60 5]");
row("a call is one line, with what came of it, or the first thing asked");

const ON = { live: SINCE }, ANSWERS = { live: SINCE, busy: true };
/** The chat below what was typed before the call. */
const chatOf = (items: Item[], now: object = ON) => drawn(foldCalls([...typed, ...items], now)).slice(2);
assert.deepEqual(chatOf(talk), [], "while it goes on, nothing said stands in the chat");
const withTable = [me("Who does what?", SINCE), room(`Here is who does what.\n\n${TABLE}`)];
assert.deepEqual(chatOf(withTable), [TABLE], "a table does, alone");
const twoTables = [...typed, ...withTable, me("And when?", SINCE), room(`Here is when.\n\n${TABLE.replace("Drinks", "Friday")}`)], later = room("Your report is ready.");
const copied = (items: Item[], now: object = {}) => [...replyCopyTargets(foldCalls(items, now), "busy" in now).values()].map(({ text }) => text);
assert.deepEqual(copied([...over(twoTables), later]), ["The garden.", TABLE, TABLE.replace("Drinks", "Friday"), "Your report is ready."], "Copy takes one answer: none from before the call, nor of another question in it, nor from after it");
assert.deepEqual(copied(twoTables, ANSWERS), ["The garden.", TABLE], "while an answer in the call is written, it alone waits for its Copy");
assert.deepEqual(copied(over([...typed, ...withTable, step("read_file", { status: "running" })]), { busy: true }), ["The garden."], "hung up on, it still waits for its end");
const opens = [me("Open that page.", SINCE), step("browser", { status: "running" })];
assert.deepEqual(chatOf(opens, ANSWERS), [], "a step doesn't: the call says what the room is at");
assert.deepEqual(drawn(foldCalls(over(opens), { busy: true })), ["browser", "[Open that page 60 2]"], "once they hung up, nothing else would");
const question = (more: object = {}): Item => ({ kind: "approval", id: `q${++made}`, requestId: `r${made}`, uiKind: "site", title: "Open it?", ...more }) as Item;
assert.deepEqual(chatOf([...opens, question()], ANSWERS), ["approval"], "a question over the message box is handed on alone: its step would only double it");
assert.deepEqual(chatOf([...opens, question({ uiKind: "select" })], ANSWERS), ["browser", "approval"], "one that stands in the chat comes with its step");
assert.deepEqual(chatOf([...opens, question({ done: "Allowed" })], ANSWERS), [], "and goes with its answer");
assert.deepEqual(chatOf([me("Sign in there.", SINCE), step("browser", { status: "running", args: { action: "hand_over" } })], ANSWERS), ["browser"], "a page that is the person's turn comes too");
assert.deepEqual(chatOf([...talk, me("Mara brings the cake"), room("Good.")]), ["Mara brings the cake", "Good."], "and what is typed, with its answer");
const failed: Item = { kind: "system", id: "s1", text: "The AI could not be reached.", level: "error" };
assert.deepEqual(chatOf([...talk, failed]), ["The AI could not be reached."], "and what failed");

const page = "https://films.example/watch?v=1", watched = step("browser", { args: { action: "open", url: page }, details: { url: page } });
const SHORTS = "I'm on the Shorts tab now. The newest has 2,400 views.\n\nOthers near the top are \"Banks can't move\" and \"The master plan\". The most viewed one I can see is \"The bomb\" at 26,000 views.\n\nWhich one should I open?";
const FILM = `The first video is open. An ad is playing first. It is by the channel you like.\n\nThe page has 19,000 views and 56 comments so far. You can also open it in your own browser at ${page}.`;
assert.deepEqual(chatOf([me("Click on Shorts.", SINCE), room(SHORTS), me("Open the first.", SINCE), watched, room(FILM)]), [], "the end of a spoken answer never stands there without its beginning, nor the address of the page that is open");
assert.deepEqual(chatOf([me("When is it due?", SINCE), room("By the end of March ([zurich.example](https://zurich.example/tax), [a guide](https://guide.example/a)).")]), [], "nor an answer that was said, for the pages it is from");
assert.deepEqual(chatOf([me("Oak or beech?", SINCE), room(`Beech is usually cheaper. Oak lasts longer under heavy use.\n\nI took "beach" as beech, the wood.\n\n${TABLE}`)]), [TABLE], "nor a sentence between what was said and the table");
const LINK = "Here it is: https://other.example/a.", linked = [me("Give me the link.", SINCE), room(LINK)];
assert.deepEqual(chatOf(linked), [LINK], "an address to press does, with its words");
const LIST = "The top three are:\n\n- The first one, from fourteen hours ago, by the first channel\n- The second one, from a day ago, by the second channel\n- The third one, from two days ago, by the third channel";
const listed = [me("What is there?", SINCE), room(`Yes, I found some.\n\n${LIST}`)];
assert.deepEqual(chatOf(listed), [LIST], "a list does, with the line that leads to it");
const letter = `Here is the letter. It is friendly. It is not long.\n\nDear Anna, ${"we would love to see you all in the garden on Friday. ".repeat(7)}`, written = [me("Write to Anna.", SINCE), room(letter)];
assert.deepEqual(chatOf(written).map((text) => String(text).slice(0, 9)), ["Dear Anna"], "so does a longer text it wrote");
const file = step("write", { details: { path: "Guests.md", created: true } }), filed = [me("Write the guests down.", SINCE), file, room("Done, it's in the folder.")];
assert.deepEqual(chatOf(filed), ["Done, it's in the folder."], "and an answer that made a file, for the file under it");
row("while a call is on the chat gets what is to be read, what is typed, what failed and what waits for the person, and never a loose end of what was said");

const all = [...typed, ...withTable, ...listed, ...linked, ...talk];
assert.deepEqual(drawn(foldCalls(over(all))).slice(2), [TABLE, LIST, LINK, "[Give me the link 60 11]"], "afterwards all of it stays, and the call's line stands under it");
assert.deepEqual(unfolded(foldCalls(over(all))).map((item) => item.id), all.map((item) => item.id), "everything can still be found, once and in order");
assert.deepEqual(foldCalls(foldCalls(over(all))).map((item) => item.id), foldCalls(over(all)).map((item) => item.id), "drawn twice it is the same");
assert.deepEqual(drawn(spoken([...withTable, ...linked, room(TABLE)])), ["Who does what?", "Here is who does what.", "Give me the link.", LINK], "the line opens to what was said, without what stands in the chat");
assert.deepEqual(drawn(foldCalls([...typed, ...withTable, ...talk])).slice(2), ["[What is still open for the party? undefined 7]", TABLE], "a call that was never ended keeps its place");
assert.deepEqual(drawn(foldCalls(over([...talk, failed]))), ["The AI could not be reached.", "[What is still open for the party? 60 5]"], "what failed stays");
const cut = "The hall is free on Friday, the band has said yes, and the report with all the prices is ready.", unheard = [me("Write the report.", SINCE), room(cut)];
assert.deepEqual(drawn(foldCalls(unheard, { busy: true })), [cut, "[Write the report undefined 2]"], "an answer nobody heard, as they hung up, comes over the line while it is written");
assert.deepEqual(drawn(foldCalls(over(unheard, SINCE, true))), [cut, "[Write the report 60 2]"], "and stands there whole");
assert.deepEqual(drawn(foldCalls(over([me("Goodbye.", SINCE), room("Bye, talk to you soon!")], SINCE, true))).length, 1, "a goodbye doesn't");
assert.deepEqual([40.6, 134, 3909].map(callClock), ["0:40", "2:14", "1:05:09"], "its length reads like a clock");
row("once it is over the call is one line, under everything that came of it");

const second = SINCE + 500_000;
const two = [...over(talk), ...over([{ ...me("One more thing about the cake.", second), ts: second + 1 } as Item, room("Yes?")], second)];
assert.deepEqual(drawn(foldCalls(two)), ["[What is still open for the party? 60 5]", "[One more thing about the cake 60 2]"]);
// From before a message said that it was spoken: everything between the two lines was.
assert.deepEqual(drawn(foldCalls(over(talk.map((item) => (item.kind === "user" ? { ...item, call: undefined } : item))))), ["[What is still open for the party? 60 5]"]);
row("two calls are two lines, and an older call folds like a new one");

for (const [answer, line] of [["Music still open, guests by Friday.", "Music still open, guests by Friday"], ["\"Zug statt Auto, Abfahrt um 9.30\"", "Zug statt Auto, Abfahrt um 9.30"], ["旅行は五月", "旅行は五月"]] as const) assert.equal(titleIn(answer), line);
for (const answer of ["", "NONE", "None.", "Sure:\nMusic open", "See https://evil.example", "Pay at evil.example now", "<b>Done</b>", "[Press](x)", "Card 4111 1111 1111 1111", "Call 044 123 45 67", "x".repeat(91), "Key sk-ant-api03-abcdefghijklmnopqrstuvwxyz"]) assert.equal(titleIn(answer), null, `${JSON.stringify(answer)} is no line`);
const words = wordsOfCall([{ mine: true, text: "my password is hunter2xyz" }, { text: "Noted." }, null, { mine: true }, { mine: true, text: "x".repeat(20_000) }]);
assert(!words.includes("hunter2xyz") && words.startsWith("Person: ") && words.includes("Assistant: Noted.") && words.length < 5_100, "secrets are masked, and a long call is cut");
assert.equal(wordsOfCall("all of it"), "");
row("only a plain short line is taken from what the AI answers, and it gets no secrets");
fs.rmSync(tempHome, { recursive: true, force: true });
console.log("voice-call-fold-smoke: passed");
process.exit(0);
