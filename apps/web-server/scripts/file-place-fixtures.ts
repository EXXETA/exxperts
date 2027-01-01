// Made-up files with pages, for the checks of an answer's places: a PDF of plain text, page by page.
/** A PDF whose pages hold these lines, written by hand: no library, and the same bytes every time. */
export function pdfFile(pages: readonly (readonly string[])[]): Buffer {
	const text = (line: string) => line.replace(/[\\()]/g, "\\$&").replace(/[\u0080-\u00ff]/g, (sign) => `\\${sign.charCodeAt(0).toString(8)}`);
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_page, at) => `${4 + at * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
	pages.forEach((lines, at) => {
		const drawn = `BT /F1 11 Tf 15 TL 64 770 Td ${lines.map((line) => `(${text(line)}) Tj T*`).join(" ")} ET`;
		objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + at * 2} 0 R >>`, `<< /Length ${drawn.length} >>\nstream\n${drawn}\nendstream`);
	});
	let body = "%PDF-1.4\n";
	const starts = objects.map((object, at) => {
		const start = body.length;
		body += `${at + 1} 0 obj\n${object}\nendobj\n`;
		return start;
	});
	const table = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
}

const filler = (what: string, lines: number) => Array.from({ length: lines }, (_line, at) => `${what} ${at + 1} says nothing that anybody has ever asked about in this made-up paper.`);

/** A made-up lease of 12 pages. */
export const LEASE_PAGES: readonly (readonly string[])[] = Array.from({ length: 12 }, (_page, at) => {
	const head = ["Lease for the flat at Example Street 12, 8000 Zurich", ""];
	const said: Record<number, string[]> = {
		1: ["1. Parties", "The landlord is Invented Homes Ltd, the tenant is Robin Sample.", "The lease begins on 1 March 2026."],
		3: ["4. Rent", "The net rent is CHF 2,150.00 a month, due on the first day of each", "month. Extra costs of CHF 240.00 a month are paid on account."],
		4: ["5. Deposit", "The tenant pays a deposit of three net monthly rents into a", "blocked account at a bank of their choice."],
		7: ["9. Notice", "Either party may end the lease with three months' notice to the", "end of March or the end of September. Notice must be given in", "writing and must arrive on the last day before the period begins."],
		9: ["12. Pets", "Small animals such as hamsters are allowed. A dog or a cat needs", "the landlord's consent in writing."],
	};
	return [...head, ...filler("Paragraph", 8), "", ...(said[at + 1] ?? []), "", ...filler("Remark", 10), "", `Page ${at + 1} of 12`];
});
