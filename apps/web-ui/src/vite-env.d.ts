/// <reference types="vite/client" />

// Injected by vite `define` from the root package.json version (see vite.config.ts).
declare const __APP_VERSION__: string;

// The app's words in one language, made from words/*.json (vite-words.ts).
declare module "virtual:words/*" {
	const words: Record<string, string>;
	export default words;
}
