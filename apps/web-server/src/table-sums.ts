// What a table comes to, added up by exxperts and given to the AI with the table's own words.
//
// Asked who helped most in twelve rows, a small AI got one of five people right and the total wrong, and larger ones run a
// script for the same or slip in their heads. The sums are exact and cost a line. Only where the columns are plain: a
// number whose comma may mean thousands or a fraction, a year or a customer number is left alone.

const ROWS_MIN = 4, ROWS_MAX = 20_000, TEXT_MAX = 2_000_000;
/** A column with more different values than this isn't one to group by. */
const GROUPS_MAX = 24;
/** How the sums begin, up to how many rows they are of. */
export const SUMS_HEAD = "Added up by exxperts from all ";
/** What stands over the names. */
const EACH_ONCE = ", each once, most first:";
/** And how a chat from before may have them. */
const FROM_A = ", each once, names from A to Z:";
/** One of the lines under it; the last of all ends the app's bracket. */
const A_SUM = /^(.+) (-?\d+(?:\.\d+)?)(\]?)$/;
/** A day with nothing else in the cell: with a time beside it, two rows of one day would count as two. */
const A_DAY = /^(?:\d{1,4}([./-])\d{1,2}\1\d{1,4}|\d{1,2}\.\d{1,2}\.)$/;
const COLUMNS_MAX = 3, SAID_MAX = 1_600, NAME_MAX = 40;

/** A number in these says which one it is, not how much. "Número de alumnos" and "Numero pezzi" count them, and "Número de factura" doesn't. */
const NO_AMOUNT = /(?<!\p{L})(?:\p{L}*(?:nummer|nr|temperatur)|numéro|n[uú]mero(?! de \p{L}+s\s*$| (?:di )?\p{L}+i\s*$)|postleitzahl|geburtsjahr|baujahr|age|alter|âge|edad|età|rating|id|ids|no|nr|num|number|nummer|year|jahr|année|año|anno|month|monat|mois|mes|mese|week|woche|day|tag|zip|plz|postcode|postal|phone|tel|telefon|mobile|code|ref|reference|isbn|iban|sku|index|rank|row|latitude|longitude|lat|lon|lng|version|percent|prozent|rate|ratio|average|avg|mean|temperature|temp)(?!\p{L})|%|°/iu;

/** What one piece costs says nothing added up, and stood in answers as if it did: "price each in all". A bare "price" is one where the table counts pieces too. */
const PER_PIECE = /(?<!\p{L})(?:unit|each|per|pro|je|stückpreis|einzelpreis|unitaire|unitario|cadauno|c\/u)(?!\p{L})/iu, A_PRICE = /(?<!\p{L})(?:price|rate|cost|fee|preis|satz|tarif|kosten|prix|coût|taux|precio|coste|tarifa|prezzo|costo|tariffa)(?!\p{L})|stückpreis|einzelpreis/iu;
/** A cost beside a quantity may be that of all pieces. */
const A_COST = /(?<!\p{L})(?:cost|fee|kosten|coût|coste|costo)(?!\p{L})/iu;
const PIECES = /(?<!\p{L})(?:qty|quantity|quantities|pieces|pcs|units|count|menge|anzahl|stück|stk|quantité|qté|nombre|pièces|cantidad|unidades|piezas|quantità|pezzi|hours|stunden|heures|horas|ore)(?!\p{L})/iu;
/** "customer_no" and "OrderID" as the words they are made of. */
const plainName = (name: string): string => name.replace(/[_-]/g, " ").replace(/(?<=\p{Ll})(?=\p{Lu})/gu, " ");
/** What stands on an account after each row says nothing added up beside what came and went. */
const A_BALANCE = /(?<!\p{L})(?:balance|saldo|solde)(?!\p{L})/iu;
/** "Total", "Gesamtsumme", "Sous-total", "Importo totale": a row that adds up others. */
const TOTAL_FIRST = /^\W*(?:(?:grand |overall |net |sub|gesamt|zwischen|end)?(?:totals?|totale[ns]?|totaux|sum|summen?|sommes?|suma|somma)|sous-tota(?:l|ux)|sub-totals?|(?:gesamt|zwischen|end)(?:betrag|ergebnis)|gesamt(?:kosten|einnahmen|ausgaben|stunden)?|insgesamt)(?!\p{L})/iu;
const TOTAL_LAST = /(?<!\p{L})(?:(?:sub|gesamt)?totals?|(?:sub)?totale[ns]?|totaux|(?:gesamt|zwischen|end)summe)\W*$|^\W*overall\W*$|^\W*[Σ∑=]\W*$/iu;
/** One such row is the balance, several are kinds of entries. */
const BALANCE_ROW = /^\W*(?:saldo|solde|balance)\W*$/iu;
const eachPrice = (name: string, heads: readonly string[]): boolean => A_PRICE.test(plainName(name)) && (PER_PIECE.test(plainName(name)) || !A_COST.test(plainName(name)) && heads.some((other) => other !== name && PIECES.test(plainName(other)) && !A_PRICE.test(plainName(other))));

/** The rows of a table in plain text, or null where a quote is left open. */
function rowsOf(text: string, mark: string): string[][] | null {
	const rows: string[][] = [];
	// `blank` is kept as the cell grows: looked through at each quote, a long one would hold the app.
	let row: string[] = [], cell = "", quoted = false, blank = true;
	const add = (sign: string) => { cell += sign; if (blank && sign.trim()) blank = false; };
	for (let at = 0; at < text.length; at += 1) {
		const sign = text[at]!;
		if (quoted) {
			if (sign !== '"') add(sign);
			else if (text[at + 1] === '"') { add('"'); at += 1; }
			else quoted = false;
		} else if (sign === '"' && blank) [cell, quoted] = ["", true];
		else if (sign === mark) { row.push(cell.trim()); [cell, blank] = ["", true]; }
		else if (sign === "\n") {
			row.push(cell.trim());
			if (row.some(Boolean)) rows.push(row);
			if (rows.length > ROWS_MAX + 1) return null;
			[row, cell, blank] = [[], "", true];
		} else if (sign !== "\r") add(sign);
	}
	if (quoted) return null;
	row.push(cell.trim());
	if (row.some(Boolean)) rows.push(row);
	return rows;
}

/** A column's cells as whole numbers of its smallest unit, with how many digits stand behind the point. Null where they aren't plain amounts. */
function amountsOf(name: string, cells: readonly string[]): { units: bigint[]; digits: number } | null {
	const filled = cells.filter(Boolean);
	if (NO_AMOUNT.test(plainName(name)) || filled.length < cells.length / 2 || filled.length === 0) return null;
	if (!filled.every((cell) => /^[-+]?\d{1,12}(?:[.,]\d{1,6})?$/.test(cell)) || filled.some((cell) => /^[-+]?0\d/.test(cell))) return null;
	const signs = new Set(filled.flatMap((cell) => /[.,]/.exec(cell) ?? []));
	if (signs.size > 1 || (signs.size === 1 && filled.every((cell) => !/[.,]/.test(cell) || /^[-+]?[1-9]\d{0,2}[.,]\d{3}$/.test(cell)))) return null;
	const digits = Math.max(...filled.map((cell) => cell.split(/[.,]/)[1]?.length ?? 0));
	// One, two, three down the rows only counts them.
	if (digits === 0 && filled.length === cells.length && cells.every((cell, at) => Number(cell) === Number(cells[0]) + at)) return null;
	return { units: cells.map((cell) => {
		const [whole = "0", rest = ""] = (cell || "0").replace("+", "").split(/[.,]/);
		return BigInt(`${whole}${rest.padEnd(digits, "0")}`);
	}), digits };
}

const written = (units: bigint, digits: number): string => {
	const plain = (units < 0n ? -units : units).toString().padStart(digits + 1, "0");
	const rest = digits ? plain.slice(-digits).replace(/0+$/, "") : "";
	return `${units < 0n ? "-" : ""}${digits ? plain.slice(0, -digits) : plain}${rest && `.${rest}`}`;
};
const short = (words: string): string => { const one = words.replace(/\s+/g, " "); return one.length > NAME_MAX ? `${one.slice(0, NAME_MAX - 1)}…` : one; };

/** The sums of a whole table, in a few lines for the AI. Undefined for anything else, and where nothing in it can be added up plainly. */
export function tableSums(file: string, text: string): string | undefined {
	if (!/\.(?:csv|tsv)$/i.test(file.trim()) || text.length > TEXT_MAX) return undefined;
	const words = text.replace(/^\uFEFF/, ""), first = words.slice(0, words.indexOf("\n") + 1);
	const mark = ["\t", ";", ","].find((each) => first.includes(each));
	const rows = mark && rowsOf(words, mark);
	if (!rows || rows.length < ROWS_MIN + 1) return undefined;
	const [head, ...body] = rows as [string[], ...string[][]];
	if (new Set(head).size !== head.length || head.some((name) => !name || /^[-+\d.,\s]+$/.test(name)) || body.some((row) => row.length !== head.length)) return undefined;
	// A last row of its own totals would be counted twice.
	if (body.some((row) => row.some((cell) => TOTAL_FIRST.test(cell) || TOTAL_LAST.test(cell)))) return undefined;
	if (head.some((_, at) => body.filter((row) => BALANCE_ROW.test(row[at]!)).length === 1)) return undefined;
	const columns = head.map((name, at) => ({ name: short(name), cells: body.map((row) => row[at]!), amounts: eachPrice(name, head) ? null : amountsOf(name, body.map((row) => row[at]!)) }));
	const plain = columns.filter((column) => column.amounts), moved = plain.filter(({ name }) => !A_BALANCE.test(plainName(name)));
	// The same whatever that row is called: its number is the sum of all above it. A row with a day, or with a name that stands above too, comes to that by chance.
	const named = columns.filter(({ amounts: some }) => !some).map(({ cells }) => ({ last: cells.at(-1)!, above: cells.slice(0, -1) })).filter(({ last }) => last);
	if (named.length <= 1 && named.every(({ last, above }) => !A_DAY.test(last) && !above.includes(last)) && plain.some(({ amounts: some }) => { const last = some!.units.at(-1)!; return last !== 0n && some!.units.reduce((sum, each) => sum + each, 0n) === 2n * last; })) return undefined;
	const amounts = (moved.length > 0 ? moved : plain).slice(0, COLUMNS_MAX);
	const groups = columns.filter(({ amounts: some, cells }) => !some && !cells.every((cell) => /^[-+]?[\d.,]*$/.test(cell))).map((column) => ({ ...column, values: [...new Set(column.cells)].filter(Boolean) }))
		.filter(({ values, cells }) => values.length > 1 && values.length <= GROUPS_MAX && values.length < cells.length).slice(0, COLUMNS_MAX);
	// Each name on a line of its own, and days after everybody: with all of it in one line a small AI took a day's sum for a person's.
	const said: string[] = [], isDay = ({ values }: { values: string[] }) => values.every((value) => /^\d[\d./: T-]*Z?$/.test(value));
	const days = columns.find(({ amounts: some, cells }) => !some && cells.some(Boolean) && cells.every((cell) => !cell || A_DAY.test(cell)));
	for (const { name, amounts: some } of amounts) said.push(`${name} in all: ${written(some!.units.reduce((sum, each) => sum + each, 0n), some!.digits)}`);
	for (const group of [...groups].sort((one, other) => Number(isDay(one)) - Number(isDay(other)))) {
		const { name: by, cells, values } = group;
		const list = (what: string, each: readonly string[]) => said.push(isDay(group) ? `${what}: ${each.join(", ")}` : `${what}${EACH_ONCE}\n${each.join("\n")}`);
		for (const { name, amounts: some } of amounts) {
			const sums = new Map<string, bigint>();
			cells.forEach((cell, at) => { if (cell) sums.set(cell, (sums.get(cell) ?? 0n) + some!.units[at]!); });
			list(`${name} by ${by}`, [...sums].sort(([, a], [, b]) => (a < b ? 1 : a > b ? -1 : 0)).map(([value, sum]) => `${short(value)} ${written(sum, some!.digits)}`));
		}
		if (amounts.length === 0) list(`Rows by ${by}`, values.map((value) => [value, cells.filter((cell) => cell === value).length] as const).sort((a, b) => b[1] - a[1]).map(([value, count]) => `${short(value)} ${count}`));
		// Asked on how many days each person helped, a small AI counted by eye and had two of five right.
		if (days && !isDay(group)) list(`Number of different days (${days.name}) by ${by}`, values.map((value) => [value, new Set(days.cells.filter((day, at) => day && cells[at] === value)).size] as const).sort((a, b) => b[1] - a[1]).map(([value, count]) => `${short(value)} ${count}`));
	}
	let lines = "";
	for (const each of said) if (lines.length + each.length < SAID_MAX) lines += `\n${each}`;
	return lines && `${SUMS_HEAD}${body.length} rows, for you only. The file doesn't hold these lines and the user doesn't see them, so say what comes out and nothing of where it stands:${lines}`;
}

/** One sum by each name, as the AI was given it. */
interface Sums { what: string; by: string; each: Map<string, { name: string; sum: number }> }

/** The sums by name that stand in the words the AI has read, the last ones first. */
function sumsIn(read: string): Sums[] {
	const found: Sums[] = [];
	for (const part of read.split(SUMS_HEAD).slice(1)) {
		let open: Sums | null = null;
		for (const line of part.split("\n").slice(1)) {
			const over = [EACH_ONCE, FROM_A].find((words) => line.endsWith(words)), head = over ? /^(.+?) by (.+)$/.exec(line.slice(0, -over.length)) : null;
			if (head) { found.push(open = { what: head[1]!, by: head[2]!, each: new Map() }); continue; }
			// The sums by day stand in one line of their own behind the names.
			const row = open && !/^.+ by .+: /.test(line) && A_SUM.exec(line);
			if (row) open!.each.set(row[1]!.toLowerCase(), { name: row[1]!, sum: Number(row[2]) });
			else open = null;
		}
	}
	return found.reverse();
}

const rising = (names: readonly string[]): boolean => names.every((name, at) => at === 0 || names[at - 1]!.localeCompare(name, "en", { sensitivity: "base" }) <= 0);
const lastWord = (name: string): string => name.split(" ").at(-1)!;

/** How the note begins under a table that was written with other sums than those the AI was given. */
export const NOT_THE_SUMS = "Compared by exxperts with the sums it gave you: ";

/**
 * What is wrong with a table the AI just wrote out of one whose sums it had, or undefined: the sums stood right in the
 * chat, and the file said "Priya,6", held the old rows, or had them out of order. Only a table that is plainly made of
 * those sums is looked at, so one with other numbers for the same names is left alone.
 */
export function unlikeTheSums(file: string, content: string, read: string): string | undefined {
	if (!/\.(?:csv|tsv)$/i.test(file.trim()) || content.length > TEXT_MAX) return undefined;
	const mark = ["\t", ";", ","].find((each) => content.split("\n", 1)[0]!.includes(each)), rows = mark && rowsOf(content.replace(/^\uFEFF/, ""), mark);
	if (!rows) return undefined;
	const number = (cell: string | undefined) => (cell && /^-?\d+(?:[.,]\d+)?$/.test(cell) ? Number(cell.replace(",", ".")) : null);
	// Hours and days stand by the same names: the numbers the file comes closest to are the ones it was made from.
	const closeness = ({ each }: Sums): number => {
		const theirs = rows.filter((row) => row.some((cell) => each.has(cell.toLowerCase())));
		return Math.max(0, ...rows[0]!.map((_, at) => theirs.filter((row) => row.some((cell) => each.get(cell.toLowerCase())?.sum === number(row[at]))).length));
	};
	for (const { what, by, each } of sumsIn(read).sort((one, other) => closeness(other) - closeness(one))) {
		if (each.size < 2) continue;
		const width = Math.max(...rows.map((row) => row.length)), columns = Array.from({ length: width }, (_, at) => at);
		const names = columns.find((at) => new Set(rows.flatMap((row) => (each.has(row[at]?.toLowerCase() ?? "") ? [row[at]!.toLowerCase()] : []))).size === each.size);
		if (names === undefined) continue;
		const theirs = rows.filter((row) => each.has(row[names]?.toLowerCase() ?? "")), sumOf = (row: string[]) => each.get(row[names]!.toLowerCase())!;
		const inOrder = [...each.values()].sort((one, other) => other.sum - one.sum);
		const right = `${what} by ${by}, most first: ${inOrder.map(({ name, sum }) => `${name} ${sum}`).join(", ")}`;
		if (theirs.length > each.size) {
			// The rows it had read, copied: more of a name than one, and together the same.
			const copied = columns.some((at) => at !== names && [...each].every(([name, { sum }]) => Math.abs(theirs.filter((row) => row[names]!.toLowerCase() === name).reduce((all, row) => all + (number(row[at]) ?? NaN), 0) - sum) < 1e-6));
			if (copied) return `${NOT_THE_SUMS}this file still has the single rows, with names more than once. If the user asked for each name once, write it again now with ${right}.`;
			continue;
		}
		const matches = (at: number) => theirs.filter((row) => number(row[at]) === sumOf(row).sum).length;
		const sums = columns.filter((at) => at !== names).sort((one, other) => matches(other) - matches(one))[0];
		if (sums === undefined || matches(sums) * 2 <= theirs.length) continue;
		const wrong = theirs.filter((row) => number(row[sums]) !== sumOf(row).sum);
		if (wrong.length > 0) return `${NOT_THE_SUMS}${wrong.map((row) => `${sumOf(row).name} is ${sumOf(row).sum}, not ${row[sums] || "empty"}`).join(", ")}. Write the file again now with ${right}. Then give the user these numbers, also where you said others before.`;
		// From A to Z is an order of its own.
		const called = theirs.map((row) => sumOf(row).name);
		const order = theirs.map((row) => sumOf(row).sum), falls = order.every((sum, at) => at === 0 || order[at - 1]! >= sum), rises = order.every((sum, at) => at === 0 || order[at - 1]! <= sum);
		if (!falls && !rises && !rising(called) && !rising(called.map(lastWord))) return `${NOT_THE_SUMS}the numbers are right, but the lines aren't in their order. If the user asked for the most first, write it again now with ${right}.`;
		return undefined;
	}
	return undefined;
}
