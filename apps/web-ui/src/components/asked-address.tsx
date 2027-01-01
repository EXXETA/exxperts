/** An address on a question, with the words it would tell its site standing out, so that the person needn't look for them. */
const spelled = (word: string): string => [word, encodeURIComponent(word), word.replaceAll(" ", "+"), word.replaceAll(" ", "-")]
	.map((each) => each.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");

export function AskedAddress({ address, told }: { address: string; told: readonly string[] }) {
	const parts = told.length > 0 ? address.split(new RegExp(`(${told.map(spelled).join("|")})`, "gi")) : [address];
	return <code>{parts.map((part, at) => (at % 2 === 1 ? <mark key={at} className="asked-word">{part}</mark> : part))}</code>;
}
