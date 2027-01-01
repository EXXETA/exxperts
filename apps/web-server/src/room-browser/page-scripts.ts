/**
 * The few functions the room browser runs inside a page. Each is sent to the
 * page as its source, so it uses nothing from outside itself. A page can lie to
 * them: what they return is shown and judged, never trusted as a permission.
 */

import type { Choice } from "./send-judge.js";

/** What a control is, as a person would name it. */
export interface PageControl {
	tag: string;
	type: string;
	role: string;
	/** What it says or is labelled. */
	name: string;
	/** A field whose words are secret: a password, a one-time code, a payment card. */
	secret: "sign-in" | "card" | null;
	href: string;
	/** What the form it belongs to is sent with: the form's own button, or the first one. Empty outside a form, and for a control that doesn't send it. */
	submits: string;
	/** That form sends by opening an address, which is no request to hold. */
	byAddress: boolean;
	/** Where the form it stands in goes, if it sends by opening an address: for a button that doesn't send it by itself too. */
	sendsTo: string;
	/** What the fields of that form hold now, by what the page calls them, in order; a secret one only says that it holds something. */
	form?: Array<[name: string, value: string]>;
	/** What stands beside those fields on the page, for the names the page sends them under. */
	labels?: Array<[sent: string, shown: string]>;
	/** The same for what is chosen in its lists and circles, whose sent values are often a number or a short word. */
	chosenWords?: Array<[sent: string, value: string, shown: string]>;
	/** The lists and circles of that form: what each offers, and what is chosen in it. */
	lists?: Choice[];
	/** What is pressed in there among its own buttons, a time or a colour: such a form keeps it in its program, and no field has it. */
	picked?: Array<[name: string, value: string]>;
	/** The same for a button outside any form, from the nearest place around it that holds fields: many pages are built without one. */
	near?: { form: Array<[name: string, value: string]>; lists: Array<{ name: string; chosen: string; options: string[] }> };
	/** The words the page shows around it, from the nearest place outwards, without what else can be pressed or filled in there. */
	around?: string[];
	/** What tells of a button whose own words tell nothing: the page's language and title, the box it stands in and, where it is drawn, what the page calls the drawing. */
	where?: { lang: string; title: string; box: string; drawn: string };
	/** It stands in a notice about cookies. */
	cookies: boolean;
	/** A field that offers what fits while someone types in it. */
	suggests?: true;
	/** What a list that takes several choices has so far: choosing another leaves them. */
	chosen?: string[];
	/** A select's options, in order. */
	options?: string[];
	value?: string;
	/** What an empty field shows of how it wants to be written: "TT.MM.JJJJ". */
	example?: string;
}

/** Set on a field that holds a secret, so that a picture can cover it. */
export const SECRET_MARK = "data-exxperts-secret";
/** Marks what is pressed in place of a choice the page hides: its label, drawn as a tile. */
export const TILE_MARK = "data-exxperts-tile";

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Whether a field's words are secret, by its type, its names and what it is
 * labelled. The one rule for what is typed, read, shown and pictured. A
 * password shown by the site's own eye button has an ordinary type, so its
 * names count too.
 */
function secretOf(element: any): "sign-in" | "card" | null {
	const tag = String(element?.tagName ?? "").toLowerCase();
	if (tag !== "input" && tag !== "textarea") return null;
	const type = tag === "input" ? String(element.type ?? "text").toLowerCase() : "";
	if (["checkbox", "radio", "button", "submit", "reset", "file", "image", "range", "color", "hidden"].includes(type)) return null;
	const complete = String(element.getAttribute("autocomplete") ?? "").toLowerCase();
	const labels = [...(element.labels ?? [])].map((label: any) => label.textContent).join(" ");
	const names = `${element.getAttribute("name") ?? ""} ${element.id ?? ""} ${complete}`.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");
	const said = `${labels} ${element.getAttribute("aria-label") ?? ""} ${element.getAttribute("placeholder") ?? ""}`;
	if (/\bcc-/.test(complete) || /card ?(?:number|num|no)\b|cardnumber|\bcvv|\bcvc|\bcsc\b|security ?code|kartennummer|prüfnummer|numéro de (?:la )?carte|número de (?:la )?tarjeta|numero (?:della )?carta|número do cartão|kaartnummer/i.test(`${names} ${said}`)) return "card";
	// Many shops write only "Credit card" beside the box for its number. A gift card or the name on a card is none.
	const alone = [...(element.labels ?? [])].map((label: any) => label.textContent).concat(element.getAttribute("aria-label"), element.getAttribute("placeholder")).map((each) => String(each ?? "").replace(/[\s*:.()]+/g, " ").trim());
	if (alone.some((each) => /^(?:your |ihre |deine |votre |tu |su |la tua )?(?:(?:credit|debit|bank|payment)(?: ?(?:or|\/|and) ?debit)? ?card|(?:kredit|debit|bank|zahl)-?karten?|(?:kredit|debit)?-?karten? ?-? ?(?:nr|no)|carte (?:bancaire|bleue|de (?:crédit|débit|paiement))|(?:n[°º]|no) (?:de )?(?:la )?carte(?: (?:bancaire|de crédit))?|tarjeta(?: bancaria| de (?:crédito|débito))?|carta di (?:credito|debito)|cartão de (?:crédito|débito)|creditcard|betaalkaart)$/i.test(each)) || /\b(?:credit|debit) ?card\b(?! ?(?:type|holder|name|owner|brand|exp))|kreditkarte(?!n ?(?:typ|inhaber))/i.test(names)) return "card";
	if (type === "password" || /one-time-code|(?:current|new)-password/.test(complete) || /\b(?:otp|totp|2fa|mfa|passwd|pwd)\b|pass ?(?:word|code|phrase)|passwort|kennwort|mot de passe|contraseña|\bsenha\b|wachtwoord/i.test(`${names} ${said}`)) return "sign-in";
	// A code or a PIN by what the page calls it: "Postal code", "Promo code" and the like are none.
	if (/(?:verification|security|sms|text|access|confirmation|authentication|authenticator|login|sign-?in|one-?time|backup|recovery|6-digit|six-digit) ?-?codes?\b|\bpin\b(?! ?code)|\bpin ?code\b(?=.*(?:card|sign|log))|security (?:answer|question)|(?:tigungs|sicherheits|einmal|zugangs|anmelde|verifizierungs|freigabe|sms-?)code|sicherheits(?:frage|antwort)|\btan\b|code de (?:vérification|sécurité|confirmation)|código de (?:verificación|seguridad|verificação|segurança)|codice di (?:verifica|sicurezza)|verificatiecode|beveiligingscode/i.test(`${names} ${said}`)) return "sign-in";
	return null;
}

/** Where a form goes, whole: a field called "action" hides the form's own. */
function addressOf(action: unknown, page: any): string {
	try {
		return action ? new URL(String(action), page.baseURI).href : String(page.URL);
	} catch {
		return String(page.URL);
	}
}

function describe(start: any, alone = false): PageControl | null {
	if (!start || start.nodeType !== 1) return null;
	const pressable = "a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch],[contenteditable='']";
	let element = start.closest?.(pressable) ?? start;
	if (element.tagName === "LABEL" && element.control) element = element.control;
	const tag = String(element.tagName).toLowerCase();
	const type = tag === "input" ? String(element.type ?? "text").toLowerCase() : "";
	const clean = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
	const byId = (ids: string | null) => (ids ? ids.split(/\s+/).map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "").join(" ") : "");
	const field = tag === "input" || tag === "select" || tag === "textarea";
	const labels = field ? [...(element.labels ?? [])].map((label: any) => {
		const copy = label.cloneNode(true);
		for (const inner of copy.querySelectorAll("input,select,textarea")) inner.remove();
		return copy.textContent;
	}).join(" ") : "";
	const pressed = type === "submit" || type === "button" || type === "reset";
	const name = clean(element.getAttribute("aria-label")) || clean(byId(element.getAttribute("aria-labelledby"))) || clean(labels)
		|| (pressed ? clean(element.value) || (type === "submit" ? "Submit" : "") : "") || (field ? "" : element.isContentEditable && !element.getAttribute("role") ? clean(element.getAttribute("data-placeholder")) || "Text" : clean(element.innerText ?? element.textContent))
		|| (tag === "select" && /^(?:day|tag|jour|día|giorno|dd|tt|jj|month|monat|mois|mes|mese|mm|year|jahr|année|año|anno|yyyy|jjjj|aaaa)\W*$/iu.test(clean(element.options[0]?.textContent)) ? clean(element.options[0].textContent) : "")
		|| clean(element.getAttribute("placeholder")) || clean(element.getAttribute("title")) || clean(element.getAttribute("alt")) || clean(element.querySelector?.("img[alt]")?.getAttribute("alt")) || (field ? clean(element.getAttribute("name")) : "");
	const secret = secretOf(element);
	const sends = (field && !["checkbox", "radio", "button", "reset", "file"].includes(type)) || (tag === "button" && (element.type ?? "submit") === "submit");
	// The nearest place around it that speaks of cookies, a notice's length and no more: a whole page names them in its footer.
	let cookies = false;
	for (let around = element.parentElement ?? element.getRootNode()?.host, up = 0; around && up < 12 && !cookies; around = around.parentElement ?? around.getRootNode()?.host, up++) {
		const text = String(around.textContent ?? "");
		if (text.length > 6000 || around.tagName === "BODY" || around.tagName === "HTML") break;
		cookies = /cookie|gdpr|dsgvo/i.test(text);
	}
	// What a question about pressing it can say of it: the booking's own table, the row with its bin.
	const beside: string[] = [];
	if (alone !== true && (!field || pressed || type === "image")) {
		for (let box = element.parentElement ?? element.getRootNode()?.host, up = 0; box && up < 12 && beside.length < 6; box = box.parentElement ?? box.getRootNode()?.host, up++) {
			if (box.tagName === "HTML" || String(box.textContent ?? "").length > 20000) break;
			const text = String(box.innerText ?? "");
			if (text.length > 2500) break;
			const others = new Set([...box.querySelectorAll("a,button,label,option,legend,nav,[role=button],[role=tab],[role=link]")].flatMap((each: any) => String(each.innerText || each.textContent || "").split("\n").map(clean)));
			for (const term of box.querySelectorAll("dt")) if (term.nextElementSibling?.tagName === "DD") others.add(clean(term.innerText)), others.add(clean(term.nextElementSibling.innerText));
			const pairs = [...box.querySelectorAll("dt")].flatMap((term: any) => (term.nextElementSibling?.tagName === "DD" ? [`${clean(term.innerText)}: ${clean(term.nextElementSibling.innerText)}`] : []));
			// Two buttons beside each other are one line of the text, and one at the end of a row belongs to that line.
			const names = [...others].filter(Boolean);
			const withoutNames = (line: string): string => {
				for (let left = line, name; ; left = clean(name === left ? "" : left.endsWith(` ${name}`) ? left.slice(0, -name!.length) : left.slice(name!.length))) {
					name = names.find((each) => left === each || left.endsWith(` ${each}`) || left.startsWith(`${each} `));
					if (!name) return left;
				}
			};
			const lines = [...pairs, ...text.split("\n").map((line) => withoutNames(line.split("\t").map(clean).filter(Boolean).join(": ").replace(/::/g, ":"))).filter(Boolean)];
			const words = [...new Set(lines)].join("\n");
			if (words && words !== beside.at(-1)) beside.push(words);
		}
	}
	const place = element.ownerDocument, inBox = alone === true ? null : element.closest("dialog,[role=dialog],[role=alertdialog],[aria-modal=true]");
	const boxText = inBox ? String(inBox.innerText ?? "").slice(0, 1500) : "";
	// Names a page gives for its own use, as "icon-trash" for a bin without a word: of the button and of the few things drawn in it.
	const drawn = alone === true ? "" : [element, ...[...element.querySelectorAll("svg,use,img,i,span,path,title")].slice(0, 8)].flatMap((each: any) => [String(each.getAttribute("class") ?? ""), each.id, each.getAttribute("name"), each.getAttribute("title"), each.getAttribute("data-icon"), each.getAttribute("data-testid"), each.getAttribute("data-action"), String(each.getAttribute("href") ?? each.getAttribute("xlink:href") ?? "").split("#")[1], String(each.getAttribute("src") ?? "").split("/").at(-1), String(each.tagName).toLowerCase() === "title" ? each.textContent : ""]).filter((each) => typeof each === "string" && each !== "" && each.length <= 200).join(" ").slice(0, 600);
	const button = sends && element.form ? element.form.querySelector("button:not([type=button]):not([type=reset]),input[type=submit],input[type=image]") : null;
	const inButton = (tag === "button" || type === "button") && element.form;
	const form = (button || inButton) && alone !== true ? [...element.form.elements].flatMap((each: any): Array<[string, string]> => {
		const kind = String(each.type ?? "").toLowerCase();
		if (!["INPUT", "SELECT", "TEXTAREA"].includes(each.tagName) || ["hidden", "submit", "button", "reset", "image"].includes(kind) || each.disabled || each.getClientRects().length === 0) return [];
		// Circles with none ticked are as empty as a box, and the question shows them so.
		if (kind === "radio" && each.name) {
			const group = [...element.form.elements].filter((other: any) => other.type === "radio" && other.name === each.name), called = clean(each.closest("fieldset")?.querySelector("legend")?.textContent);
			if (each === group[0] && called && !group.some((other: any) => other.checked)) return [[called, ""]];
		}
		if ((kind === "checkbox" || kind === "radio") && !each.checked) return [];
		const holds = secretOf(each) ? (each.value ? "(hidden)" : "") : kind === "file" ? [...(each.files ?? [])].map((file: any) => file.name).join(", ") : kind === "checkbox" ? "yes" : each.tagName === "SELECT" ? [...each.selectedOptions].map((option: any) => option.label || option.textContent).join(", ") : each.value;
		return [[describe(each, true)?.name || "field", clean(holds)]];
	}).slice(0, 20) : [];
	// A choice is named by its group: beside each of its circles stands only that choice's own word.
	const shown = form.length > 0 ? [...element.form.elements].flatMap((each: any): Array<[string, string]> => {
		if (!each.name || !["INPUT", "SELECT", "TEXTAREA"].includes(each.tagName) || each.getClientRects().length === 0) return [];
		const words = ["checkbox", "radio"].includes(String(each.type)) ? clean(each.closest("fieldset")?.querySelector("legend")?.textContent) : describe(each, true)?.name ?? "";
		return words ? [[String(each.name), words.replace(/[\s:*?]+$/, "")]] : [];
	}).slice(0, 60) : [];
	const chosenWords = form.length > 0 ? [...element.form.elements].flatMap((each: any): Array<[string, string, string]> => {
		if (!each.name || each.getClientRects().length === 0) return [];
		const one = each.tagName === "SELECT" && !each.multiple ? each.selectedOptions[0] : each.type === "radio" && each.checked ? each : null;
		const words = !one ? "" : one === each ? clean([...(each.labels ?? [])].map((label: any) => label.textContent).join(" ")) : clean(one.label || one.textContent);
		return words ? [[String(each.name), String(one.value), words]] : [];
	}).slice(0, 60) : [];
	const offAmong = (all: any[], named: (one: any) => string): { off?: string[] } => {
		const off = all.slice(0, 80).filter((one) => one.disabled).map(named);
		return off.length > 0 ? { off } : {};
	};
	const picked = new Map<string, string[]>();
	if (form.length > 0) for (const each of [...element.form.querySelectorAll("[aria-pressed=true],[role=radio][aria-checked=true]")].slice(0, 20)) {
		const says = clean(each.getAttribute("aria-label")) || clean(each.innerText), group = each.closest("fieldset,[role=group],[role=radiogroup]");
		if (!says || says.length > 60 || each.tagName === "INPUT" || each.getClientRects().length === 0 || each.closest("[role=toolbar],[contenteditable]")) continue;
		const label = (element.form.contains(group) ? clean(group.getAttribute("aria-label")) || clean(byId(group.getAttribute("aria-labelledby"))) || clean(group.querySelector("legend")?.textContent) : "") || "Chosen";
		picked.set(label, [...picked.get(label) ?? [], says]);
	}
	const lists = form.length > 0 ? [...element.form.elements].flatMap((each: any): Choice[] => {
		if (each.disabled || each.getClientRects().length === 0) return [];
		if (each.tagName === "SELECT" && !each.multiple) return [{ name: describe(each, true)?.name ?? "", chosen: clean(each.selectedOptions[0]?.label || each.selectedOptions[0]?.textContent), options: [...each.options].slice(0, 80).map((option: any) => clean(option.label || option.textContent)), ...offAmong([...each.options], (option: any) => clean(option.label || option.textContent)) }];
		if (each.type === "checkbox") return [{ name: describe(each, true)?.name ?? "", chosen: each.checked ? "ticked" : "not ticked", options: [], tick: true }];
		if (each.type !== "radio" || !each.name) return [];
		const group = [...element.form.elements].filter((other: any) => other.type === "radio" && other.name === each.name);
		// One where nothing is chosen yet is told by its first.
		if (!each.checked && (each !== group[0] || group.some((other: any) => other.checked))) return [];
		const words = (one: any): string => clean([...(one.labels ?? [])].map((label: any) => label.textContent).join(" ")) || clean(one.getAttribute("aria-label"));
		return [{ name: clean(each.closest("fieldset")?.querySelector("legend")?.textContent), chosen: each.checked ? words(each) : "", options: group.slice(0, 80).map(words), ...offAmong(group, words), circles: true }];
	}).slice(0, 30) : [];
	const near: { form: Array<[string, string]>; lists: Array<{ name: string; chosen: string; options: string[] }> } = { form: [], lists: [] };
	if (alone !== true && !element.form && (tag === "button" || element.getAttribute("role") === "button")) {
		for (let box = element.parentElement ?? element.getRootNode()?.host, up = 0; box && up < 8 && near.form.length === 0; box = box.parentElement ?? box.getRootNode()?.host, up++) {
			if (["BODY", "HTML", "HEADER", "NAV", "FOOTER"].includes(box.tagName) || String(box.innerText ?? "").length > 2500) break;
			const inside = [...box.querySelectorAll("input,select,textarea")].filter((each: any) => !["hidden", "submit", "button", "reset", "image", "checkbox", "radio", "file", "search", "range"].includes(String(each.type)) && !each.form && !each.disabled && !each.readOnly && !secretOf(each) && each.getClientRects().length > 0);
			if (inside.length > 12) break;
			for (const each of inside) {
				const called = describe(each, true)?.name || "field", one = each.tagName === "SELECT" ? clean(each.selectedOptions[0]?.label) : clean(each.value);
				near.form.push([called, one]);
				if (each.tagName === "SELECT" && !each.multiple) near.lists.push({ name: called, chosen: one, options: [...each.options].slice(0, 80).map((option: any) => clean(option.label || option.textContent)) });
			}
		}
	}
	return {
		...(form.length > 0 ? { form, labels: shown, chosenWords } : {}),
		...(picked.size > 0 ? { picked: [...picked].map(([label, all]): [string, string] => [label, all.join(", ")]) } : {}),
		...(near.form.length > 0 ? { near } : {}),
		...(lists.length > 0 ? { lists } : {}),
		...(beside.length > 0 ? { around: beside } : {}),
		...(alone === true ? {} : { where: { lang: String(element.closest("[lang]")?.getAttribute("lang") ?? "").slice(0, 20), title: clean(place.title), box: boxText, drawn } }),
		submits: button ? clean(button.innerText || button.value || button.getAttribute("aria-label") || button.getAttribute("alt")) || "Submit" : "",
		byAddress: button !== null && String(button.formMethod || element.form.method).toLowerCase() === "get",
		sendsTo: element.form && String(element.form.method).toLowerCase() === "get" ? addressOf(element.form.getAttribute("action"), element.ownerDocument) : "",
		cookies,
		tag, type, role: String(element.getAttribute("role") ?? ""), name, secret,
		href: tag === "a" ? String(element.href ?? "") : "",
		...(tag === "select" && element.multiple ? { chosen: [...element.selectedOptions].map((option: any) => clean(option.label || option.textContent)) } : {}),
		...(tag === "select" ? { options: [...element.options].map((option: any) => clean(option.label || option.textContent)) } : {}),
		...(tag === "input" && ["text", "tel"].includes(type) && clean(element.getAttribute("placeholder")) ? { example: clean(element.getAttribute("placeholder")).slice(0, 40) } : {}),
		...((tag === "input" || tag === "textarea") && (element.getAttribute("role") === "combobox" || /^(?:list|both|inline)$/i.test(element.getAttribute("aria-autocomplete") ?? "") || type === "search" || /autocomplete|typeahead|autosuggest/i.test(String(element.className))) ? { suggests: true as const } : {}),
		...(field && !secret && type !== "file" ? { value: clean(element.value) } : {}),
	};
}

/** A form that sends by opening an address, by what its buttons say and what the page calls its fields. */
export interface AddressForm { action: string; buttons: string[]; fields: string[]; card: boolean }

function formsOf(): AddressForm[] {
	const found: AddressForm[] = [];
	const lookIn = (root: any): void => {
		const controls = [...root.querySelectorAll("button,input,select,textarea")];
		for (const form of root.querySelectorAll("form")) {
			// A field called "method" or "action" hides the form's own.
			const own = (name: string) => String(form.getAttribute(name) ?? "");
			const all = controls.filter((each: any) => each.form === form);
			const button = (each: any) => each.tagName === "BUTTON" || ["submit", "button", "image"].includes(each.type);
			const byAddress = !/^(?:post|dialog)$/i.test(own("method")) || all.some((each: any) => button(each) && String(each.getAttribute("formmethod") ?? "").toLowerCase() === "get");
			if (!byAddress || found.length >= 60) continue;
			found.push({
				action: addressOf(own("action"), form.ownerDocument),
				buttons: all.filter(button).map((each: any) => String(each.innerText || each.value || each.getAttribute("aria-label") || each.getAttribute("alt") || "").replace(/\s+/g, " ").trim().slice(0, 80)).filter(Boolean).slice(0, 8),
				fields: all.filter((each: any) => !button(each) && each.type !== "hidden" && each.name).map((each: any) => String(each.name).slice(0, 80)).slice(0, 40),
				card: all.some((each: any) => secretOf(each) === "card"),
			});
		}
		for (const each of root.querySelectorAll("*")) if (each.shadowRoot) lookIn(each.shadowRoot);
	};
	lookIn((globalThis as any).document);
	return found;
}

/** The values the page's secret fields hold now, in open shadow roots too. Each such field is marked for the pictures. */
function secrets(mark: string): string[] {
	const found: string[] = [];
	const lookIn = (root: any): void => {
		for (const element of root.querySelectorAll("*")) {
			if (element.shadowRoot) lookIn(element.shadowRoot);
			// A field that was secret once stays so: its type changes when the person looks at what they typed.
			if (!element.hasAttribute(mark) && secretOf(element) === null) continue;
			element.setAttribute(mark, "");
			if (element.value) found.push(String(element.value));
		}
	};
	lookIn((globalThis as any).document);
	return found;
}

/**
 * Where the page's secret fields are, over two drawings of the page. A field
 * that isn't marked yet, or one that something moves, gives an answer that is
 * never the same twice.
 */
function places(mark: string): Promise<string> {
	const page = globalThis as any;
	const look = (): string => {
		const found: string[] = [];
		const lookIn = (root: any): void => {
			for (const element of root.querySelectorAll("*")) {
				if (element.shadowRoot) lookIn(element.shadowRoot);
				const known = element.hasAttribute(mark);
				if (!known && secretOf(element) === null) continue;
				const { x, y, width, height } = element.getBoundingClientRect();
				found.push(known ? [x, y, width, height].join() : `new ${Math.random()}`);
			}
		};
		lookIn(page.document);
		return found.join(" ");
	};
	const first = look();
	if (first === "") return Promise.resolve("");
	return new Promise((resolve) => {
		const again = () => {
			const second = look();
			resolve(first === second ? first : `moves ${Math.random()}`);
		};
		// A page nobody draws gives no next drawing.
		const late = setTimeout(again, 100);
		page.requestAnimationFrame(() => page.requestAnimationFrame(() => { clearTimeout(late); again(); }));
	});
}

/** Watches, until `end`, for a secret field that isn't marked yet: one added meanwhile, or one that became secret. */
function arrivals(mark: string): { end: () => boolean } {
	const page = globalThis as any;
	let came = false;
	const watching = new page.MutationObserver((changes: any[]) => {
		for (const { type, target, addedNodes } of changes) {
			if (came) return;
			if (type === "attributes") came = !target.hasAttribute(mark) && secretOf(target) !== null;
			else for (const node of addedNodes) if (node.nodeType === 1) lookIn(node);
		}
	});
	const lookIn = (element: any): void => {
		for (const each of [element, ...element.querySelectorAll("*")]) {
			if (!each.hasAttribute(mark) && secretOf(each) !== null) came = true;
			if (each.shadowRoot) watch(each.shadowRoot);
		}
	};
	const watch = (root: any): void => {
		watching.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["type", "autocomplete", "name", "id", "placeholder", "aria-label"] });
		for (const child of root.children) lookIn(child);
	};
	watch(page.document);
	return { end: () => { const late = watching.takeRecords(); watching.disconnect(); return came || late.length > 0 && late.some(({ target, addedNodes }: any) => (target.hasAttribute && !target.hasAttribute(mark) && secretOf(target) !== null) || [...addedNodes].some((node: any) => node.nodeType === 1 && [node, ...node.querySelectorAll("*")].some((each: any) => !each.hasAttribute(mark) && secretOf(each) !== null))); } };
}

/** The element the keyboard is in, inside open shadow roots too. */
function focused(): any {
	let found = (globalThis as any).document.activeElement;
	while (found?.shadowRoot?.activeElement) found = found.shadowRoot.activeElement;
	return found;
}

/** Whether words typed now go into it: a field, a page that is a document, or something of the page's own that lets nobody look inside. */
function takes(element: any): boolean {
	if (!element) return false;
	if (element.isContentEditable || element.editContext || element.ownerDocument?.designMode === "on") return true;
	const tag = String(element.tagName).toLowerCase();
	if (tag === "input") return !["button", "submit", "reset", "checkbox", "radio", "range", "file", "image", "color"].includes(String(element.type).toLowerCase());
	return tag === "textarea" || (tag.includes("-") && !element.shadowRoot);
}

function atPoint(point: { x: number; y: number }): any {
	const doc = (globalThis as any).document;
	let found = doc.elementFromPoint(point.x, point.y);
	for (let inner = found?.shadowRoot?.elementFromPoint?.(point.x, point.y); inner && inner !== found; inner = found.shadowRoot?.elementFromPoint?.(point.x, point.y)) found = inner;
	return found;
}

/** The cursor the page wants over an element, as Chromium itself would choose it. */
function cursor(start: any): string {
	const element = start?.nodeType === 1 ? start : start?.parentElement;
	if (!element) return "default";
	const wanted = String((globalThis as any).getComputedStyle(element).cursor).split(",").at(-1)!.trim();
	if (wanted !== "auto") return /^[a-z-]{1,20}$/.test(wanted) ? wanted : "default";
	if (element.closest("a[href]")) return "pointer";
	if (element.closest("input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]),textarea,[contenteditable='']," + "[contenteditable=true]")) return "text";
	return [...element.childNodes].some((node: any) => node.nodeType === 3 && node.data.trim() !== "") ? "text" : "default";
}

/** What is marked in the page or in the field the keyboard is in; never a password. */
function marked(): string {
	const doc = (globalThis as any).document;
	const field = doc.activeElement;
	if (field && (field.tagName === "TEXTAREA" || (field.tagName === "INPUT" && field.type !== "password")) && typeof field.selectionStart === "number" && field.selectionEnd > field.selectionStart) return field.value.slice(field.selectionStart, field.selectionEnd);
	return String((globalThis as any).getSelection?.() ?? "");
}

/** Moves the page to the words, or that far down, for whoever watches it being read. Words that aren't found move nothing. */
function reveal({ words, share }: { words: string; share: number }): void {
	const page = globalThis as any;
	const top = page.document.scrollingElement;
	if (!words) return top?.scrollTo({ top: share * top.scrollHeight, behavior: "smooth" });
	const texts = page.document.createTreeWalker(page.document.body, 4);
	for (let seen = 0; seen < 20_000 && texts.nextNode(); seen++) {
		const holder = texts.currentNode.parentElement;
		if (!texts.currentNode.data.toLowerCase().includes(words.toLowerCase()) || !holder?.checkVisibility?.() || ["SCRIPT", "STYLE"].includes(holder.tagName)) continue;
		return holder.scrollIntoView({ block: "center", behavior: "smooth" });
	}
}

/** The site's own mark as a data address, asked for by the page itself and so through the same guard as everything else. */
async function icon(most: number): Promise<string> {
	const doc = (globalThis as any).document;
	const links = [...doc.querySelectorAll("link[rel~='icon' i],link[rel='apple-touch-icon' i]")];
	const size = (link: any) => Number.parseInt(link.sizes?.value, 10) || 16;
	links.sort((a: any, b: any) => Math.abs(size(a) - 32) - Math.abs(size(b) - 32));
	for (const address of [...links.slice(0, 3).map((link: any) => link.href), new URL("/favicon.ico", doc.baseURI).href]) {
		if (/^data:image\//.test(address)) return address;
		const mark = await fetch(address, { credentials: "omit", signal: AbortSignal.timeout(4_000) }).then((answer) => (answer.ok ? answer.blob() : null)).catch(() => null);
		if (!mark || !/^image\//.test(mark.type) || mark.size > most * 0.7) continue;
		return new Promise((resolve) => {
			const reader = new (globalThis as any).FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.onerror = () => resolve("");
			reader.readAsDataURL(mark);
		});
	}
	return "";
}

/** The link in sight that goes to exactly this address, or null. */
function linkFor(address: string): any {
	const doc = (globalThis as any).document;
	return [...doc.querySelectorAll("a[href]")].find((link: any) => {
		if (link.href !== address || !link.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) return false;
		const { width, height } = link.getBoundingClientRect();
		return width > 1 && height > 1;
	}) ?? null;
}

/**
 * The choices a page hides to draw its own tiles or boxes in their place: a size, a plan, "I agree". Each label that is pressed
 * for one gets a number that stays its own; returned are those in sight, in the page's order.
 */
function tilesOf(mark: string): Array<{ role: string; name: string; at: number }> {
	const page = globalThis as any;
	const clean = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();
	const found: Array<{ role: string; name: string; at: number }> = [];
	const inputs: any[] = [];
	const lookIn = (root: any): void => {
		for (const each of root.querySelectorAll("input[type=radio],input[type=checkbox]")) inputs.push(each);
		for (const each of root.querySelectorAll("*")) if (each.shadowRoot) lookIn(each.shadowRoot);
	};
	lookIn(page.document);
	for (const input of inputs.slice(0, 400)) {
		if (input.disabled) continue;
		const { width, height } = input.getBoundingClientRect();
		const style = page.getComputedStyle(input);
		if (style.display === "none" || style.visibility === "hidden" || (width > 0 && height > 0)) continue;
		const label = [...(input.labels ?? [])].find((each: any) => {
			const box = each.getBoundingClientRect();
			return box.width > 1 && box.height > 1 && each.checkVisibility?.({ visibilityProperty: true });
		});
		if (!label) continue;
		// A page that copies a tile copies its number too.
		if (!label.hasAttribute(mark) || found.some(({ at }) => String(at) === label.getAttribute(mark))) label.setAttribute(mark, String(page.__exxpertsTiles = (page.__exxpertsTiles ?? 0) + 1));
		found.push({ role: String(input.getAttribute("role") ?? input.type), name: clean(input.getAttribute("aria-label")) || clean(label.innerText ?? label.textContent), at: Number(label.getAttribute(mark)) });
	}
	return found;
}

/** Places to write in that say nothing of being one, as many editors for a mail or a comment are: each gets a number as a tile does. */
function editorsOf(mark: string): Array<{ name: string; holds: string; at: number }> {
	const page = globalThis as any;
	const clean = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();
	const { document: doc } = page;
	const all = doc.designMode === "on" && doc.body ? [doc.body] : [...doc.querySelectorAll("[contenteditable]")].filter((each: any) => each.isContentEditable && !each.parentElement?.isContentEditable && !/^(?:textbox|searchbox|combobox)$/.test(each.getAttribute("role") ?? ""));
	return all.filter((each: any) => {
		const { width, height } = each.getBoundingClientRect();
		return width > 40 && height > 8 && each.checkVisibility?.({ visibilityProperty: true });
	}).slice(0, 5).map((each: any) => {
		if (!each.hasAttribute(mark)) each.setAttribute(mark, String(page.__exxpertsTiles = (page.__exxpertsTiles ?? 0) + 1));
		return { name: (clean(each.getAttribute("aria-label") || each.getAttribute("placeholder") || each.getAttribute("data-placeholder") || page.frameElement?.title) || "Text").slice(0, 60), holds: clean(each.innerText).slice(0, 200), at: Number(each.getAttribute(mark)) };
	});
}

/**
 * What shows a hand under the pointer and says nothing at all: a switch drawn as a box, five stars drawn as pictures. The text of a
 * page has no line for them, so each gets one, by the words beside it and its place among others like it.
 */
function silentOf(mark: string): Array<{ name: string; at: number }> {
	const page = globalThis as any;
	const clean = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();
	const said = "a,button,label,input,select,textarea,summary,[role],[aria-label],[title],[contenteditable]";
	const all = [...page.document.querySelectorAll("div,span,i,em,svg")].filter((each: any) => each.childElementCount <= 3 && each.querySelectorAll("*").length <= 12 && !clean(each.textContent) && !each.closest(said) && !each.querySelector(`${said},img[alt]`)).slice(0, 400).filter((each: any) => {
		if (page.getComputedStyle(each).cursor !== "pointer" || (each.parentElement && page.getComputedStyle(each.parentElement).cursor === "pointer")) return false;
		const { width, height } = each.getBoundingClientRect();
		return width >= 10 && height >= 10 && width <= 200 && height <= 100 && each.checkVisibility?.({ visibilityProperty: true });
	}).slice(0, 20);
	return all.map((each: any) => {
		if (!each.hasAttribute(mark)) each.setAttribute(mark, String(page.__exxpertsTiles = (page.__exxpertsTiles ?? 0) + 1));
		const alike = all.filter((other: any) => other.parentElement === each.parentElement);
		let beside = "";
		for (let box = each, up = 0; box && up < 3 && !beside; box = box.parentElement, up++) for (let before = box.previousElementSibling; before && !beside; before = before.previousElementSibling) beside = clean(before.innerText ?? before.textContent);
		const drawn = clean(String(each.getAttribute("class") ?? "").split(/\s+/).filter((name: string) => /^[a-z]+(?:-[a-z]+)*$/i.test(name)).at(-1));
		const words = [beside.length <= 60 ? beside : "", drawn].filter(Boolean).join(", ") || "no words";
		return { name: alike.length > 1 ? `${alike.indexOf(each) + 1} of ${alike.length} ${words}` : words, at: Number(each.getAttribute(mark)) };
	});
}

/**
 * Where to take hold of what is called `what`, and where to let go of it so that it lands at `to`: beside another card or in a
 * column. Both are words on the page. What belongs to one of them is the biggest box around its words that the other isn't in.
 */
function placesToDrag({ what, to }: { what: string; to: string }): { from: [number, number]; onto: [number, number]; into: string } | { why: string } {
	const page = globalThis as any, doc = page.document;
	const clean = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();
	const named = (words: string): any[] => {
		const all = [...doc.querySelectorAll("body *")].filter((each: any) => each.checkVisibility?.({ visibilityProperty: true }) && !["SCRIPT", "STYLE", "OPTION"].includes(each.tagName));
		const says = (each: any) => [clean(each.getAttribute("aria-label")), clean(each.innerText)].map((text) => text.toLowerCase());
		const fits = all.filter((each: any) => says(each).includes(words.toLowerCase()));
		const starts = fits.length > 0 ? fits : all.filter((each: any) => says(each).some((text) => text.startsWith(`${words.toLowerCase()} `) && text.length < words.length + 60));
		return starts.filter((each: any) => !starts.some((other: any) => other !== each && each.contains(other)));
	};
	const [items, goals] = [named(what), named(to)];
	if (items.length !== 1) return { why: items.length ? `“${what}” stands on the page ${items.length} times` : `nothing on the page is called “${what}”` };
	const item = items[0], others = goals.filter((each) => !each.contains(item) && !item.contains(each));
	if (others.length !== 1) return { why: others.length ? `“${to}” stands on the page ${others.length} times` : `no other place on the page is called “${to}”` };
	const goal = others[0];
	const without = (start: any, other: any) => {
		let box = start;
		while (box.parentElement && !box.parentElement.contains(other)) box = box.parentElement;
		return box;
	};
	const held = (start: any, end: any) => {
		for (let box = start; box; box = box === end ? null : box.parentElement) if (box.draggable === true && !["A", "IMG"].includes(box.tagName) || /^(?:grab|move)$/.test(page.getComputedStyle(box).cursor) || box.getAttribute("aria-roledescription")) return box;
		return null;
	};
	const [mine, theirs] = [without(item, goal), without(goal, item)];
	const row = held(item, mine) ?? item;
	const handle = held(item, mine) ? null : [...mine.querySelectorAll("*")].find((each: any) => each.getClientRects().length > 0 && !each.contains(item) && (held(each, each) || /drag|reorder|verschieben|ziehen/i.test(each.getAttribute("aria-label") ?? "")) && (without(item, each).contains(item) && without(each, item).parentElement?.contains(item) && !(without(item, each).innerText ?? "").includes("\n")));
	const grip = handle ?? row, beside = held(goal, theirs);
	grip.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
	const from = grip.getBoundingClientRect();
	// Beside a card the hand lets go on that card, and in a column under its last one.
	const last = beside ? null : [...theirs.querySelectorAll("*")].filter((each: any) => held(each, each)).at(-1) as any;
	const box = (beside ?? theirs).getBoundingClientRect(), under = last?.getBoundingClientRect();
	const y = beside || !(box.bottom - (under?.bottom ?? goal.getBoundingClientRect().bottom) > 12) ? (under ? under.bottom - 4 : box.top + box.height / 2) : Math.min(box.bottom - 6, (under?.bottom ?? goal.getBoundingClientRect().bottom) + 20);
	const onto: [number, number] = [box.left + box.width / 2, y];
	const inside = ([x, top]: [number, number]) => x >= 0 && top >= 0 && x <= page.innerWidth && top <= page.innerHeight;
	const start: [number, number] = [from.left + from.width / 2, from.top + from.height / 2];
	if (!inside(start) || !inside(onto)) return { why: "the two places don't fit on the screen together" };
	return { from: start, onto, into: clean((theirs.innerText ?? "").split("\n").find((line: string) => line.trim())).slice(0, 60) };
}

/** The boxes and lists a page says it needs and that hold nothing yet, by their labels. */
function stillNeeded(): string[] {
	const doc = (globalThis as any).document;
	const clean = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();
	return [...doc.querySelectorAll("input,select,textarea")].slice(0, 200).flatMap((each: any) => {
		if (["hidden", "submit", "button", "reset", "image", "checkbox", "radio", "file", "search", "range", "color"].includes(String(each.type)) || each.disabled || each.readOnly || clean(each.value) !== "" || each.getClientRects().length === 0 || secretOf(each)) return [];
		const label = clean([...(each.labels ?? [])].map((one: any) => {
			const own = one.cloneNode(true);
			for (const inside of own.querySelectorAll("input,select,textarea")) inside.remove();
			return own.textContent;
		}).join(" ")), name = clean(each.getAttribute("aria-label")) || label || clean(each.placeholder);
		return name && name.length <= 80 && (each.required || each.getAttribute("aria-required") === "true" || /\*$/.test(label)) ? [name] : [];
	}).slice(0, 30);
}

/** Rows of buttons of which one can be pressed in, a colour or a size: what they are for and what they say. A toolbar's switches are no choice. */
function rowsToPress(): Array<{ label: string; names: string[] }> {
	const doc = (globalThis as any).document;
	const clean = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();
	const nameOf = (each: any) => clean(each.getAttribute("aria-label")) || clean(each.innerText);
	const rows = new Map<any, any[]>();
	for (const each of [...doc.querySelectorAll("button[aria-pressed],[role=button][aria-pressed]")].slice(0, 200)) {
		if (each.getClientRects().length === 0 || each.closest("[role=toolbar],[contenteditable]")) continue;
		let box = each.parentElement;
		// Each may stand in an entry of its own.
		for (let up = 0; box && up < 2 && box.querySelectorAll("[aria-pressed]").length < 2; up++) box = box.parentElement;
		if (box) rows.set(box, [...rows.get(box) ?? [], each]);
	}
	// Rows of seats, of which several may be pressed: "Row C, seat 4" and "Row C, seat 5". Read as one choice each, they never came to an end.
	const kinds = [...rows.values()].map((all) => new Set(all.map((each) => nameOf(each).replace(/\d+|(?<!\p{L})\p{L}(?!\p{L})/gu, "#"))));
	const isPlan = (at: number) => kinds[at]!.size === 1 && kinds.some((other, index) => index !== at && other.size === 1 && [...other][0] === [...kinds[at]!][0]);
	return [...rows].flatMap(([box, all], at) => {
		const names = all.map(nameOf);
		if (isPlan(at)) return [];
		if (all.length < 2 || all.length > 30 || all.filter((each) => each.getAttribute("aria-pressed") === "true").length > 1 || new Set(names).size < names.length || names.some((name) => !name || name.length > 80)) return [];
		const group = box.closest("fieldset,[role=group],[aria-labelledby]"), by = String(group?.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => (id ? doc.getElementById(id)?.textContent ?? "" : "")).join(" ");
		const before = clean(box.previousElementSibling?.innerText);
		return [{ label: clean(group?.getAttribute("aria-label")) || clean(by) || clean(group?.querySelector("legend")?.textContent) || (before.length <= 40 ? before.replace(/[\s:*]+$/, "") : "") || "Choice", names }];
	});
}

/**
 * The words of what is pressed on this page though it is no button and shows no hand: a question that folds open, a line with a
 * press of its own, and the head of a menu that opens under the pointer.
 */
function pressedToo(): string[] {
	const doc = (globalThis as any).document;
	const clean = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();
	const seen = (each: any) => each.getClientRects().length > 0 && each.checkVisibility?.({ visibilityProperty: true });
	const heads = [...doc.querySelectorAll("nav li,header li,[role=navigation] li")].filter((each: any) => !each.querySelector(":scope > a[href],:scope > button") && [...each.children].some((inner: any) => !seen(inner) && inner.querySelector("a[href]")));
	return [...new Set([...doc.querySelectorAll("summary,[onclick],[onclick] > li,[tabindex='0']"), ...heads].slice(0, 300).filter(seen).map((each: any) => clean(each.innerText)).filter((words) => words && words.length <= 100))] as string[];
}

/** How many choices the page offers now under a field, as far as it calls them so. */
function offers(): number {
	return [...(globalThis as any).document.querySelectorAll("[role=option],[role=listbox] li,.ui-menu-item")].filter((each: any) => each.getClientRects().length > 0).length;
}

/** What lies over a control's middle, by its own name or first words, and the buttons in it. Null where nothing else does. */
function coverOf(element: any): { name: string; buttons: string[]; list?: true } | null {
	const doc = element.ownerDocument;
	const { left, top, width, height } = element.getBoundingClientRect();
	let over = doc.elementFromPoint(left + width / 2, top + height / 2);
	if (!over || over === element || element.contains(over) || over.contains(element)) return null;
	const clean = (text: unknown, most: number) => String(text ?? "").replace(/["“”\s]+/g, " ").trim().slice(0, most);
	// What a field offers for the words typed in it stays open until one of them is pressed.
	const list = over.closest("[role=listbox],.ui-autocomplete") ?? over.closest("[role=option]")?.parentElement;
	if (list && !list.contains(element)) return { name: "", list: true, buttons: [...list.querySelectorAll("[role=option],li")].filter((each: any) => each.getClientRects().length > 0).slice(0, 5).map((each: any) => clean(each.innerText, 40)).filter(Boolean) };
	const named = over.closest("dialog,[role=dialog],[role=alertdialog]");
	// A shade over the page holds its window, or stands beside it.
	for (; !named && over.parentElement && over.parentElement !== doc.body && !over.parentElement.contains(element); ) over = over.parentElement;
	const window = named ?? over.querySelector("dialog,[role=dialog],[role=alertdialog]") ?? [...doc.querySelectorAll("dialog[open],[role=dialog],[role=alertdialog]")].reverse().find((each: any) => each.checkVisibility?.({ visibilityProperty: true })) ?? over;
	const buttons = [...window.querySelectorAll("button,[role=button],a[href]")].filter((each: any) => each.getClientRects().length > 0).map((each: any) => clean(each.getAttribute("aria-label") || each.innerText || each.title, 40)).filter(Boolean);
	return { name: clean(window.getAttribute("aria-label") || window.querySelector("h1,h2,h3,h4")?.textContent || window.innerText, 60), buttons: [...new Set(buttons)].slice(0, 5) as string[] };
}

/** Where the wheel has to stand so that something moves: the middle of the page, or of the largest box in sight that goes on in this direction where the page itself doesn't. */
function wheelPlace(down: boolean): { x: number; y: number; height: number } | null {
	const page = globalThis as any;
	const top = page.document.scrollingElement;
	const goesOn = (each: any) => (down ? each.scrollTop + each.clientHeight < each.scrollHeight - 2 : each.scrollTop > 2);
	if (!top || (goesOn(top) && !/hidden|clip/.test(page.getComputedStyle(top).overflowY))) return null;
	let best: { x: number; y: number; height: number; size: number } | null = null;
	const all = page.document.querySelectorAll("*");
	for (let at = 0; at < all.length && at < 20_000; at++) {
		const each = all[at];
		if (each === top || each.scrollHeight <= each.clientHeight + 2 || !goesOn(each) || !/auto|scroll|overlay/.test(page.getComputedStyle(each).overflowY)) continue;
		const box = each.getBoundingClientRect();
		const [left, right, above, below] = [Math.max(0, box.left), Math.min(page.innerWidth, box.right), Math.max(0, box.top), Math.min(page.innerHeight, box.bottom)];
		const size = Math.max(0, right - left) * Math.max(0, below - above);
		if (size > (best?.size ?? 2_000)) best = { x: (left + right) / 2, y: (above + below) / 2, height: below - above, size };
	}
	return best && { x: best.x, y: best.y, height: best.height };
}

/**
 * Presses the plain no of a notice about cookies, once there is one in sight, and says whether it did. By the page's own
 * means and in its own frame: nothing the page couldn't do itself. Only where it is a notice and no part of the page that
 * speaks of cookies: over the page or in a frame of its own, with words about privacy, and nothing in sight in it to fill in.
 * A page that stood still gets to this late, and by then a hand may be on it: past `until` it is left alone, and says "late".
 * With `look` it only says whether there is one.
 */
function noToCookies({ no, refuses, costs, notice, look, until }: { no: string; refuses: string; costs: string; notice: string; look?: true; until: number }): boolean | "late" {
	if (Date.now() > until) return "late";
	const page = globalThis as any, plain = new RegExp(no, "u"), within = new RegExp(no.slice(1, -1), "u"), about = new RegExp(notice, "iu");
	const spaced = (text: unknown) => String(text ?? "").toLowerCase().replace(/[’`]/g, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim();
	// A button has the name one reads on it and may have another for people who hear the page: "Reject all", and "Reject the use of
	// cookies for the purposes described". One of them is a plain no, and the other says no more than that.
	const isNo = (button: any): boolean => {
		// What is read on it makes the page lay itself out: asked only where the words could be a no.
		if (![button.textContent, button.getAttribute("aria-label"), button.value].some((name) => within.test(spaced(name)))) return false;
		const names = [button.tagName === "INPUT" ? button.value : button.innerText, button.getAttribute("aria-label")].map(spaced).filter(Boolean);
		return names.some((name) => plain.test(name)) && names.every((name) => plain.test(name) || (/cookie/.test(name) && new RegExp(refuses, "u").test(name) && !new RegExp(costs, "u").test(name)));
	};
	/** The language the notice itself is read in is nothing to fill in: many have such a list in a corner. */
	const forLanguage = (list: any): boolean => list.tagName === "SELECT" && list.options.length > 0 && [...list.options].every(({ value }: any) => /^[a-z]{2}(?:[-_][a-z]{2,4})?$/i.test(value));
	const WINDOWS = "dialog,[role=dialog],[role=alertdialog],[aria-modal=true]";
	const ownFrame = page.parent !== page || /^consent\./.test(page.location.hostname);
	const up = (element: any) => element.parentElement ?? element.getRootNode()?.host ?? null;
	const lookIn = (root: any, depth: number): boolean => {
		for (const button of root.querySelectorAll("button,[role=button],input[type=button],input[type=submit],a:not([href]),a[href^='#'],a[href^='javascript:']")) {
			if (button.disabled || (button.textContent ?? "").length > 200 || !isNo(button) || !button.checkVisibility?.({ visibilityProperty: true, opacityProperty: true })) continue;
			let words = "", asks = false, over = ownFrame;
			for (let around = up(button), steps = 0; around && steps < 20 && around.tagName !== "HTML" && (ownFrame || around.tagName !== "BODY"); around = up(around), steps++) {
				const here = String(around.innerText ?? "");
				if (here.length > 6000) break;
				// The place a tree of its own hangs from has no words itself.
				words = here || words;
				asks ||= [...around.querySelectorAll("input,textarea,select")].some((each: any) => !["hidden", "checkbox", "radio", "button", "submit", "reset"].includes(String(each.type)) && !forLanguage(each) && each.offsetWidth > 1 && each.offsetHeight > 1);
				const stands = page.getComputedStyle(around).position, window = stands === "fixed" || around.matches(WINDOWS);
				over ||= window || stands === "sticky";
				// Here the notice ends: the search field of the page behind it is none of its own.
				if (window && /cookie/i.test(words) && about.test(words) && !around.parentElement?.closest(WINDOWS)) break;
			}
			if (!over || asks || !/cookie/i.test(words) || !about.test(words)) continue;
			if (!look) button.click();
			return true;
		}
		// Some notices stand in a tree of their own.
		if (depth < 3) for (const each of [...root.querySelectorAll("*")].slice(0, 20_000)) if (each.shadowRoot && lookIn(each.shadowRoot, depth + 1)) return true;
		return false;
	};
	return lookIn(page.document, 0);
}

/**
 * How the films of a page stand, with the place they are at: one that should run and waits, one that runs, or one that is
 * paused with nothing to show, as a player leaves it that gave up, and a poster too. A still or a small one in a corner is none.
 * `nth` tells one film from another, `toWatch` one to watch from an advert, a preview or a moving background: those are small,
 * go round, or are short and without sound. A site that may not start with sound begins its long film without.
 */
function filmsOf(): { at: number; nth: number; toWatch: boolean; stands: "waits" | "runs" | "empty" } | null {
	const page = globalThis as any, every = [...page.document.querySelectorAll("video")];
	const films = every.filter((film: any) => film.clientWidth >= 240 && film.clientHeight >= 130 && !film.ended);
	const all = films.map((film: any) => ({ at: Number(film.currentTime) || 0, nth: every.indexOf(film), toWatch: !film.loop && film.clientWidth * 2 >= page.innerWidth && ((!film.muted && film.volume > 0) || film.duration >= 60), stands: film.error || (!film.paused && film.readyState < 3) ? "waits" as const : !film.paused ? "runs" as const : film.readyState < 3 ? "empty" as const : null }));
	for (const stands of ["waits", "runs", "empty"] as const) for (const each of all) if (each.stands === stands) return { ...each, stands };
	return null;
}

/** Whether the page's film to watch, as filmsOf knows one, runs, is about to begin, or stands: paused, stopped, over or never begun. */
function filmState(): "runs" | "begins" | "stands" | null {
	const page = globalThis as any;
	const films = [...page.document.querySelectorAll("video")].filter((film: any) => film.clientWidth * 2 >= page.innerWidth && film.clientHeight >= 130 && !film.loop && ((!film.muted && film.volume > 0) || film.duration >= 60));
	if (films.length === 0) return null;
	const going = films.filter((film: any) => !film.paused && !film.ended && !film.error);
	return going.some((film: any) => film.readyState >= 3 && film.currentTime > 0) ? "runs" : going.length > 0 ? "begins" : "stands";
}

/**
 * Runs in every document before its own scripts. A browser without a window plays aloud on the computer all the same, so
 * each page is silent until the app says that someone listens: an event whose name only the app and this script know.
 * What begins aloud is muted right after it began, not before: whether it may begin by itself stays the page's matter.
 */
const quietUntilHeard = (name: string): void => {
	let aloud = false;
	/** What only we muted. What the page or the person muted stays so. */
	const ours = new WeakSet<HTMLMediaElement>(), seen = new WeakSet<HTMLMediaElement>();
	const known = new Set<WeakRef<HTMLMediaElement>>(), gates = new Set<WeakRef<GainNode>>();
	const hush = (media: HTMLMediaElement) => {
		if (!seen.has(media)) {
			seen.add(media);
			known.add(new WeakRef(media));
		}
		if (aloud || isMuted.call(media)) return;
		ours.add(media);
		mute.call(media, true);
	};
	// A page is answered as if it had its way: one that unmuted its player over and over was heard for a moment each time, before this heard of it.
	const muted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "muted")!, isMuted = muted.get!, mute = muted.set!;
	Object.defineProperty(HTMLMediaElement.prototype, "muted", {
		...muted,
		get() { return !ours.has(this) && isMuted.call(this); },
		set(wanted) {
			const before = this.muted;
			// One that nobody pressed anything for may play only without sound, and stops as the page unmutes it: that stays the page's matter too.
			const holds = !aloud && isMuted.call(this) && (ours.has(this) || (!this.paused && navigator.userActivation.hasBeenActive));
			if (!holds || wanted) {
				ours.delete(this);
				if (!wanted || !isMuted.call(this)) return void mute.call(this, wanted);
			} else ours.add(this);
			if (this.muted !== before) queueMicrotask(() => this.dispatchEvent(new Event("volumechange")));
		},
	});
	const heard = ({ target }: Event) => { if (target instanceof HTMLMediaElement) hush(target); };
	for (const what of ["play", "playing", "volumechange"]) addEventListener(what, heard, true);
	// A player outside the document, or in a part of its own, sends these events to nobody here.
	const { play } = HTMLMediaElement.prototype;
	HTMLMediaElement.prototype.play = function () {
		const began = play.call(this);
		hush(this);
		return began;
	};
	const gateOf = new WeakMap<BaseAudioContext, GainNode>();
	const gate = (to: unknown): GainNode | null => {
		if (!(to instanceof AudioDestinationNode) || !(to.context instanceof AudioContext)) return null;
		let through = gateOf.get(to.context);
		if (!through) {
			through = to.context.createGain();
			through.gain.value = aloud ? 1 : 0;
			connect.call(through, to as never);
			gateOf.set(to.context, through);
			gates.add(new WeakRef(through));
		}
		return through;
	};
	const { connect, disconnect } = AudioNode.prototype;
	AudioNode.prototype.connect = function (this: AudioNode, to: any, ...at: any[]) {
		const through = gate(to);
		if (!through) return connect.call(this, to, ...at as []) as never;
		connect.call(this, through as never, ...at as []);
		return to;
	} as never;
	AudioNode.prototype.disconnect = function (this: AudioNode, ...given: any[]) {
		return disconnect.apply(this, (given.length > 0 ? [gate(given[0]) ?? given[0], ...given.slice(1)] : []) as never);
	} as never;
	addEventListener(name, (event) => {
		event.stopImmediatePropagation();
		const said = (event as CustomEvent<{ aloud: boolean; sounds?: boolean }>).detail, before = aloud;
		aloud = said.aloud;
		said.sounds = false;
		for (const each of known) {
			const media = each.deref();
			if (!media) {
				known.delete(each);
				continue;
			}
			if (!aloud) hush(media);
			else if (ours.delete(media)) mute.call(media, false);
			const { srcObject } = media, tracks = srcObject instanceof MediaStream ? srcObject.getAudioTracks().length : (media as { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
			if (!media.paused && !media.ended && tracks !== 0 && media.volume > 0 && !media.muted) said.sounds = true;
		}
		for (const each of gates) {
			const through = each.deref();
			if (!through) gates.delete(each);
			else {
				if (aloud !== before) through.gain.value = aloud ? 1 : 0;
				if (through.context.state === "running") said.sounds = true;
			}
		}
	}, true);
};
/** Tells a page whether someone listens, and answers whether anything there can be heard. */
const listen = ({ name, aloud }: { name: string; aloud: boolean }): boolean => {
	const said: { aloud: boolean; sounds?: boolean } = { aloud };
	dispatchEvent(new CustomEvent(name, { detail: said }));
	return said.sounds === true;
};

// The compiler may wrap a function inside another in its own `__name` helper, which a page doesn't have.
const forPage = <T>(script: (input: any) => T, ...helpers: Array<(...given: any[]) => unknown>): ((input?: any) => T) => new Function("input", `const __name = (fn) => fn; ${helpers.map(String).join("\n")}\nreturn (${script.toString()})(input);`) as never;

export const silentUntilHeard = forPage(quietUntilHeard);
export const listenTo = forPage(listen);
export const describeControl = forPage(describe, secretOf, addressOf);
export const dragPlaces = forPage(placesToDrag);
export const linkTo = forPage(linkFor);
/** The forms of a page that send by opening an address. */
export const addressForms = forPage(formsOf, secretOf, addressOf);
const secretsWith = forPage(secrets, secretOf);
export const secretValues = new Function(`return (${secretsWith.toString()})(${JSON.stringify(SECRET_MARK)});`) as unknown as () => string[];
const placesWith = forPage(places, secretOf);
export const secretPlaces = new Function(`return (${placesWith.toString()})(${JSON.stringify(SECRET_MARK)});`) as unknown as () => Promise<string>;
const arrivalsWith = forPage(arrivals, secretOf);
export const newSecrets = new Function(`return (${arrivalsWith.toString()})(${JSON.stringify(SECRET_MARK)});`) as unknown as () => { end: () => boolean };
const tilesWith = forPage(tilesOf);
export const hiddenChoices = new Function(`return (${tilesWith.toString()})(${JSON.stringify(TILE_MARK)});`) as unknown as () => Array<{ role: string; name: string; at: number }>;
const editorsWith = forPage(editorsOf);
export const bareEditors = new Function(`return (${editorsWith.toString()})(${JSON.stringify(TILE_MARK)});`) as unknown as () => Array<{ name: string; holds: string; at: number }>;
const silentWith = forPage(silentOf);
export const silentPresses = new Function(`return (${silentWith.toString()})(${JSON.stringify(TILE_MARK)});`) as unknown as () => Array<{ name: string; at: number }>;
export const alsoPressed = forPage(pressedToo);
export const pressRows = forPage(rowsToPress);
export const neededNow = forPage(stillNeeded, secretOf);
export const offersNow = forPage(offers);
export const coverOver = forPage(coverOf);
export const placeForWheel = forPage(wheelPlace);
export const focusedElement = forPage(focused);
export const takesWords = forPage(takes);
/** The element at a point of the page, inside open shadow roots too. */
export const elementAtPoint = forPage(atPoint);
export const cursorOver = forPage(cursor);
export const markedText = forPage(marked);
export const revealOnPage = forPage(reveal);
export const pageIcon = forPage(icon);
export const sayNoToCookies = forPage(noToCookies);
export const filmsOnPage = forPage(filmsOf);
export const filmToWatch = forPage(filmState);

/** Whether a control still stands where one sees it: there, shown, and with nothing over it. */
export function inSight(control: any): boolean {
	if (!(control.checkVisibility?.({ visibilityProperty: true }) ?? true)) return false;
	const { x, y, width, height } = control.getBoundingClientRect(), hit = control.getRootNode().elementFromPoint(x + width / 2, y + height / 2);
	return hit !== null && (control.contains(hit) || hit.contains(control));
}

/** Whether a form stands here with something filled in, which goes with the page: one field is enough, it may be a long answer. A box to search by, a list that only sorts or filters, and what the site had filled in itself are none. `written`: what stands in places to write that are no field, as many sites have for a message. Such a place doesn't know what it began with, so whether that is anybody's here is judged by who asks: this runs in the page's own world, and in frames of other sites, which must never hear what was typed elsewhere. */
export function holdsFilledForm(): { filled: boolean; written: string[] } {
	const page = (globalThis as any).document;
	const editors = page.designMode === "on" ? [page.body] : [...page.querySelectorAll("[contenteditable]")];
	const written = editors.filter((each: any) => each?.isContentEditable && (each.checkVisibility?.() ?? true) && !each.closest('[role="search"], [role="searchbox"], [role="combobox"], search')).slice(0, 20).map((each: any) => each.innerText.slice(0, 50_000));
	const fields = [...page.querySelectorAll("input, textarea, select")].filter((field: any) => {
		if (!(field.checkVisibility?.() ?? true) || field.disabled || field.readOnly || field.type === "search" || field.closest('[role="search"], [role="searchbox"], search')) return false;
		// A page that draws itself again with each key keeps the value as if it had always been there: the browser itself knows that somebody wrote in the field, once they left it.
		const byHand = field === page.activeElement || field.matches(":user-valid, :user-invalid");
		if (field.type === "checkbox" || field.type === "radio") return field.checked && (byHand || !field.defaultChecked);
		if (field.localName === "select") return byHand || field.selectedIndex !== Math.max(0, [...field.options].findIndex((option: any) => option.defaultSelected));
		return !/^(?:hidden|button|submit|reset|image|range|color)$/.test(field.type) && field.value.trim() !== "" && (byHand || field.value !== field.defaultValue);
	});
	const typed = fields.filter((field: any) => field.localName !== "select" && field.type !== "checkbox" && field.type !== "radio");
	// Many a search box is a plain field, and only its words or its form tell.
	const [one] = typed, searches = one && typed.length === 1 && fields.length === 1 && one.localName !== "textarea" && (/^(?:q|query|s|search|suche|buscar|cerca|recherche)$/i.test(one.name) || /\b(?:search|such|suche|suchen|recherche|rechercher|buscar|cerca|cercare)\b/i.test([one.placeholder, one.getAttribute("aria-label"), one.title, one.labels?.[0]?.innerText, one.form?.getAttribute("action")].filter(Boolean).join(" ")));
	return { filled: one ? !searches : fields.some((field: any) => field.form && !/^get$/i.test(field.form.getAttribute("method") ?? "")), written };
}
