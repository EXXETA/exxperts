// The types of address-book.mjs beside it, as far as TypeScript files use it; the two change together.

export interface Contact {
	name: string;
	nickname: string;
	organisation: string;
	mails: Array<{ value: string; label: string }>;
	phones: Array<{ value: string; label: string }>;
	addresses: Array<{ value: string; label: string }>;
	birthday: string;
}

export declare function readContact(vCard: string): Contact | null;
export declare function addressBookAt(settings: { imap: { host: string }; addressBook?: string }): string | undefined;
