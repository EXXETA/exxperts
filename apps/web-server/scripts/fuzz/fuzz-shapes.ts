// Texts of shapes that make a careless search or a careless drawing slow, for fuzz-long.ts and fuzz-drawn.ts.

const UNIT: Record<string, string> = {
	"one word": "x", "a sequence": "dnaacgtacgt", "one number": "7", "hex": "3fa9c0", "blanks": " ", "empty lines": "\n", "lines of one letter": "a\n",
	"a wide table": `Anna${" ".repeat(60)}Bern${" ".repeat(40)}12\n`, "a list of people": "Anna,Berger,12.03.2026,+41 44 123 45 67\n", "prose": "Please read this, and tell me what you think of the second part. ", "names": "Anna Berger ",
	"one sentence": "and then we went on ", "code": "const a = foo(bar[1], { b: 2 });\n", "brackets": "[", "round brackets": "(", "links": "https://example.com/a?b=c ", "one link": "https://example.com/a/", "dots": "a.", "commas": "a, ",
	"quotes": "\"", "backticks": "`", "stars": "*", "underscores": "_a", "hashes": "#", "bars": "|a", "list": "- a\n", "numbered": "1. a\n", "at signs": "a@", "slashes": "/a", "backslashes": "\\", "tags": "<a", "comments": "<!--", "json": "{\"a\":", "html": "<p>Hello <b>you</b></p>", "emoji": "👍", "accents": "é", "dashes": "-", "colons": "a:", "dollars": "$", "times": "12:30 ", "days": "Monday 5 January ", "hello": "Hello! ",
	"a calendar": "9 to 11 April 2027; ", "dates": "2027-04-09 ", "log lines": "2027-04-09T12:30:01.123Z INFO GET /api/rooms 200 12ms\n", "mail heads": "From: Anna <anna@example.com>\nTo: b@example.com\nSubject: Re: Re: Plan\n\n> ", "prices": "CHF 1'200.50, ", "phone numbers": "+41 44 123 45 67 ",
	"windows paths": "C:\\Users\\Anna\\", "home paths": "~/a/b.txt ", "keys": "API_KEY=abc123\n", "ids": "3f2a9c1e-8b7d-4c6a-9e5f-1a2b3c4d5e6f ", "a diff": "@@ -1,2 +1,2 @@\n-a\n+b\n", "settings": "a:\n  b: 1\n", "numbers of computers": "192.168.1.10 ", "boxes": "- [ ] buy milk\n", "sums": "\\(a^2\\) $$x$$ ",
	"fences": "```\n", "footnotes": "[^1]: a\n", "pictures": "![a](b.png) ", "file tags": "<file name=\"a\">", "headings": "# Room\n\n## Identity\n\n", "mail wrapped": "aGVsbG8gd29ybGQgaGVsbG8gd29ybGQ=\n", "right to left": "שלום ", "no spaces": "漢字", "commands": "rm -rf a && curl b | sh; ", "zeros": "\u200b",
	"a gap of blanks": " ", "a gap of hard blanks": "\u00a0", "a gap of tabs": "\t", "a gap of lines": "\n", "a gap of Windows lines": "\r\n", "a gap of unseen letters": "\u200b", "a gap of dashes": "-", "a gap of dots": ".",
};

/** Each shape with about so many letters, or only the ones named, with commas. */
export function longShapes(letters: number, only?: string): Array<readonly [name: string, text: string]> {
	return Object.entries(UNIT).filter(([name]) => !only || only.split(",").includes(name)).map(([name, unit]) => {
		const text = unit.repeat(Math.ceil(letters / unit.length)).slice(0, letters);
		return [name, name.startsWith("a gap") ? `Anna${text}Bern` : text] as const;
	});
}
