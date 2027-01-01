// The types of everyday-address-book-stand-in.mjs beside it; the two change together.

export interface AddressBookStandIn {
	url: string;
	requests: Array<{ method: string; path: string; status: number; signedIn: boolean; cards?: number }>;
	/** Puts another version in the place of a contact. */
	put(at: number, vCard: string): void;
	close(): Promise<void>;
}

export declare function startAddressBookStandIn(options: { user: string; password: string; contacts: string[]; home?: string; wholeOnly?: boolean; slow?: number }): Promise<AddressBookStandIn>;
