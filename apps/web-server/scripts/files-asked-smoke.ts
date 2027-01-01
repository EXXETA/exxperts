// A file the person asked for or sent along: a write before the file was read goes back once, and the page says it where an
// answer claims a file that no step made. No server and no AI: the words and the saved conversation alone.
import assert from "node:assert/strict";
import { stepOfAFile, claimsAFile, emptyWriteQuestion, fileClaimed, fileToSave, keptAsText, keptAsTextLine, notATextFile, partOfATable } from "../src/files-asked.js";
import { PAGE_DECLINED } from "../src/room-box/card-text.js";
import { asWritten, NOTHING_SEARCHED } from "../src/web-names.js";
import { cardNeverMade, formOnlyOpened, formOnlyRead, nothingOpened } from "../src/nothing-opened.js";
import { readBytesFor, readWindow } from "../src/persistent-room-shelf-reading.js";
import { browserInstead, openInstead, pageInsteadOfTask, readInstead, stillMadeUp, toUse } from "../src/room-web-reader.js";
import { wroteAnother } from "../src/web-names.js";
import { taskGaveWay } from "../../web-ui/src/step-lines.js";
import { filesNeverMade } from "../../web-ui/src/nothing-opened.js";

for (const [text, name] of [
	["Make the text in notice.txt shorter and save it as notice-short.txt.", "notice-short.txt"],
	["Who is on both lists? Save just those names as both.txt.", "both.txt"],
	["Write a poem about rain in rain.md", "rain.md"],
	["Please create a file called budget.xlsx with three columns", "budget.xlsx"],
	["Make me an Excel file budget.xlsx with rent 1200, food 450, phone 40 and a total.", "budget.xlsx"],
	["Mach mir bitte eine Excel-Datei haushalt.xlsx mit drei Zeilen", "haushalt.xlsx"],
	["Can you save this as “plan v.txt”? Then save it as plan.txt", "plan.txt"],
	["Put the total into totals.csv", "totals.csv"],
	["Speichere die Namen als beide.txt", "beide.txt"],
	["Schreib das Ergebnis in ergebnis.md", "ergebnis.md"],
	["Enregistre la liste sous liste.txt", "liste.txt"],
	["Guarda los nombres como nombres.txt", "nombres.txt"],
	["Salva i nomi come nomi.txt", "nomi.txt"],
	["create notes.md", "notes.md"],
	["Go through the minutes. One row each with date, what and chf, saved as decisions.csv.", "decisions.csv"],
	["Eine Zeile je Beschluss, gespeichert als liste.csv", "liste.csv"],
	["Une ligne par décision, enregistrées sous liste.csv", "liste.csv"],
	["Save what is in a.txt as b.txt", "b.txt"],
] as const) assert.equal(fileToSave(text), name, text);
for (const text of [
	"What is in notice.txt?", "Compare a.csv to b.csv", "How do I save this as notes.txt?", "Don't save it as notes.txt", "Did you save it as both.txt?", "Summarise report.pdf",
	"Write down what is in notes.txt", "Make the text in notice.txt shorter", "Save the date", "Put the boots in size 43 in my basket at shop.example.com", "Read notes.txt and tell me who is in it", "Speichere es nicht als liste.txt",
	"The list, saved as a.csv yesterday, is wrong", "Look at the rows I sorted and saved as a.csv",
]) assert.equal(fileToSave(text), null, text);
for (const block of ["python\n# backup.py\nimport os", "bash\npython backup.py"]) assert.equal(fileClaimed(`I've saved the script as backup.py in your folder.\n\`\`\`${block}\n\`\`\``, () => false), "backup.py", block);
for (const text of ["The result is saved to out.csv.", "Das Ergebnis wird in out.csv gespeichert.", "J'ai écrit le script : il crée out.csv."]) assert.equal(fileClaimed(`${text}\n\n\`\`\`python\nopen("out.csv", "w")\n\`\`\``, () => false), null, text);
assert.equal(fileClaimed("The file is saved as summary.csv.\n\n```\na,b\n```", () => false), "summary.csv");
for (const [wanted, report] of [
	["Make a CSV of the costs", "The CSV file with the costs of 2025 has been created."], ["Write a report on the costs and save it as costs.csv", "The report is above. costs.csv was saved."], ["Collect the prices into a spreadsheet", "The spreadsheet was saved in the folder."],
	["CSV file with all prices of the shop", "I've saved the CSV file in the folder."], ["I need a CSV file with all prices", "The CSV file has been created."], ["Collect the prices of all shops. Output: a CSV file", "The file has been created."], ["CSV-Datei mit allen Preisen", "Die Datei wurde im Ordner gespeichert."],
	["Create a CSV file of the prices", "prices.csv was created by the script and is in the folder."], ["Make a CSV of prices", "The CSV file was saved in 2 parts."], ["Write the prices into a CSV file", `The file was created on ${new Date().getDate()} ${new Date().toLocaleDateString("en-GB", { month: "long" })} ${new Date().getFullYear()}.`],
	["Schreib die Kosten in eine Datei", "Die Datei wurde im Ordner gespeichert."], ["Mets les prix dans un fichier", "Le fichier a été enregistré en CSV."], ["Guarda los precios en un archivo", "El archivo ha sido guardado en la carpeta."], ["Raccogli i prezzi in un file", "Il file è stato salvato nella cartella."],
] as const) assert.equal(claimsAFile(report, wanted), true, report);
for (const [wanted, report] of [
	["Read the CSV file and tell me which month was best", "March was best. The CSV file was created by the shop system."], ["Read the CSV file and save the best month as best.csv", "The CSV file was created in January by the shop system."], ["Which files are in the archive folder and how old are they?", "Three files are stored there: a.txt, b.txt and c.txt."],
	["Lies die Datei und fasse sie zusammen", "Die Datei wurde 2023 erstellt und handelt vom Umzug."], ["Lis le fichier et résume-le", "Le fichier a été créé en 2023."], ["Resume el archivo", "El archivo ha sido creado en 2023."], ["Leggi il file e riassumilo", "Il file è stato creato dal sistema."],
] as const) assert.equal(claimsAFile(report, wanted), false, report);
for (const step of ["Save the file", "Review and correct the file", "write", "Create costs.csv", "Read the prices and write them to a file", "Datei speichern", "Créer le fichier"]) assert.equal(stepOfAFile(step), true, step);
for (const step of ["Read the CSV file", "Die Datei lesen", "Lire le fichier", "Leer el archivo", "Leggere il file", "Compare the months"]) assert.equal(stepOfAFile(step), false, step);
console.log("✓ a file to save is read from plain words in five languages, and talk about a file is none");

const says = (role: string, text: string, more: object = {}) => ({ type: "message", message: { role, content: [{ type: "text", text }], ...more } });
const calls = (id: string, name: string, args: object) => ({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] } });
const answers = (id: string, toolName: string, text: string, isError = false) => says("toolResult", text, { toolCallId: id, toolName, isError });
const note = (name: string, of = "1 KB") => `[FILE ATTACHED: ${name} · ${of} · now in this room's Files; read it with read_file when relevant]`;

{
	const asked = says("user", `${note("notice.txt")}\n\nMake this shorter and save it as notice-short.txt.`);
	const write = calls("w", "write", { path: "notice-short.txt", content: "Lift out of order" });
	const back = readInstead([asked, write] as any, "w", "notice-short.txt");
	assert.match(back ?? "", /never read\. Read "notice\.txt" with read_file now/);
	assert.equal(readInstead([asked, write, answers("w", "write", back!, true), calls("w2", "write", { path: "notice-short.txt" })] as any, "w2", "notice-short.txt"), undefined, "sent back once");
	assert.equal(readInstead([asked, calls("r", "read_file", { name: "notice.txt" }), answers("r", "read_file", "…"), write] as any, "w", "notice-short.txt"), undefined, "it was read");
	for (const [name, of] of [["receipt.png", "image · 920×1280"], ["a · b.png", "image · 3×4"], ["README", "file"]]) {
		const seen = [says("user", `${note(name!, of)}\n\nWrite the sum to sum.txt`), calls("r", "read_file", { name }), answers("r", "read_file", "…"), calls("w", "write", { path: "sum.txt", content: "9" })];
		assert.equal(readInstead(seen as any, "w", "sum.txt"), undefined, `${name} was read`);
		assert.match(readInstead([seen[0], seen[3]] as any, "w", "sum.txt") ?? "", new RegExp(`"${name}"`));
	}
	assert.equal(readInstead([says("user", "Write a poem to rain.md"), write] as any, "w", "rain.md"), undefined, "no file came with it");
	const later = [asked, calls("r", "ls", {}), says("assistant", "Fine."), says("user", "Now write a poem to rain.md")];
	assert.equal(readInstead([...later, write] as any, "w", "rain.md"), undefined, "a file from before that this message doesn't name");
	assert.match(readInstead([asked, says("user", "And notice.txt in French as avis.txt"), write] as any, "w", "avis.txt") ?? "", /"notice\.txt"/);
	assert.equal(readInstead([says("user", `${note("notice.txt")}\n\nReplace it with "closed"`), write] as any, "w", "/home/x/notice.txt"), undefined, "writing the file itself");
	const odd = says("user", `${note('a "b".txt')}\n\nShorten it`);
	assert.equal(readInstead([odd, calls("r", "read_file", { name: 'a "b".txt' }), write] as any, "w", "c.txt"), undefined, "a name with quotes that was read");
	const invented = { ...calls("w", "write", { path: "notice-short.txt", content: "Notice: 2026-12-23, 09:00-10:00. Call 555-1234." }) };
	const after = [asked, invented, answers("w", "write", back!, true), calls("r", "read_file", { name: "notice.txt" }), answers("r", "read_file", "Thursday 14 January, 08:00-11:30. Mr Keller 044 555 01 73")] as any;
	assert.match(stillMadeUp(after, "Notice: 2026-12-23, 08:00-11:30. Call 044 555 01 73.") ?? "", /^Nothing was saved yet: "2026-12-23" stands only in what you wrote/);
	assert.equal(stillMadeUp(after, "14 January, 08:00-11:30. Call 044 555 01 73."), undefined);
	assert.equal(stillMadeUp([...after, says("toolResult", "")].slice(0, 1) as any, "2026-12-23"), undefined, "nothing was made up before");
	assert.equal(stillMadeUp([...after, answers("w2", "write", 'Nothing was saved yet: "2026-12-23"', true)] as any, "2026-12-23"), undefined, "said once");
	console.log("✓ a write goes back once where the person's file was never read, and only then");

	const timer = [says("user", "Set a timer for 12 minutes."), calls("b", "bash", { command: "sleep 720 &" }), answers("b", "bash", "")] as any;
	assert.notEqual(nothingOpened(timer, "Your timer is running.", ["bash", "suggest_task"], true), null, "a command is no timer");
	assert.equal(nothingOpened([...timer, calls("t", "suggest_task", {}), answers("t", "suggest_task", "The reminder is set")] as any, "Your timer is set.", ["bash", "suggest_task"], true), null);
	const refused = notATextFile("letters/invitation.docx", "Dear all", true)!;
	assert.match(refused, /^Nothing was saved: .*Make the file with bash, in Python with python-docx/);
	assert.match(notATextFile("deck.pptx", "a,b", true, true)!, /with python-pptx.*If commands are off here, call ask_for_commands now.*with write as \.md/);
	assert.match(notATextFile("sums.xlsx", "The rent is 1200, the food 450", true, true)!, /^Nothing was saved: .*cells split by commas.*real Excel file of it\. Only for a chart/);
	assert.equal(notATextFile("sums.xlsx", "what,chf\nrent,1200", false), undefined, "a table is made into a real one");
	// Refused, the letter was nowhere: without commands its words are kept as text, and the room is told what they are.
	assert.deepEqual([["docs/letter.pdf", "Dear landlord"], ["sums.ods", "what,chf\nrent,1200"], ["sums.ods", "Rent: 1200\nFood: 450"], ["sums.xlsx", "Rent: 1200"], ["note.txt", "x"], ["letter.pdf", " "]].map(([name, words]) => keptAsText(name!, words)), ["docs/letter.md", "sums.csv", "sums.md", undefined, undefined, undefined]);
	assert.match(keptAsTextLine("letter.pdf", true), /can't make a \.pdf file.*call ask_for_commands now.*it is no \.pdf file/);
	assert.match(keptAsTextLine("deck.pptx", false), /^Kept as text only: .*it is no \.pptx file; it needs commands, and they can turn on Run commands in Room settings/);
	// Told to rename a note, a small AI wrote an empty one over the old name.
	const empty = emptyWriteQuestion();
	assert.match(empty("greeting.txt", "", true, true)!, /^Nothing was saved: .*To move or copy a file, run mv or cp with bash\. If commands are off here/);
	assert.equal(empty("greeting.txt", "", true, true), undefined, "the same once more makes the empty file");
	assert.match(empty("greeting.txt", " \n", false, false)!, /runs no commands/, "and the next time it is asked again");
	assert.equal(empty("greeting.txt", "hello", true, false), undefined);
	assert.match(empty("note.txt", "", true, true, true)!, /call write with its new name/);
	assert.equal(empty("pkg/__init__.py", "", true, false), undefined, "empty by custom");
	assert.match(notATextFile("sums.ods", "a,b", false)!, /runs no commands.*Save it as \.csv/);
	for (const [name, content] of [["a.md", "x"], ["docx", "x"], ["page.html", "x"], ["a.pdf", "%PDF-1.4 …"]] as const) assert.equal(notATextFile(name, content, true), undefined, name);
	const table = Array.from({ length: 900 }, (_, row) => `C-${1000 + row},${"x".repeat(40)}`).join("\n");
	const small = readWindow(table, undefined, undefined, readBytesFor({ contextWindow: 32_000 }))!;
	assert.ok(Buffer.byteLength(small.text) < 20_000 && /19KB limit reached\. Showing lines 1-\d+ of 900\. Use offset=\d+ to continue\./.test(small.notices.join(" ")), small.notices.join(" "));
	assert.equal(readWindow(table, undefined, undefined, readBytesFor({ contextWindow: 200_000 }))!.notices.length, 0, "an AI that holds much reads as before");
	assert.equal(readBytesFor(undefined), 50 * 1024);
	const shown = `${small.text}\n\n[${small.notices.join(" ")}]`, more = partOfATable("sales.csv", shown, true)!;
	assert.match(more, /only part of the table.*with bash/);
	for (const [name, read, commands] of [["sales.csv", shown, false], ["notes.md", shown, true], ["sales.csv", "a,b", true]] as const) assert.equal(partOfATable(name, read, commands), undefined, name);
	const press = "The task is ready, press Create to set it.";
	const offer = (isError: boolean) => [says("user", "Better on Thursday"), calls("t", "suggest_task", {}), answers("t", "suggest_task", isError ? "The date is missing" : "Nothing is set yet", isError)];
	assert.match(cardNeverMade(offer(true) as any, press)?.content ?? "", /there is no new card/);
	assert.match(cardNeverMade([says("user", "Better on Thursday"), calls("t", "change_task", {}), answers("t", "change_task", "no scheduled task", true)] as any, press)?.content ?? "", /there is no new card/);
	assert.equal(cardNeverMade(offer(false) as any, press), null);
	assert.equal(cardNeverMade([...offer(true), ...offer(false).slice(1)] as any, press), null, "made at the second try");
	assert.equal(cardNeverMade(offer(true) as any, "Which Thursday do you mean?"), null);
	// Moved while its card still waited for Create, and no call made for it: a room said Thursday was ready over a card for Wednesday.
	const waiting = [says("user", "Remind me every Wednesday at 6 to water the tomatoes"), calls("t", "suggest_task", {}), answers("t", "suggest_task", "Nothing is set yet")];
	assert.match(cardNeverMade([...waiting, says("user", "Better on Thursday, and at half past six.")] as any, "The reminder is ready. Press Create to set it for Thursday at 18:30.")?.content ?? "", /You made no call for the task/);
	assert.equal(cardNeverMade([...waiting, says("user", "How do I switch it on?")] as any, press), null, "nothing was moved: the card above is the one");
	assert.equal(cardNeverMade([says("user", "Better on Thursday")] as any, press), null, "no card waits");
	assert.match(cardNeverMade([...waiting, says("user", "Better on Thursday"), calls("u", "change_task", {}), answers("u", "change_task", "no scheduled task", true)] as any, '{"name": "Water tomatoes", "instructions": "Water them", "repeat": "week"}')?.content ?? "", /writes the task out as data/);
	console.log("✓ what is no text file, or only part of one, is said so");
}
{
	const url = "http://town.example/rail";
	const seat = { form: true, fields: ["From", "To"], finalUrl: url };
	const vet = { toPress: ["Choose a treatment"], finalUrl: url };
	const read = (details: object) => [calls("f", "fetch_url", { url }), says("toolResult", "Rail", { toolCallId: "f", toolName: "fetch_url", isError: false, details })];
	const search = calls("s", "web_search", { query: "rail" });
	const ask = (words: string) => says("user", `${words} ${url}`);
	assert.match(toUse(seat, url) ?? "", /asks for "From", "To".*browser \{"action":"open","url":"http:\/\/town\.example\/rail"\}/);
	assert.equal(toUse({ ...seat, finalUrl: "http://other.example/" }, url), undefined, "another site's form is none of theirs");
	for (const details of [seat, vet]) {
		const back = openInstead([ask("Look at"), ...read(details), search] as any, "s", true) ?? "";
		assert.match(back, /^Nothing was searched yet, .*browser \{"action":"open"/);
		assert.equal(openInstead([ask("Look at"), ...read(details), search, answers("s", "web_search", back, true), calls("s2", "web_search", { query: "rail" })] as any, "s2", true), undefined, "once");
		assert.equal(openInstead([ask("Look at"), ...read(details), search] as any, "s", false), undefined, "a room without a browser searches");
	}
	{
		const offer = calls("t", "suggest_task", { repeat: "once" }), once = { repeat: "once" };
		const bike = "My e-bike has a flat tyre. Bring it in on Tuesday 5 January at http://town.example/repair. Robin Frei, 079 555 01 44";
		const back = pageInsteadOfTask([ask(bike), offer] as any, "t", once) ?? "";
		assert.match(back, /^No task was suggested.*\{"action":"open","url":"http:\/\/town\.example\/repair"\} now/, "a day on a page to fill in is no reminder");
		assert.equal(pageInsteadOfTask([ask(bike), offer, answers("t", "suggest_task", back, true), calls("t2", "suggest_task", once)] as any, "t2", once), undefined, "once");
		assert.ok(taskGaveWay({ name: "suggest_task", result: back }), "the page draws it as a step that gave way, not one that failed");
		assert.match(nothingOpened([ask(bike), offer, answers("t", "suggest_task", back, true)] as any, "The reminder is ready.", ["browser", "suggest_task"], true)?.content ?? "", /your only step opened no page/);
		assert.equal(pageInsteadOfTask([ask(`Remind me on Tuesday at 9 to bring it in. ${bike}`), offer] as any, "t", once), undefined, "a reminder they asked for");
		assert.equal(pageInsteadOfTask([ask(bike), offer] as any, "t", { repeat: "week" }), undefined, "again and again");
		assert.equal(pageInsteadOfTask([ask("The fair is on Tuesday 5 January, see http://town.example/fair"), offer] as any, "t", once), undefined, "nothing to fill in");
	}
	const first = (words: string, browser: boolean) => openInstead([ask(words), search] as any, "s", browser) ?? "";
	assert.match(first("Reserve a seat for me at", true), /Call browser with \{"action":"open","url":"http:\/\/town\.example\/rail"\}/, "a booking starts in the browser");
	for (const [words, browser] of [["Reserve a seat for me at", false], ["When does the last one go, see", true]] as const) assert.match(first(words, browser), /Call fetch_url with/, words);
	for (const [words, told] of [["Get me a library card for Robin Frei, Mill Lane 12, at", true], ["What does a card for Robin Frei cost at", false]] as const) {
		const read = says("toolResult", "form", { toolCallId: "f", toolName: "fetch_url", details: { form: true, fields: ["First name", "Last name"], finalUrl: url } });
		assert.equal(formOnlyRead([says("user", `${words} ${url}${told ? "" : " ?"}`), calls("f", "fetch_url", { url }), read] as any, "The form is ready for you to fill in.", ["browser", "fetch_url"]) !== null, told, words);
	}
	const failed = (said = "fetch failed") => says("toolResult", said, { toolCallId: "f", toolName: "fetch_url", isError: true });
	const tried = [ask("Ask for a library card at"), calls("f", "fetch_url", { url: url.replace("http:", "https:") }), failed()] as any;
	assert.match(browserInstead(tried, url, "fetch failed") ?? "", /call browser with \{"action":"open","url":"http:\/\/town\.example\/rail"\} now/);
	assert.equal(browserInstead(tried, "http://other.example/", "fetch failed"), undefined, "only what the person wrote");
	const noSite = 'Could not resolve host "town.example": getaddrinfo ENOTFOUND town.example';
	assert.equal(browserInstead(tried, url, noSite), undefined, "a site that isn't there is in no browser either");
	const cantReach = (said: string) => nothingOpened([...tried.slice(0, 2), failed(said)] as any, "There is no site at that address.", ["browser", "fetch_url"], true);
	assert.notEqual(cantReach("fetch failed"), null);
	assert.equal(cantReach(noSite), null, "so an answer that says so stands");
	assert.equal(browserInstead(tried, url, PAGE_DECLINED), undefined, "a no isn't got round");
	assert.equal(browserInstead([...tried, calls("b", "browser", { action: "open", url })] as any, url, "fetch failed"), undefined, "tried already");
	for (const asks of ["Je vais créer un rendez-vous pour vous. Pouvez-vous confirmer ?", "I'll make the appointment for you. Can you confirm?", "Ich trage das ein. Können Sie das bestätigen?"])
		assert.notEqual(nothingOpened([says("user", "Prends-moi un rendez-vous le mardi 5 janvier à 10h30 sur http://rdv.example")] as any, asks, ["browser", "fetch_url"], false), null, `a question for a yes they gave already: ${asks}`);
	assert.equal(nothingOpened([says("user", "Prends-moi un rendez-vous sur http://rdv.example")] as any, "À quelle heure ?", ["browser", "fetch_url"], false), null, "a question for what is missing stays");
	const honey = (answer: string, before: unknown[] = []) => nothingOpened([says("user", "Order three jars of lake honey at http://farm.example, name Robin."), ...before] as any, answer, ["browser", "fetch_url"], before.length > 0)?.content ?? "";
	for (const asks of ["I'm not sure of the exact cost. Could you let me know the price for those items?", "Was kostet der Honig?"]) assert.match(honey(asks), /something that the page itself may say.*\{"action":"open","url":"http:\/\/farm\.example/s, asks);
	assert.equal(honey("Which street should it go to?"), "", "what only the person knows is asked");
	assert.equal(honey("It says no price. How much may it cost?", [calls("o", "browser", { action: "open", url: "http://farm.example" }), says("toolResult", "Opened.", { toolCallId: "o", toolName: "browser" })]), "", "the page was opened");
	assert.match(nothingOpened(tried, "I can't reach that page right now.", ["browser", "fetch_url"], true)?.content ?? "", /after steps that failed.*\{"action":"open","url":"http:\/\/town\.example\/rail"\}/s);
	const lookedUp = calls("s", "web_search", { query: "town.example rail" }), turnedBack = answers("s", "web_search", `${NOTHING_SEARCHED} Call fetch_url with it now.`, true);
	const read9 = [calls("r", "fetch_url", { url }), answers("r", "fetch_url", "The 9:02 runs.")];
	assert.match(nothingOpened([tried[0], lookedUp, turnedBack] as any, "I read the page, and the card is ready.", ["browser", "fetch_url"], true)?.content ?? "", /your only step opened no page, so no page was opened/);
	assert.equal(nothingOpened([tried[0], lookedUp, turnedBack, ...read9] as any, "It runs.", ["browser", "fetch_url"], true), null, "then it read the page");
	assert.equal(nothingOpened([tried[0], lookedUp, answers("s", "web_search", "Three results")] as any, "It runs.", ["browser", "fetch_url"], true), null, "a search that ran is a step");
	assert.equal(nothingOpened([...tried.slice(0, 2), failed(PAGE_DECLINED)] as any, "You didn't want it opened.", ["browser", "fetch_url"], true), null, "after a no nothing is asked again");
	assert.deepEqual(["https://town.example/rail", "https://town.example/other"].map((address) => asWritten(`see ${url}`, address)), [url, "https://town.example/other"]);
	const told = (words: string, between: object[], answer = "I've opened the page. Just fill in the form.", tools = ["browser"]) => formOnlyRead([ask(words), ...between] as any, answer, tools)?.content ?? "";
	for (const words of ["Reserve a seat for me at", "Book the 9:02 on", "Buche mir einen Platz auf", "Fülle das Formular aus:", "Réserve une place sur"]) assert.match(told(words, read(seat)), /nothing was filled in or sent there.*\n\nCall browser with \{"action":"open"/s, words);
	assert.equal(told("What is the book about on", read(seat)), "", "a book is no booking");
	assert.match(told("Pausiere meine Zeitung ab 9. Januar auf", read(seat), "1. Öffnen Sie die Seite. 2. Klicken Sie auf Absenden."), /nothing was filled in or sent there/, "told in German how to do it themselves");
	assert.equal(told("Wie pausiere ich meine Zeitung auf", read(seat), "Öffnen Sie die Seite."), "", "they asked how");
	assert.equal(told("Reserve a seat at", read(vet)), "", "no form was read");
	assert.equal(told("Reserve a seat at", [...read(seat), calls("b", "browser", { action: "open", url })]), "", "the browser was used, or the person said no to it");
	assert.equal(told("Reserve a seat at", read(seat), "Which day do you travel?"), "", "it asks the person");
	assert.equal(told("Reserve a seat at", read(seat), undefined, ["fetch_url"]), "", "no browser to do it with");
	const page = answers("b", "browser", 'Opened.\n[PAGE x]\n- textbox "Name" [ref=e3]\n- button "Send" [ref=e4]');
	const left = (steps: object[], words = "Get me a library card, for Robin Frei, robin@town.example, at", answer = "The form was submitted, and the library card was issued.") => formOnlyOpened([ask(words), ...steps] as any, answer)?.content ?? "";
	const opened = calls("b", "browser", { action: "open", url });
	assert.match(left([opened, page]), /only opened: nothing was filled in, pressed or sent there/);
	assert.match(left([opened, { ...page, message: { ...(page as any).message, details: { toFill: ' Call browser with {"action":"type","fields":[]} now.' } } }]), /\n\nCall browser with \{"action":"type","fields":\[\]\} now\. Then press what sends it\./, "with the call that fills it in first");
	assert.match(left([calls("b", "browser", { action: "steps", steps: [{ action: "open", url }, { action: "scroll" }] }), page]), /only opened/);
	for (const did of [{ action: "type", target: "Name", text: "Robin" }, { action: "steps", steps: [{ action: "look" }, { action: "click", target: "Send" }] }, { action: "hand_over" }]) assert.equal(left([opened, page, calls("c", "browser", did), page]), "", JSON.stringify(did));
	assert.equal(left([opened, answers("b", "browser", 'Opened.\n- heading "Closed today"')]), "", "no form on it");
	assert.equal(left([opened, page], undefined, "Which branch would you like?"), "", "it asks the person");
	const undone = (words: string) => nothingOpened([ask(words)] as any, "I have recorded your reading.", ["browser", "fetch_url"], false)?.content ?? "";
	assert.match(undone("The meter reads 4711, enter it at"), /\n\nCall browser with (?!.*If it doesn't need the page)/s, "no way out where nothing was asked");
	assert.match(undone("Is the hall free? See"), /\n\nIf their message needs that page.*If it doesn't need the page/s);
	const guide = { type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "g", name: "exxperts_guide", arguments: { question: "lost umbrella" } }] } };
	assert.match(nothingOpened([tried[0], guide, answers("g", "exxperts_guide", "Nothing on that.")] as any, "I found nothing on that.", ["browser", "fetch_url"], true)?.content ?? "", /your only step opened no page.*Call browser|Call browser/s, "a look in the app's own guide opens no page");
	const named = (answer: string) => nothingOpened([{ type: "message", message: { role: "user", content: [{ type: "text", text: "Please order the boots at www.corner.example" }] } }] as any, answer, ["browser", "fetch_url"], false)?.content ?? "";
	assert.match(named("Done."), /names https:\/\/www\.corner\.example, and your answer ended without a single step/, "a site named alone, and an answer that says it is done");
	assert.equal(named("They have three kinds of boots."), "");
	const offer = (answer: string) => nothingOpened([tried[0]] as any, answer, ["browser", "fetch_url"], false) !== null;
	for (const answer of ["I'll check whether the hall is free on 23 January. Would you like me to do that now?", "Soll ich das jetzt machen?", "Shall I go ahead?"]) assert.equal(offer(answer), true, `${answer}: it was asked for already`);
	for (const answer of ["Which branch would you like?", "Shall I take the 9:02 or the 10:02?", "What is your phone number? Shall I go ahead then?", "The hall is taken that day. Should I look for a different one?"]) assert.equal(offer(answer), false, `${answer}: it needs them`);
	assert.equal(left([opened, page], "What are the opening hours on"), "", "nothing was to be filled in");
	console.log("✓ a page with a form or a menu goes to the browser: before a search, and where the answer leaves it to the person");
}
{
	const left = (text: string, items: object[], more: object = {}) => [...filesNeverMade([{ kind: "user", id: "u", text, ...more }, ...items] as any, new Set(["a"])).values()];
	const answer = (text: string) => ({ kind: "assistant", id: "a", text });
	const step = (name: string, args: object, result = "Saved", status = "done") => ({ kind: "tool", id: "t", name, status, args, result });
	const ask = "Save the names as both.txt";
	assert.deepEqual(left(ask, [answer("Ana and Ben.")]), ["both.txt"]);
	assert.deepEqual(left(ask, [step("write", { path: "both.txt" }), answer("Saved.")]), []);
	assert.deepEqual(left(ask, [answer("I couldn't save it.")]), [], "it says so itself");
	assert.deepEqual(left(ask, [answer("Ana.")], { task: { name: "Lists" } }), []);
	assert.deepEqual(left("Who is on both lists?", [answer("Ana.")]), []);
	const claim = "I’ve created a file named `helpers_summary.csv` in this room.\nIts content is:\n```\nname,hours\n```";
	const fair = "These are the hours at our fair. Who helped most? Please also make me a file with each name once.";
	assert.deepEqual(left("For later: the heating takes six hours.", [answer(claim)]), ["helpers_summary.csv"], "nobody asked in this message, and the answer still claims it");
	for (const said of ["Priya, 6 hours.", "Yes, I can. Say “names” and I’ll save it as names.csv.", "I can. What should be in it? Say “names” and I’ll save it."]) assert.deepEqual(left(fair, [answer(said)]), [], "an answer, or an offer, claims no file");
	for (const items of [[step("bash", { command: "python3 make.py" }, ""), answer(claim)], [step("write", { path: "x.csv" }, "No", "error"), answer(claim)], [answer("Which columns should it have?")]]) assert.deepEqual(left(fair, items), [], "a step that may have made it, one that failed and says so itself, or a question back");
	assert.deepEqual(left("Long job, please: write press.md with one paragraph for each PDF", [step("start_job", { goal: "Read the PDFs" }, "Started"), answer("The job has begun.")]), [], "a long job makes it beside the chat");
	assert.deepEqual(left("Is that right?", [step("read_file", { name: "helpers_summary.csv" }, "name"), answer("Yes. The list is saved as helpers_summary.csv.")]), [], "a file that stood in a step is there");
	for (const talk of ["The manual is available as guide.pdf.", "Three files are stored there: a.txt, b.txt and c.txt.", "Say “tent” and I’ll save it as tent.md.", "I'll create totals.csv.", "Ich erstelle zelt.md.", "I can create totals.csv if you like.", "You can save this as totals.csv.", "Open package.json and add a line.", "The settings are read from config.json.", "I'll add up the numbers.", "Should I save it as a.csv?"]) assert.equal(fileClaimed(talk, () => false), null, talk);
	for (const made of ["The file is ready: totals.xlsx", "The file was saved as totals.xlsx.", "Ich habe die Liste als liste.csv gespeichert.", "J'ai créé le fichier liste.csv."]) assert.ok(fileClaimed(made, () => false), made);
	console.log("✓ the page says that the file isn't there");
}
assert.equal(wroteAnother("Order a cake at http://shop.example.org/bakery/cakes.", "http://shop.example.org/bakary/cakes"), "The user wrote another address: http://shop.example.org/bakery/cakes Open that one.");
assert.equal(wroteAnother("Order at http://shop.example.org/bakery/cakes", "http://shop.example.org/bakery/cakes/"), null, "the same address");
assert.equal(wroteAnother("Order at http://shop.example.org/bakery/cakes", "http://shop.example.org/about"), null, "another page");
assert.equal(wroteAnother("Order a cake", "http://shop.example.org/bakary"), null);
console.log("✓ a page that wasn't there names the address the person wrote, a letter or two away");
console.log("files asked smoke passed");
