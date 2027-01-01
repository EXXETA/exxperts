// Adapted from opencode (MIT). Copyright (c) 2025 opencode. See LICENSE.opencode.

/** A file in the deck's zip package: where its central directory record and its local data sit. */
type Entry = {
  readonly name: string;
  readonly record: number;
  readonly length: number;
  readonly local: number;
};

/**
 * The package without its pictures and media. The inspection reads only the deck's text and styles, but returns every
 * picture as base64, which for a deck of photos costs tens of megabytes of engine memory the worker never gives back.
 */
export function deckWithoutMedia(bytes: Uint8Array): Uint8Array {
  return repacked(bytes, (name) => !name.startsWith("ppt/media/"), new Map());
}

/** The package with some of its files' contents exchanged. */
export function deckWithParts(bytes: Uint8Array, parts: ReadonlyMap<string, Uint8Array>): Uint8Array {
  return repacked(bytes, () => true, parts);
}

/**
 * The files of the package that `keep` names, those in `parts` with their new content. All others keep their compressed
 * bytes. A package this cannot read, such as a ZIP64 one, stays as it is.
 */
function repacked(
  bytes: Uint8Array,
  keep: (name: string) => boolean,
  parts: ReadonlyMap<string, Uint8Array>,
): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = endOfDirectory(view);

  if (end === undefined) return bytes;

  const count = view.getUint16(end + 10, true);
  const directory = view.getUint32(end + 16, true);

  if (count === 0xffff || directory === 0xffffffff || directory > end) return bytes;

  const entries = readEntries(view, directory, end, count);

  if (!entries || !entries.some((entry) => !keep(entry.name) || parts.has(entry.name))) return bytes;

  // An entry's local header and data run up to the next entry's, or to the central directory.
  const starts = entries.map((entry) => entry.local).slice().sort((left, right) => left - right);

  const kept = entries
    .filter((entry) => keep(entry.name))
    .map((entry) => {
      const content = parts.get(entry.name);
      const from = entry.local;
      const to = starts.find((start) => start > entry.local) ?? directory;

      return { entry, content, data: content ? stored(entry.name, content) : bytes.subarray(from, to) };
    });

  // Where each kept entry's local data and directory record land in the new package.
  const locals = offsets(kept.map((part) => part.data.length));
  const records = offsets(kept.map((part) => part.entry.length));
  const size = locals.at(-1) ?? 0;
  const directorySize = records.at(-1) ?? 0;
  const out = new Uint8Array(size + directorySize + 22);
  const writer = new DataView(out.buffer);

  kept.forEach((part, index) => {
    const local = locals[index] ?? 0;
    const record = size + (records[index] ?? 0);

    out.set(part.data, local);
    out.set(bytes.subarray(part.entry.record, part.entry.record + part.entry.length), record);
    writer.setUint32(record + 42, local, true);

    // The record says of the content what its new local header does: flags, method, time, checksum and both lengths.
    if (part.content) out.set(part.data.subarray(6, 26), record + 8);
  });

  const tail = size + directorySize;

  out.set(bytes.subarray(end, end + 22), tail);
  writer.setUint16(tail + 8, kept.length, true);
  writer.setUint16(tail + 10, kept.length, true);
  writer.setUint32(tail + 12, directorySize, true);
  writer.setUint32(tail + 16, size, true);
  writer.setUint16(tail + 20, 0, true);

  return out;
}

/** A file as the package holds it, not compressed: its local header, then its content. */
function stored(name: string, content: Uint8Array): Uint8Array {
  const title = new TextEncoder().encode(name);
  const out = new Uint8Array(30 + title.length + content.length);
  const view = new DataView(out.buffer);

  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  // The name is UTF-8.
  view.setUint16(6, 0x800, true);
  view.setUint32(14, checksum(content), true);
  view.setUint32(18, content.length, true);
  view.setUint32(22, content.length, true);
  view.setUint16(26, title.length, true);
  out.set(title, 30);
  out.set(content, 30 + title.length);

  return out;
}

let checksums: Uint32Array | undefined;

/** The zip format's CRC-32. */
function checksum(content: Uint8Array): number {
  checksums ??= Uint32Array.from({ length: 256 }, (_, byte) => {
    let value = byte;

    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;

    return value;
  });

  let value = 0xffffffff;

  for (const byte of content) value = checksums[(value ^ byte) & 0xff]! ^ (value >>> 8);

  return (value ^ 0xffffffff) >>> 0;
}

/** Where each length starts when they are laid end to end, then where the last ends. */
function offsets(lengths: readonly number[]) {
  return lengths.reduce(
    (list, length) => {
      list.push((list.at(-1) ?? 0) + length);

      return list;
    },
    [0],
  );
}

/** Where the end of central directory record starts, searched back from the end past any comment. */
function endOfDirectory(view: DataView) {
  const last = view.byteLength - 22;
  const first = Math.max(0, last - 0xffff);

  for (let at = last; at >= first; at--) if (view.getUint32(at, true) === 0x06054b50) return at;

  return undefined;
}

/**
 * The central directory's records, from `directory` up to the end record at `end`; undefined when one is malformed: it
 * runs past the directory, or its local header does not sit before it.
 */
function readEntries(view: DataView, directory: number, end: number, count: number) {
  const decoder = new TextDecoder();

  return Array.from({ length: count }).reduce<{ at: number; entries: Entry[] } | undefined>(
    (state) => {
      if (!state || state.at + 46 > end || view.getUint32(state.at, true) !== 0x02014b50)
        return undefined;

      const nameLength = view.getUint16(state.at + 28, true);
      const length =
        46 + nameLength + view.getUint16(state.at + 30, true) + view.getUint16(state.at + 32, true);
      const local = view.getUint32(state.at + 42, true);

      // A local header is 30 bytes before its name and data.
      if (state.at + length > end || local + 30 > directory) return undefined;

      const name = decoder.decode(
        new Uint8Array(view.buffer, view.byteOffset + state.at + 46, nameLength),
      );

      state.entries.push({ name, record: state.at, length, local });

      return { at: state.at + length, entries: state.entries };
    },
    { at: directory, entries: [] },
  )?.entries;
}

