import { createHash } from "node:crypto";

import { PYTHON_STARTER_SET } from "../room-box/card-text.js";
import macLock from "./starter-mac-arm64.json" with { type: "json" };
import linuxLock from "./starter-linux-x64.json" with { type: "json" };
import winLock from "./starter-win-x64.json" with { type: "json" };
import type { PythonTarget } from "./python-store.js";

/**
 * The starter set: the libraries for spreadsheets, Word, PowerPoint, PDF and
 * charts that every build of the app's Python holds in its `starter` folder,
 * installed once per build by the app's uv, never built from source, and
 * pointed at by each room's setup (room-step.ts).
 *
 * One lock per target, in uv's own lock form (pylock.toml) as JSON: each
 * package at one version, with the target's ready-built files and each file's
 * hash. Made, with the internet, from the names in PYTHON_STARTER_SET, one to a
 * line in `starter.in`, for each target and its uv platform (mac-arm64:
 * aarch64-apple-darwin; win-x64: x86_64-pc-windows-msvc; linux-x64:
 * x86_64-manylinux_2_28, the oldest system the app's own Node.js runs on):
 *   uv pip compile starter.in --format pylock.toml --generate-hashes --only-binary :all: --python-version 3.14 --python-platform <platform> --no-header -o pylock.<target>.toml
 *   python3.14 -I -c 'import json,sys,tomllib; json.dump(tomllib.load(open(sys.argv[1],"rb")), open(sys.argv[2],"w"), indent="\t", default=str); open(sys.argv[2],"a").write("\n")' pylock.<target>.toml starter-<target>.json
 * scripts/fetch-python-fixtures.mjs fetches the same files for the gates.
 */

export interface StarterLock {
	packages: { name: string; version: string; marker?: string; wheels: { url: string; size: number; hashes: { sha256: string } }[] }[];
}

export const STARTER_LOCKS: Record<PythonTarget, StarterLock> = { "mac-arm64": macLock, "win-x64": winLock, "linux-x64": linuxLock };

/** The name each library of the set is imported by. */
export const STARTER_IMPORTS: Record<(typeof PYTHON_STARTER_SET)[number], string> = {
	openpyxl: "openpyxl",
	xlsxwriter: "xlsxwriter",
	xlrd: "xlrd",
	pandas: "pandas",
	"python-docx": "docx",
	"python-pptx": "pptx",
	pypdf: "pypdf",
	pdfplumber: "pdfplumber",
	reportlab: "reportlab",
	matplotlib: "matplotlib",
	seaborn: "seaborn",
	pillow: "PIL",
	defusedxml: "defusedxml",
};

/** A short name for a lock, in its build's name: a new lock makes a new build. */
export const lockId = (lock: StarterLock): string => createHash("sha256").update(JSON.stringify(lock)).digest("hex").slice(0, 12);

/** The lock as uv's requirements: each package at its version, with only the lock's files allowed. */
export function starterRequirements(lock: StarterLock): string {
	return lock.packages
		.map(({ name, version, marker, wheels }) => [`${name}==${version}`, ...(marker ? [`; ${marker}`] : []), ...wheels.map((wheel) => `--hash=sha256:${wheel.hashes.sha256}`)].join(" "))
		.join("\n")
		.concat("\n");
}

/**
 * uv's arguments, and what its environment gains, to install the set into a
 * new build with that build's own Python, so the files and the bytecode are
 * that Python's: ready-built files only, each checked against the lock, and
 * on Windows copied, never linked.
 */
export function starterInstall(target: PythonTarget, python: string, starter: string, requirements: string): { args: string[]; env: Record<string, string> } {
	return {
		args: ["pip", "install", "--python", python, "--target", starter, "--require-hashes", "--only-binary", ":all:", "--compile-bytecode", "-r", requirements],
		env: target === "win-x64" ? { UV_LINK_MODE: "copy" } : {},
	};
}

/** Python that tells, without running any of the set's code, which of the names given after the set's folder it can't find there. */
export const FIND_SCRIPT = "import importlib.util, sys\nsys.path.insert(0, sys.argv[1])\nmissing = [name for name in sys.argv[2:] if importlib.util.find_spec(name) is None]\nprint(' '.join(missing))\nsys.exit(1 if missing else 0)\n";
