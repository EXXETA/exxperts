// The Office engine workers get their stand-in base address in every build,
// whatever the computer's own way of writing a path: Vite names a worker's
// input with forward slashes, Windows names the engines' folder with
// backslashes. A page module in the same build never gets it.
// Run: npm run smokes -- office-engine-base
import { buildsOfficeEngine } from "../../web-ui/vite.config.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const windowsFolder = "C:\\Users\\someone\\exxperts\\apps\\web-ui\\src\\components\\file-previews\\office\\";
const macFolder = "/Users/someone/exxperts/apps/web-ui/src/components/file-previews/office/";
const worker = (root: string) => `${root}apps/web-ui/src/components/file-previews/office/spreadsheet.worker.ts`;
const page = (root: string) => `${root}apps/web-ui/src/main.tsx`;

const cases: Array<[string, string[], string, boolean]> = [
	["a worker on Windows, named by Vite", [worker("C:/Users/someone/exxperts/")], windowsFolder, true],
	["a worker on a Mac", [worker("/Users/someone/exxperts/")], macFolder, true],
	["the page on Windows", [page("C:/Users/someone/exxperts/")], windowsFolder, false],
	["a worker with the page on Windows", [worker("C:/Users/someone/exxperts/"), page("C:/Users/someone/exxperts/")], windowsFolder, false],
	["the page on a Mac", [page("/Users/someone/exxperts/")], macFolder, false],
];
const wrong = cases.filter(([, inputs, folder, engine]) => buildsOfficeEngine(inputs, folder) !== engine).map(([what, , , engine]) => `${what}: ${engine ? "no" : "a"} stand-in base`);
assert(wrong.length === 0, wrong.join("; "));
console.log("office engine base smoke: PASS");
