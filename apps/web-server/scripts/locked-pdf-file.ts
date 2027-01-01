import { createCipheriv, createHash, randomBytes } from "node:crypto";

/**
 * A PDF that opens only with `password`, as PDF programs of today lock one (AES-256): each page the lines given, or for none
 * a filled box, as a scan is. For the checks that open one.
 */
export function lockedPdf(pages: readonly string[][], password: string): Buffer {
	const sha = (...parts: Buffer[]) => createHash("sha256").update(Buffer.concat(parts)).digest();
	// pdf.js reads this kind of lock (revision 5) with a byte a letter.
	const typed = Buffer.from(password, "latin1"), key = randomBytes(32), noIv = Buffer.alloc(16);
	/** The file's key, wrapped in a key only the password gives, behind a check of that password. */
	const wrapped = (beside: Buffer) => {
		const check = randomBytes(8), salt = randomBytes(8);
		const cipher = createCipheriv("aes-256-cbc", sha(typed, salt, beside), noIv).setAutoPadding(false);
		return { check: Buffer.concat([sha(typed, check, beside), check, salt]), key: Buffer.concat([cipher.update(key), cipher.final()]) };
	};
	const user = wrapped(Buffer.alloc(0)), owner = wrapped(user.check);
	const hex = (bytes: Buffer) => `<${bytes.toString("hex")}>`;
	const stream = (content: string) => {
		const iv = randomBytes(16), cipher = createCipheriv("aes-256-cbc", key, iv);
		const bytes = Buffer.concat([iv, cipher.update(content, "latin1"), cipher.final()]).toString("latin1");
		return `<</Length ${bytes.length}>>\nstream\n${bytes}\nendstream`;
	};
	const objects = [
		"<</Type/Catalog/Pages 2 0 R>>",
		`<</Type/Pages/Kids[${pages.map((_, at) => `${5 + at * 2} 0 R`).join(" ")}]/Count ${pages.length}>>`,
		"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
		`<</Filter/Standard/V 5/R 5/Length 256/P -4/U ${hex(user.check)}/UE ${hex(user.key)}/O ${hex(owner.check)}/OE ${hex(owner.key)}/Perms ${hex(randomBytes(16))}/CF<</StdCF<</CFM/AESV3/AuthEvent/DocOpen/Length 32>>>>/StmF/StdCF/StrF/StdCF>>`,
		...pages.flatMap((lines, at) => [
			`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${6 + at * 2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`,
			stream(lines.length ? lines.map((line, row) => `BT /F1 18 Tf 60 ${720 - row * 30} Td (${line}) Tj ET`).join("\n") : "0.2 0.4 0.8 rg 60 400 400 200 re f"),
		]),
	];
	let body = "%PDF-1.7\n";
	const places = objects.map((object, at) => {
		const place = body.length;
		body += `${at + 1} 0 obj\n${object}\nendobj\n`;
		return `${String(place).padStart(10, "0")} 00000 n \n`;
	});
	const table = body.length;
	const id = hex(randomBytes(16));
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.join("")}trailer\n<</Size ${objects.length + 1}/Root 1 0 R/Encrypt 4 0 R/ID[${id}${id}]>>\nstartxref\n${table}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
}
