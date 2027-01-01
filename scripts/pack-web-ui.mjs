// Stores the web interface's hashed files compressed, for the release archive
// and the desktop app: brotli's bytes as <name>.br in place of <name>. The
// server hands them to the browser as they are (static-files.ts), so an
// installed app is smaller, and neither its start nor the first Word file
// opened waits for the server to compress them, which a slow computer feels.
// A checkout keeps its build as Vite writes it.
//
// Left as they are: pages, which the server reads itself for the hash of
// their script, and files that are compressed already.
// Tested by scripts/pack-web-ui.test.mjs.
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";

const PACKED = /\.(?:js|css|json|svg|wasm|ttf|otf)$/;
const brotli = promisify(zlib.brotliCompress);

/** Brotli's best costs a minute on the big engines, for a fiftieth of their size. */
const quality = (bytes) => (bytes.length > 4 * 1024 * 1024 ? 9 : zlib.constants.BROTLI_MAX_QUALITY);

/** Packs the files of `assetsDir`, the build's folder of hashed names; answers how many, and the bytes before and after. */
export async function packWebUi(assetsDir) {
	const names = fs.readdirSync(assetsDir).filter((name) => PACKED.test(name));
	const sizes = await Promise.all(
		names.map(async (name) => {
			const file = path.join(assetsDir, name), bytes = fs.readFileSync(file);
			const packed = await brotli(bytes, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality(bytes), [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } });
			fs.writeFileSync(`${file}.br`, packed);
			fs.rmSync(file);
			return [bytes.length, packed.length];
		}),
	);
	const sum = (at) => sizes.reduce((total, size) => total + size[at], 0);
	return { files: names.length, before: sum(0), after: sum(1) };
}
