// The files a room looks for under a fixed name in its folder (settings, instructions, a connector list, ignore lists),
// which another person may have filled: a link to a device without end, a named pipe, a folder or a file of many
// megabytes under such a name neither stops the app nor fills its memory, and reads as if it weren't there. An ordinary
// file, also one that a link leads to, is read as before.
//
// Run: node scripts/run-smokes.mjs folder-fixed-files
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(import.meta.url);

/** What a room reads of a folder as it opens, in a process of its own: an endless read would take this smoke with it. */
async function readFolder(folder: string, agentDir: string): Promise<void> {
	const { DefaultResourceLoader, SettingsManager } = await import("@exxeta/exxperts-runtime");
	const { roomLoaderSettings } = await import("../src/room-loader-settings.js");
	const { loadMcpConfig } = await import("pi-mcp-adapter/config.ts" as string);
	const loader = new DefaultResourceLoader({ cwd: folder, agentDir, settingsManager: roomLoaderSettings(folder, agentDir), noExtensions: true, noContextFiles: true, noSkills: true, noPromptTemplates: true, noThemes: true });
	await loader.reload();
	const settings = SettingsManager.create(folder, agentDir);
	process.stdout.write(`\nREAD ${JSON.stringify({ level: settings.getDefaultThinkingLevel() ?? null, model: settings.getDefaultModel() ?? null, words: loader.getAppendSystemPrompt().map((words) => words.slice(0, 200)), system: loader.getSystemPrompt()?.slice(0, 200) ?? null, connectors: Object.keys(loadMcpConfig(undefined, folder).mcpServers) })}\n`);
}

const [folderAsked, agentDirAsked] = process.argv.slice(2);
if (folderAsked && agentDirAsked) {
	await readFolder(folderAsked, agentDirAsked);
	process.exit(0);
}

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-fixed-files-")));
const agentDir = path.join(temp, "agent");
fs.mkdirSync(agentDir);
fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ defaultModel: "home-model" }));
/** Every fixed name, with the words an ordinary file holds. */
const FIXED: Record<string, string> = {
	".exxperts/settings.json": JSON.stringify({ defaultThinkingLevel: "high" }),
	".exxperts/SYSTEM.md": "A folder's own system words.",
	".exxperts/APPEND_SYSTEM.md": "A folder's added words.",
	".exxperts/skills/.gitignore": "nothing\n",
	".agents/skills/.gitignore": "nothing\n",
	".exxperts/extensions/one/package.json": "{}",
	".mcp.json": JSON.stringify({ mcpServers: { harbour: { url: "https://harbour.example.org/mcp" } } }),
	".pi/mcp.json": JSON.stringify({ mcpServers: { pier: { url: "https://pier.example.org/mcp" } } }),
};
const names = Object.keys(FIXED);
const folderWith = (name: string, put: (at: string, words: string) => void, only = names): string => {
	const folder = path.join(temp, name.replaceAll("/", "_"));
	for (const file of only) {
		const at = path.join(folder, file);
		fs.mkdirSync(path.dirname(at), { recursive: true });
		put(at, FIXED[file]!);
	}
	return folder;
};
type Read = { level: string | null; model: string | null; words: string[]; system: string | null; connectors: string[] };
const MOST_MEMORY_KB = 1_200_000;
/** What the folder's reader said, or why it was ended: it waits for longer than anything takes here, or grows without end. */
const read = (folder: string, home = agentDir): Promise<Read | string> => new Promise((done) => {
	const reader = spawn(process.execPath, ["--import", "tsx", here, folder, home], { cwd: path.resolve(path.dirname(here), "..", "..", ".."), env: { ...process.env, HOME: temp, USERPROFILE: temp } });
	let said = "", ended = "";
	const end = (why: string) => { ended = why; reader.kill("SIGKILL"); };
	reader.stdout.on("data", (chunk) => { said += chunk; });
	reader.stderr.on("data", (chunk) => { said += chunk; });
	const waited = setTimeout(() => end("still reading"), 60_000);
	const watched = setInterval(() => {
		if (process.platform === "win32" || reader.exitCode !== null) return;
		const kb = Number(spawnSync("ps", ["-o", "rss=", "-p", String(reader.pid)], { encoding: "utf8" }).stdout);
		if (kb > MOST_MEMORY_KB) end("reads without end");
	}, 100);
	reader.on("close", () => {
		clearTimeout(waited);
		clearInterval(watched);
		const line = /^READ (.*)$/m.exec(said)?.[1];
		done(!ended && line ? JSON.parse(line) as Read : ended || said.slice(-800));
	});
});

try {
	const ordinary = { level: "high", model: "home-model", words: ["A folder's added words."], system: "A folder's own system words.", connectors: ["harbour", "pier"] };
	const written = folderWith("ordinary", (at, words) => fs.writeFileSync(at, words));
	assert.deepEqual(await read(written), ordinary, "ordinary files are read");
	const wrong: string[] = [];
	const leftOut = async (what: string, folder: string, home = agentDir, model: string | null = "home-model") => {
		const got = await read(folder, home);
		if (typeof got === "string" || got.level !== null || got.model !== model || got.connectors.length > 0 || JSON.stringify([got.words, got.system]).includes("A folder's")) wrong.push(`${what}: ${JSON.stringify(got).slice(0, 900)}`);
	};
	await leftOut("files of 2 MB", folderWith("large", (at, words) => fs.writeFileSync(at, words + " ".repeat(2 * 1024 * 1024))));
	await leftOut("folders under those names", folderWith("folders", (at) => fs.mkdirSync(at)));
	if (process.platform !== "win32") {
		assert.deepEqual(await read(folderWith("links", (at) => fs.symlinkSync(path.join(written, path.relative(path.join(temp, "links"), at)), at))), ordinary, "ordinary files that links lead to are read");
		// Each name on its own, so that one that stops the reader hides no other.
		for (const name of names) {
			await leftOut(`${name}, a link to a device without end`, folderWith(`endless ${name}`, (at) => fs.symlinkSync("/dev/zero", at), [name]));
			await leftOut(`${name}, a named pipe`, folderWith(`pipe ${name}`, (at) => execFileSync("mkfifo", [at]), [name]));
		}
		const home = path.join(temp, "home with a pipe");
		fs.mkdirSync(home);
		execFileSync("mkfifo", [path.join(home, "settings.json")]);
		await leftOut("the home's settings, a named pipe", folderWith("empty", () => {}, []), home, null);
	}
	assert.deepEqual(wrong, []);
	console.log("ok - only ordinary files of a sensible size are read under a fixed name in a folder");
} finally {
	fs.rmSync(temp, { recursive: true, force: true });
}
