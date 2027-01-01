#!/usr/bin/env node
// Bundles the web server into one file, apps/web-server/dist/server.mjs, so
// the desktop app and the launchers start it with plain node instead of
// compiling its TypeScript through tsx at every launch. The runtime packages,
// the MCP adapter and the other dependencies are inlined; the packages that
// must stay real files are external (EXTERNAL_PACKAGES). The bundle sits at
// the same depth as apps/web-server/src, so every "three folders up" root
// lookup in the sources still lands on the install root.
//
//   node scripts/bundle-server.mjs [--map <file>] [--entry <file>] [--out <folder>]
//
// --entry and --out bundle another entry file into another folder beside
// dist (apps/web-server/dist-<name>), at the same depth so the root lookups
// still hold. Only the default entry may write dist: the launcher and the
// desktop app start whatever is there. Without them nothing changes.
//
// bundle-release.mjs runs it inside the installed app tree, after npm install
// and the MCP adapter patch, so the bundle inlines exactly the dependency
// versions that ship. --map moves the source map out of the tree, since it is
// never shipped; without it the map stays next to the bundle for local runs.
// Tested by scripts/bundle-server.test.mjs.
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";
import { heldPackages, licenceFiles, licenceText, packageFolder, readPackage } from "./licences.mjs";

const ENTRY = "apps/web-server/src/index.ts";
const OUT_DIR = ["apps", "web-server", "dist"];
const DEFAULT_OUT = OUT_DIR.join("/");
export const LICENCES_FILE = "server.mjs.licenses.txt";

// The runtime package folder as seen from the bundle file; getPackageDir() in
// runtime/packages/coding-agent/src/config.ts reads it, so VERSION, APP_NAME,
// the themes and the export template come from the runtime, not the app.
const PACKAGE_DIR_FROM_BUNDLE = "../../../runtime/packages/coding-agent";
export const BUNDLE_DEFINES = { __EXXPERTS_BUNDLED_PACKAGE_DIR__: JSON.stringify(PACKAGE_DIR_FROM_BUNDLE) };

// Packages left out of the bundle. `ships` says whether the bundled server
// needs the package as files at run time.
export const EXTERNAL_PACKAGES = [
	{ name: "jsdom", ships: true, reason: "fetch_url parses pages with it, and it loads its own worker and data files through require" },
	{ name: "playwright", ships: true, reason: "fetch_url and the artifacts extension import it on demand to render pages and slides" },
	{ name: "playwright-core", ships: true, reason: "playwright drives the browser through its files and driver" },
	{ name: "pdfjs-dist", ships: true, reason: "the shelf worker, a separate forked file, reads PDFs with it" },
	{ name: "@napi-rs/canvas", ships: true, reason: "the shelf worker renders PDF pages with it; native binary" },
	{ name: "sherpa-onnx-node", ships: true, reason: "voice.ts imports it on demand to tell a voice from silence, and voice-worker.mjs to hear and speak; it finds its native binary from its own folder" },
	{ name: "recheck", ships: true, reason: "the MCP adapter checks regex search queries with checkSync, which starts ./synckit-worker and the native checker from recheck's own folder" },
	{ name: "esbuild", ships: false, reason: "only tsx uses it, and the bundled server never runs tsx" },
	{ name: "tsx", ships: false, reason: "the TypeScript loader the bundle replaces" },
	{ name: "koffi", ships: false, reason: "only the CLI's native clipboard reaches it" },
	{ name: "@mariozechner/clipboard", ships: false, reason: "only the CLI's terminal clipboard reaches it" },
	{ name: "fsevents", ships: false, reason: "optional macOS file watcher, never reached by the server" },
	{ name: "bufferutil", ships: false, reason: "optional native speedup for ws, never installed" },
	{ name: "utf-8-validate", ships: false, reason: "optional native speedup for ws, never installed" },
];

// Packages the bundled server loads as files although esbuild never sees an
// import of them, so they are not externals.
export const FILE_PACKAGES = [
	{ name: "qrcode-terminal", reason: "remote-qr.ts loads it through createRequire, which esbuild cannot follow" },
	{ name: "jszip", reason: "the shelf worker, a separate forked file, opens docx and xlsx with it" },
	{ name: "xlsx", reason: "the shelf worker, a separate forked file, reads workbooks with it" },
	{ name: "@betteroffice/xlsx", reason: "sheet-calculator.mjs, which the shelf worker loads, calculates formulas with it, and it reads its wasm from its own folder" },
	{ name: "@anthropic-ai/sandbox-runtime", reason: "the box worker, a separate forked file, holds the library's proxy and log monitor; the win-x64 desktop payload leaves it out (DESKTOP_TARGET_DROP in apps/desktop/scripts/prune-payload.mjs)" },
	{ name: "@microsoft/mxc-sdk", reason: "the Windows box worker, a bundle of its own, imports it, and it finds its native library from its own folder; only the win-x64 archive and its desktop payload carry it (ARCHIVE_TARGET_DROP in scripts/bundle-release-prune.mjs)" },
];

// A file of one of our runtime packages, whether esbuild reached it through
// the workspace folder npm links (runtime/packages/<dir>) or a copy in
// node_modules/@exxeta/<name>. `file` is a regular expression source.
const RUNTIME_PACKAGE_NAMES = { ai: "exxperts-ai", agent: "exxperts-core", "coding-agent": "exxperts-runtime", tui: "exxperts-tui" };
const runtimeFile = (dir, file) => new RegExp(`(^|/)(runtime/packages/${dir}|node_modules/@exxeta/${RUNTIME_PACKAGE_NAMES[dir]})/${file}$`);

// Reviewed places in the bundled code that load a module by a computed name
// (REVIEWED_DYNAMIC_LOADS) or find files through their own location, with
// __dirname, __filename, import.meta or require.resolve
// (REVIEWED_OWN_LOCATION_READS). Inside the bundle both resolve against the
// bundle's folder, not the original package, and esbuild gives no warning, so
// each place is listed with why it is safe; a new one fails the build until
// it is reviewed here. `file` matches the source path esbuild writes above
// each module; "(preamble)" is the code before the first module. `sites` is
// how many places the files an entry matches hold, so a new place in a
// reviewed file fails the build as a new file does. It is a ceiling, not an
// exact count: the release install resolves dependency versions without the
// lockfile, so its copy of a package can hold fewer places than the
// checkout's (measured: the Mistral SDK's telemetry has 1 in the
// release and 0 in the checkout, the AWS user agent helper 0 and 2).
export const REVIEWED_DYNAMIC_LOADS = [
	{ file: runtimeFile("ai", "dist/(env-api-keys|providers/openai-codex-responses)\\.js"), sites: 2, reason: "imports node builtins by name, which resolve the same from any folder" },
	{ file: runtimeFile("ai", "dist/utils/copilot-program\\.js"), sites: 1, reason: "loads GitHub's Copilot SDK by the absolute path of the folder it was downloaded to, outside the app" },
	{ file: /(^|\/)node_modules\/@earendil-works\/pi-ai\/dist\/(env-api-keys|providers\/openai-codex-responses)\.js$/, sites: 2, reason: "the MCP adapter's copy of the same code: node builtins by name" },
	{ file: /(^|\/)node_modules\/jiti\//, sites: 3, reason: "jiti loads extensions for the CLI; the server passes noExtensions and never starts it" },
	{ file: /(^|\/)node_modules\/pi-mcp-adapter\/glimpse-ui\.ts$/, sites: 1, reason: "imports a separately installed glimpseui by absolute path or package name, which resolve the same from the bundle's folder" },
	{ file: /(^|\/)node_modules\/@mistralai\/mistralai\/esm\/extra\/observability\/telemetry\.js$/, sites: 1, reason: "loads OpenTelemetry packages only when a client turns telemetry on; they are optional peers that are not installed, so the SDK's own fallback runs, as unbundled" },
];

const installRootReason = "finds the install root three folders up or in EXXETA_HOME, which the bundle keeps by sitting at the same depth as src";

export const REVIEWED_OWN_LOCATION_READS = [
	{ file: /^\(preamble\)$/, sites: 5, reason: "the bundle's banner defines require, __filename and __dirname for the inlined CommonJS code" },
	{ file: /(^|\/)apps\/web-server\/src\/server-install-root\.ts$/, sites: 4, reason: `${installRootReason}; loads room-lock.cjs, state-profiles.cjs and sign-in-link.cjs from there` },
	{ file: /(^|\/)apps\/web-server\/src\/persistent-agent-store\.ts$/, sites: 2, reason: `${installRootReason}; loads room-lock.cjs from there` },
	{ file: /(^|\/)apps\/web-server\/src\/persistent-room-background-execution\.ts$/, sites: 1, reason: installRootReason },
	{ file: /(^|\/)apps\/web-server\/src\/scheduled-prompt-background-execution\.ts$/, sites: 2, reason: `${installRootReason}; loads room-lock.cjs from there` },
	{ file: /(^|\/)apps\/web-server\/src\/connector-file\.ts$/, sites: 5, reason: "a word in the text of a connector file, whose maker writes it for the folder the file was unpacked to; nothing is read by it" },
	{ file: /(^|\/)apps\/web-server\/src\/whats-new\.ts$/, sites: 1, reason: installRootReason },
	{ file: /(^|\/)apps\/web-server\/src\/exxperts-guide\.ts$/, sites: 1, reason: `${installRootReason}; reads docs/ and CHANGELOG.md from there` },
	{ file: /(^|\/)apps\/web-server\/src\/persistent-room-shelf-reading\.ts$/, sites: 1, reason: "forks shelf-parse-worker.mjs, copied beside the bundle (BUNDLE_ASSETS)" },
	{ file: /(^|\/)apps\/web-server\/src\/voice-models\.ts$/, sites: 1, reason: "forks voice-worker.mjs, copied beside the bundle (BUNDLE_ASSETS)" },
	{ file: /(^|\/)apps\/web-server\/src\/room-box\/box-process\.ts$/, sites: 1, reason: "forks box-worker.mjs, copied beside the bundle (BUNDLE_ASSETS)" },
	{ file: /(^|\/)apps\/web-server\/src\/room-box\/linux\/linux-check\.ts$/, sites: 1, reason: "resolves @anthropic-ai/sandbox-runtime, which ships as files (EXTERNAL_PACKAGES), for the helper in its vendor folder; a box without it says what is missing" },
	{ file: /(^|\/)apps\/web-server\/src\/room-box\/linux\/linux-process\.ts$/, sites: 1, reason: "puts linux-box-start.mjs, copied beside the bundle (BUNDLE_ASSETS), into the box" },
	{ file: /(^|\/)apps\/web-server\/src\/room-linux\/room-machine\.ts$/, sites: 1, reason: "puts the guest files, copied beside the bundle (BUNDLE_ASSETS), into the rooms' Linux computer" },
	{ file: /(^|\/)apps\/web-server\/src\/room-box\/windows\/start-check\.ts$/, sites: 1, reason: "forks box-worker-windows.mjs, bundled beside server.mjs (BUNDLE_ASSETS)" },
	{ file: /(^|\/)apps\/web-server\/src\/everyday-apps\/everyday-connect\.ts$/, sites: 4, reason: "starts mail-program.mjs, calendar-program.mjs, google-program.mjs and microsoft-program.mjs, bundled beside server.mjs (BUNDLE_ASSETS)" },
	{ file: /(^|\/)apps\/web-server\/src\/voice\.ts$/, sites: 1, reason: "starts voice-unbzip.mjs, copied beside the bundle (BUNDLE_ASSETS)" },
	{ file: /(^|\/)apps\/web-server\/src\/room-browser\/browser-download\.ts$/, sites: 1, reason: "starts get-browser.mjs, copied beside the bundle (BUNDLE_ASSETS)" },
	{ file: /(^|\/)apps\/web-server\/src\/room-browser\/guard-proxy\.ts$/, sites: 1, reason: "forks guard-process.mjs, copied beside the bundle (BUNDLE_ASSETS)" },
	{ file: /(^|\/)apps\/web-server\/src\/static-files\.ts$/, sites: 1, reason: "finds pdfjs-dist, which ships as files (EXTERNAL_PACKAGES), for the fonts, character maps and picture decoder a preview asks for" },
	{ file: /(^|\/)apps\/web-server\/src\/remote-qr\.ts$/, sites: 1, reason: "loads qrcode-terminal through createRequire; it ships as files (FILE_PACKAGES)" },
	{ file: /(^|\/)pi-package\/extensions\/fetch_url\/page-words\.ts$/, sites: 1, reason: "loads jsdom through createRequire on the first page it parses; jsdom ships as files (EXTERNAL_PACKAGES)" },
	{ file: /(^|\/)pi-package\/extensions\/fetch_url\/page-reader\.ts$/, sites: 1, reason: "starts page-worker.mjs, bundled beside server.mjs (BUNDLE_ASSETS)" },
	{ file: runtimeFile("coding-agent", "dist/config\\.js"), sites: 4, reason: "finds its package folder through the build-time define" },
	{ file: runtimeFile("coding-agent", "dist/utils/photon\\.js"), sites: 1, reason: "creates a require for node builtins only" },
	{ file: /(^|\/)node_modules\/@silvia-odwyer\/photon-node\/photon_rs\.js$/, sites: 1, reason: "reads photon_rs_bg.wasm, copied beside the bundle (BUNDLE_ASSETS)" },
	{ file: /(^|\/)node_modules\/pi-mcp-adapter\/ui-server\.ts$/, sites: 1, reason: "reads app-bridge.bundle.js, copied beside the bundle (BUNDLE_ASSETS)" },
	{ file: /(^|\/)node_modules\/pi-mcp-adapter\/glimpse-ui\.ts$/, sites: 1, reason: "creates a require to find a separately installed glimpseui" },
	{ file: runtimeFile("ai", "dist/utils/oauth/oauth-page\\.js"), sites: 1, reason: "finds the logo under EXXETA_HOME before walking up from its own folder" },
	{ file: runtimeFile("tui", "dist/terminal\\.js"), sites: 1, reason: "terminal handling for the CLI; its require is for koffi, which the server never reaches" },
	{ file: /(^|\/)node_modules\/@earendil-works\/pi-tui\/dist\/terminal\.js$/, sites: 1, reason: "the MCP adapter's copy of the CLI terminal handling; its require is for koffi, never reached" },
	{ file: runtimeFile("coding-agent", "dist/utils/clipboard-native\\.js"), sites: 1, reason: "the CLI's native clipboard, never reached by the server" },
	{ file: runtimeFile("coding-agent", "dist/core/extensions/loader\\.js"), sites: 3, reason: "the extension loader runs jiti, which the server never starts" },
	{ file: /(^|\/)node_modules\/jiti\//, sites: 9, reason: "jiti loads extensions for the CLI; the server passes noExtensions and never starts it" },
	{ file: /(^|\/)node_modules\/(pino\/lib\/transport|thread-stream\/index)\.js$/, sites: 4, reason: "starts worker files only for a log transport; the server's logger has none" },
	{ file: /(^|\/)node_modules\/@aws-sdk\/core\/.*\/getTypeScriptUserAgentPair\.js$/, sites: 2, reason: "looks for a TypeScript install to name in the user agent, inside a try, and leaves it out when none is found" },
	{ file: /(^|\/)node_modules\/@tootallnate\/quickjs-emscripten\//, sites: 3, reason: "its wasm is embedded as a data URI, so the file path it computes is never read" },
	{ file: /(^|\/)node_modules\/undici\/index\.js$/, sites: 2, reason: "uses its own file name only to recognise its frames in stack traces" },
	{ file: /(^|\/)node_modules\/open\/index\.js$/, sites: 1, reason: "on Linux falls back to the system xdg-open when its own copy is not beside it; macOS and Windows never use it" },
];

// Packages the bundled code names in a literal require, require.resolve or
// createRequire call that neither ship as files (EXTERNAL_PACKAGES,
// FILE_PACKAGES) nor are builtins, each with why it is safe. The trimmed
// desktop payload keeps only the shipped packages, so any other name would
// fail there alone; a new one fails the build until it is reviewed here.
export const REVIEWED_BARE_REQUIRES = [
	{ name: "fast-json-stringify", reason: "text of the standalone code fastify's serializer can generate; the server never generates it" },
	{ name: "google-auth-library", reason: "an example in a documentation comment of the Google GenAI SDK" },
	{ name: "@aws-sdk/signature-v4-crt", reason: "text of an AWS SDK error message" },
	{ name: "@aws-sdk/signature-v4a", reason: "text of an AWS SDK error message" },
	{ name: "glimpseui", reason: "the MCP adapter looks for a separately installed glimpseui inside a try; none is installed" },
	{ name: "typebox", reason: "the extension loader resolves it for extensions run through jiti, which the server never starts" },
];

// Files the bundled code reads from its own folder at run time, put beside
// the bundle. `source` is a path in the tree, copied as it stands; `package`
// names the inlined package whose folder holds `file`, so the copy matches the
// inlined version; `entry` is a source file bundled into `file` under the same
// checks as server.mjs. With `outside`, only our own code is inlined and those
// packages stay files; without it, its packages are inlined too and the
// licences file names them, so a payload needs nothing else to run it but the
// packages in `loads`, which ship as files for server.mjs already.
export const BUNDLE_ASSETS = [
	{ file: "shelf-parse-worker.mjs", source: "apps/web-server/src/shelf-parse-worker.mjs", reason: "persistent-room-shelf-reading.ts forks it from its own folder" },
	{ file: "sheet-calculator.mjs", source: "apps/web-server/src/sheet-calculator.mjs", reason: "shelf-parse-worker.mjs imports it from beside itself" },
	{ file: "voice-worker.mjs", source: "apps/web-server/src/voice-worker.mjs", reason: "voice-models.ts forks it from its own folder" },
	{ file: "get-browser.mjs", source: "apps/web-server/src/room-browser/get-browser.mjs", reason: "room-browser/browser-download.ts starts it from its own folder" },
	{ file: "guard-process.mjs", source: "apps/web-server/src/room-browser/guard-process.mjs", reason: "room-browser/guard-proxy.ts forks it from its own folder" },
	{ file: "box-worker.mjs", source: "apps/web-server/src/room-box/box-worker.mjs", reason: "room-box/box-process.ts forks it from its own folder" },
	{ file: "file-worker.mjs", source: "apps/web-server/src/room-box/file-worker.mjs", reason: "room-box/box-files.ts runs it in the box from box-process.ts's folder" },
	{ file: "linux-box-start.mjs", source: "apps/web-server/src/room-box/linux/linux-box-start.mjs", reason: "room-box/linux/linux-process.ts puts it in every box on Linux, from its own folder" },
	...["first-setup.sh", "start.sh", "room-agent.py"].map((file) => ({ file, source: `apps/web-server/src/room-linux/guest/${file}`, reason: "room-linux/ puts it into the rooms' Linux computer, from its own folder" })),
	{ file: "box-worker-windows.mjs", entry: "apps/web-server/src/room-box/windows/box-worker-windows.ts", outside: ["@microsoft/mxc-sdk"], reason: "the Windows box's own process, a bundle of its own because it imports TypeScript of ours; the server will fork it from its own folder" },
	{ file: "mail-program.mjs", entry: "apps/web-server/src/everyday-apps/mail-program.mjs", reason: "everyday-apps/everyday-connect.ts starts it from its own folder; its mail packages would add hundreds of files to the desktop payload" },
	{ file: "calendar-program.mjs", entry: "apps/web-server/src/everyday-apps/calendar-program.mjs", reason: "everyday-apps/everyday-connect.ts starts it from its own folder" },
	{ file: "google-program.mjs", entry: "apps/web-server/src/everyday-apps/google-program.mjs", reason: "everyday-apps/everyday-connect.ts starts it from its own folder" },
	{ file: "microsoft-program.mjs", entry: "apps/web-server/src/everyday-apps/microsoft-program.mjs", reason: "everyday-apps/everyday-connect.ts starts it from its own folder" },
	{ file: "page-worker.mjs", entry: "pi-package/extensions/fetch_url/page-worker.mjs", loads: ["jsdom"], reason: "fetch_url/page-reader.ts starts it from its own folder, as a thread, because a long page takes seconds" },
	{ file: "voice-unbzip.mjs", source: "apps/web-server/src/voice-unbzip.mjs", reason: "voice.ts starts it from its own folder, where the computer's tar knows no bzip2" },
	{ file: "photon_rs_bg.wasm", package: "@silvia-odwyer/photon-node", reason: "photon-node reads its wasm from its own __dirname" },
	{ file: "app-bridge.bundle.js", package: "pi-mcp-adapter", reason: "the adapter's ui-server.ts reads it from import.meta.dirname" },
];

// CommonJS dependencies inlined into an ES module still call require and read
// __filename and __dirname; these give them the bundle's own.
const BANNER = [
	"import { createRequire as __bundleCreateRequire } from 'node:module';",
	"import { fileURLToPath as __bundleFileURLToPath } from 'node:url';",
	"import { dirname as __bundleDirname } from 'node:path';",
	"const require = __bundleCreateRequire(import.meta.url);",
	"const __filename = __bundleFileURLToPath(import.meta.url);",
	"const __dirname = __bundleDirname(__filename);",
].join("\n");

// esbuild inlines only what a literal specifier names and gives no warning
// for the rest, which would then resolve against the bundle's folder at run
// time and fail. These rewrites apply while a file loads, so the sources and
// the type check stay untouched.
const SPECIFIER_CONSTANT = /const (\w+) = ("[^"\n]+") as string;/g;
const BEDROCK_CALL = 'importNodeOnlyProvider("./amazon-bedrock.js")';
const LOAD_REWRITES = [
	{
		// The web server and the MCP extension keep the adapter's TypeScript
		// specifiers (and the extension's own panel) in `"..." as string`
		// constants, so tsc never follows them into raw sources.
		filter: /[\\/](?:apps[\\/]web-server[\\/]src|pi-package)[\\/].*\.ts$/,
		rewrite(source) {
			if (!source.includes(" as string;")) return source;
			let out = source;
			for (const [, name, literal] of source.matchAll(SPECIFIER_CONSTANT)) {
				out = out.replaceAll(`import(${name})`, `import(${literal})`);
			}
			return out;
		},
	},
	{
		// The ai package loads its Bedrock provider through a helper so browser
		// builds skip it; the specifier is relative to the ai package.
		filter: /[\\/]providers[\\/]register-builtins\.[cm]?[jt]s$/,
		rewrite(source, file) {
			if (!source.includes(BEDROCK_CALL)) {
				throw new Error(`${file} no longer loads the Bedrock provider through ${BEDROCK_CALL}; update the rewrite in scripts/bundle-server.mjs`);
			}
			return source.replaceAll(BEDROCK_CALL, 'import("./amazon-bedrock.js")');
		},
	},
];

export function loadRewritesPlugin() {
	return {
		name: "exxperts-load-rewrites",
		setup(build) {
			for (const rule of LOAD_REWRITES) {
				build.onLoad({ filter: rule.filter }, async (args) => {
					const source = await fs.promises.readFile(args.path, "utf8");
					const contents = rule.rewrite(source, args.path);
					if (contents === source) return undefined;
					return { contents, loader: /\.[cm]?ts$/.test(args.path) ? "ts" : "js" };
				});
			}
		},
	};
}

// A dependency may declare a peer as optional and load the code that needs it
// inside a try; the Mistral SDK does this for OpenTelemetry. Unbundled, the
// missing peer fails only when that code loads, while esbuild would fail the
// whole build. For an optional peer that is not installed, the bundle gets a
// module that throws the same "not found" error when it loads, so the
// dependency's own fallback runs. Any other unresolved import still fails.
const MISSING_PEER_NAMESPACE = "exxperts-missing-optional-peer";

function owningPackage(file) {
	const match = file.replace(/\\/g, "/").match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
	if (!match) return null;
	try {
		return JSON.parse(fs.readFileSync(path.join(match[1], "package.json"), "utf8"));
	} catch {
		return null;
	}
}

export function missingOptionalPeersPlugin(missing) {
	return {
		name: "exxperts-missing-optional-peers",
		setup(build) {
			build.onResolve({ filter: /^[^./]/ }, async (args) => {
				if (args.pluginData?.missingPeerCheck || !args.importer) return undefined;
				const resolved = await build.resolve(args.path, {
					kind: args.kind,
					importer: args.importer,
					resolveDir: args.resolveDir,
					pluginData: { missingPeerCheck: true },
				});
				if (resolved.errors.length === 0) return undefined;
				const packageName = args.path.match(/^(@[^/]+\/[^/]+|[^/]+)/)[1];
				const owner = owningPackage(args.importer);
				if (!owner?.peerDependenciesMeta?.[packageName]?.optional) return undefined;
				missing.add(`${packageName} (optional peer of ${owner.name})`);
				return { path: args.path, namespace: MISSING_PEER_NAMESPACE };
			});
			build.onLoad({ filter: /.*/, namespace: MISSING_PEER_NAMESPACE }, (args) => ({
				contents: `throw Object.assign(new Error(${JSON.stringify(`Cannot find package '${args.path}'`)}), { code: "ERR_MODULE_NOT_FOUND" });\nmodule.exports = {};\n`,
				loader: "js",
			}));
		},
	};
}

// The folder of every package with inlined code, keyed by name and version:
// the last node_modules segment of an input path, or a runtime workspace
// package. esbuild writes input paths with forward slashes on every platform.
function inlinedPackages(root, metafile) {
	const roots = new Set();
	for (const input of Object.keys(metafile.inputs)) {
		const dir = packageFolder(input) ?? input.match(/^(runtime\/packages\/[^/]+)\//)?.[1];
		if (dir) roots.add(path.join(root, ...dir.split("/")));
		for (const held of heldPackages(path.join(root, ...input.split("/")))) roots.add(held);
	}
	const packages = new Map();
	for (const dir of [...roots].sort()) {
		const pkg = readPackage(dir);
		const key = `${pkg.name}@${pkg.version}`;
		if (!packages.has(key)) packages.set(key, pkg);
	}
	return packages;
}

const LICENCES_INTRO = [
	"Third-party software inlined into server.mjs and the programs beside it, with",
	"the licence and notice files each package ships. Generated by",
	"scripts/bundle-server.mjs.",
];

const isBuiltin = (specifier) =>
	specifier.startsWith("node:") || builtinModules.includes(specifier) || builtinModules.includes(specifier.split("/")[0]);
const packageName = (specifier) => specifier.match(/^(@[^/]+\/[^/]+|[^/]+)/)[1];

// The source path esbuild writes on its own line above each inlined module
// (forward slashes, but a backslash is accepted so Windows can never turn
// every match into the reviewed preamble).
const MODULE_COMMENT = /^\/\/ ((?:[\w@.+-]+[\\/])+[\w@.+-]+\.\w+)$/gm;
// A load by a computed name: import( or __require( not followed by a string.
const DYNAMIC_LOAD = /(?<![.\w$])(?:import|__require)\(\s*(?![\s"'`)])/g;
const OWN_LOCATION_READ =
	/\b__dirname\b|\b__filename\b|\bimport\.meta\.(?:url|dirname|filename)\b|\bimport_meta\d*\.(?:url|dirname|filename)\b|\b(?:__)?require\.resolve\(/g;

// Every match of pattern with the file it sits in (the module whose source
// comment comes before it) and its bundle line.
function sitesOf(text, pattern) {
	const modules = [...text.matchAll(MODULE_COMMENT)].map((m) => [m.index, m[1].replaceAll("\\", "/")]);
	const sites = [];
	let next = 0;
	let line = 1;
	let counted = 0;
	for (const match of text.matchAll(pattern)) {
		while (next < modules.length && modules[next][0] <= match.index) next++;
		for (; counted < match.index; counted++) if (text.charCodeAt(counted) === 10) line++;
		sites.push({ file: next === 0 ? "(preamble)" : modules[next - 1][1], line });
	}
	return sites;
}

// What a scan finds beyond its reviewed list: a file no entry matches, named
// with its first place, and an entry whose files hold more places than it
// reviews, named with every place so the new one can be found.
function siteProblems(text, pattern, reviewed, { list, one, many }, bundleFile = "server.mjs") {
	const unreviewed = new Map();
	const byEntry = new Map();
	for (const site of sitesOf(text, pattern)) {
		const entry = reviewed.find((candidate) => candidate.file.test(site.file));
		if (!entry) {
			if (!unreviewed.has(site.file)) unreviewed.set(site.file, site.line);
			continue;
		}
		if (!byEntry.has(entry)) byEntry.set(entry, []);
		byEntry.get(entry).push(site);
	}
	const problems = [...unreviewed].map(([file, line]) => `${file} (${bundleFile} line ${line}) ${one}; review it and list it in ${list} with the reason it is safe`);
	for (const [entry, sites] of byEntry) {
		if (sites.length <= entry.sites) continue;
		const files = [...new Set(sites.map((site) => site.file))].join(", ");
		const lines = sites.map((site) => site.line).join(", ");
		problems.push(`${files} has ${sites.length} places that ${many} (${bundleFile} lines ${lines}), ${entry.sites} reviewed; review the new one and raise the count in ${list} with the reason it is safe`);
	}
	return problems;
}

// Packages the bundled code names literally in require, __require,
// require.resolve or a createRequire result, with the text offset of the
// first. Most are loads; some are text that only looks like one (code a
// library can generate, comments, error messages), which the review sorts.
const CREATE_REQUIRE_CALL = String.raw`(?:__bundleCreateRequire|createRequire\d*)\((?:[^()]|\([^()]*\))*\)`;
function bareRequires(text) {
	const callees = new Set(["require", "__require"]);
	for (const match of text.matchAll(new RegExp(String.raw`([\w$]+)\s*=\s*${CREATE_REQUIRE_CALL}\s*(?=[;,\n])`, "g"))) callees.add(match[1]);
	const names = [...callees].map((name) => name.replaceAll("$", "\\$")).join("|");
	const call = new RegExp(String.raw`(?<![\w$.'"\`])(?:${names}|${CREATE_REQUIRE_CALL})(?:\.resolve)?\(\s*(["'])([^"'\n]+)\1\s*[,)]`, "g");
	const found = new Map();
	for (const match of text.matchAll(call)) {
		const specifier = match[2];
		if (specifier.startsWith(".") || specifier.startsWith("/") || isBuiltin(specifier)) continue;
		const name = packageName(specifier);
		if (!found.has(name)) found.set(name, { specifier, index: match.index });
	}
	return found;
}

// Walks up node_modules folders from `from` the way node does, but never above
// root: a payload is checked for what it carries itself, not for what a
// checkout or a home folder around it happens to hold.
function resolvePackageDir(name, from, root) {
	for (let dir = from; ; dir = path.dirname(dir)) {
		const candidate = path.join(dir, "node_modules", ...name.split("/"));
		if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
		if (dir === root || path.dirname(dir) === dir) return null;
	}
}

// The folders of every package the bundled server loads as files, with the
// packages they depend on, resolved the way node does from the bundle's
// folder: what a payload that drops everything else must keep. `leaveOut`
// names shipped packages a trimmed payload leaves out on purpose: the walk
// does not start from them, so what only they need goes with them, and what a
// kept package needs is still kept and still checked. The rest is
// packageDirs'.
export function shippedPackageDirs(root, { exclude = [], leaveOut = [], cut = [] } = {}) {
	const outDir = path.join(path.resolve(root), ...OUT_DIR);
	const start = [...EXTERNAL_PACKAGES.filter((pkg) => pkg.ships), ...FILE_PACKAGES]
		.filter(({ name }) => !leaveOut.includes(name))
		.map(({ name }) => ({ name, from: outDir }));
	return packageDirs(root, start, { exclude, cut });
}

// The folders of the `start` packages, each { name, from, optional? }, and of
// every package they depend on, resolved the way node does from `from`.
// `missing` names what could not be found; a missing optional one is no
// fault. `exclude` names optional dependencies a trimmed payload leaves out on
// purpose; a package that a kept package requires is kept all the same. `cut`
// names dependencies, as { name, from }, that the walk does not follow from
// that package, for code of it nothing loads.
export function packageDirs(root, start, { exclude = [], cut = [] } = {}) {
	const base = path.resolve(root);
	const dirs = new Set();
	const missing = [];
	const queue = [...start];
	while (queue.length > 0) {
		const { name, from, neededBy, optional } = queue.shift();
		const dir = resolvePackageDir(name, from, base);
		if (!dir) {
			if (!optional) missing.push(neededBy ? `${name} (needed by ${neededBy}) is missing` : `${name} is missing`);
			continue;
		}
		if (dirs.has(dir)) continue;
		dirs.add(dir);
		const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
		const optionalNames = new Set([...Object.keys(pkg.optionalDependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]);
		for (const dep of new Set([...Object.keys(pkg.dependencies ?? {}), ...optionalNames])) {
			const optional = optionalNames.has(dep);
			if (optional && exclude.includes(dep)) continue;
			if (cut.some((edge) => edge.name === dep && edge.from === pkg.name)) continue;
			queue.push({ name: dep, from: dir, neededBy: pkg.name, optional });
		}
	}
	return { dirs, missing };
}

// What a payload holding the bundled server lacks: the bundle, its licences
// and assets, and the packages it loads as files. Empty when complete. Run
// after every build and again on any payload trimmed around the bundle, with
// the shipped packages that payload leaves out on purpose and the dependencies
// it does not follow (shippedPackageDirs).
export function checkServerFiles(root, out = DEFAULT_OUT, { leaveOut = [], cut = [] } = {}) {
	const outDir = path.join(root, ...out.split("/"));
	const problems = [];
	for (const file of ["server.mjs", LICENCES_FILE, ...BUNDLE_ASSETS.map((asset) => asset.file)]) {
		if (!fs.existsSync(path.join(outDir, file))) problems.push(`${out}/${file} is missing`);
	}
	return [...problems, ...shippedPackageDirs(root, { leaveOut, cut }).missing];
}

// Packages the forked workers import; each runs as its own file, so each
// package must ship as files. An entry without `outside` carries its own.
async function workerPackages(root) {
	const workers = BUNDLE_ASSETS.filter((asset) => (asset.entry ? asset.outside : asset.file.endsWith("-worker.mjs"))).map((asset) => asset.entry ?? asset.source);
	const result = await esbuild.build({
		absWorkingDir: root,
		entryPoints: workers,
		outdir: "workers",
		bundle: true,
		packages: "external",
		platform: "node",
		format: "esm",
		write: false,
		metafile: true,
		logLevel: "silent",
	});
	const specifiers = Object.values(result.metafile.outputs).flatMap((out) => out.imports.filter((imp) => imp.external).map((imp) => imp.path));
	return [...new Set(specifiers.filter((specifier) => !isBuiltin(specifier)))];
}

// The checks server.mjs and every bundled asset share: no unreviewed load by
// a computed name or read of its own location, and no package loaded by name
// that is not in `loadable`.
function codeProblems(text, bundleFile, loadable) {
	const problems = [
		...siteProblems(text, DYNAMIC_LOAD, REVIEWED_DYNAMIC_LOADS, { list: "REVIEWED_DYNAMIC_LOADS", one: "loads a module by a computed name", many: "load a module by a computed name" }, bundleFile),
		...siteProblems(text, OWN_LOCATION_READ, REVIEWED_OWN_LOCATION_READS, { list: "REVIEWED_OWN_LOCATION_READS", one: "finds files through its own location", many: "find files through their own location" }, bundleFile),
	];
	for (const [name, { specifier, index }] of bareRequires(text)) {
		if (loadable.has(name)) continue;
		const line = text.slice(0, index).split("\n").length;
		problems.push(`the bundle loads ${specifier} by name at run time (${bundleFile} line ${line}), but ${name} neither ships as files nor is reviewed, so a trimmed payload would lack it; add it to FILE_PACKAGES with the reason, or to REVIEWED_BARE_REQUIRES with the reason it is safe`);
	}
	return problems;
}

async function bundleProblems(root, text, metafile, packages, out) {
	const loadable = new Set([...EXTERNAL_PACKAGES, ...FILE_PACKAGES, ...REVIEWED_BARE_REQUIRES].map((pkg) => pkg.name));
	const problems = codeProblems(text, "server.mjs", loadable);

	const output = Object.entries(metafile.outputs).find(([file]) => file.endsWith("server.mjs"))[1];
	for (const imp of output.imports) {
		if (!imp.external || isBuiltin(imp.path)) continue;
		const entry = EXTERNAL_PACKAGES.find((pkg) => pkg.name === packageName(imp.path));
		if (entry && !entry.ships && imp.kind === "import-statement") {
			problems.push(`the bundle imports ${imp.path} at its top, but ${entry.name} does not ship, so the server would not start without it`);
		}
	}

	const shipped = new Set([...EXTERNAL_PACKAGES.filter((pkg) => pkg.ships), ...FILE_PACKAGES].map((pkg) => pkg.name));
	for (const specifier of await workerPackages(root)) {
		if (!shipped.has(packageName(specifier))) {
			problems.push(`a forked worker imports ${specifier}, but ${packageName(specifier)} does not ship as files; add it to FILE_PACKAGES with the reason`);
		}
	}

	for (const pkg of packages.values()) {
		const hasLicenceFile = licenceFiles(pkg.dir).length > 0;
		if (!hasLicenceFile && !pkg.license) problems.push(`${pkg.name} ${pkg.version} is inlined but has neither a licence file nor a license field`);
	}
	return [...problems, ...checkServerFiles(root, out)];
}

// What every bundle is built with: one ES module file for node, from the
// sources under root.
export function bundleOptions(root, outDir) {
	return {
		absWorkingDir: root,
		outdir: outDir,
		outExtension: { ".js": ".mjs" },
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node22",
		// Explicit, so no tsconfig.json on disk applies: the runtime's `paths`
		// would otherwise pull its packages from src/ instead of the built dist/.
		tsconfigRaw: { compilerOptions: { target: "ES2022" } },
		banner: { js: BANNER },
		metafile: true,
		logLevel: "warning",
	};
}

// Bundles each BUNDLE_ASSETS entry from root's sources into outDir, its
// `outside` packages its only externals, and returns what its checks find.
// Its code is checked as server.mjs is. An entry with `outside` inlines
// nothing but our own source; the packages any other one inlines are added to
// `packages`, for the licences file. bundleServer runs it; the desktop
// payload's launch test runs it alone.
export async function bundleEntryAssets(root, outDir, packages = new Map()) {
	const problems = [];
	for (const asset of BUNDLE_ASSETS.filter((candidate) => candidate.entry)) {
		const assetOptions = { ...bundleOptions(root, outDir), entryPoints: { [asset.file.replace(/\.mjs$/, "")]: asset.entry }, external: asset.outside ?? [], plugins: [loadRewritesPlugin()] };
		const inspected = await esbuild.build({ ...assetOptions, write: false });
		const shipped = await esbuild.build({ ...assetOptions, minifyWhitespace: true, legalComments: "eof" });
		const loadable = new Set([...(asset.outside ?? []), ...(asset.loads ?? []).filter((name) => EXTERNAL_PACKAGES.some((pkg) => pkg.name === name && pkg.ships)), ...REVIEWED_BARE_REQUIRES.map((pkg) => pkg.name)]);
		problems.push(...codeProblems(inspected.outputFiles.find((file) => file.path.endsWith(asset.file)).text, asset.file, loadable));
		const inlined = Object.keys(shipped.metafile.inputs).filter((input) => /(^|\/)node_modules\//.test(input) || input.startsWith("runtime/"));
		if (!asset.outside) for (const [key, pkg] of inlinedPackages(root, shipped.metafile)) packages.set(key, pkg);
		else if (inlined.length > 0) problems.push(`${asset.file} inlines ${inlined[0]}${inlined.length > 1 ? ` and ${inlined.length - 1} more` : ""}, but its entry in BUNDLE_ASSETS keeps every package outside; name its package there too (\`outside\`, and FILE_PACKAGES) or drop the import`);
		if (JSON.stringify(Object.keys(inspected.metafile.inputs).sort()) !== JSON.stringify(Object.keys(shipped.metafile.inputs).sort())) {
			problems.push(`the checked and the shipped builds of ${asset.file} inlined different files`);
		}
	}
	return problems;
}

// Where a bundle may go: dist, or a folder beside it named dist-<name>, so
// the bundle sits at the same depth as src. Another entry never writes dist.
function bundleTarget(entry, out) {
	if (!/^apps\/web-server\/dist(-[a-z0-9]+(-[a-z0-9]+)*)?$/.test(out)) {
		throw new Error(`--out must be ${DEFAULT_OUT} or a folder beside it named dist-<name>, not ${out}`);
	}
	if (entry !== ENTRY && out === DEFAULT_OUT) {
		throw new Error(`a bundle of ${entry} never goes to ${DEFAULT_OUT}: the launcher and the desktop app start whatever is there; use ${DEFAULT_OUT}-<name>`);
	}
	return out.split("/");
}

export async function bundleServer({ root, mapFile = null, entry = ENTRY, out = DEFAULT_OUT, log = (msg) => console.log(`[bundle-server] ${msg}`) }) {
	const outDir = path.join(root, ...bundleTarget(entry, out));
	fs.rmSync(outDir, { recursive: true, force: true });
	const missingPeers = new Set();
	const options = {
		...bundleOptions(root, outDir),
		entryPoints: { server: entry },
		external: EXTERNAL_PACKAGES.map((pkg) => pkg.name),
		define: BUNDLE_DEFINES,
		plugins: [loadRewritesPlugin(), missingOptionalPeersPlugin(missingPeers)],
	};
	// Two builds from the same inputs. The checks read the first, kept in
	// memory, because it names each module's source path in a comment above
	// it. The second ships: without whitespace and comments it is about a
	// quarter smaller, and node holds the whole source in memory while the
	// server runs. Licence headers stay at its end, since for some packages
	// (the Google GenAI SDK, SheetJS) they hold the only copyright notice.
	const inspected = await esbuild.build({ ...options, write: false });
	const result = await esbuild.build({ ...options, minifyWhitespace: true, legalComments: "eof", sourcemap: "external" });
	const outFile = path.join(outDir, "server.mjs");
	const packages = inlinedPackages(root, result.metafile);

	const byName = new Map([...packages.values()].map((pkg) => [pkg.name, pkg]));
	for (const asset of BUNDLE_ASSETS.filter((candidate) => !candidate.entry)) {
		if (asset.package && !byName.has(asset.package)) {
			throw new Error(`${asset.file}: ${asset.package} is no longer inlined; drop the entry from BUNDLE_ASSETS in scripts/bundle-server.mjs`);
		}
		const from = asset.source ? path.join(root, ...asset.source.split("/")) : path.join(byName.get(asset.package).dir, asset.file);
		fs.copyFileSync(from, path.join(outDir, asset.file));
	}
	const licensed = new Map(packages);
	const entryProblems = await bundleEntryAssets(root, outDir, licensed);
	fs.writeFileSync(path.join(outDir, LICENCES_FILE), licenceText(LICENCES_INTRO, licensed.values()));

	const inspectedText = inspected.outputFiles.find((file) => file.path.endsWith("server.mjs")).text;
	const problems = [...entryProblems, ...(await bundleProblems(root, inspectedText, result.metafile, licensed, out))];
	const sameInputs = (build) => JSON.stringify(Object.keys(build.metafile.inputs).sort());
	if (sameInputs(inspected) !== sameInputs(result)) problems.push("the checked build and the shipped build inlined different files");
	if (problems.length > 0) {
		throw new Error(`the bundled server failed its checks:\n  - ${problems.join("\n  - ")}`);
	}

	const builtMap = `${outFile}.map`;
	if (mapFile) {
		fs.mkdirSync(path.dirname(mapFile), { recursive: true });
		fs.copyFileSync(builtMap, mapFile);
		fs.rmSync(builtMap);
	}

	const megabytes = (fs.statSync(outFile).size / (1024 * 1024)).toFixed(1);
	log(`${path.relative(root, outFile)}: ${megabytes} MB from ${Object.keys(result.metafile.inputs).length} files, ${packages.size} packages inlined`);
	for (const peer of [...missingPeers].sort()) log(`not installed, fails only when loaded: ${peer}`);
	return { outFile, metafile: result.metafile, packages, missingPeers };
}

// Run from the command line. Real paths on both sides: the temp install lives
// under /var on macOS, which the module URL reports as /private/var.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
	const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
	const option = (name) => {
		const index = process.argv.indexOf(name);
		return index !== -1 && process.argv[index + 1] ? process.argv[index + 1] : null;
	};
	const mapFile = option("--map") ? path.resolve(option("--map")) : null;
	await bundleServer({ root, mapFile, entry: option("--entry") ?? ENTRY, out: option("--out") ?? DEFAULT_OUT });
}
