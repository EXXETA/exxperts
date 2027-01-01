/** A table read whole comes with its sums: exact, by each name in it, and none where a column's numbers aren't plain amounts. */
import assert from "node:assert/strict";
import { tableSums, unlikeTheSums } from "../src/table-sums.js";

const HELPERS = "day,name,hours\n2026-11-06,Lena,2.5\n2026-11-06,Marco,3\n2026-11-06,Yusuf,1.5\n2026-11-07,Lena,4\n2026-11-07,Priya,6\n2026-11-07,Tom,2\n2026-11-08,Marco,3.5\n2026-11-08,Priya,1.25\n2026-11-08,Yusuf,5\n2026-11-09,Tom,2\n2026-11-09,Lena,1.75\n2026-11-09,Marco,0.5\n";
const SUMS = "Added up by exxperts from all 12 rows, for you only. The file doesn't hold these lines and the user doesn't see them, so say what comes out and nothing of where it stands:\nhours in all: 33\nhours by name, each once, most first:\nLena 8.25\nPriya 7.25\nMarco 7\nYusuf 6.5\nTom 4\nNumber of different days (day) by name, each once, most first:\nLena 3\nMarco 3\nYusuf 2\nPriya 2\nTom 2\nhours by day: 2026-11-07 12, 2026-11-08 9.75, 2026-11-06 7, 2026-11-09 4.25";
assert.equal(tableSums("helpers.csv", HELPERS), SUMS);
console.log("✓ who helped most, and all of it together");

const table = (...rows: string[]) => tableSums("a.csv", rows.join("\n"));
assert.match(table("Shop;Amount", "Baker;1,50", "Baker;2,25", '"Miller; Sons";0,1', "Baker;-0,85") ?? "", /\nAmount in all: 3\nAmount by Shop, each once, most first:\nBaker 2\.9\nMiller; Sons 0\.1$/);
assert.match(table("item,state", "a,open", "b,done", "c,open", "d,open") ?? "", /:\nRows by state, each once, most first:\nopen 3\ndone 1$/, "nothing to add up: how many of each");
assert.match(table("Datum;Name", "3.11.2026;Ana", "3.11.2026;Ana", "4.11.2026;Ben", "5.11.2026;Ben", "6.11.2026;") ?? "", /Number of different days \(Datum\) by Name, each once, most first:\nBen 2\nAna 1$/, "twice on one day is one day");
assert.doesNotMatch(table("at,name", "2026-11-03 09:00,Ana", "2026-11-03 10:00,Ana", "2026-11-04 09:00,Ben", "2026-11-05 09:00,Ben") ?? "", /different days/, "times of day aren't days");
// What one piece costs isn't added up.
assert.match(table("item,quantity,price each", "pen,3,1.5", "ink,2,4", "pad,5,2", "pen,1,1.5") ?? "", /:\nquantity in all: 11\nquantity by item[^]*$/);
for (const head of ["item,quantity,price each", "item,qty,unit_price", "Artikel,Menge,Preis", "article,nombre,prix unitaire", "who,hours,rate"]) assert.doesNotMatch(table(head, "pen,3,1.5", "ink,2,4", "pad,5,2", "pen,1,1.5") ?? "", /(?:price|Preis|prix|rate)[^\n]* in all/, head);
assert.match(table("item,price", "pen,1.5", "ink,4", "pad,2", "cup,7") ?? "", /price in all: 14\.5/, "a list of what was paid is");
assert.match(table("who,hours,cost", "a,1,20", "b,2,40", "a,4,80", "c,1,20") ?? "", /cost in all: 160/, "a cost beside hours may be that of all of them");
for (const [why, rows] of [
	["a comma that may mean thousands", ["who;sum", "a;1,200", "a;3,400", "b;2,100", "b;1,000"]],
	["years", ["what,year", "x,2024", "y,2025", "z,2026", "q,2027"]],
	["customer numbers", ["what,customer no", "x,20241", "y,20251", "z,20261", "q,20271"]],
	["a row with a cell too many", ["who,sum", "a,1", "a,2,3", "b,4", "b,5"]],
	["a last row that is the total already", ["who,sum", "a,1", "a,2", "b,4", "Total,7"]],
	["no names over the columns", ["1,2", "3,4", "5,6", "7,8", "9,10"]],
	["three rows", ["who,sum", "a,1", "a,2", "b,4"]],
] as const) assert.doesNotMatch(table(...rows) ?? "", /in all| by who, each once, most first:\na [^2]/, why);
// Whatever the last row is called, in any language or not at all: with it the room was told twice the total.
for (const total of ["Gesamtsumme", "Gesamtergebnis", "Endbetrag", "Sous-total", "Montant total", "Totaux", "Importe total", "Somma", "Importo totale", "Overall total", "Zusammen", ""]) assert.equal(table("Posten;Betrag", "Miete;1200", "Strom;80", "Essen;450", "Handy;40", `${total};1770`), undefined, total);
for (const part of ["Zwischensumme", "Sous-total", "Importe total", "Sub-total"]) assert.doesNotMatch(table("Posten;Betrag", "Miete;1200", "Strom;80", `${part};1280`, "Essen;450", "Handy;40") ?? "", /in all/, `${part} in the middle`);
assert.match(table("Posten;Betrag", "Gesamtschule;1200", "Dim sum;80", "Totem;450", "Sommer;40") ?? "", /Betrag in all: 1770/, "words that only look like one");
assert.match(table("Rechnungsnummer;OrderID;Datum;Kunde;Menge;Betrag", "20260001;4711;02.03.2026;Ana;2;120,50", "20260002;4712;03.03.2026;Ben;1;80", "20260005;4720;04.03.2026;Ana;5;200,25", "20260007;4725;05.03.2026;Cem;3;60") ?? "", /:\nMenge in all: 11\nBetrag in all: 460\.75\n/, "numbers that only name something");
assert.match(table("Classe,Número de alumnos", "A,20", "B,22", "C,18", "D,25", "E,20") ?? "", /in all: 105/, "how many there are is added up");
assert.match(table("Prodotto,Numero pezzi", "A,20", "B,22", "C,18", "A,25", "B,20") ?? "", /in all: 105/);
assert.doesNotMatch(table("Cliente,Número de factura", "A,20", "B,22", "C,18", "D,25", "E,20") ?? "", /in all/, "which one it is isn't");
assert.match(table("Day,Who,Hours", "1.2.,A,1", "2.2.,B,2", "3.2.,A,1", "4.2.,B,4") ?? "", /Hours in all: 8/, "the last day's hours are those of all others by chance");
assert.match(table("Type;Betrag", "Solde;20", "Vente;22", "Solde;18", "Vente;25", "Vente;20") ?? "", /Betrag in all: 105/, "sales of two kinds");
assert.equal(table("Posten;Betrag", "Miete;1200", "Strom;80", "Essen;450", "Handy;40", "Saldo;1770"), undefined);
const ACCOUNT = table("Datum;Text;Betrag;Saldo", "02.03.;Miete;-800;1200", "05.03.;Lohn;2400;3600", "09.03.;Essen;-50;3550", "10.03.;Strom;-80;3470") ?? "";
assert.match(ACCOUNT, /Betrag in all: 1470/);
assert.doesNotMatch(ACCOUNT, /Saldo in all/, "what is on the account isn't added up");
assert.match(table("Konto;Saldo", "Giro;1200", "Sparen;3600", "Depot;3550", "Bar;70") ?? "", /Saldo in all: 8420/, "but several accounts are");
assert.equal(tableSums("notes.txt", HELPERS), undefined);
assert.ok((tableSums("long.csv", `who,sum\n${Array.from({ length: 5_000 }, (_, at) => `${"x".repeat(200)}${at % 20},0.1`).join("\n")}`) ?? "").length < 1_800, "it stays short");
assert.match(tableSums("many.csv", `who,sum\n${Array.from({ length: 5_000 }, () => "a,0.1\nb,0.2").join("\n")}`) ?? "", /sum in all: 1500\nsum by who, each once, most first:\nb 1000\na 500$/, "to the last digit");
for (const letter of [" ", "-", "a", "total ", '"a']) {
	const began = performance.now();
	table(`who,${letter.repeat(200_000)}x`, `${letter.repeat(200_000)}x,1`, "b,2", "c,3", "d,9");
	assert.ok(performance.now() - began < 1_000, `200,000 times "${letter}": ${Math.round(performance.now() - began)} ms`);
}
console.log("✓ exact, short, and silent where a number isn't plainly an amount");

const read = `[FILE: helpers.csv]\n${HELPERS}\n\n[${SUMS}]\n[END]`, wrote = (rows: string, file = "sums.csv", from = read) => unlikeTheSums(file, rows, from);
const RIGHT = "hours by name, most first: Lena 8.25, Priya 7.25, Marco 7, Yusuf 6.5, Tom 4";
assert.equal(wrote("name,hours\nPriya,6\nLena,8.25\nMarco,7\nYusuf,6.5\nTom,4\n")?.includes("Priya is 7.25, not 6."), true, "one sum is wrong");
assert.ok(wrote("name,hours\nPriya,6\nLena,8.25\nMarco,7\nYusuf,6.5\nTom,4\n")!.includes(RIGHT));
assert.match(wrote(HELPERS) ?? "", /still has the single rows/, "the rows as they were");
assert.match(wrote("Lena,8.25\nMarco,7\nPriya,7.25\nYusuf,6.5\nTom,4") ?? "", /aren't in their order/, "without a head, out of order");
assert.match(wrote("name,days\nLena,2\nMarco,3\nPriya,2\nTom,2\nYusuf,2") ?? "", /Lena is 3, not 2\..*Number of different days \(day\) by name/, "one count of days is wrong");
for (const [why, rows] of [
	["all right", "name,hours\nLena,8.25\nPriya,7.25\nMarco,7\nYusuf,6.5\nTom,4"],
	["least first", "name,hours\nTom,4\nYusuf,6.5\nMarco,7\nPriya,7.25\nLena,8.25"],
	["written with commas, and a total", "Name;Hours\nLena;8,25\nPriya;7,25\nMarco;7\nYusuf;6,5\nTom;4\nTotal;33"],
	["something else for the same people", "name,shirt\nLena,38\nPriya,36\nMarco,42\nYusuf,44\nTom,40"],
	["only some of them", "name,hours\nLena,8.25\nPriya,7"],
	["the days of each, by the alphabet", "name,days\nLena,3\nMarco,3\nPriya,2\nTom,2\nYusuf,2"],
	["the hours of each, by the alphabet", "name,hours\nLena,8.25\nMarco,7\nPriya,7.25\nTom,4\nYusuf,6.5"],
	["another table", "a,b\n1,2\n3,4"],
] as const) assert.equal(wrote(rows), undefined, why);
assert.equal(wrote("name,hours\nPriya,6\nLena,8.25\nMarco,7", "sums.csv", HELPERS), undefined, "no sums were given");
const sorted = `[FILE: helpers.csv]\n[${SUMS.slice(0, SUMS.indexOf("\n"))}\nhours by name, each once, names from A to Z:\nLena 8.25\nMarco 7\nPriya 7.25\nTom 4\nYusuf 6.5]`;
assert.match(wrote("name,hours\nPriya,6\nLena,8.25\nMarco,7\nYusuf,6.5\nTom,4", "sums.csv", sorted) ?? "", /most first: Lena 8\.25, Priya 7\.25, Marco 7/, "a chat from before had them from A to Z");
console.log("✓ a table written with other sums than those is told apart");
