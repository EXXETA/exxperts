// A question that tells nothing: "What do you know about my flat?", "Wann fährt der Zug?". The Memory tab says that a chat
// will be noted only where there may be something to note, and after such questions there almost never is.
//
// It errs toward no: one more sentence, or a question that doesn't open with a question word, may tell a fact ("My sister
// comes on Friday, what do I cook?"). A yes changes only what the tab says. The chat is learned from as ever.
//
// Pure, with no imports.

const OPENS = /^(?:(?:and|so|ok|okay|und|et|y|e|en)[,\s]+)?(?:what|when|where|who|whose|which|why|how|do you|can you tell|could you tell|was|wann|wo|wer|wessen|welche\p{L}*|warum|wieso|wie|weißt du|kannst du mir sagen|que|quoi|qu['’]|quand|où|qui|quel\p{L}*|pourquoi|comment|combien|est-ce que|qué|cuándo|cuando|dónde|donde|quién|quien|cuál|cual|por qué|cómo|como|cuánto\p{L}*|che|cosa|quando|dove|chi|quale|quali|perché|come|quanto|quanti|o que|onde|quem|qual|por que|wat|wanneer|waar|wie|welke?|waarom|hoe)(?!\p{L})/iu;
const MOST_CHARS = 160;

export function isPlainQuestion(text: string): boolean {
	const words = text.replace(/^[\s¿]+|\s+$/g, "");
	return words.length <= MOST_CHARS && /[?？]$/.test(words) && !/[.!?？:;\n]\s*\S/.test(words) && !/[,–—]/.test(words.replace(/^\S+,\s/, "")) && OPENS.test(words);
}
