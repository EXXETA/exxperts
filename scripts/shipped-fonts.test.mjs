/**
 * A font goes out with the app only when its licence lies beside it: every font file in the repository's own folders has
 * a "<Family>-OFL.txt" in the same folder. The logo is a picture and the "xx" of the icons a drawn shape, so neither
 * needs a font. Told by the files' first bytes, whatever they are called.
 */
import assert from "node:assert/strict";
import { closeSync, existsSync, openSync, readdirSync, readSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const FONT_STARTS = new Set(["OTTO", "wOFF", "wOF2", "true", "ttcf", "\0\x01\0\0"]);

function isFont(file) {
	const start = Buffer.alloc(4);
	const fd = openSync(file, "r");
	try {
		return readSync(fd, start, 0, 4, 0) === 4 && FONT_STARTS.has(start.toString("latin1"));
	} finally {
		closeSync(fd);
	}
}

const fontsIn = (dir) => existsSync(dir) ? readdirSync(dir, { withFileTypes: true, recursive: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).filter(isFont) : [];

test("every font the app ships has its licence beside it", () => {
	const fonts = ["apps/web-ui/public", "apps/web-ui/src", "apps/desktop/assets", "docs"].flatMap((dir) => fontsIn(path.join(root, dir)));
	assert.ok(fonts.length > 0, "the check looks where the fonts are");
	const bare = fonts.filter((font) => !existsSync(path.join(path.dirname(font), `${path.basename(font).split(/[-.]/)[0]}-OFL.txt`)));
	assert.deepEqual(bare.map((font) => path.relative(root, font)), []);
});
