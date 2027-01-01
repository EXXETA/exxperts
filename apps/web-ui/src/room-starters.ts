import { shownRoomName } from "../../web-server/src/room-name";

/**
 * What an empty room offers to begin with. Each title names what the person gets, since it stands alone on the page and
 * they may never have used such an app. Picked by what the room is for: its name says it, or its notes. No AI is asked,
 * so it shows at once and costs nothing. A room that says nothing gets the ones that fit anybody.
 */
export interface RoomStarter {
	kind: "look" | "write" | "plan";
	title: string;
	sub: string;
	/** What goes in the message box, for the person to read and send. */
	words: string;
}

type Three = readonly [RoomStarter, RoomStarter, RoomStarter];

const look = (title: string, words: string, sub = "Looked up on the web, with the sources"): RoomStarter => ({ kind: "look", title, sub, words });
const write = (title: string, words: string, sub = "A draft you can change"): RoomStarter => ({ kind: "write", title, sub, words });
const plan = (title: string, words: string, sub = "Step by step, with dates"): RoomStarter => ({ kind: "plan", title, sub, words });

const SOURCES = "Name your sources.";
const ASK_FIRST = "Ask me first what you need to know.";
const GAP = "Leave a gap where you need something from me.";

/** "cook*" is every word that begins so, "*umzug*" every word with it in it. */
const says = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.trim().split(/\s+/).map((word) => word.replace(/\*/g, "\\p{L}*").replace(/_/g, "\\s+")).join("|")})(?![\\p{L}\\p{N}])`, "iu");

interface Subject {
	is: string;
	/** Words that say it in a name and in a note. */
	says?: RegExp;
	/** Words that say it in a name alone: a note says "Book the hall" or "the dog needs a walk" in any room. */
	named?: RegExp;
	offers: (room: string) => Three;
}

const remindOfABill = write("Remind someone of a bill", `Write a short, friendly reminder for a bill that hasn't been paid. ${GAP}`);
const meetAClient = look("Get a page on a client before we meet", `Look up a company I'm about to meet: what it does, how it is doing, and what was in the news lately. ${SOURCES} The company is: `);
const statusReport = write("Write a one-page status report", `Write a status report of one page: what is done, what comes next, and what is stuck. Ask me first for the facts. ${GAP}`, "Done, next and stuck, for you to change");
const weekInOrder = plan("Put my week in order", "Help me put my week in order: what matters most, what can wait, and what I should hand on. This is on my list: ", "What matters, what can wait");

const LANGUAGE = says("languages? spanish french german italian portuguese dutch english japanese chinese sprachen? spanisch französisch deutsch italienisch portugiesisch englisch japanisch langues? espagnol allemand anglais italien idiomas? español francés alemán inglés lingu[ae] spagnolo francese tedesco inglese");
const aLanguage: Three = [
	plan("Practise a short talk", "Practise a language with me in a short talk. Ask one thing at a time, and after each answer tell me what to say better. Ask me first which language, and how much of it I know.", "One question at a time, put right"),
	write("Teach me ten useful words", "Teach me ten useful words in the language I'm learning, each in a short sentence, then ask me for them. Ask me first which language, and what I need it for.", "In short sentences, then a quiz"),
	look("Find something easy to read", `Look up three things on the web that are easy to read in the language I'm learning. Ask me first which language, and how much of it I know. ${SOURCES}`),
];

/** A place with a time is a trip: "Paris in May", "Rom 2027". A place alone may be an office or a person. */
const PLACES = "amsterdam andalusia athens athen australia austria bali barcelona berlin bologna bordeaux brittany brussels budapest canada copenhagen corsica costa_rica crete croatia dublin edinburgh egypt england florence france greece hamburg iceland ireland istanbul italy italien japan kreta kroatien kyoto lisbon lissabon lisboa london londres madeira madrid mailand mallorca marrakech mexico milan morocco munich münchen naples new_york norway norwegen oslo paris porto portugal prague prag provence rome rom roma sardinia sardinien schottland scotland seville sicily sizilien spain spanien stockholm sweden schweden switzerland thailand tokyo tuscany toskana turkey valencia venice venedig vienna vietnam wien zurich zürich".split(" ").join("|");
const PLACE_AND_TIME = says(`(?:${PLACES})_(?:(?:(?:in|im|en|à|a)_)?(?:the_|der_)?(?:january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|autumn|fall|winter|januar|februar|märz|mai|juni|juli|oktober|dezember|frühling|sommer|herbst|juin|juillet|août|mayo|junio|julio|agosto|maggio|giugno|luglio)|20\\d\\d)`);

/**
 * What rooms are often for, by the words for it in the languages people name rooms in. The first that fits counts: costs and
 * clients come first, because they turn the word beside them ("Travel expenses", "Client dinner"), then the narrow before the wide.
 */
const SUBJECTS: readonly Subject[] = [
	{
		is: "costs",
		named: says("costs? expenses? (?<=\\p{L}_)budgets? bookkeeping accounting *kosten ausgaben spesen buchhaltung frais dépenses coûts? comptabilité gastos costes contabilidad spese costi contabilità despesas custos contabilidade uitgaven boekhouding"),
		offers: (room) => [
			plan("Put the costs in a table", `Help me put the costs for “${room}” in a table: what for, how much, when, and the total. Ask me first for the numbers.`, "What for, how much, and the total"),
			look("Find out what others pay", `Look up what costs like those in “${room}” usually are, and where people save. Ask me first what it is about and where. ${SOURCES}`),
			remindOfABill,
		],
	},
	{
		is: "clients",
		named: says("clients?(?!_reports?) customers? vendors? suppliers? kund(?:e|in|en) kunden* lieferant* clientes? clienti fournisseurs? proveedor* fornitor* fornecedor* klant klanten leverancier*"),
		offers: () => [meetAClient, statusReport, weekInOrder],
	},
	{
		is: "moving",
		named: says("move moving(?!_averages?|_targets?)"),
		says: says("house_move home_move moving_house moving_home relocation *umzug* umziehen déménagement déménager mudanza trasloco mudança verhuizing verhuizen new_flat new_apartment new_house neue_wohnung"),
		offers: () => [
			plan("Plan the move, week by week", `Help me plan my move, week by week and with dates, from giving notice to the first night. ${ASK_FIRST}`),
			look("Compare three moving companies", `Look up three moving companies on the web and compare them in a table: price, what is included, and what people complain about. Ask me first where I move from and to. ${SOURCES}`),
			write("Write the letter that ends the lease", `Write a short, polite letter to my landlord that ends my lease. ${GAP}`),
		],
	},
	{
		is: "renting",
		named: says("lease leases tenancy landlord rent rental_contract rental_agreement mietvertrag* miete mieter vermieter* mietwohnung loyer propriétaire alquiler casero affitto aluguel huur huurcontract"),
		offers: () => [
			write("Write to my landlord", `Write a short, polite letter to my landlord. Ask me first what it is about: ending the lease, a repair, or the rent. ${GAP}`),
			look("Find out what the rules are", `Look up what the law says about a lease like mine: how much notice, the deposit, and who pays for repairs. Ask me first which country I live in. ${SOURCES}`),
			plan("Plan the lease up to its last day", `Help me plan what is to be done for my lease, with dates: letters, handing over the keys, and the deposit. ${ASK_FIRST}`, "Letters, keys and deposit, with dates"),
		],
	},
	{
		is: "renovation",
		says: says("renovat* renovier* *umbau* rénovation* travaux reforma reformas ristruttura* verbouwing* remodel* diy"),
		offers: () => [
			plan("Plan the work in the right order", `Help me plan the work at home in the right order, with dates and what each step waits for. ${ASK_FIRST}`),
			write("Ask a builder for a quote", `Write a short mail that asks a builder for a quote: what is to be done, by when, and what the quote should list. ${GAP}`),
			look("Find out what it usually costs", `Look up what work like mine usually costs and what makes it dearer. Ask me first what I want done and where. ${SOURCES}`),
		],
	},
	{
		is: "travel",
		named: PLACE_AND_TIME,
		says: says("trip trips travel* holiday holidays vacation* offsite retreat journey reise reisen reiseplan* dienstreise* weltreise* *urlaub* ferien *ausflug* voyage* vacances viaje* vacaciones viaggi* vacanz* viagem viagens férias reis reizen vakantie*"),
		offers: (room) => [
			plan("Plan the trip, day by day", `Help me plan “${room}”, day by day and with dates. ${ASK_FIRST}`),
			look("Compare three places to stay", `Look up places to stay for “${room}” on the web and compare three in a table: price, how to get there, and what people complain about. Ask me first where, when and for how many. ${SOURCES}`),
			write("Write the mail to everyone who comes", `Write a short, friendly mail to the people who come along to “${room}”: when, where and what to bring. ${GAP}`),
		],
	},
	{
		is: "fitness",
		says: says("fitness gym workout* running(?!_the) marathon* yoga *lauftraining* krafttraining musculation entrenamiento allenament* treino* hardlopen"),
		offers: () => [
			plan("Plan four weeks of training", "Help me plan four weeks of training, day by day. Ask me first what I want to reach, how often I can train and what hurts."),
			look("Find a warm-up of ten minutes", `Look up a good ten-minute warm-up for what I do, step by step. Ask me first what that is. ${SOURCES}`),
			write("Set up a training log", "Set up a short training log I can fill in here: the date, what I did and how it felt.", "A table to fill in as you go"),
		],
	},
	{
		is: "pets",
		named: says("(?<!hot_)dogs? puppy cats? kitten pets? hund hunde welpe katzen? haustiere? chiens? chiot perros? gatos? mascotas? cane cani gatt[oi] cachorro hond honden kat katten"),
		offers: () => [
			plan("Plan the week with my pet", "Help me plan the week with my pet: food, time outside, and what is due. Ask me first what animal it is, how old, and who helps.", "Food, time outside, what is due"),
			look("Compare three vets near me", `Look up three vets near me and compare them in a table: opening hours, what they treat, and what people say. Ask me first where I live and what animal it is. ${SOURCES}`),
			write("Write notes for a sitter", `Write a page for the person who looks after my pet while I'm away: food, habits, and who to call. ${GAP}`),
		],
	},
	{
		is: "cooking",
		says: says("cook cooks cooking cookbooks? recipe* meal meals dinner* lunch* kitchen baking food koch* *rezept* küche backen essen abendessen mittagessen cuisine recettes? repas cocina receta* comida* cucina ricett* cozinha receita* koken recept* keuken"),
		offers: () => [
			plan("Plan this week's dinners", "Plan dinners for this week, with one shopping list for all of them. Ask me first who eats with me and what we don't eat.", "With one shopping list"),
			look("Find three quick dinners", `Look up three dinners on the web that take under half an hour. Ask me first what I don't eat. ${SOURCES}`),
			write("Write down a recipe of mine", "Help me write down a recipe of mine in clear steps, with what it needs. This is how I make it: ", "In clear steps, from how you tell it"),
		],
	},
	{
		is: "garden",
		says: says("garden* garten* schrebergarten* balcony balkon jardin* giardin* jardim tuin* allotment"),
		offers: () => [
			plan("Plan the garden, month by month", "Help me plan what to sow, plant and cut, month by month. Ask me first what grows there, how much sun it gets and where I live.", "What to do, and when"),
			look("Find plants that suit the place", `Look up five plants that suit my place and need little care. Ask me first about sun, soil and where I live. ${SOURCES}`),
			write("Keep a list of what grows where", "Set up a short list of what grows where, with when I planted it and what it needs. I'll tell you what is there: ", "From how you tell it"),
		],
	},
	{
		is: "new job", // not shown
		named: says("new_job new_role neuer_job neue_stelle neue_arbeit nouveau_travail nouveau_poste nuevo_trabajo nuovo_lavoro novo_emprego nieuwe_baan"),
		offers: () => [
			plan("Plan my first thirty days", "Help me plan my first thirty days in a new job, week by week: who to meet, what to learn, and what to get done. Ask me first what the job is and when I start.", "Week by week, from the first day"),
			write("Introduce myself to the team", `Write a short, friendly message that introduces me to my new team. ${GAP}`),
			look("Find out how the company is doing", `Look up the company I'm joining: what it does, how it is doing, and what was in the news lately. ${SOURCES} The company is: `),
		],
	},
	{
		is: "job search", // not shown
		says: says("job_search job_hunt career* cv resume bewerbung* jobsuche stellensuche candidatures? empleo candidatur* emprego sollicit*"),
		offers: () => [
			write("Write a cover letter", `Write a cover letter of half a page that sounds like me. Ask me first for the advert and what I have done. ${GAP}`),
			plan("Get ready for an interview", "Help me get ready for an interview: the questions they are likely to ask, and good answers from what I have done. Ask me first for the advert.", "Likely questions, and your answers"),
			look("Find out how a company treats its people", `Look up a company I may apply to: what it does, how it is doing, and what people who work there say. ${SOURCES} The company is: `),
		],
	},
	{
		is: "taxes",
		named: says("tax taxes tax_return steuer steuern steuererklärung* impôts impuestos tasse impostos belasting*"),
		offers: () => [
			plan("List what I need for the return", "Help me list the papers I need for my tax return, with what each is for and where to get it. Ask me first which country and year it is, and how I earn my money.", "The papers, and where to get them"),
			look("Find out what I can deduct", `Look up what people in my place can usually deduct from their taxes. Ask me first which country and year it is, and how I earn my money. ${SOURCES}`),
			write("Write to the tax office", `Write a short, polite letter to the tax office. Ask me first what it is about: more time, a question, or a mistake. ${GAP}`),
		],
	},
	{
		is: "money",
		says: says("budget* money finance* financial tax taxes invoice* steuer steuern steuererklärung* *finanzen* rechnung* geld impôts factures? argent dinero impuestos facturas soldi tasse fattur* dinheiro impostos belasting* facturen"),
		offers: () => [
			plan("Make a budget for a month", "Help me make a budget for one month, in a table: what comes in, what goes out for sure, and what is left. Ask me first for the numbers.", "What comes in, goes out and is left"),
			look("Compare three savings accounts", `Look up three savings accounts on the web and compare them in a table: interest, costs and how fast I get at my money. Ask me first which country I live in. ${SOURCES}`),
			remindOfABill,
		],
	},
	{
		is: "school evening", // not shown
		named: says("parents?['’]?_(?:evening|night|meeting) parent-teacher* pta elternabend* elternsprechtag* elternrat elternbeirat* elternvertret* réunion_parents* reunión_de_padres ouderavond*"),
		offers: () => [
			plan("Get ready for the parents' evening", "Help me get ready for a parents' evening: what to ask, what to bring up, and what to find out before. Ask me first about the class and what is on my mind.", "What to ask, and what to bring up"),
			write("Write to the other parents", `Write a short, friendly message to the other parents of the class. ${GAP} It is about: `),
			write("Turn my notes into a summary", "Turn my notes from the evening into a short summary with who does what. These are my notes: ", "With who does what"),
		],
	},
	{
		is: "music",
		named: says("guitar piano violin drums cello singing choir music gitarre klavier geige schlagzeug singen chor musik guitare violon chant musique guitarra batería música chitarra pianoforte musica gitaar viool muziek"),
		offers: () => [
			plan("Plan two weeks of practice", "Help me plan two weeks of practice, a little each day. Ask me first what I play, how long I have played, and what I want to be able to play.", "A little each day"),
			look("Find three pieces at my level", `Look up three pieces that fit my level and say for each what makes it easy or hard. Ask me first what I play and what I like to hear. ${SOURCES}`),
			write("Set up a practice log", "Set up a short practice log I can fill in here: the date, what I practised, and what to do next time.", "A table to fill in as you go"),
		],
	},
	{
		is: "learning",
		named: says("course courses course_work"),
		says: says("study studies studying learn* exam exams school university thesis homework lernen studium *prüfung* schule uni examens? étud* estudi* examen exámenes curso scuola esam* studiare estudo* studie* leren tentamen*"),
		offers: (room) => LANGUAGE.test(room) ? aLanguage : [
			plan("Plan the weeks to an exam", "Help me plan what to study, week by week, up to the exam. Ask me first when it is, what it covers and how much time I have.", "Week by week, up to the day"),
			look("Get something explained, with sources", `Explain something to me in plain words, with one example, and tell me where I can read more. ${SOURCES} I want to understand: `),
			write("Make me a quiz", "Ask me ten questions, one at a time, and tell me after each what was right. The subject is: ", "Ten questions, one at a time"),
		],
	},
	{
		is: "books",
		named: says("book lecture lectures"),
		says: says("books reading *bücher* buch lesen livres libros lectura libri lettura livros leitura boeken lezen book_club"),
		offers: () => [
			look("Find three books like one I love", `Look up three books like one I love and say for each why it fits, without giving the end away. ${SOURCES} The book is: `),
			plan("Pick what to read next", "Help me pick what to read next, three books in order. Ask me first what I liked lately and how much time I have.", "Three books, in order"),
			write("Write down what I thought of a book", "Help me write down what I thought of a book, in five sentences I'll still understand in a year. The book is: ", "Short, for later"),
		],
	},
	{
		is: "celebration",
		says: says("birthday* (?<!first_|third_)party parties baby_shower wedding* *geburtstag* *hochzeit* fest feier anniversaire* mariage* cumpleaños boda* fiesta* compleann* matrimonio aniversário* casamento* verjaardag* bruiloft*"),
		offers: () => [
			plan("Plan the party, from today to the day", `Help me plan the party, from today up to the day itself, with dates and who does what. ${ASK_FIRST}`),
			write("Write the invitation", `Write a short, warm invitation: when, where, and by when to answer. ${GAP}`),
			look("Compare three places for the party", `Look up three places for a party and compare them in a table: price, how many people fit, and what people complain about. Ask me first where, when and for how many. ${SOURCES}`),
		],
	},
	{
		is: "baby",
		named: says("baby babys? newborn bébé bebé bebê neonato"),
		offers: () => [
			plan("Make a list of what we need", "Help me make a list for the baby: what we need, what can wait, and what we can borrow. Ask me first how old the baby is and what we have.", "What we need, what can wait"),
			look("Get a baby question answered", `Look something up about babies, and keep to health services and doctors. ${SOURCES} I want to know: `),
			write("Set up a log for the day", "Set up a short log for the baby's day that I can fill in here: sleep, food, and anything new.", "A table to fill in as you go"),
		],
	},
	{
		is: "family",
		says: says("family kindergarten* kids child children *familie* kinder enfants famille familia niños hijos famiglia bambini família crianças gezin kinderen"),
		offers: () => [
			plan("Plan a day out for everyone", "Help me plan a day out for the family, hour by hour, with something for bad weather too. Ask me first how old everyone is and where we live.", "Hour by hour, with a plan for rain"),
			look("Find something to do this weekend", `Look up five things to do with children near me this weekend, with times and prices. Ask me first where we live and how old they are. ${SOURCES}`),
			write("Write to the school", `Write a short, friendly mail to my child's school. ${GAP} It is about: `),
		],
	},
	{
		is: "software",
		named: says("code app apps bug bugs"),
		says: says("coding software developer* development programming website* webseite* api backend frontend softwareentwicklung* programmier* logiciel* desarrollo sviluppo ontwikkeling"),
		offers: () => [
			plan("Break a feature into small steps", "Help me break a feature into small steps that each work on their own, with how to check each one. The feature is: ", "Each one small, and how to check it"),
			look("Compare three libraries", `Look up three libraries for one job and compare them in a table: how alive each is, its size, its licence, and what people complain about. ${SOURCES} The job is: `),
			write("Write a clear bug report", `Write a clear bug report: what I did, what I expected, what happened, and how to see it again. ${GAP}`),
		],
	},
	{
		is: "work",
		says: says("client clients customer* report reports work office team teams meeting* sales marketing business company project projects kunden* *projekt* *arbeit* büro *berichte? *besprechung* travail bureau réunions? projets? rapports? cliente* trabajo oficina proyecto* informes? lavoro ufficio progett* clienti trabalho escritório projeto* relatório* werk kantoor klant* projecten rapport*"),
		offers: () => [statusReport, meetAClient, weekInOrder],
	},
	{
		is: "health",
		named: says("health(?!_insurance) doctors? gesundheit arzt ärzt* arzttermin* santé médecin salud médico salute medico saúde gezondheid dokter huisarts"),
		offers: () => [
			plan("Get ready for an appointment", "Help me get ready for a doctor's appointment: what to tell, in a few lines, and what to ask. Ask me first what it is about.", "What to tell, and what to ask"),
			look("Get a medical word in plain words", `Explain a medical word to me in plain words, and tell me what to ask my doctor about it. Keep to health services and doctors. ${SOURCES} The word is: `),
			write("Set up a log of how I feel", "Set up a short log I can fill in here: the date, how I feel, and what may have to do with it.", "A table to fill in as you go"),
		],
	},
	{
		is: "car",
		named: says("(?<!rental_|hire_)cars?(?!_rentals?|_hire|_insurance) auto autos voitures? coche coches macchina carro"),
		offers: () => [
			plan("Plan what the car needs", "Help me plan what my car needs this year, with dates: checks, tyres, insurance. Ask me first how old it is and what was done last.", "Checks, tyres and insurance, with dates"),
			look("Compare three garages near me", `Look up three garages near me and compare them in a table: prices, what they do, and what people complain about. Ask me first where I live and what car it is. ${SOURCES}`),
			write("Ask a garage for a quote", `Write a short mail that asks a garage for a quote: the car, what is wrong, and by when I need it. ${GAP}`),
		],
	},
	{ is: "languages", named: LANGUAGE, offers: () => aLanguage },
];

/** A room about a loss gets no cheerful guess ("Lost cat", "Funeral for Oma"), only its own name. */
const A_LOSS = says("lost loss died dead death funeral* grief miscarriage hospice beerdigung* trauer* tod gestorben verstorben* fehlgeburt décès deuil obsèques funérailles muerte luto duelo funerale* lutto morte overleden rouw* begrafenis*");

/** Words that say nothing about what a room is for: a name made of nothing else says nothing. */
const SAYS_NOTHING = says("a the my me main first new test* general allgemein* personal private privat* chat room raum zimmer assistant assistent* misc* stuff other notes notizen everything alles default demo hello scratch playground sandbox ideas mein* neu* erster \\d+");

const ANYBODY: Three = [
	plan("Plan a dinner for eight on a budget", "Help me plan a dinner for eight on a budget: the menu, one shopping list with prices, and what to cook when. Ask me first what nobody eats and what it may cost.", "The menu, a shopping list, and what to cook when"),
	look("Compare three e-bikes in a table", `Look up three good e-bikes on the web and compare them in a table: price, how far they go, and what people complain about. Ask me first what I need one for. ${SOURCES}`),
	write("Write a mail that cancels a contract", `Write a short, friendly mail that cancels a contract. ${GAP}`),
];

/** The room's name inside a sentence the person will send: one line, no longer than a name is. */
const inWords = (name: string): string => { const line = name.replace(/[“”"\s]+/g, " ").trim(); return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line; };

const forName = (room: string): Three => [
	plan("Make a one-page plan with dates", `Make a one-page plan for “${room}”, with dates: what to do first, and what can wait. ${ASK_FIRST}`, "What to do first, and what can wait"),
	look("Find an answer, with its sources", `Find something out on the web for “${room}”. ${SOURCES} I want to know: `),
	write("Write a mail, ready to send", `Write a short, friendly mail about “${room}”. ${GAP}`, `About ${room}, a draft you can change`),
];

/** The subject at least half of the notes speak of. One stray word in one of many notes makes no cooking room. */
function subjectOf(notes: readonly string[]): Subject | undefined {
	const [best] = SUBJECTS.map((subject) => ({ subject, count: notes.filter((note) => subject.says?.test(note)).length })).filter(({ count }) => count > 0 && count * 2 >= notes.length).sort((a, b) => b.count - a.count);
	return best?.subject;
}

/** Three ways to begin in this room, the ones that fit it best. `notes`: what it knows and what is open there, a line each. */
export function roomStarters(name: string, notes: readonly string[]): Three {
	const room = inWords(shownRoomName(name));
	if (A_LOSS.test(room)) return forName(room);
	const subject = SUBJECTS.find((one) => one.says?.test(room) || one.named?.test(room)) ?? subjectOf(notes);
	if (subject) return subject.offers(room);
	return room.split(/[\s\-_,.&/]+/).every((word) => !word || SAYS_NOTHING.test(word)) ? ANYBODY : forName(room);
}
