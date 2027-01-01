// An Office file with one of its parts written anew, and its parts one by one.
import JSZip from "jszip";

/** The file with `change` made to a part's text. */
export async function withPart(file: Buffer, part: string, change: (text: string) => string): Promise<Buffer> {
	const zip = await JSZip.loadAsync(file);
	const there = zip.file(part);
	if (!there) throw new Error(`the made-up file has no ${part}`);
	const was = await there.async("string");
	const is = change(was);
	if (is === was) throw new Error(`the change of ${part} changes nothing`);
	zip.file(part, is);
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** Every part unpacked. */
export async function partsOf(file: Buffer): Promise<Map<string, Buffer>> {
	const zip = await JSZip.loadAsync(file);
	const all = new Map<string, Buffer>();
	for (const entry of Object.values(zip.files)) if (!entry.dir) all.set(entry.name, await entry.async("nodebuffer"));
	return all;
}
