// Unit tests for the web interface's packing (scripts/pack-web-ui.mjs).
//
//   npm run test:scripts   (from the repository root)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import zlib from "node:zlib";

import { packWebUi } from "./pack-web-ui.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-pack-web-ui-test-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("packs what travels compressed, with the same bytes in it, and leaves pages, pictures and packed fonts", async () => {
	const script = "export const a = 1;\n".repeat(500);
	const files = { "app-AAAA1111.js": script, "engine-BBBB2222.wasm": "\0asm".repeat(400), "engine-frame-CCCC3333.html": "<script>1</script>", "door-DDDD4444.png": "png", "Inter-EEEE5555.ttf.zst": "zst" };
	for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
	const packed = await packWebUi(dir);
	assert.deepEqual(fs.readdirSync(dir).sort(), ["Inter-EEEE5555.ttf.zst", "app-AAAA1111.js.br", "door-DDDD4444.png", "engine-BBBB2222.wasm.br", "engine-frame-CCCC3333.html"]);
	assert.equal(zlib.brotliDecompressSync(fs.readFileSync(path.join(dir, "app-AAAA1111.js.br"))).toString(), script);
	assert.equal(packed.files, 2);
	assert.ok(packed.after < packed.before / 10, `${packed.before} -> ${packed.after}`);
});
