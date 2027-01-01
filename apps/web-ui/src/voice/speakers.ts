import type { SpokenLanguage } from "../../../web-server/src/voice-language";

/**
 * The ten speakers of the speaking model by name. The server knows them by
 * number (`id`, the setting `speaker`), and only the page gives them names.
 *
 * What is said about a voice is what was measured of it, over the same
 * sentences in English, German and French: a woman's or a man's by its median
 * pitch (165 to 215 Hz, or 90 to 137 Hz, with nothing between), warm or bright
 * by how much of its sound lies above 2 kHz, lively or even by how far its
 * pitch moves. Where the numbers say nothing, neither do the words. Measure
 * again when the model changes.
 *
 * In the order they are shown: from the highest to the lowest in each half.
 */
export type Speaker = { id: number; name: string; about: string };

export const SPEAKERS: readonly Speaker[] = [
	{ id: 1, name: "Mila", about: "Woman, bright and lively" },
	{ id: 3, name: "Clara", about: "Woman, bright and even" },
	{ id: 0, name: "Iris", about: "Woman, balanced" },
	{ id: 2, name: "Nora", about: "Woman, warm" },
	{ id: 4, name: "Elena", about: "Woman, warm and lower" },
	{ id: 5, name: "Leo", about: "Man, bright and lively" },
	{ id: 8, name: "Adam", about: "Man, warm" },
	{ id: 7, name: "Max", about: "Man, low" },
	{ id: 6, name: "Oscar", about: "Man, deep and even" },
	{ id: 9, name: "Bruno", about: "Man, deep and warm" },
];

export function speakerName(id: number): string {
	return SPEAKERS.find((speaker) => speaker.id === id)?.name ?? `Voice ${id + 1}`;
}

/** What a voice says when it is tried. */
const SAMPLES: Record<SpokenLanguage, (name: string) => string> = {
	de: (name) => `Guten Tag, ich bin ${name}. So klinge ich, wenn wir sprechen.`,
	en: (name) => `Hello, I'm ${name}. This is how I sound when we talk.`,
	fr: (name) => `Bonjour, je suis ${name}. Voici ma voix quand nous parlons.`,
	es: (name) => `Hola, soy ${name}. Así sueno cuando hablamos.`,
};

export function speakerSample(id: number, language: SpokenLanguage): string {
	return SAMPLES[language](speakerName(id));
}
