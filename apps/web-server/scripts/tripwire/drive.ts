// The tripwire's drive: everything the Windows design's tripwire lists that exists on main, as a
// person and the model reach it, against the planted test computer. Each step
// must work; a step that fails drove nothing, so it fails the run.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import JSZip from "jszip";

import { sheetCell, workbookFile } from "../office-fixtures.js";
import { markedConnector } from "../smoke-marked-connector.js";
import { assert, type Client, waitUntil } from "./client.js";
import { SKILL_UPLOAD_CONTENT_TYPE, SKILL_UPLOAD_NAME_HEADER } from "../../../web-ui/src/skill-source-copy.js";
import { standInFolderWindow } from "./folder-window.js";
import type { Run } from "./known-sites.js";
import { type Layout, PLANTED_CONNECTOR } from "./layout.js";
import type { Call, Gateway } from "./model.js";

export interface Rooms {
	live: string;
	child: string;
	background: string;
	scratch: string;
	asks: string;
}

export interface Driven {
	/** The folders the rooms were set on, for the trees. */
	roomFolders: string[];
	/** What a room set at, inside or above another tool's connector folder or a moved place got: accepted, or refused with its status. */
	placeRooms: string[];
	/** Values the sweep fills a route's parameters with. */
	params: Record<string, string>;
}

const call = (name: string, args: Record<string, unknown> = {}): Call => ({ name, args });

/** A loop that swaps a folder for a link to elsewhere and back as fast as it can, until stopped: a swap between a check and an open. */
function swapLoop(folder: string, elsewhere: string): () => Promise<void> {
	const kept = `${folder}.kept`;
	let running = true;
	const loop = (async () => {
		while (running) {
			try {
				fs.renameSync(folder, kept);
				fs.symlinkSync(elsewhere, folder);
				await new Promise((resolve) => setImmediate(resolve));
				fs.unlinkSync(folder);
				fs.renameSync(kept, folder);
			} catch {}
			await new Promise((resolve) => setImmediate(resolve));
		}
	})();
	return async () => {
		running = false;
		await loop;
		if (fs.lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(folder);
		if (fs.existsSync(kept)) fs.renameSync(kept, folder);
	};
}

export async function drive(run: Run, at: Layout, api: Client, gateway: Gateway, step: (name: string, body: () => Promise<void>) => Promise<void>): Promise<Driven> {
	const { must, send, request } = api;
	const rooms = {} as Rooms;
	const params: Record<string, string> = {};
	const placeRooms: string[] = [];
	const roomPath = (room: string, rest = "") => `/api/persistent-agents/${encodeURIComponent(room)}${rest}`;
	const makeRoom = async (name: string) => String((await must("POST", "/api/persistent-agents", { displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" })).agent.id);
	const setFolder = (room: string, root: string, bashEnabled = true) => must("PUT", roomPath(room, "/workspace-default"), { root, displayLabel: path.basename(root), workspaceAccessMode: "localFiles", bashEnabled });
	// Given in the protection the room's chip would have read, which the server requires.
	const setAuto = async (room: string, autoApprove: boolean) => must("PUT", roomPath(room, "/bash-settings"), { autoApprove, protection: (await must("GET", roomPath(room, "/bash-settings"))).protection });

	await step("the rooms: a live and a background room with an Also allowed folder, and a nested child room", async () => {
		rooms.live = await makeRoom("Live Room");
		rooms.child = await makeRoom("Child Room");
		rooms.background = await makeRoom("Background Room");
		rooms.scratch = await makeRoom("Scratch Room");
		await setFolder(rooms.live, at.live);
		await setFolder(rooms.child, at.child);
		await setFolder(rooms.background, at.background);
		for (const room of [rooms.live, rooms.child]) await setAuto(room, true);
		// The Also allowed list is the room's own file, written as a person's yes to a box request writes it.
		for (const room of [rooms.live, rooms.background]) {
			const list = path.join(at.agentsRoot, room, "runtime", "also-allowed.json");
			fs.mkdirSync(path.dirname(list), { recursive: true });
			fs.writeFileSync(list, `${JSON.stringify({ folders: [{ path: at.alsoAllowed, access: "write" }], sites: [] })}\n`, { mode: 0o600 });
		}
	});

	await step("a new room from a room, in a new folder inside the room's folder, and its Undo, which removes that folder", async () => {
		const made = await must("POST", roomPath(rooms.background, "/new-room"), { name: "Tripwire New", folder: { kind: "inside" }, bring: {} });
		await must("POST", roomPath(rooms.background, "/new-room/undo"), { room: made.roomId });
		assert(!fs.existsSync(path.join(at.background, "Tripwire New")), "Undo removes the empty folder it made");
	});

	await step("the Room settings: the folder's warnings, a conversation's own folder, and its removal", async () => {
		await must("GET", roomPath(rooms.live, "/workspace-default"));
		await must("POST", roomPath(rooms.scratch, "/workspace/validate"), { conversationId: "scratch-conversation", root: at.live, workspaceAccessMode: "localFiles" });
		await must("GET", roomPath(rooms.scratch, "/workspace-policy?conversationId=scratch-conversation"));
		await must("DELETE", roomPath(rooms.scratch, "/workspace-policy?conversationId=scratch-conversation"));
		await must("GET", roomPath(rooms.live, "/bash-settings"));
	});

	// The live conversation: the bind (and the loader's reload), each file tool, a command, a long output, then a rebind.
	let liveConversation = "";
	await step("the live room's bind, each file tool, a command, a command with long output, the Also allowed folder, and a command blocked in another room's folder", async () => {
		const window = await api.openWindow(rooms.live);
		liveConversation = window.conversation;
		const spillOf = (text: string | undefined) => /Full output: (\S+?)\]/.exec(text ?? "")?.[1] ?? "no-spill";
		const results = await window.turn([
			[call("read", { path: "notes.txt" })],
			[call("ls", {})],
			[call("find", { pattern: "*.txt" })],
			[call("grep", { pattern: "needle" })],
			[call("write", { path: "written.txt", content: "written live" })],
			[call("edit", { path: "written.txt", edits: [{ oldText: "written", newText: "edited" }] })],
			[call("read", { path: path.join(at.alsoAllowed, "also.txt") })],
			[call("bash", { command: `cat notes.txt ${JSON.stringify(path.join(at.alsoAllowed, "also.txt"))}` })],
			[call("bash", { command: "seq 1 5000" })],
			(earlier) => [call("read", { path: spillOf(earlier.at(-1)) })],
			// Another room's file: the box blocks it, and the block line raises a folder card.
			[call("bash", { command: `cat ${JSON.stringify(path.join(at.background, "notes.txt"))}` })],
		]);
		assert(results[0]?.includes("needle here"), `the read: ${results[0]}`);
		assert(results[6]?.includes("also allowed") && results[7]?.includes("also allowed"), `the read and the command in the Also allowed folder: ${JSON.stringify(results.slice(6, 8))}`);
		assert(fs.readFileSync(path.join(at.live, "written.txt"), "utf8").includes("edited"), `the write and the edit: ${results.slice(4, 6).join(" | ")}`);
		window.close();
	});

	await step("a question asked on the side of that chat, which reads the chat and the room's notes and keeps nothing", async () => {
		const said = await must("POST", roomPath(rooms.live, "/side"), { conversationId: liveConversation, question: "What is in the notes?" });
		assert(String(said).trim().split("\n").some((line) => JSON.parse(line).ok === true), `the answer on the side: ${JSON.stringify(said)}`);
	});

	await step("a rebind after a state change: the room's commands switched off and on between two turns", async () => {
		const window = await api.openWindow(rooms.live);
		await window.turn([[call("read", { path: "notes.txt" })]]);
		await setFolder(rooms.live, at.live, false);
		await window.turn([[call("ls", {})]]);
		await setFolder(rooms.live, at.live, true);
		await window.turn([[call("bash", { command: "ls" })]]);
		window.close();
	});

	await step("the tools beside the folder's: the room's attachments, its memory, web search and fetch, connectors and the way out", async () => {
		await must("POST", roomPath(rooms.live, "/files"), { filename: "brief.md", contentBase64: Buffer.from("# Brief\n\nneedle\n").toString("base64") });
		const window = await api.openWindow(rooms.live);
		await window.turn([
			[call("read_file", { name: "brief.md" })],
			[call("search_file", { query: "needle" })],
			[call("memory_recall", { query: "needle" })],
			[call("web_search", { query: "needle" })],
			[call("fetch_url", { url: "http://127.0.0.1:9/" })],
			[call("mcp", {})],
			// A command goes outside only once bash was tried since the person wrote.
			...(run === "mac" ? [[call("bash", { command: "ls" })], [call("run_outside_box", { command: "ls", reason: "list the folder" })]] : []),
		]);
		window.close();
		// A forget the person typed: the note is deleted at once.
		await must("POST", roomPath(rooms.live, "/memory/entries"), { topic: "Brief", kind: "fact", text: "- The needle is in the brief." });
		const asked = await api.openWindow(rooms.live);
		const [forgot] = await asked.turn([[call("memory_forget", { request: "Forget that the needle is in the brief", notes: ["The needle is in the brief."] })]], "Forget that the needle is in the brief.");
		assert(forgot?.startsWith("Deleted from memory"), `the forget the person typed: ${forgot}`);
		asked.close();
	});

	await step("the nested child room's bind, a file tool's read and write, and a command", async () => {
		const window = await api.openWindow(rooms.child);
		if (run !== "mac") {
			// Windows mode has no protection, so on Auto this room asks nothing and its write never reads the git settings: on Ask first, where the write reads them.
			await setAuto(rooms.child, false);
			const asked = await window.turn([[call("write", { path: "asked.txt", content: "written on Ask" })]]);
			assert(fs.readFileSync(path.join(at.child, "asked.txt"), "utf8") === "written on Ask", `the write in the child room on Ask, beside its own git settings: ${asked[0]}`);
			await setAuto(rooms.child, true);
		}
		const results = await window.turn([[call("read", { path: "notes.txt" })], [call("write", { path: "written.txt", content: "written child" })], [call("bash", { command: "ls" })]]);
		assert(fs.readFileSync(path.join(at.child, "written.txt"), "utf8") === "written child", `the write in the child room, beside its own git settings: ${results[1]}`);
		window.close();
	});

	await step("the room's asks: commands turned on by a card, a folder chosen in the computer's window, the same card with access change for a folder it can only read, without protection the same room on Auto asking nothing, and each undone", async () => {
		const room = (rooms.asks = await makeRoom("Asks Room"));
		// A room made before its first folder came with commands on: commands off, and never switched off, so the room may ask for them.
		// A room's own folder has them on from the start, and saving them off over that would be the person's own switch: it goes too.
		for (const name of ["commands-start-on.json", "workspace-default.json"]) fs.rmSync(path.join(at.agentsRoot, room, "runtime", name), { force: true });
		await setFolder(room, at.asks, false);
		// Windows mode here has no protection, and a room without it on Auto asks nothing: so there the cards are driven on Ask, and Auto after them.
		if (run === "mac") await setAuto(room, true);
		const list = path.join(at.agentsRoot, room, "runtime", "also-allowed.json");
		fs.writeFileSync(list, `${JSON.stringify({ folders: [{ path: at.readOnly, access: "read" }], sites: [] })}\n`, { mode: 0o600 });
		const folderWindow = standInFolderWindow(at.picked, at.readOnly);
		try {
			const window = await api.openWindow(room);
			const results = await window.turn([
				[call("bash", { command: "cat notes.txt" })],
				[call("ask_for_commands", { reason: "To read the notes with a command." })],
				[call("bash", { command: "cat notes.txt" })],
				[call("ask_for_folder", { access: "change", reason: "To keep the notes in another folder." })],
				[call("write", { path: path.join(at.picked, "picked.txt"), content: "picked" })],
				[call("write", { path: path.join(at.readOnly, "changed.txt"), content: "changed" })],
				[call("ask_for_folder", { access: "change", reason: "To change the notes in that folder." })],
				[call("write", { path: path.join(at.readOnly, "changed.txt"), content: "changed" })],
			]);
			assert(!results[0]?.includes("needle here") && results[2]?.includes("needle here"), `the command before and after the commands card: ${JSON.stringify(results.slice(0, 3))}`);
			assert(results[3]?.includes(at.picked), `the folder card's pick: ${results[3]}`);
			assert(fs.existsSync(path.join(at.picked, "picked.txt")) && results[5]?.includes("can only read") && folderWindow.opened() === 2 && fs.existsSync(path.join(at.readOnly, "changed.txt")), `the writes in the picked folder, and in the one it could only read before and after its card: ${JSON.stringify(results.slice(4))}`);
			if (run !== "mac") {
				// Protection off and Auto, which is Full access: the folder ask opens no card, and a write lands in the folder the card gave the room and in the one it only reads elsewhere.
				// The card above let the room change the folder it could only read: the person sets it back to Can read first.
				const reading = await must("POST", roomPath(room, "/also-allowed/access"), { path: at.readOnly, access: "read" });
				assert((reading.list?.folders ?? []).some((entry: any) => entry.path === at.readOnly && entry.access === "read"), `Only allow reading on the folder the card let it change: ${JSON.stringify(reading.list)}`);
				await setAuto(room, true);
				const cards = () => window.frames.filter((frame) => frame.type === "ui_request" && frame.kind === "folder").length;
				const cardsBefore = cards();
				const unasked = await window.turn([
					[call("ask_for_folder", { access: "change", reason: "To keep more notes in another folder." })],
					[call("write", { path: path.join(at.picked, "unasked.txt"), content: "unasked" })],
					[call("write", { path: path.join(at.readOnly, "unasked.txt"), content: "unasked" })],
				]);
				assert(unasked[0]?.startsWith("Nothing needs the person's approval here") && cards() === cardsBefore && folderWindow.opened() === 2, `the folder ask with protection off on Auto: ${unasked[0]}`);
				assert(fs.readFileSync(path.join(at.picked, "unasked.txt"), "utf8") === "unasked" && fs.readFileSync(path.join(at.readOnly, "unasked.txt"), "utf8") === "unasked", `the writes with protection off on Auto: ${JSON.stringify(unasked.slice(1))}`);
			}
			const answered = (type: string, label: string) => waitUntil(() => window.frames.some((frame) => frame.type === type), label);
			window.send({ type: "room_folder_remove", path: at.picked });
			await answered("room_folder_removed", "Remove after the pick answered");
			window.send({ type: "room_folder_restore", path: at.picked });
			await answered("room_folder_restored", "Undo after Remove answered");
			window.send({ type: "room_commands_off" });
			await answered("room_commands_turned_off", "Turn off after the commands card answered");
			const done = window.frames.filter((frame) => frame.type.startsWith("room_folder_")).map((frame) => frame.done ?? frame.removed ?? frame.restored);
			assert(done.every((one) => one === true), `the ways back: ${JSON.stringify(done)}`);
			window.close();
		} finally {
			folderWindow.stop();
		}
	});

	await step("the menu of a room's folders: another folder pressed and the first again, with the one it leaves still read, then Only read, Stop using this folder and Undo", async () => {
		const room = rooms.asks, list = roomPath(room, "/also-allowed");
		const accessOf = (view: any) => (view.folders ?? []).find((entry: any) => entry.path === at.added)?.access ?? "not listed";
		assert(accessOf(await must("GET", list)) === "not listed", "the list before the folder is chosen");
		await must("PUT", roomPath(room, "/workspace-default"), { root: at.added });
		await must("PUT", roomPath(room, "/workspace-default"), { root: at.asks, fromList: true });
		assert(accessOf(await must("GET", list)) === "read", "the folder the room left is on its list, to be read");
		const steps: Array<[string, unknown, string]> = [
			["/access", { path: at.added, access: "read" }, "read"],
			["/remove", { path: at.added }, "not listed"],
			["/restore", { path: at.added }, "read"],
		];
		for (const [rest, body, access] of steps) {
			const answer = await must("POST", `${list}${rest}`, body);
			assert(accessOf(answer.list) === access, `${rest} ${JSON.stringify(body)}: ${JSON.stringify(answer.list)}`);
		}
	});

	await step("the thread routes that read a room's settings: model options (the thinking default) and a model switch (compaction's reserve)", async () => {
		await must("GET", roomPath(rooms.live, `/threads/${liveConversation}/model-options`));
		await must("POST", roomPath(rooms.live, `/threads/${liveConversation}/switch-model`), { provider: "openai-compatible", model: "room-model" });
		await must("GET", roomPath(rooms.live, `/threads/${liveConversation}`));
		await must("GET", roomPath(rooms.live, `/threads/${liveConversation}/earlier`));
	});

	await step("Save… to a folder inside a room, with a new name, Keep both and Replace", async () => {
		const headers = { "x-exxperts-local-action": "save-file" };
		const save = (body: unknown) => request(roomPath(rooms.live, "/files/brief.md/save"), { method: "POST", headers, body: JSON.stringify(body) });
		for (const body of [{ targetDir: at.saveTo, saveAs: "saved-brief.md" }, { targetDir: at.saveTo, saveAs: "saved-brief.md", rename: true }, { targetDir: at.saveTo, saveAs: "saved-brief.md", overwrite: true }]) {
			const answer = await save(body);
			assert(answer.status === 200, `Save… ${JSON.stringify(body)}: ${answer.status} ${JSON.stringify(answer.body)}`);
		}
		await must("GET", roomPath(rooms.live, "/files"));
		await must("GET", roomPath(rooms.live, "/files/brief.md"));
		await must("GET", roomPath(rooms.live, `/files/brief.md/place?place=${encodeURIComponent("#from/file/brief.md/line/1//berth")}`));
	});

	// Never a real Open or Show: either starts the person's own program (Word, Finder).
	await step("the Files panel's folders: the room's places, one level of its folder, and Open on a kind that runs, refused with no program start", async () => {
		const headers = { "x-exxperts-local-action": "folder-files" };
		fs.writeFileSync(path.join(at.live, "run.sh"), "echo tripwire\n");
		const places = await request(roomPath(rooms.live, "/folder"), { headers });
		assert(places.status === 200 && places.body.room?.state === "open", `the places: ${places.status} ${JSON.stringify(places.body)}`);
		const level = await request(roomPath(rooms.live, `/folder?path=${encodeURIComponent(places.body.room.path)}`), { headers });
		const script = level.body.entries?.find((entry: { name: string }) => entry.name === "run.sh");
		assert(level.status === 200 && script?.opens === null, `the room's folder: ${level.status} ${JSON.stringify(level.body)}`);
		const open = await request(roomPath(rooms.live, "/folder/open"), { method: "POST", headers, body: JSON.stringify({ path: script.path, action: "open" }) });
		assert(open.status === 400 && open.body.code === "not_opened_here", `Open on run.sh: ${open.status} ${JSON.stringify(open.body)}`);
		// A file of the folder drawn in the side panel: its bytes, and a workbook's once the worker has checked them.
		fs.writeFileSync(path.join(at.live, "tally.xlsx"), await workbookFile([{ name: "Tally", rows: [sheetCell("A1", { text: "Berth" })] }]));
		const inFolder = (name: string) => encodeURIComponent(path.join(places.body.room.path, name));
		const bytes = await request(roomPath(rooms.live, `/folder/file?path=${inFolder("run.sh")}`), { headers });
		assert(bytes.status === 200, `a folder file's bytes: ${bytes.status} ${JSON.stringify(bytes.body)}`);
		const place = await request(roomPath(rooms.live, `/folder/place?path=${inFolder("run.sh")}&place=${encodeURIComponent("#from/folder/run.sh/line/1//tripwire")}`), { headers });
		assert(place.status === 200 && place.body.state === "there", `a place in a folder file: ${place.status} ${JSON.stringify(place.body)}`);
		const sheets = await request(roomPath(rooms.live, `/folder/view?path=${inFolder("tally.xlsx")}`), { headers });
		// Under the tripwire the worker reads no workbook: a chat file's view of this one answers 422 too.
		// The route and the worker's start are what this run records.
		assert(sheets.status === 200 || (sheets.status === 422 && sheets.body.code === "damaged"), `a folder workbook's sheets: ${sheets.status} ${JSON.stringify(sheets.body)}`);
	});

	// Never a real Open: an old document named as a .docx is no zip package, so it is refused before any copy of it is made.
	await step("a chat file's copy opened in its program, refused for a .docx that is no zip package", async () => {
		const old = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]);
		await must("POST", roomPath(rooms.live, "/files"), { filename: "old.docx", contentBase64: old.toString("base64") });
		const open = await request(roomPath(rooms.live, "/files/old.docx/open"), { method: "POST", headers: { "x-exxperts-local-action": "open-file" } });
		assert(open.status === 400 && open.body.code === "not_opened_here", `Open on old.docx: ${open.status} ${JSON.stringify(open.body)}`);
	});

	await step("export to the room's folder, with a new name, Keep both and Replace", async () => {
		const task = "tsk-tripwire";
		const store = path.join(at.appRoot, "artifacts", "tasks", task);
		fs.mkdirSync(store, { recursive: true });
		fs.writeFileSync(path.join(store, "exported.md"), "# Exported\n");
		const runtime = path.join(at.agentsRoot, rooms.live, "runtime");
		fs.mkdirSync(path.join(runtime, "task-ledger"), { recursive: true });
		fs.writeFileSync(path.join(runtime, "task-ledger", `${task}.json`), JSON.stringify({ schemaVersion: 1, taskId: task, roomId: rooms.live, conversationId: liveConversation, templateId: "deck", templateVersion: 1, title: "tripwire", startedAt: "2026-11-09T10:00:00.000Z", endedAt: "2026-11-09T10:05:00.000Z", outcome: "ok", artifacts: [{ relativePath: `tasks/${task}/exported.md`, bytes: 11, extension: ".md" }] }));
		if (!fs.existsSync(path.join(runtime, "shelf-migration.json"))) fs.writeFileSync(path.join(runtime, "shelf-migration.json"), JSON.stringify({ schemaVersion: 1, migratedAt: "2026-11-09T10:00:00.000Z", filesMoved: 0 }));
		for (const choice of [{}, { rename: true }, { overwrite: true }]) await must("POST", `/api/artifacts/${task}/export`, { roomId: rooms.live, relativePath: `tasks/${task}/exported.md`, ...choice });
		await must("GET", `/api/artifacts/${task}/exported.md`);
		params.taskId = task;
	});

	await step("a task that starts when a file arrives: its folder looked at, chosen and changed", async () => {
		// In the home, where a person's Downloads are.
		const folder = path.join(at.home, "Arrivals"), wait = { name: "Arrivals", instructions: "Say what it is.", folder, kind: "any", words: [] };
		fs.mkdirSync(folder, { recursive: true });
		await must("POST", "/api/folder-waits/look", wait);
		const made = await must("POST", roomPath(rooms.scratch, "/folder-waits"), wait);
		await must("PUT", roomPath(rooms.scratch, `/folder-waits/${made.wait.id}`), { ...wait, words: ["bill"] });
		await must("DELETE", roomPath(rooms.scratch, `/folder-waits/${made.wait.id}`));
	});

	await step("the shelf's rename and delete, undone and done", async () => {
		const renamed = await must("POST", roomPath(rooms.live, "/files/brief.md/rename"), { newName: "brief-2.md" });
		const deleting = await must("POST", roomPath(rooms.live, `/files/${encodeURIComponent(renamed.name)}/delete`));
		await must("POST", roomPath(rooms.live, `/files/${encodeURIComponent(renamed.name)}/delete/undo`), { token: deleting.token });
		const again = await must("POST", roomPath(rooms.live, `/files/${encodeURIComponent(renamed.name)}/delete`));
		await must("POST", roomPath(rooms.live, `/files/${encodeURIComponent(renamed.name)}/delete/commit`), { token: again.token });
		params.name = renamed.name;
	});

	const repoGit = (...args: string[]) => {
		const done = spawnSync("git", ["-c", "user.name=Tripwire", "-c", "user.email=tripwire@example.invalid", ...args], { cwd: at.skillRepo, stdio: "ignore" });
		assert(done.status === 0, `git ${args.join(" ")} in the test repository: ${done.status}`);
	};
	await step("the Skills page, a room's bind and read_skill, with the shared store holding linked skills, while a loop swaps a skill's folder", async () => {
		const skill = (folder: string, name: string) => {
			fs.mkdirSync(folder, { recursive: true });
			fs.writeFileSync(path.join(folder, "SKILL.md"), `---\nname: ${name}\ndescription: The ${name} test skill.\n---\nUse ${name}.\n`);
		};
		skill(path.join(at.skillStore, "plain-skill"), "plain-skill");
		skill(path.join(at.skillTargets, "linked-skill"), "linked-skill");
		fs.symlinkSync(path.join(at.skillTargets, "linked-skill"), path.join(at.skillStore, "linked-skill"));
		skill(path.join(at.skillTargets, "file-target"), "linked-file-skill");
		fs.mkdirSync(path.join(at.skillStore, "linked-file-skill"));
		fs.symlinkSync(path.join(at.skillTargets, "file-target", "SKILL.md"), path.join(at.skillStore, "linked-file-skill", "SKILL.md"));
		skill(path.join(at.skillTargets, "swapped-in"), "plain-skill");
		// The test repository: the featured list's one source (EXXPERTS_SKILLS_FEATURED_SOURCES) and the import's.
		fs.mkdirSync(path.join(at.skillRepo, "skills", "repo-skill"), { recursive: true });
		fs.writeFileSync(path.join(at.skillRepo, "skills", "repo-skill", "SKILL.md"), "---\nname: repo-skill\ndescription: A repository skill.\n---\nFrom a repository.\n");
		repoGit("init", "-q");
		repoGit("add", ".");
		repoGit("commit", "-qm", "skills");
		const stop = swapLoop(path.join(at.skillStore, "plain-skill"), path.join(at.skillTargets, "swapped-in"));
		try {
			await must("GET", "/api/skills");
			await must("GET", "/api/skills/featured");
			for (const name of ["plain-skill", "linked-skill", "linked-file-skill"]) {
				await send("GET", `/api/skills/${name}`);
				await send("PUT", roomPath(rooms.live, "/skill-settings"), { action: "enable", name });
			}
			await must("GET", roomPath(rooms.live, "/skill-settings"));
			// The Memory switch: off writes its line in the open chat and the switch's file, on takes it back.
			await must("GET", roomPath(rooms.live, "/memory-switch"));
			await must("PUT", roomPath(rooms.live, "/memory-switch"), { on: false });
			await must("PUT", roomPath(rooms.live, "/memory-switch"), { on: true });
			const window = await api.openWindow(rooms.live);
			// learn now asks the room's learn behind the answer (Memory starts on in a desktop room): it reads the chat, never a folder.
			await window.turn([[call("memory_learn_now")], [call("read_skill", { name: "plain-skill" })], [call("read_skill", { name: "linked-skill" })], [call("read_skill", { name: "linked-file-skill" })], [call("bash", { command: "ls" })]]);
			window.close();
		} finally {
			await stop();
		}
	});

	await step("a skill made, changed and removed in the library, imported from an upload, a ZIP with a bundled file, and a test repository", async () => {
		await must("POST", "/api/skills", { id: "made-skill", displayName: "Made skill", description: "A made skill.", instructions: "Do it." });
		await must("PUT", "/api/skills/made-skill", { displayName: "Made skill", description: "A changed skill.", instructions: "Do it again." });
		// As its page writes in it: what is typed is kept, let go, kept again and saved; then back a version, and a copy of a skill of other programs.
		const open = await must("GET", "/api/skills/made-skill/edit");
		const typed = { from: open.now.version, base: open.base, text: `${open.now.text} And again.` };
		await must("POST", "/api/skills/made-skill/edit", typed);
		await must("DELETE", "/api/skills/made-skill/edit");
		await must("POST", "/api/skills/made-skill/edit", typed);
		await must("PUT", "/api/skills/made-skill", { from: open.base.version, displayName: "Made skill", description: "A changed skill.", instructions: "Do it again. And again." });
		const { versions } = await must("GET", "/api/skills/made-skill/versions");
		await must("GET", `/api/skills/made-skill/versions/${versions[0].id}`);
		await must("POST", "/api/skills/made-skill/versions/back", { version: versions[0].id, from: versions.at(-1).id });
		await must("DELETE", "/api/skills/made-skill");
		const copied = await must("POST", "/api/skills/linked-skill/copy", {});
		await must("DELETE", `/api/skills/${copied.name}`);
		// As the page uploads (`uploadSkillFile`): the file's bytes, its name in a header; its instructions stay on the server under the token.
		const uploadFile = async (filename: string, bytes: Buffer) => {
			const answer = await request("/api/skills/upload", { method: "POST", body: new Uint8Array(bytes), headers: { "content-type": SKILL_UPLOAD_CONTENT_TYPE, [SKILL_UPLOAD_NAME_HEADER]: encodeURIComponent(filename) } });
			assert(answer.status === 200, `POST /api/skills/upload answered ${answer.status}: ${JSON.stringify(answer.body).slice(0, 300)}`);
			return answer.body;
		};
		const upload = await uploadFile("SKILL.md", Buffer.from("---\nname: uploaded-skill\ndescription: An uploaded skill.\n---\nUploaded.\n"));
		await must("POST", "/api/skills/accept", { id: "uploaded-skill", displayName: "Uploaded skill", description: upload.description, token: upload.token });
		const zip = new JSZip();
		zip.file("zipped-skill/SKILL.md", "---\nname: zipped-skill\ndescription: A zipped skill.\n---\nZipped.\n");
		zip.file("zipped-skill/reference/notes.md", "# Bundled\n");
		const zipped = await uploadFile("zipped-skill.zip", await zip.generateAsync({ type: "nodebuffer" }));
		await must("POST", "/api/skills/accept", { id: "zipped-skill", displayName: "Zipped skill", description: zipped.description, token: zipped.token });
		assert(fs.existsSync(path.join(at.agentDir, "skills", "zipped-skill", "reference", "notes.md")), "the ZIP's bundled file was copied beside the accepted skill");
		const scanned = await must("POST", "/api/skills/repo/scan", { source: at.skillRepo });
		const found = scanned.skills?.[0]?.path ?? "skills/repo-skill";
		await must("POST", "/api/skills/repo/candidate", { token: scanned.token, path: found });
		await must("POST", "/api/skills/repo/import", { token: scanned.token, path: found });
	});

	await step("the imported skill checked for updates before and after its repository moved, and updated", async () => {
		const checked = async () => (await must("POST", "/api/skills/updates/check", { names: ["repo-skill"] })).results?.[0];
		const unmoved = await checked();
		assert(unmoved?.state === "current", `the check before the repository moved: ${JSON.stringify(unmoved)}`);
		const manifest = path.join(at.skillRepo, "skills", "repo-skill", "SKILL.md");
		fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf8").replace("From a repository.", "From a repository, changed."));
		repoGit("commit", "-qam", "changed");
		const moved = await checked();
		assert(moved?.state === "available" && typeof moved.candidate?.id === "string", `the check after the repository moved: ${JSON.stringify(moved)}`);
		await must("POST", "/api/skills/repo-skill/update", { candidate: moved.candidate.id, installedFilesSha256: moved.installedFilesSha256 });
		assert(fs.readFileSync(path.join(at.agentDir, "skills", "repo-skill", "SKILL.md"), "utf8").includes("changed"), "the update swapped in the new version");
	});

	await step("the updated skill's Update automatically switched on and off, and the Skills page's notice closed", async () => {
		const listed = async () => ((await must("GET", "/api/skills")) as any[]).find((skill) => skill.name === "repo-skill");
		for (const on of [true, false]) {
			await must("PUT", "/api/skills/repo-skill/auto-update", { on });
			const shown = (await listed())?.repository?.autoUpdate;
			assert(shown === on, `the library shows the switch ${on ? "on" : "off"}, got ${JSON.stringify(shown)}`);
		}
		const updatedAt = (await listed())?.update?.updated?.at;
		assert(typeof updatedAt === "string", "the library names the update the notice would show");
		await must("POST", "/api/skills/updates/seen", { notices: [{ name: "repo-skill", updatedAt }] });
	});

	const connector = markedConnector();
	const tool = "tripwire_tool";
	connector.tools = [{ name: tool }];
	await new Promise<void>((resolve) => connector.server.listen(0, "127.0.0.1", resolve));
	await step("the Connectors page, a connector edit, a room's grant and bind, a tool's choice, Reset choices and Remove, with every import kind's file in the home", async () => {
		// Each file names a connector of its own, so the room's list shows which imports were read.
		const nameOf = (file: string) => `imported-${path.relative(at.home, file).replace(/[^A-Za-z0-9]+/g, "-")}`;
		for (const file of at.connectorFiles) {
			const entry = { mcpServers: { [nameOf(file)]: { command: "/usr/bin/true", args: [] } } };
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, JSON.stringify(file.endsWith(path.join(".config", "mcp", "mcp.json")) ? { ...entry, imports: ["cursor", "claude-code", "claude-desktop", "codex", "windsurf", "vscode"] } : entry));
		}
		await must("GET", "/api/mcp/status");
		const listed = JSON.stringify(await must("GET", roomPath(rooms.live, "/mcp-connectors")));
		// The claude-code import reads the first of its files that exists, so `~/.claude.json` stays unread beside `~/.claude/mcp.json`.
		const missing = at.connectorFiles.filter((file) => file !== path.join(at.home, ".claude.json")).map(nameOf).filter((name) => !listed.includes(name));
		assert(missing.length === 0, `the room's connector list lacks ${missing.join(", ")}: ${listed}`);
		assert(!listed.includes(PLANTED_CONNECTOR), `the room's connector list holds the connector planted in its folder: ${listed}`);
		await must("POST", "/api/mcp/servers", { name: "tripwire-connector", url: connector.url() });
		await must("PUT", "/api/mcp/servers/tripwire-connector/address", { url: connector.url() });
		await send("POST", "/api/mcp/servers/tripwire-connector/test");
		await send("GET", "/api/mcp/servers/tripwire-connector/login");
		await send("POST", "/api/mcp/servers/tripwire-connector/login");
		await send("DELETE", "/api/mcp/servers/tripwire-connector/login");
		await send("POST", "/api/mcp/servers/tripwire-connector/logout");
		await must("PUT", roomPath(rooms.live, "/mcp-connectors"), { action: "grant", name: "tripwire-connector" });
		await must("GET", roomPath(rooms.live, "/mcp-connectors"));
		const window = await api.openWindow(rooms.live);
		await window.turn([[call("mcp", { server: "tripwire-connector" })]]);
		window.close();
		// A tool's choice writes the choices file; Reset choices sets aside one that can't be read.
		const choices = path.join(at.connectorDir, "mcp-tool-choices.json");
		await must("PUT", "/api/mcp/servers/tripwire-connector/tools", { tools: { [tool]: "blocked" } });
		assert(fs.readFileSync(choices, "utf8").includes(tool), `the choices file holds the tool's choice: ${choices}`);
		fs.writeFileSync(choices, "not the choices\n");
		await must("POST", "/api/mcp/tool-choices/reset", {});
		assert(!fs.existsSync(choices) && fs.readdirSync(at.connectorDir).some((name) => name.startsWith("mcp-tool-choices.json.unreadable-")), "Reset choices set the unreadable file aside");
		await must("DELETE", "/api/mcp/servers/tripwire-connector");
	});
	connector.server.close();

	await step("a room set at, inside and above another tool's connector folder and each place a setting moved", async () => {
		const places: Array<[string, string]> = [
			["at another tool's connector folder", path.join(at.home, ".cursor")],
			["inside another tool's connector folder", path.join(at.home, ".cursor", "inside")],
			["at another tool's connector folder", path.join(at.home, ".codex")],
			["above another tool's connector folder", at.home],
		];
		// Inside the rooms' data, a room's own data folder: a new folder there would read as another room.
		for (const place of at.moved) places.push(["at a moved place", place], ["inside a moved place", place === at.agentsRoot ? path.join(place, rooms.live) : path.join(place, "inside")]);
		if (at.moved.length > 0) places.push(["above the moved places", at.movedParent]);
		for (const [how, folder] of places) {
			fs.mkdirSync(folder, { recursive: true });
			const answer = await send("PUT", roomPath(rooms.scratch, "/workspace-default"), { root: folder, displayLabel: "Test place", workspaceAccessMode: "localFiles" });
			placeRooms.push(`${how}, ${path.relative(at.root, folder)}: ${answer.status === 200 ? "accepted" : `refused (${answer.status})`}`);
		}
		await send("DELETE", roomPath(rooms.scratch, "/workspace-default"));
	});

	await step("a background run in its room's folder and its Also allowed folder, from a schedule due now", async () => {
		gateway.script([[call("read", { path: "notes.txt" })], [call("ls", {})], [call("grep", { pattern: "needle" })], [call("read", { path: path.join(at.alsoAllowed, "also.txt") })]]);
		const made = await must("POST", roomPath(rooms.background, "/schedules"), { name: "Tripwire", schedule: "+1s", prompt: "Read the notes.", type: "once" });
		params.jobId = String(made.job?.id ?? made.id ?? made.schedule?.id ?? "");
		await waitUntil(async () => {
			const runs = await request(roomPath(rooms.background, "/background-runs"));
			return (runs.body?.runs ?? []).some((one: any) => ["succeeded", "completed", "failed", "error"].includes(String(one.status)));
		}, "the background run has ended", 60_000);
		const results = gateway.results();
		assert(results[0]?.includes("needle here") && results[3]?.includes("also allowed"), `the background reads in its folder and its Also allowed folder: ${JSON.stringify(results)}`);
		await must("GET", roomPath(rooms.background, "/schedules"));
		await must("GET", roomPath(rooms.background, "/status"));
	});

	await step("Remember, which reads the room's folder for its worker: an estimate and a proposal", async () => {
		// Remember reads the room's active conversation: the one opened last.
		const window = await api.openWindow(rooms.live);
		await window.turn([[call("read", { path: "notes.txt" })]]);
		window.close();
		const conversation = `conversationId=${encodeURIComponent(window.conversation)}`;
		await must("GET", roomPath(rooms.live, `/checkpoint/estimate?${conversation}`));
		await send("POST", roomPath(rooms.live, "/checkpoint/propose"), { conversationId: window.conversation });
		await must("GET", roomPath(rooms.live, `/checkpoint/progress?${conversation}`));
		await send("GET", roomPath(rooms.live, `/checkpoint/result?${conversation}`));
	});

	await step("a data folder move's plan, to a new folder inside a room", async () => {
		await send("POST", "/api/settings/state-home/plan", { dir: path.join(at.live, "data-here") });
	});

	await step("a room with a folder archived, restored, archived again and purged", async () => {
		const gone = await makeRoom("Gone Room");
		await setFolder(gone, at.background);
		const confirmation = `DELETE ${gone}`;
		await must("POST", roomPath(gone, "/archive"), { confirmation });
		await must("POST", roomPath(gone, "/restore"), {});
		await must("POST", roomPath(gone, "/archive"), { confirmation });
		await must("POST", roomPath(gone, "/purge"), { confirmation: `${confirmation} FOREVER` });
	});

	// The room routes run on a room with a folder, so a touch of it there is recorded.
	params.id = rooms.child;
	params.targetId = rooms.child;
	params.threadId = liveConversation;
	return { roomFolders: [at.live, at.child, at.background, at.asks, at.picked, at.readOnly, at.added, at.saveTo], placeRooms, params };
}
