import type { SpokenLanguage } from "../../../web-server/src/voice-language";
import { fetchJson } from "../api";
import type { VoiceFailure } from "./microphone";
import { t } from "../words";

/**
 * A conversation whose connection drops: whoever isn't looking would talk to a
 * wall. This tells when that is so, what is said about it, and how long the
 * voice tries again before it gives up.
 */

type Lines<T = string> = Record<SpokenLanguage, T>;

export const LINK_LOST: Lines = { en: "I've lost the connection. I'll keep what you say.", de: "Die Verbindung ist weg. Ich merke mir, was du sagst.", fr: "J'ai perdu la connexion. Je garde ce que tu dis.", es: "He perdido la conexión. Guardo lo que digas." };
export const LINK_BACK: Lines = { en: "I'm back.", de: "Ich bin wieder da.", fr: "Je suis de retour.", es: "Ya estoy de vuelta." };
/** Of an answer that was cut short by it. */
export const HAS_ANSWER: Lines = { en: "I have the answer. Say “go on”, and I'll read it.", de: "Ich habe die Antwort. Sag „weiter“, dann lese ich sie vor.", fr: "J'ai la réponse. Dis « continue », et je la lis.", es: "Tengo la respuesta. Di «sigue» y la leo." };
export const NOT_READY: Lines = { en: "The room isn't ready yet. I'll pass it on as soon as it is.", de: "Der Raum ist noch nicht so weit. Ich gebe es dann weiter.", fr: "Le salon n'est pas encore prêt. Je transmets dès qu'il l'est.", es: "La sala aún no está lista. Se lo paso en cuanto pueda." };
export const DIDNT_WORK: Lines = { en: "That didn't work. The reason is in the chat.", de: "Das hat nicht geklappt. Der Grund steht im Chat.", fr: "Ça n'a pas marché. La raison est dans le chat.", es: "No ha funcionado. El motivo está en el chat." };

export const NO_ANSWER: Lines = { en: "I didn't get an answer. Please try again.", de: "Es kam keine Antwort. Versuch es bitte noch einmal.", fr: "Je n'ai pas eu de réponse. Réessaie, s'il te plaît.", es: "No ha llegado respuesta. Inténtalo otra vez." };

export const CONNECTION_LOST: VoiceFailure = { code: "connection", message: t("The connection to exxperts was lost.") };

/** Away for this long, it is no blip. */
const LOST_MS = 1500;
const LOOK_MS = 400;
/** The app is asked this often whether it is there, and has this long to say so. */
const ASK_MS = 3000;
const ANSWERS_WITHIN_MS = 2500;

/** An AI on this computer answers without the internet. */
async function answersHere(provider: string): Promise<boolean> {
	const { gateways } = await fetchJson<{ gateways?: Array<{ providerId?: string; baseUrl?: string }> }>("/api/persistent-agent-ai-profiles/gateways");
	const address = gateways?.find((gateway) => gateway.providerId === provider)?.baseUrl;
	return !!address && /^(?:localhost|\[::1\]|127\.\d+\.\d+\.\d+)$/.test(new URL(address).hostname);
}

/** Tells when what is said no longer reaches the room's AI, and when it does again. Returns how to stop. */
export function watchLink(room: { linked(): boolean; provider: string }, onLink: (there: boolean) => void): () => void {
	let here = false;
	let there = true;
	let goneSince = 0;
	/** The app itself answers. A connection can hang without ever breaking, as when a phone leaves its Wi-Fi. */
	let answers = true;
	let asking = false;
	let askedAt = performance.now();
	const ask = () => {
		asking = true;
		askedAt = performance.now();
		void fetch("/api/voice/settings", { cache: "no-store", signal: AbortSignal.timeout(ANSWERS_WITHIN_MS) }).then(() => true, () => false).then((yes) => { answers = yes; asking = false; });
	};
	void answersHere(room.provider).then((yes) => { here = yes; }, () => {});
	const timer = window.setInterval(() => {
		if (!asking && performance.now() - askedAt > (answers && navigator.onLine !== false ? ASK_MS : LOOK_MS)) ask();
		const now = answers && room.linked() && (navigator.onLine !== false || here);
		if (now) goneSince = 0;
		else goneSince ||= performance.now();
		const isThere = now || (there && performance.now() - goneSince < LOST_MS);
		if (isThere === there) return;
		there = isThere;
		onLink(there);
	}, LOOK_MS);
	return () => window.clearInterval(timer);
}

/** Between the tries for one sentence whose sound didn't come. */
const TRY_AGAIN_MS = [400, 1000, 2000];
/** Without one sentence for this long the voice is gone, and the conversation ends with the reason. */
export const LASTING_MS = 30_000;
/** Later than this nobody remembers what the sentence belonged to: the rest is read on a word. */
const WAITS_MS = 60_000;
/** The server answers but can't speak: a deleted model doesn't come back by itself. */
const REFUSED_IN_A_ROW = 3;

/** What to do about a sentence that can't be said: try again after so many ms, go on without it, or end. */
export class VoiceTries {
	private since = 0;
	private left = 0;

	/** `gone`: the whole connection is known to be, so the sentence waits for it, and the answer goes on where it was. */
	failed(failure: VoiceFailure, tries: number, gone = false, now = performance.now()): number | "skip" | "end" {
		this.since ||= now;
		const link = failure.code === CONNECTION_LOST.code;
		if (link && gone) return now - this.since < WAITS_MS ? TRY_AGAIN_MS[1] : "skip";
		if (tries <= (link ? TRY_AGAIN_MS.length : 1)) return TRY_AGAIN_MS[tries - 1];
		this.left++;
		if (link ? now - this.since > LASTING_MS && this.left > 1 : this.left >= REFUSED_IN_A_ROW) return "end";
		return "skip";
	}

	/** One was said. */
	worked(): void {
		this.since = this.left = 0;
	}
}
