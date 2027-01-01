// The topic for who the person is: their work, background, skills, where they live and what they like. A room's notes
// read as one flat list without it, what is about the person mixed with what is about the room's subject. It is an
// ordinary topic of the memory file, so nothing about seeing, changing, moving or undoing a note is different under it.
//
// Pure, with no Node imports: the page reads the topic's name here.

/** The topic as the memory file and every call name it: "About you" would mean the AI there. The page shows ABOUT_SHOWN. */
export const ABOUT_TOPIC = "About the person";
export const ABOUT_SHOWN = "About you";

const plain = (title: string) => title.replace(/^[\s#*_]+|[\s*_:]+$/g, "").replace(/\s+/g, " ").toLowerCase();
const ABOUT_TITLES: ReadonlySet<string> = new Set([ABOUT_TOPIC, ABOUT_SHOWN, "About me", "About the user"].map(plain));
export const isAboutTopic = (title: string): boolean => ABOUT_TITLES.has(plain(title));

/**
 * How a note that says who the person is begins, where no one else can be meant: it names nobody and starts with the
 * verb, or with "The person". A wish or a plan ("Wants to …", "Is looking for …") is not here: it belongs to its subject.
 */
const SAYS_WHO = [
	/^(?:the )?(?:person|user)(?:['’]s)? (?!wants|plans|needs|is (?:looking|planning|waiting|working|building|preparing|going))/i,
	/^(?:is an? |(?:now )?(?:works|worked|has worked) (?:as|at|for|in|with) |(?:is called|lives|is based|grew up|was born|is from) |speaks |studied |(?:is|was) trained as |has (?:\S+ ){0,4}(?:experience|years|background|degree)\b|(?:likes|loves|enjoys|dislikes|hates|prefers) |is good at |considers \w+sel(?:f|ves) |good at )/i,
	/^(?:arbeitet (?:als|bei|in) |(?:wohnt|lebt) in |spricht |mag |bevorzugt |ist (?:von beruf |gelernte))/i,
	/^(?:trabaja (?:como|en) |vive en |habla |prefiere |le gusta )/i,
	/^(?:travaille (?:comme|chez|à) |(?:habite|vit) (?:à|en|au) |parle |préfère |aime )/i,
	/^(?:lavora (?:come|in|per) |(?:vive|abita) (?:a|in) |parla |preferisce )/i,
	/^(?:trabalha (?:como|em|na|no) |(?:mora|vive) em |fala |prefere |gosta de )/i,
	/^(?:werkt (?:als|bij|in) |woont in |spreekt |houdt van )/i,
];

/** Whether a note plainly says who the person is. `names`: what the person is called, so "Anna lives in Bern" is about Anna. */
export function saysWhoThePersonIs(text: string, names: readonly string[] = []): boolean {
	const words = text.replace(/^\s*[-*+]\s+/, "").trim();
	const named = names.filter((name) => name && words.startsWith(`${name} `)).sort((a, b) => b.length - a.length)[0];
	const said = named ? words.slice(named.length + 1) : words;
	return SAYS_WHO.some((begins) => begins.test(said));
}

const NAME_WORDS: ReadonlySet<string> = new Set("the person user their name is are was called named addressed address known referred to as uses prefers and goes by first last given full surname s heißt name der die person ist se llama nombre es la persona s'appelle nom est si chiama nome è chama heet naam".split(" "));

/** Whether a note only says what the person is called, which every room knows from Settings. */
export function saysOnlyTheName(text: string, names: readonly string[]): boolean {
	const known = new Set(names.flatMap((name) => name.toLowerCase().split(/\s+/)));
	const words = text.toLowerCase().replace(/['’]s\b/g, " s").split(/[^\p{L}'-]+/u).filter((word) => /\p{L}/u.test(word));
	return words.some((word) => known.has(word)) && words.every((word) => known.has(word) || NAME_WORDS.has(word)) && !/\d/.test(text);
}
