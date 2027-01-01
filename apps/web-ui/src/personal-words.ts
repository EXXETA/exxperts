/**
 * Words about somebody's body or mind stay in their room. The lists of rooms stand open on a desk, where others
 * look at the screen, so there such a line only says that it is personal. Found by words alone, in this page: nothing is
 * sent and nothing is kept. It takes a person and a worry in one sentence, so a study of cancer stays readable.
 */

const PERSON = "(?:i|i['’]m|i['’]ve|my|we|our|you|your|she|he|her|his|their|mum|mom|dad|mother|father|wife|husband|son|daughter|partner|has|had"
	+ "|ich|mein\\p{L}*|wir|unser\\p{L}*|du|dein\\p{L}*|dir|sie|ihr\\p{L}*|er|sein\\p{L}*|mutter|vater|frau|mann|sohn|tochter|hat|hatte"
	+ "|je|j['’]ai|mon|ma|mes|moi|tu|ton|ta|tes|vous|votre|vos|elle|il|yo|mi|mis|tengo|estoy|tienes|tiene|estás|su|io|ho|sono|sto|mio|mia|miei|ha|hai|sei|tuo|tua|eu|meu|minha|tenho|estou|você|seu|sua|ik|mijn|jij|je|jouw|heeft)";
const WORRY = "(?:lumps?|tumou?rs?|tumore|tumeur|cancer|cáncer|cancro|câncer|krebs|kanker|biops\\p{L}+|chemo\\p{L}*|metasta\\p{L}+|melanom\\p{L}*"
	+ "|breasts?|testic\\p{L}+|prostat\\p{L}*|vagin\\p{L}*|penis|erecti\\p{L}+|knoten in|bulto|nodulo|nódulo|boule (?:au|dans)"
	+ "|pregnan\\p{L}+|miscarr\\p{L}+|abortion|infertil\\p{L}+|schwanger\\p{L}*|fehlgeburt|abtreibung|enceinte|grossesse|fausse couche|avortement|embaraz\\p{L}+|aborto|incinta|gravidanza|grávida|zwanger\\p{L}*|miskraam"
	+ "|depress\\p{L}+|dépress\\p{L}+|depresi\\p{L}+|suicid\\p{L}+|suizid\\p{L}*|selbstmord\\p{L}*|self-harm|kill myself|umbringen|panic attacks?|panikattack\\p{L}+|anxiety|angststörung\\p{L}*|bipolar\\p{L}*|schizo\\p{L}+|burn-?out|anore\\p{L}+|bulimi\\p{L}+"
	+ "|hiv|aids|herpes|chlamydi\\p{L}+|syphilis|diabet\\p{L}+|epilep\\p{L}+|seizures?|dementia|demenz|alzheimer\\p{L}*|parkinson\\p{L}*"
	+ "|diagnosed|diagnosis|diagnostiziert|chest pains?|brustschmerz\\p{L}*|blood (?:pressure|tests?|results?|in my)|blutdruck|blutwerte?|bleeding(?! (?:memory|edge))|blutung\\p{L}*|rash|hautausschlag"
	+ "|antidepress\\p{L}+|medication|medikament\\p{L}*|psychiat\\p{L}+|psychother\\p{L}+|my therapist|in therapy|rehab|overdos\\p{L}+|addict(?:ed|ion)|alcoholi\\p{L}+|alkoholi\\p{L}+|süchtig)";
/** The subject of work or study, not of somebody's life. */
const A_SUBJECT = "(?:research|charity|awareness|studies|study|statistics|campaign|foundation|forschung|studie\\p{L}*|recherche|investigación|ricerca|onderzoek)";
const PERSONAL = new RegExp(`(?<![\\p{L}'’])${PERSON}(?![\\p{L}])[^.!?\\n]{0,60}?(?<!\\p{L})${WORRY}(?!\\p{L})(?!\\s+${A_SUBJECT})`, "iu");

export const isPersonal = (words: string): boolean => PERSONAL.test(words);

export const PERSONAL_LINE = "Something personal";

/** The words as a list may show them. */
export const discreet = (words: string): string => (isPersonal(words) ? PERSONAL_LINE : words);
