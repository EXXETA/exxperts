const folder = (name: string) => new URL(`/pdf-tools/${name}/`, location.href).href;

/**
 * What pdf.js reads beside its code, from the app's own server (static-files.ts): the letters of the standard fonts,
 * which a PDF may leave out, the character maps most Chinese, Japanese and Korean PDFs only name, and the decoder of a
 * scanner's JPEG 2000 pictures. That one in its form without WebAssembly, which the page's policy doesn't let run.
 */
export const pdfTools = () => ({ cMapUrl: folder("cmaps"), cMapPacked: true, standardFontDataUrl: folder("standard_fonts"), wasmUrl: folder("wasm"), useWasm: false });
