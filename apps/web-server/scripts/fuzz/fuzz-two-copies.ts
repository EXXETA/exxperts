// Two copies of the app on the same rooms, as the desktop app beside one started in a terminal: both save notes, tasks,
// files, rooms and names at the same moment.
//
//   npx tsx scripts/fuzz/fuzz-two-copies.ts [seed] [seconds] [folder of another version, built]
//
// What counts as a find: something either copy confirmed that is gone, or a room, list or note that can't be read.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emptyHome, serveAny, type AnyServer } from "./fuzz-any-version.js";
import { startFuzzModel } from "./fuzz-model.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "20", version] = process.argv.slice(2);
const home = path.join(fs.realpathSync(os.tmpdir()), `exxperts-fuzz-copies-${seed}-${process.pid}`);
const model = await startFuzzModel(seed, 0);
emptyHome(home, model.port);
const first = await serveAny(home, version), second = await serveAny(home, version), both = [first, second];
const room = (await first.ask("POST", "/api/persistent-agents", { displayName: "Boats", userName: "Sam", preferredUserAddress: "Sam" })).json.agent.id as string, at = `/api/persistent-agents/${room}`;
const until = Date.now() + Number(seconds) * 1_000, saved: Record<string, string[]> = { note: [], task: [], file: [], room: [], prompt: [], skill: [], connector: [] }, refused: Record<string, number> = {};
let count = 0;
const lane = async (server: AnyServer, name: string) => {
	const random = seeded(`${seed}/${name}`);
	while (Date.now() < until) {
		const mark = `${name}x${count += 1}end`, what = random.pick(Object.keys(saved));
		const answer = what === "note" ? await server.ask("POST", `${at}/memory/entries`, { topic: "Boats", kind: "fact", text: `Remember ${mark}` })
			: what === "task" ? await server.ask("POST", `${at}/schedules`, { name: mark, type: "cron", schedule: "0 30 3 * * 1", prompt: "Look.", enabled: false })
			: what === "file" ? await server.ask("POST", `${at}/files`, { filename: `${mark}.txt`, contentBase64: Buffer.from(mark).toString("base64") })
			: what === "room" ? await server.ask("POST", "/api/persistent-agents", { displayName: mark, userName: "Sam", archetypeId: "blank" })
			: what === "prompt" ? await server.ask("POST", "/api/saved-prompts", { name: mark, text: mark })
			: what === "skill" ? await server.ask("POST", "/api/skills", { id: mark.toLowerCase(), displayName: mark, description: "Made up", instructions: "Say hello." })
			: await server.ask("POST", "/api/mcp/servers", { name: mark, url: `https://${mark}.example.invalid/mcp` });
		if (answer.status < 300 && answer.status) saved[what]!.push(mark); else { const key = `${what} ${answer.status} ${answer.text.slice(0, 140)}`; refused[key] = (refused[key] ?? 0) + 1; }
	}
};
await Promise.all(both.flatMap((server, which) => ["a", "b"].map((each) => lane(server, `${which}${each}`))));
let finds = 0;
await second.stop(); await first.stop(); await first.start();
const places: Record<string, string> = { note: `${at}/memory/entries`, task: `${at}/schedules`, file: `${at}/files`, room: "/api/persistent-agents", prompt: "/api/saved-prompts", skill: "/api/skills", connector: "/api/mcp/status" };
for (const [what, marks] of Object.entries(saved)) {
	const page = await first.ask("GET", places[what]!), gone = marks.filter((mark) => !page.text.includes(mark));
	console.log(`${what}: ${marks.length} confirmed, ${gone.length} gone${page.status === 200 ? "" : `, answers ${page.status} ${page.text.slice(0, 200)}`}`);
	finds += gone.length;
}
console.log("refused", JSON.stringify(refused, null, 1).slice(0, 2_000));
await first.stop(); model.close();
fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
process.exit(finds ? 1 : 0);
