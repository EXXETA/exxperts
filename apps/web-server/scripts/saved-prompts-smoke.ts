// Saved prompts on the server: saved with or without a name, changed, deleted, and still there after a restart; what is no
// prompt is refused; a list that can't be read is never written over; a copy brings them to another computer that has none.
// Run: npm run smokes -- saved-prompts-smoke

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classifyRemoteRoute } from "../src/remote-route-policy.js";
import { Computer, holds, same } from "./copy-smoke-parts.js";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-saved-prompts-"));
const old = new Computer(path.join(temp, "old")), next = new Computer(path.join(temp, "new"));
const at = "/api/saved-prompts";
let failure: unknown;
try {
	await old.start();
	same((await old.must("GET", at)).prompts, [], "none to begin with");
	for (const text of ["", "   ", 5, undefined]) same((await old.call("POST", at, { text })).status, 400, `no prompt: ${JSON.stringify(text)}`);
	same((await old.call("POST", at, { text: "x".repeat(20_001) })).status, 400, "nor one that is too long");
	await old.must("POST", at, { name: " Weekly\nreport ", text: "Write the weekly report.\n\n- Sales\n- Support" });
	const { prompts } = await old.must("POST", at, { text: "Translate this into plain English, keep the names, and say what you left out." });
	same(prompts.map((prompt: { name: string }) => prompt.name), ["Weekly report", "Translate this into plain English"], "a name on one line, and one made of the first words");
	same(prompts[0].text, "Write the weekly report.\n\n- Sales\n- Support", "its lines stay");
	const changed = (await old.must("POST", at, { id: prompts[0].id, name: "Report", text: "Write the report." })).prompts;
	same(changed.map((prompt: { id: string; name: string }) => [prompt.id, prompt.name]), [[prompts[0].id, "Report"], [prompts[1].id, prompts[1].name]], "changed in its place");
	await old.must("POST", at, { id: prompts[1].id, text: "Translate it." });
	same((await old.must("POST", at, { id: prompts[1].id, name: "To English" })).prompts[1], { id: prompts[1].id, name: "To English", text: "Translate it." }, "what isn't sent stays, as another window left it");
	same((await old.call("POST", at, { id: prompts[1].id, text: " " })).status, 400, "but no words at all are still refused");
	same((await old.call("POST", at, { id: "gone", text: "Hello" })).status, 404, "one deleted meanwhile isn't made again");
	same((await old.must("DELETE", `${at}/${prompts[1].id}`)).prompts.length, 1, "deleted");
	await old.stop();
	await old.start();
	same((await old.must("GET", at)).prompts, [{ id: prompts[0].id, name: "Report", text: "Write the report." }], "there after a restart");
	console.log("ok saved, changed, deleted and kept");

	await old.must("POST", "/api/persistent-agents", { displayName: "Garden", userName: "Rossi, Anna" });
	const copy = path.join(temp, "copy.zip");
	await old.save(copy);
	await next.start();
	const sent = await next.send(copy);
	holds(sent.body.shared.includes("all-rooms/saved-prompts.json"), "the copy says it holds them");
	await next.bring(sent.body.id, sent.body.rooms.map((room: { id: string }) => room.id), true);
	same((await next.must("GET", at)).prompts.map((prompt: { name: string }) => prompt.name), ["Report"], "they come along");
	console.log("ok a copy brings them");

	const file = path.join(old.app, "saved-prompts.json");
	fs.writeFileSync(file, "{ half");
	for (const answer of [await old.call("GET", at), await old.call("POST", at, { text: "Hello" })]) holds(answer.status === 500 && !JSON.stringify(answer.body).includes(temp), "one that can't be read says so, without its place");
	same(fs.readFileSync(file, "utf8"), "{ half", "and stays as it is");
	same([["GET", at], ["POST", at], ["DELETE", `${at}/:id`]].map(([method, route]) => classifyRemoteRoute(method!, route!)), ["read", "write", "write"], "a phone that may only look changes none");
	console.log("ok a damaged list is left alone");
} catch (error) {
	failure = error;
	console.error(old.output.join("").slice(-3000));
}
await old.stop();
await next.stop();
fs.rmSync(temp, { recursive: true, force: true });
if (failure) throw failure;
console.log("saved-prompts-smoke passed");
process.exit(0);
