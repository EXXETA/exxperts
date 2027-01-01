/** From this address, from anybody at this domain, or from somebody with these words in the name or address. */
export function isFrom(asked: string, person: { name?: string; address?: string } | undefined): boolean;
