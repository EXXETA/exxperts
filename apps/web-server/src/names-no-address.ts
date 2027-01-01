// Words that become the person's own message or a standing instruction at one press: an address in them would count as
// one they wrote. Pure.

/** An address of any kind, also one written out to pass for words. A file's own name is none. */
const ADDRESS = /\w+:\/\/|\bhttps?\b|\bwww\.|\blocalhost\b|\S@\S|\p{L}:\d{2,5}(?!\d)|\b\d{1,3}(?:\.\d{1,3}){3}\b|\b\d{9,}\b|(?<!\p{L})(?:dot|punkt|punto|ponto|point|punt) \p{L}{2,}\b|\s\.\p{L}{2,}|[\p{L}\p{N}-][.。．](?!(?:xlsx?|docx?|pptx?|pdf|csv|txt|png|jpe?g|svg|html?|json|js|ts)(?![\p{L}\p{N}]))\p{L}{2,}/iu;

/** Whether a text names no address of any kind, nor hides a sign that could split one. */
export const namesNoAddress = (text: string): boolean => !/[\p{Cc}\p{Cf}]/u.test(text) && !ADDRESS.test(text.normalize("NFKC"));
