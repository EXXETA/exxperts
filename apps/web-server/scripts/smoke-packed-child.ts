// A program of a smoke's own that it starts again and again, packed into one
// file first. From its source each start loads some two thousand modules one by
// one, which is most of what such a smoke does; packed, a start takes a third
// of the time. The program is the same, and stands as deep in the repository
// as the server's own bundle, so what it finds from its place it still finds.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
// @ts-expect-error -- the release bundler has no type declarations
import { BUNDLE_DEFINES, bundleOptions, EXTERNAL_PACKAGES, loadRewritesPlugin, missingOptionalPeersPlugin } from "../../../scripts/bundle-server.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
// The runner clears a folder of this name whose process is gone (scripts/run-smokes.mjs), so a killed smoke's too.
const folder = path.join(repoRoot, "apps", "web-server", `dist-smokes-${process.pid}`);
process.on("exit", () => fs.rmSync(folder, { recursive: true, force: true }));

/** Packs `file` with the modules it loads and gives the packed file, to be run with node alone. */
export async function packChild(file: string): Promise<string> {
	const name = path.basename(file).replace(/\.[cm]?ts$/, "");
	await esbuild.build({
		...bundleOptions(repoRoot, folder),
		entryPoints: { [name]: file },
		external: (EXTERNAL_PACKAGES as { name: string }[]).map((pkg) => pkg.name),
		define: BUNDLE_DEFINES,
		plugins: [{
			name: "own-place",
			setup(build: esbuild.PluginBuild) {
				// The program itself still knows itself by its source's place.
				build.onLoad({ filter: /[\\/]scripts[\\/][^\\/]+\.ts$/ }, async (args) => args.path !== file ? undefined : {
					contents: (await fs.promises.readFile(file, "utf8")).replaceAll("import.meta.url", JSON.stringify(pathToFileURL(file).href)),
					loader: "ts",
				});
			},
		}, loadRewritesPlugin(), missingOptionalPeersPlugin(new Set())],
	});
	return path.join(folder, `${name}.mjs`);
}
