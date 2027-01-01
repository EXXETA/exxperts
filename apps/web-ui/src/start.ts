// The page's first file. The words come before every other file of the page (words.ts), and those before the first
// drawing. The page's own files are on their way meanwhile (preloadMain in vite-words.ts), so English loses no time.
import "./page-key";
import { startWords } from "./words-load";

/** As a script of the page's own: the page then counts as loaded once main has run, and not before a key press is heard. */
function runMain(): void {
	const built = document.querySelector<HTMLLinkElement>("link[data-main]")?.href;
	if (!built) return void import("./main");
	const script = document.createElement("script");
	script.type = "module";
	script.crossOrigin = "anonymous";
	script.src = built;
	document.head.append(script);
}

void startWords().then(runMain);
