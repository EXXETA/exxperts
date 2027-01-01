import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { VoiceModel } from "./voice.js";

/**
 * The better listening model, for the computers that are fast enough for it.
 *
 * Everybody gets FastConformer. Parakeet Ultra makes far fewer mistakes, but
 * is seven times as large and needs a graphics chip to keep up with someone
 * who speaks, so it is only offered on Macs with an Apple chip, in Settings,
 * Voice, and never fetched unasked. FastConformer stays beside it: it takes
 * over whenever this one doesn't start, is too slow or breaks off.
 *
 * It runs on an engine of its own, transcribe.cpp. That comes with it from npm
 * rather than with the app, which every other computer would carry for nothing.
 */

const NPM = "https://registry.npmjs.org";

export const BETTER_LISTENING: VoiceModel = {
	id: "parakeet-ultra",
	name: "Parakeet Ultra",
	blurb: "Turns what you say into text with fewer mistakes, on Macs with an Apple chip.",
	kind: "speech-in-better",
	languages: 25,
	// One revision, not "main": the file behind this address never changes.
	url: "https://huggingface.co/handy-computer/parakeet-ultra-gguf/resolve/39eeb55181f0d354fd934f06e92fd8d5037fed8e/parakeet-ultra-Q8_0.gguf",
	sha256: "007a59761e9258779f189df396b50d12b83bb5b79e66df4b955c230d2f2a0a59",
	bytes: 740_363_168,
	dir: "parakeet-ultra",
	single: "parakeet-ultra-Q8_0.gguf",
	files: ["parakeet-ultra-Q8_0.gguf", "engine/node_modules/transcribe-cpp/dist/index.js"],
	// Taken only with exactly this content. The four belong together: a newer one is a change here, after a call was tried with it.
	engine: [
		{ name: "transcribe-cpp", url: `${NPM}/transcribe-cpp/-/transcribe-cpp-0.6.0.tgz`, sha256: "8f98b078bb878e515b75464549de61a2c2334956b7b66acf09c35282a22c4633", bytes: 63_766 },
		{ name: "@transcribe-cpp/darwin-arm64-metal", url: `${NPM}/@transcribe-cpp/darwin-arm64-metal/-/darwin-arm64-metal-0.6.0.tgz`, sha256: "d55dee6c7b9fcf7e3389476c85e3d3bc127b3dcdbae6ea8fef2a2b5415060052", bytes: 2_907_098 },
		{ name: "koffi", url: `${NPM}/koffi/-/koffi-3.5.1.tgz`, sha256: "e12040e2224a40a01f8422fd2c7d9333dbd4757f935dc09974024af510b74f93", bytes: 323_549 },
		{ name: "@koromix/koffi-darwin-arm64", url: `${NPM}/@koromix/koffi-darwin-arm64/-/koffi-darwin-arm64-3.5.1.tgz`, sha256: "6ecf86348be5302bb2edc6c1defc03daffb392e7212ee0512715485ffaae2040", bytes: 514_563 },
	],
};

export function betterListeningFits(platform: string = process.platform, arch: string = process.arch): boolean {
	return platform === "darwin" && arch === "arm64";
}

/** npm keeps a package in one folder of its archive, whose name says nothing. */
export async function unpackEngine(archive: string, into: string, stop: AbortSignal): Promise<void> {
	await promisify(execFile)("tar", ["-xzf", archive, "--strip-components=1", "-C", into], { signal: stop });
}

/** What the models' process answers when this computer can't keep up (voice-worker.mjs). */
const TOO_SLOW = "too slow";

export type BetterTrouble = "slow" | "failed";
/** Why it isn't used although it is here. Tried again after a restart, or when it was fetched anew. */
let trouble: BetterTrouble | null = null;

export const betterTrouble = (): BetterTrouble | null => trouble;

export function giveUpOnBetter(error: unknown): void {
	trouble = (error as Error)?.message === TOO_SLOW ? "slow" : "failed";
}

export function tryBetterAgain(): void {
	trouble = null;
}
