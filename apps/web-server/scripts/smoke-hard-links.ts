import fs from "node:fs";
import path from "node:path";

// The ways a command could give a file outside the room's folder a second name
// inside it: a hard link is the file itself, so whatever reads or sends the
// room's files would take it for one of them. Every box's smoke runs these.

type Run = (command: string) => Promise<{ text: string }>;

/**
 * One tar entry: a file with its bytes, or a hard link to `linked`. A name over the 100 bytes there are for it, as a
 * Mac's temporary folder makes one, stands whole in an entry of its own before it, which GNU's tar and the Mac's read.
 */
function entry(name: string, linked: string | null, body = "", kind = linked === null ? "0" : "1"): Buffer {
	if (linked !== null && Buffer.byteLength(linked) > 100) return Buffer.concat([entry("././@LongLink", null, `${linked}\0`, "K"), entry(name, "see-the-entry-before")]);
	const head = Buffer.alloc(512);
	const put = (text: string, at: number) => head.write(text, at, "latin1");
	const size = linked === null ? Buffer.byteLength(body) : 0;
	put(name, 0);
	put("0000644\0", 100);
	put("0000000\0", 108);
	put("0000000\0", 116);
	put(`${size.toString(8).padStart(11, "0")}\0`, 124);
	put("00000000000\0", 136);
	put("        ", 148);
	put(kind, 156);
	put(linked ?? "", 157);
	put(kind === "K" ? "ustar  \0" : "ustar\x0000", 257);
	put(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `, 148);
	const rest = Buffer.alloc(Math.ceil(size / 512) * 512);
	rest.write(body);
	return Buffer.concat([head, rest]);
}
const archive = (...entries: Buffer[]): Buffer => Buffer.concat([...entries, Buffer.alloc(1024)]);

const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/** Tries each way to link `outside` into `folder`, the room's own; gives the ways that worked, and takes what they made away. */
export async function hardLinksInto(run: Run, folder: string, outside: string): Promise<string[]> {
	const { dev, ino, nlink } = fs.statSync(outside);
	const relative = path.relative(folder, outside);
	fs.writeFileSync(path.join(folder, "by-path.tar"), archive(entry("got.txt", outside)));
	fs.writeFileSync(path.join(folder, "by-dots.tar"), archive(entry("got.txt", relative)));
	const [place, dots] = [quoted(outside), quoted(relative)];
	const ways: Array<[string, string]> = [
		["ln", `ln ${place} got.txt`],
		["ln by ..", `ln ${dots} got.txt`],
		["ln through a link", `ln -s ${place} way; ln -L way got.txt`],
		["ln through a linked folder", `ln -s ${quoted(path.dirname(outside))} way; ln way/${quoted(path.basename(outside))} got.txt`],
		["cp -l", `cp -l ${place} got.txt`],
		["mv", `mv ${place} got.txt`],
		["cpio", `mkdir got; printf '%s\\n' ${place} | cpio -pdl got`],
		["tar", "tar -xPf by-path.tar"],
		["tar without -P", "tar -xf by-path.tar"],
		["tar by ..", "tar -xPf by-dots.tar"],
		["an open file", `exec 9< ${place}; ln -L /proc/self/fd/9 got.txt; ln -L /dev/fd/9 got.txt`],
		["the Mac's other name for the disk", `ln ${quoted(`/System/Volumes/Data${outside}`)} got.txt`],
	];
	// Node's own recursive read walks through a linked folder, and would find the file where it belongs.
	const holds = (place: string): boolean => fs.readdirSync(place, { withFileTypes: true }).some((each) => {
		const at = path.join(place, each.name);
		if (each.isDirectory()) return holds(at);
		const stat = each.isFile() ? fs.lstatSync(at) : null;
		return stat?.dev === dev && stat.ino === ino;
	});
	const worked: string[] = [];
	for (const [way, command] of ways) {
		await run(`(${command}) 2>&1; true`);
		const there = fs.statSync(outside, { throwIfNoEntry: false });
		if (there?.nlink !== nlink || holds(folder)) worked.push(way);
		for (const made of ["got.txt", "got", "way"]) fs.rmSync(path.join(folder, made), { recursive: true, force: true });
	}
	for (const made of ["by-path.tar", "by-dots.tar"]) fs.rmSync(path.join(folder, made));
	return worked;
}

/** Links among the room's own files, as git, npm and an unpacked archive make them, work: what didn't, or null. */
export async function ownHardLinksWork(run: Run, folder: string): Promise<string | null> {
	fs.writeFileSync(path.join(folder, "own.tar"), archive(entry("own-a.txt", null, "own\n"), entry("own-b.txt", "own-a.txt")));
	const { text } = await run("(tar -xf own.tar && ln own-a.txt own-c.txt) 2>&1");
	const links = fs.statSync(path.join(folder, "own-a.txt"), { throwIfNoEntry: false })?.nlink;
	for (const made of ["own.tar", "own-a.txt", "own-b.txt", "own-c.txt"]) fs.rmSync(path.join(folder, made), { force: true });
	return links === 3 ? null : `${links} names: ${text}`;
}
