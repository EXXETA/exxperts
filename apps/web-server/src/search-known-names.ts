/**
 * Names everybody knows: countries, large towns, makers of things, and what people do in their free time. They stand in
 * any file and in the notes of any room, and most searches made for somebody hold one: "weather in Lisbon", "jazz in
 * Basel", "Miele W1 manual". A question for each would teach people to press yes unread (search-everyday-words.ts).
 *
 * Left out on purpose, so that they ask: villages and small towns, which say where somebody lives; names that people bear
 * too, such as Sydney, Florence or Jordan; banks, insurers, parties, churches and makers of medicine.
 * Without accents and capitals, as `fold` in carried-words.ts leaves them.
 */
const KNOWN = new Set(`
swiss german french italian spanish english british american dutch belgian austrian portuguese danish swedish norwegian finnish polish czech greek turkish japanese chinese korean indian thai vietnamese mexican european asian african irish scottish welsh croatian hungarian
schweizer deutsch deutsche deutscher englisch franzosisch italienisch spanisch amerikanisch osterreichisch japanisch chinesisch suisse suisses allemand francais francaise anglais italien italienne espagnol svizzero tedesco francese inglese italiano spagnolo suizo aleman frances ingles espanol
europe europa asia asien asie africa afrika afrique america amerika amerique alps alpen alpes alpi mediterranean mittelmeer mediterranee atlantic pacific scandinavia skandinavien tuscany toskana toscane toscana provence bavaria bayern bretagne normandie sicily sizilien sicilia sardinia sardinien sardegna corsica korsika corse mallorca crete kreta tenerife teneriffa bali england scotland schottland ecosse wales usa
zurich basel bale bern berne geneva geneve genf lausanne lucerne luzern winterthur lugano gallen fribourg freiburg neuchatel chur ticino tessin valais wallis graubunden engadin
berlin hamburg munich munchen cologne koln frankfurt stuttgart dusseldorf leipzig dresden hannover nurnberg nuremberg bremen dortmund essen bonn mannheim karlsruhe heidelberg vienna wien salzburg innsbruck graz linz bregenz
paris lyon marseille toulouse bordeaux nantes strasbourg lille montpellier nice grenoble colmar annecy brussels brussel bruxelles antwerp antwerpen ghent bruges amsterdam rotterdam utrecht hague eindhoven luxembourg
london manchester birmingham liverpool edinburgh glasgow bristol leeds oxford cambridge dublin belfast cardiff copenhagen kopenhagen stockholm oslo bergen gothenburg helsinki reykjavik tallinn riga vilnius
rome rom roma milan mailand milano venice venedig venezia florenz firenze naples neapel napoli turin torino bologna verona genoa genua genova palermo como bozen bolzano pisa siena
madrid barcelona valencia seville sevilla malaga bilbao granada palma lisbon lissabon lisboa porto faro athens athen thessaloniki istanbul prague prag praha budapest warsaw warschau krakow krakau zagreb split dubrovnik ljubljana belgrade bucharest sofia
york angeles francisco chicago boston seattle miami vegas toronto montreal vancouver mexico rio buenos aires tokyo kyoto osaka seoul beijing shanghai hong kong singapore bangkok hanoi delhi mumbai dubai doha cairo marrakech marrakesh nairobi melbourne brisbane auckland
apple iphone ipad macbook mac airpods android google pixel gmail chrome firefox safari microsoft windows excel outlook powerpoint office teams linux ubuntu samsung galaxy sony playstation xbox nintendo switch lenovo thinkpad dell asus acer huawei xiaomi canon nikon fujifilm leica gopro bose sonos philips siemens bosch miele electrolux dyson braun nespresso delonghi jura logitech garmin fitbit kindle whatsapp instagram facebook youtube netflix spotify disney zoom slack notion github gitlab chatgpt claude gemini copilot
python javascript typescript java rust golang react docker kubernetes postgres mysql sql excel wordpress photoshop figma lightroom
ikea lego migros coop aldi lidl denner manor galaxus digitec zalando amazon ebay ricardo tutti decathlon nike adidas puma patagonia mammut salomon victorinox uniqlo zara starbucks mcdonalds
audi bmw mercedes volkswagen golf tesla renault peugeot citroen toyota honda mazda volvo skoda seat fiat ford hyundai kia porsche vespa shimano trek specialized
sbb postauto flixbus swisscom sunrise salt easyjet lufthansa ryanair airbnb booking tripadvisor uber interrail wikipedia tcs adac
jazz blues rock opera classical concert concerts concerto festival festivals theatre theater cinema kino ballet dance dancing guitar guitarre piano violin drums choir singing painting drawing pottery ceramics photography knitting sewing crochet woodworking gardening baking barbecue cooking
yoga pilates climbing bouldering skiing ski snowboard snowboarding sailing rowing kayak kayaking paddling surfing swimming running jogging marathon cycling cyclocross tennis badminton squash basketball volleyball handball hockey football golf chess boardgame boardgames sudoku crossword novel novels poetry podcast podcasts recipes sourdough fermentation espresso tapas sushi ramen pasta risotto fondue raclette curry gin whisky prosecco
klettern bouldern wandern skifahren langlauf segeln rudern schwimmen laufen radfahren velofahren velo rennvelo schach stricken nahen gartnern backen grillieren fotografieren malen zeichnen topfern klavier gitarre geige chor konzert konzerte ausstellung lesen krimi krimis roman romane
escalade randonnee randonnees natation course voile velo echecs tricot couture jardinage patisserie photographie peinture dessin poterie musique concerts exposition
arrampicata escursionismo nuoto vela scacchi giardinaggio fotografia pittura ceramica mostra senderismo escalada natacion ajedrez jardineria pintura
`.split(/\s+/).filter(Boolean));

/** Country names that people are called too, or that say more than a country. */
const NOT_FOR_SURE = new Set("jordan jordanien jordanie giordania jordania chad georgia georgie israel palestine martin jersey dominica guinea guernsey montserrat vatican".split(" "));
const LANGUAGES = ["en", "de", "fr", "it", "es"];
const bare = (text: string): string => text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();

let countries: ReadonlySet<string> | undefined;
/** The countries by their names of one word, in the languages above. Asked of the computer, which knows them all. */
function countryNames(): ReadonlySet<string> {
	if (countries) return countries;
	const names = new Set<string>();
	const letters = Array.from({ length: 26 }, (_, at) => String.fromCharCode(65 + at));
	for (const language of LANGUAGES) {
		const regions = new Intl.DisplayNames(language, { type: "region", fallback: "none" });
		for (const one of letters) for (const other of letters) {
			const name = bare(regions.of(one + other) ?? "");
			if (/^\p{L}{4,}$/u.test(name) && !NOT_FOR_SURE.has(name)) names.add(name);
		}
	}
	return countries = names;
}

export const isKnownToAll = (word: string): boolean => KNOWN.has(word) || countryNames().has(word);

/** What stands beside such a name in another one of the kind: "Lake Geneva", "New York", "North Africa". */
const BESIDE = new Set("lake lac lago new north south east west northern southern eastern western upper lower".split(" "));
/** The same for a name of several words: "Microsoft Excel", "Miele W1". */
export const isNameKnownToAll = (words: readonly string[]): boolean => words.some(isKnownToAll) && words.every((word) => isKnownToAll(word) || BESIDE.has(word) || /\d/.test(word));
