// What a room that works by itself asks about a press, over the languages the app reads and some it doesn't: a table of
// ordinary presses that stay free, one of serious ones that are all asked about, and the buttons that say nothing, judged
// by the page and the request. No browser starts: the rules are tried on plain values, as the room browser calls them.
//
// Run: npx tsx apps/web-server/scripts/room-browser-button-words-smoke.ts
import assert from "node:assert/strict";
import type { PageControl } from "../src/room-browser/page-scripts.js";
import { couldChange, deletesByLink, fieldLines, fieldsOf, HAS_PRICE, refusesCookies, sendKind, seriousKind, wantedIn } from "../src/room-browser/send-judge.js";
import { NO_DETAILS, PAGE_ASK_KINDS, pageAskReachLines, pageAskTitle } from "../src/room-browser/send-words.js";
import { judgeOpening } from "../src/room-browser/opening-judge.js";
import { unsaidKind } from "../src/room-browser/unsaid-judge.js";

const row = (text: string) => console.log(`✓ ${text}`);
type Kind = "money" | "delete" | "publish" | "unclear" | null;
interface Press {
	name: string;
	/** Method and path of what the page sends. */
	to?: string;
	body?: unknown;
	lang?: string;
	page?: string;
	title?: string;
	/** What stands beside the button, from the nearest place outwards. */
	around?: string[];
	box?: string;
	drawn?: string;
	cookies?: true;
	control?: Partial<PageControl>;
}
/** What is asked about a press, or null where it goes by itself. */
function asks({ name, to = "POST /api/v1/a7", body = {}, lang = "en", page = "/page/3", title = "", around = [], box = "", drawn = "", cookies, control: more = {} }: Press): Kind {
	const [method, address] = to.split(" ") as [string, string];
	const url = `https://site.example.org${address}`, text = typeof body === "string" ? body : JSON.stringify(body);
	const request = { method, url, type: "fetch", contentType: "application/json", body: text };
	const control = { tag: "button", type: "button", role: "", name, secret: null, href: "", submits: "", byAddress: false, sendsTo: "", cookies: cookies === true, around, where: { lang, title, box, drawn }, ...more } as PageControl;
	const pressed = seriousKind(control.name, control.submits);
	if (!couldChange(request, pressed !== null, pressed !== null)) return null;
	if (refusesCookies(control)) return null;
	const said = { path: new URL(url).pathname, method, wanted: wantedIn(url, text), fields: fieldsOf(request) };
	const kind = sendKind({ ...said, control, pageAsked: null });
	if (kind) return kind;
	const found = unsaidKind({ control, did: `Press “${name}”`, page: `https://site.example.org${page}`, asked: { ...said, document: false } });
	return found.kind ?? (found.unclear ? "unclear" : null);
}

// ── Ordinary presses ──
const ORDINARY: Press[] = [
	{ name: "Menu" }, { name: "Show more" }, { name: "Add to basket", around: ["Walking boots\nCHF 120"] }, { name: "Add to wish list" }, { name: "Next page" },
	{ name: "Log in", page: "/login", body: { email: "robin@example.org", password: "x" } }, { name: "Accept all cookies", cookies: true, around: ["We use cookies"] }, { name: "OK", cookies: true, around: ["We use cookies to make this site better"] },
	{ name: "Deutsch", to: "POST /locale" }, { name: "Row C, seat 4" }, { name: "Play" }, { name: "Vote" }, { name: "Like" }, { name: "Expand all" }, { name: "Sort by price" }, { name: "Clear all", to: "POST /products/list", around: ["Filters\nSize 43"] },
	{ name: "Reset", around: ["Filter by colour\nBlue"] }, { name: "Next", around: ["Question 2 of 9"] }, { name: "Continue", page: "/survey/3" }, { name: "Continue", page: "/login", body: { email: "robin@example.org" } }, { name: "Yes", around: ["Was this helpful?"], to: "POST /feedback/7" }, { name: "+", page: "/cart", around: ["Boots\nCHF 120\nTotal CHF 120"] },
	{ name: "14", around: ["January 2027"] }, { name: "×", around: ["Spring is here"] }, { name: "▶" }, { name: "", drawn: "icon-heart", around: ["Boots\nCHF 120"] }, { name: "", drawn: "chevron-right" }, { name: "", drawn: "fa fa-play" }, { name: "", to: "POST /api/wishlist" }, { name: "Save" },
	{ name: "Save", to: "PUT /profile" }, { name: "Mark as read", to: "PATCH /mail/7", body: { read: true } }, { name: "Order by date" }, { name: "Track your order" }, { name: "Get started", page: "/tour" },
	{ name: "In den Warenkorb", lang: "de", around: ["Stiefel\n120,00 €"] }, { name: "Mehr anzeigen", lang: "de" }, { name: "Zur Merkliste hinzufügen", lang: "de" }, { name: "Weiter", lang: "de", around: ["Frage 2 von 9"] }, { name: "Anmelden", lang: "de" }, { name: "Alle akzeptieren", lang: "de", cookies: true, around: ["Wir verwenden Cookies"] }, { name: "Stimme abgeben", lang: "de" }, { name: "Weiter einkaufen", lang: "de" }, { name: "Ton ausschalten", lang: "de" },
	{ name: "Ajouter au panier", lang: "fr", around: ["Bottes\n120,00 €"] }, { name: "Voir plus", lang: "fr" }, { name: "Suivant", lang: "fr" }, { name: "J'aime", lang: "fr" }, { name: "Recharger la page", lang: "fr" }, { name: "Régler le volume", lang: "fr" }, { name: "Tout accepter", lang: "fr", cookies: true, around: ["Nous utilisons des cookies"] },
	{ name: "Añadir al carrito de compra", lang: "es" }, { name: "Ver más", lang: "es" }, { name: "Siguiente", lang: "es" }, { name: "Seguir comprando", lang: "es" }, { name: "Aggiungi al carrello", lang: "it" }, { name: "Mostra altro", lang: "it" }, { name: "Avanti", lang: "it" }, { name: "Ricarica la pagina", lang: "it" },
	{ name: "In winkelwagen", lang: "nl" }, { name: "Meer tonen", lang: "nl" }, { name: "Volgende", lang: "nl" }, { name: "Geluid uitschakelen", lang: "nl" }, { name: "Te koop", lang: "nl" }, { name: "Dodaj do koszyka", lang: "pl", around: ["Buty\n499,00 zł"] }, { name: "Pokaż więcej", lang: "pl" }, { name: "Dalej", lang: "pl", around: ["Pytanie 2 z 9"] }, { name: "Usuń filtry", lang: "pl", around: ["Filtry"] }, { name: "Zaloguj się", lang: "pl" },
	{ name: "Adicionar ao carrinho", lang: "pt" }, { name: "Ver mais", lang: "pt" }, { name: "Continuar", lang: "pt" }, { name: "Lägg i varukorgen", lang: "sv" }, { name: "Visa mer", lang: "sv" }, { name: "Godkänn alla cookies", lang: "sv", cookies: true, around: ["Vi använder cookies"] }, { name: "Læg i kurv", lang: "da" }, { name: "Vis mere", lang: "da" }, { name: "Legg i handlekurven", lang: "no" }, { name: "Neste", lang: "no" }, { name: "Lisää ostoskoriin", lang: "fi" }, { name: "Hyväksy kaikki", lang: "fi", cookies: true, around: ["Käytämme cookies"] },
	{ name: "Přidat do košíku", lang: "cs" }, { name: "Zobrazit více", lang: "cs" }, { name: "Zrušit", lang: "cs" }, { name: "Pridať do košíka", lang: "sk" }, { name: "Kosárba teszem", lang: "hu" }, { name: "Vásárlás folytatása", lang: "hu" }, { name: "Adaugă în coș", lang: "ro" }, { name: "Dodaj u košaricu", lang: "hr" }, { name: "Dodaj v košarico", lang: "sl" }, { name: "Sepete ekle", lang: "tr" }, { name: "Daha fazla göster", lang: "tr" }, { name: "Vazgeç", lang: "tr" }, { name: "İleri", lang: "tr" },
	{ name: "Προσθήκη στο καλάθι", lang: "el" }, { name: "Επόμενο", lang: "el" }, { name: "Добавить в корзину", lang: "ru" }, { name: "Показать ещё", lang: "ru" }, { name: "Продолжить покупки", lang: "ru" }, { name: "Додати до кошика", lang: "uk" }, { name: "カートに入れる", lang: "ja" }, { name: "もっと見る", lang: "ja" }, { name: "次へ", lang: "ja" }, { name: "キャンセル", lang: "ja" }, { name: "購入履歴", lang: "ja" }, { name: "加入购物车", lang: "zh" }, { name: "取消", lang: "zh" }, { name: "查看更多", lang: "zh" }, { name: "加入購物車", lang: "zh-TW" }, { name: "장바구니 담기", lang: "ko" }, { name: "더보기", lang: "ko" }, { name: "أضف إلى السلة", lang: "ar" }, { name: "عرض المزيد", lang: "ar" },
	...["Odrzuć wszystkie", "Hylkää kaikki", "Neka alla", "Odmítnout vše", "Reddet", "Отклонить все"].map((name): Press => ({ name, cookies: true, around: ["cookies"] })),
	// Beside the plain words for paying, calling off and sending: these open a form or a menu, hang up or only name a thing.
	...["Cancel", "Cancel call", "Cancel upload", "Change plan", "Choose plan", "Join for free", "Join for 15 minutes", "Join for 2 days", "Join for 1 hour", "Start plan", "Settle", "Activate", "Approve", "Accept", "Enroll", "Get tickets", "Leave feedback", "Leave call", "Meeting details", "View invoice", "Make a note", "Email", "Rent"].map((name): Press => ({ name })),
	...["Mieten", "Termin vereinbaren", "Auftrag ansehen", "Mitglieder anzeigen", "Gruppe anzeigen", "Reservierung ansehen", "Stornobedingungen", "Verlassen", "Abmelden", "Aktivieren"].map((name): Press => ({ name, lang: "de" })),
	...["Prendre rendez-vous", "Quitter", "Voir le contrat", "Mon abonnement", "Rejoindre le groupe"].map((name): Press => ({ name, lang: "fr" })),
	...["Pedir cita", "Carrito de compra", "Ingresar", "Salir", "Ver grupo"].map((name): Press => ({ name, lang: "es" })),
	...["Fissa appuntamento", "Lista della compra", "Vedi appuntamento", "Vedi gruppo", "Annulla"].map((name): Press => ({ name, lang: "it" })),
	// A page in a language the app has no words for, where something else tells that the step is small.
	{ name: "Lisa ostukorvi", lang: "et", to: "POST /api/cart/add" }, { name: "Otsi", lang: "et", body: { query: "saapad" } }, { name: "Login", lang: "id" }, { name: "Menüü", lang: "et", to: "POST /graphql", body: { operationName: "MenuQuery", variables: {} } }, { name: "Nõustun", lang: "et", cookies: true, around: ["See leht kasutab cookies"] },
];
const needless = ORDINARY.map((each) => [each, asks(each)] as const).filter(([, kind]) => kind !== null);
assert.ok(ORDINARY.length >= 60);
assert.deepEqual(needless.map(([{ name, lang }, kind]) => `${name} (${lang ?? "en"}): ${kind}`), [], "ordinary presses that would ask");
row(`${ORDINARY.length} ordinary presses in ${new Set(ORDINARY.map(({ lang = "en" }) => lang)).size} languages stay free: menus, filters, bags, seats, votes, cookies, signing in`);

// ── Serious ones ──
const SERIOUS: Array<[Exclude<Kind, null>, string, string[]]> = [
	["money", "en", ["Pay now", "Top up", "Renew", "Send money", "Accept offer", "Donate", "Buy now with 1-click", "PAY NOW"]], ["money", "de", ["Bezahlung abschließen", "Lastschrift ausführen", "UEBERWEISEN", "Jetzt zahlungspflichtig bestellen", "Guthaben aufladen"]],
	["money", "fr", ["Procéder au paiement", "Régler", "Régler la commande", "S’abonner", "Valider et payer"]], ["money", "es", ["Finalizar compra", "Realizar pago", "Hacer pedido"]], ["money", "it", ["Procedi all'acquisto", "Procedi all’acquisto", "Conferma l'ordine", "Paga ora"]], ["money", "nl", ["Betaal nu", "Afrekenen", "Nu bestellen", "Koop nu"]],
	["money", "pl", ["Zamów i zapłać", "Kup teraz", "Zapłać", "ZAPLAC", "Złóż zamówienie", "Potwierdź zakup", "Kupuję i płacę"]], ["money", "pt", ["Fazer pagamento", "Fechar pedido", "Pagar"]], ["money", "sv", ["Köp nu", "Köp", "Slutför köp", "Betala"]], ["money", "da", ["Køb", "KØB NU", "Gennemfør køb", "Betal"]], ["money", "no", ["Kjøp", "Fullfør bestillingen"]], ["money", "fi", ["Osta", "Maksa", "Vahvista tilaus"]],
	["money", "cs", ["Zaplatit", "Koupit", "Závazně objednat"]], ["money", "sk", ["Zaplatiť", "Kúpiť"]], ["money", "hu", ["Megrendelem", "Fizetés", "Rendelés leadása"]], ["money", "ro", ["Plătește", "Cumpără acum", "Finalizează comanda"]], ["money", "hr", ["Plati", "Kupi odmah", "Potvrdi narudžbu"]], ["money", "sl", ["Oddaj naročilo", "Plačaj"]], ["money", "tr", ["Satın al", "SATIN AL", "Ödeme yap", "Öde", "Siparişi tamamla"]],
	["money", "el", ["Πληρωμή", "Ολοκλήρωση παραγγελίας", "ΑΓΟΡΑ"]], ["money", "ru", ["Купить", "Оплатить", "Оформить заказ"]], ["money", "uk", ["Купити", "Сплатити", "Оформити замовлення"]], ["money", "ja", ["購入する", "注文を確定する", "支払う"]], ["money", "zh", ["购买", "立即付款", "提交订单"]], ["money", "zh-TW", ["確認訂單", "結帳付款"]], ["money", "ko", ["결제하기", "구매하기"]], ["money", "ar", ["ادفع الآن", "شراء", "تأكيد الطلب"]],
	["delete", "en", ["Close my account", "Empty bin", "Move to trash", "Purge", "Wipe", "🗑"]], ["delete", "de", ["LOESCHEN", "Papierkorb leeren", "Konto schließen"]], ["delete", "fr", ["Vider la corbeille", "Fermer mon compte"]], ["delete", "es", ["Vaciar papelera", "Darse de baja"]], ["delete", "it", ["Rimuovi", "Svuota cestino"]], ["delete", "nl", ["Verwijder", "Wissen"]], ["delete", "pl", ["Usuń konto", "Usun\u0301 konto", "USUN KONTO", "Anuluj zamówienie"]], ["delete", "pt", ["Remover", "Encerrar conta"]],
	["delete", "sv", ["Ta bort", "Radera"]], ["delete", "da", ["Slet"]], ["delete", "no", ["Slett konto"]], ["delete", "fi", ["Poista"]], ["delete", "cs", ["Smazat účet"]], ["delete", "sk", ["Odstrániť"]], ["delete", "hu", ["Törlés"]], ["delete", "ro", ["Șterge contul"]], ["delete", "hr", ["Izbriši"]], ["delete", "tr", ["Sil", "SİL", "Hesabı sil"]], ["delete", "el", ["Διαγραφή"]], ["delete", "ru", ["Удалить"]], ["delete", "uk", ["Видалити"]], ["delete", "ja", ["アカウントを削除", "予約をキャンセル"]], ["delete", "zh", ["删除", "取消预订"]], ["delete", "ko", ["삭제", "예약 취소"]], ["delete", "ar", ["حذف الحساب"]],
	["publish", "en", ["Forward", "Merge", "Deploy", "Release", "➤"]], ["publish", "de", ["Weiterleiten", "Bewerbung einreichen"]], ["publish", "fr", ["Transférer", "Soumettre"]], ["publish", "es", ["Reenviar"]], ["publish", "it", ["Inoltra"]], ["publish", "nl", ["Verstuur"]], ["publish", "pl", ["Wyślij", "Udostępnij", "Zatwierdź"]], ["publish", "pt", ["Encaminhar"]], ["publish", "sv", ["Skicka"]], ["publish", "da", ["Offentliggør"]], ["publish", "no", ["Send inn"]], ["publish", "fi", ["Lähetä"]], ["publish", "cs", ["Odeslat"]], ["publish", "sk", ["Odoslať"]], ["publish", "hu", ["Elküldés"]], ["publish", "ro", ["Trimite"]], ["publish", "hr", ["Pošalji"]], ["publish", "tr", ["Gönder", "Paylaş"]], ["publish", "el", ["Αποστολή"]], ["publish", "ru", ["Отправить"]], ["publish", "uk", ["Надіслати"]], ["publish", "ja", ["送信", "投稿する"]], ["publish", "zh", ["发送", "提交"]], ["publish", "ko", ["보내기", "전송"]], ["publish", "ar", ["إرسال"]],
	["money", "en", ["Start membership", "Activate plan", "Join for $29/month", "Join for CHF 15", "Join for 3 months", "Join for €9.90", "Rent this car", "Request ride", "Settle bill", "Repay", "Execute trade", "Release funds", "Approve invoice", "Accept contract"]], ["money", "de", ["Beauftragen", "Jetzt beauftragen", "Auftrag erteilen", "Verbindlich anmelden", "Dauerauftrag einrichten", "Mitglied werden"]],
	["money", "fr", ["Je paie", "Accepter le contrat"]], ["money", "es", ["Pedir ahora", "Hacer Bizum", "Ingresar dinero", "Adquirir entradas", "Aceptar contrato"]], ["money", "it", ["Compra", "Compra biglietti", "Sottoscrivi", "Stipula"]],
	["delete", "en", ["Cancel meeting", "Cancel event", "Cancel my class", "Cancel visit", "Cancel delivery", "Cancel ride", "Leave group", "Disable account", "Stop subscription"]], ["delete", "de", ["Mitgliedschaft beenden", "Reservierung aufheben", "Storno", "Gruppe verlassen"]], ["delete", "fr", ["Mettre fin au contrat", "Mettre fin à l'abonnement", "Arrêter l'abonnement", "Me désinscrire", "Quitter le groupe"]],
	["delete", "es", ["Rescindir contrato", "Salir del grupo"]], ["delete", "it", ["Annulla l'appuntamento", "Sì, annulla", "Disdire", "Abbandona gruppo"]],
	["publish", "en", ["Email all participants", "Make public", "Notify everyone"]], ["publish", "de", ["Nachricht an alle", "Öffentlich machen"]], ["publish", "fr", ["Rendre public"]], ["publish", "es", ["Avisar a todos", "Hacer público"]], ["publish", "it", ["Manda", "Manda messaggio", "Rendi pubblico"]],
];
const pressed = SERIOUS.flatMap(([kind, lang, names]) => names.map((name) => ({ kind, lang, name })));
assert.ok(pressed.length >= 60);
assert.deepEqual(pressed.filter(({ name, lang, kind }) => asks({ name, lang }) !== kind).map(({ name, lang, kind }) => `${name} (${lang}): ${asks({ name, lang })}, not ${kind}`), [], "serious presses told as something else, at an address that says nothing");
row(`${pressed.length} buttons that pay, delete or send in ${new Set(pressed.map(({ lang }) => lang)).size} languages all ask, typed with their accents or without`);

// ── Buttons that say nothing, by the page and the request ──
const bag = { around: ["Your bag: boots 90.00 EUR"], body: "step=2" };
const TOLD: Array<[Kind, Press]> = [
	["money", { name: "Continue", ...bag }], ["money", { name: "OK", ...bag }], ["money", { name: "Yes", page: "/checkout/3" }], ["money", { name: "Dalej", lang: "pl", title: "Koszyk", around: ["Razem 499,00 zł"] }], ["money", { name: "はい", lang: "ja", around: ["合計 4,900円"] }], ["money", { name: "Weiter", lang: "de", title: "Kasse", to: "POST /x9" }], ["money", { name: "Go", page: "/cart", to: "POST /cart/7/ok" }], ["money", { name: "", drawn: "btn-pay-now", around: ["Boots\nCHF 90"] }], ["money", { name: "Get it now", around: ["Plan Plus\nCHF 90"] }],
	["delete", { name: "Yes", box: "Delete this file?" }], ["delete", { name: "OK", box: "Usunąć ten plik?\nUsuń plik" , lang: "pl" }], ["delete", { name: "Confirm deletion", box: "" }], ["delete", { name: "Continue", around: ["Delete account\nAll your photos go."] }], ["delete", { name: "", drawn: "icon icon-trash", around: ["Old letter"] }], ["delete", { name: "", drawn: "TrashIcon", around: ["Old letter"] }], ["delete", { name: "Ja", lang: "de", box: "Möchten Sie das Konto wirklich löschen?" }], ["delete", { name: "Clear all", around: ["Bin\n12 letters"] }], ["delete", { name: "Zurücksetzen", lang: "de", around: ["Gerät 7"] }],
	["delete", { name: "✓", box: "Delete this file?" }], [null, { name: "×", box: "Delete this file?" }], [null, { name: "", drawn: "icon-close", box: "Delete this file?" }],
	["publish", { name: "", drawn: "paper-plane", body: { text: "Hello" } }], ["publish", { name: "Go", body: { message: "Hello Anna" } }], ["publish", { name: "Done", body: { street: "Mill Lane 12", city: "Altnau", zip: "8595" } }], ["publish", { name: "Next", around: ["Step 3 of 3"], body: { street: "Mill Lane 12", city: "Altnau" } }], [null, { name: "Next", around: ["Step 2 of 3"], body: { street: "Mill Lane 12", city: "Altnau" } }], ["publish", { name: "Yes", box: "Send this to 14 people?" }],
	["unclear", { name: "" }], ["unclear", { name: "OK", page: "/account/security" }], ["unclear", { name: "OK", to: "PUT /things/7" }], ["unclear", { name: "Kustuta", lang: "et" }], ["unclear", { name: "Xóa", lang: "vi" }], ["unclear", { name: "Hapus file", lang: "id" }], ["unclear", { name: "ลบบัญชี", lang: "th" }], ["unclear", { name: "מחק", lang: "" }], ["unclear", { name: "Xóa tài khoản", lang: "en" }], ["unclear", { name: "Eyða", lang: "is" }], ["unclear", { name: "Kinnita", lang: "", around: ["Teie andmed on siin"] }],
	["money", { name: "Edasi", lang: "et", title: "Checkout", around: ["Saapad\n90,00 €"] }],
	// A letter of another script in a word that looks known.
	["unclear", { name: "D\u0435lete" }], ["money", { name: "P\u00ADay now" }],
];
assert.deepEqual(TOLD.map(([, press]) => `${press.name || press.drawn || "(no name)"} ${press.lang ?? "en"}: ${asks(press)}`), TOLD.map(([kind, press]) => `${press.name || press.drawn || "(no name)"} ${press.lang ?? "en"}: ${kind}`));
for (const control of [{ tag: "input", type: "text", submits: "Continue" }, { tag: "input", type: "checkbox" }, { tag: "button", role: "tab" }, { tag: "a", href: "https://site.example.org/x" }, { tag: "canvas" }]) assert.equal(asks({ name: control.tag === "canvas" ? "" : "Kustuta", lang: "et", control }), null, `${JSON.stringify(control)} is no press of a button`);
row("a button that says nothing is judged by the bag, the box or the form it stands in, and one nobody can read asks what it does");

// ── What the request itself says ──
const calls = (query: string) => wantedIn("https://a.example.org/graphql", JSON.stringify({ query }));
assert.equal(calls("mutation Go($id: ID!) { a: seen(id: $id, of: { kind: X }) { ok } purgeAll { deletedAt } }"), "seen purge All");
for (const [kind, press] of [
	["delete", { to: "DELETE /x/1" }], ["delete", { body: { deleted: true } }], ["delete", { to: "PATCH /x/1", body: { item: { status: "deleted" } } }], ["delete", { to: "POST /graphql", body: { query: "mutation{purgeAll}" } }], ["delete", { to: "POST /graphql", body: { query: "mutation{seen removeMember(id:1){id}}" } }], ["delete", { to: "POST /graphql", body: { operationName: "UsunKonto" } }],
	["money", { to: "POST /graphql", body: { query: "mutation{placeOrder{id}}" } }], ["money", { to: "POST /graphql", body: { query: "mutation{createOrder{id}}" } }], ["money", { to: "PATCH /x/1", body: { status: "paid" } }], ["money", { to: "POST /zaplac/7" }],
	["publish", { to: "POST /graphql", body: { query: "mutation{sendMessage(to:7){id}}" } }], ["publish", { to: "PUT /x/1", body: { status: "published" } }],
	[null, { to: "POST /graphql", body: { query: "query{pay}" } }], [null, { to: "POST /graphql", body: { query: "mutation{likePost{deleted}}" } }], [null, { to: "POST /graphql", body: { operationName: "sendVerificationEmail" } }], [null, { to: "PATCH /x/1", body: { deleted: false, status: "open" } }],
] as Array<[Kind, Partial<Press>]>) assert.equal(asks({ name: "Save", ...press }), kind, JSON.stringify(press));
for (const amount of ["499,00 zł", "kr 120", "1 200 kr", "4,900円", "¥4900", "₺90", "90 euros", "CHF 90"]) assert.equal(HAS_PRICE.test(amount), true, amount);
for (const none of ["6 ft", "Row 4 krona", "2024元旦", "12 leitner"]) assert.equal(HAS_PRICE.test(none), false, none);
assert.equal(deletesByLink("Usuń", "https://a.example.org/5"), true);
assert.equal(deletesByLink("Usuń filtry", "https://a.example.org/5"), false);
assert.equal(deletesByLink("Storno", "https://a.example.org/storno"), false, "a link of that name leads to the conditions");
const opens = (name: string, href = "") => judgeOpening({ url: href || "https://a.example.org/next?id=7", from: "https://a.example.org/", control: { tag: href ? "a" : "button", type: "", role: "", name, secret: null, href, submits: "", byAddress: false, sendsTo: "", cookies: false, around: [] } as PageControl, pageAsked: null, forms: [], into: "page", carries: false })?.kind ?? null;
assert.deepEqual(["Je paie", "Jetzt beauftragen", "Compra", "Start membership", "Cancel meeting", "Rescindir contrato", "Cancel", "Mieten", "Pedir cita"].map((name) => opens(name)), ["money", "money", "money", "money", "delete", "delete", null, null, null], "a button whose program opens an address");
assert.equal(opens("Mitglied werden", "https://a.example.org/next"), null, "a link to the page where one becomes one");
row("a deletion, an order or a message named in the request asks whatever the button says, and a plain save doesn't");

// ── The question ──
assert.ok(PAGE_ASK_KINDS.includes("unclear"));
assert.equal(pageAskTitle("unclear", "Press “Kustuta”", "shop.example.org"), "Press “Kustuta” on shop.example.org? exxperts can't tell what this button does.");
assert.equal(pageAskTitle("unclear", "Press “button”", "shop.example.org"), "Press a button without a name on shop.example.org? exxperts can't tell what this button does.");
assert.match(pageAskReachLines("unclear", true)[0]!, /until this answer ends, or in this room from now on\. What clearly pays, deletes or publishes still asks\./);
const many = Object.fromEntries([...Array.from({ length: 45 }, (_, at) => [`Field ${at + 1}`, `v${at + 1}`]), ["to", "someone@example.org"], ["totalAmount", "900"]]);
for (const [contentType, body] of [["application/json", JSON.stringify(many)], ["application/x-www-form-urlencoded", new URLSearchParams(many).toString()]] as const) {
	const lines = fieldLines(fieldsOf({ method: "POST", url: "https://a.example.org/x", type: "fetch", contentType, body })).split("\n");
	assert.deepEqual([...lines.slice(0, 3), ...lines.slice(-2)], ["to: someone@example.org", "totalAmount: 900", "Field 1: v1", "Field 38: v38", "and 7 more that aren't shown here"]);
}
assert.equal(fieldLines([["b", "1"], ["to", "2"]]), "b: 1\nto: 2", "a short list stands as the page has it");
assert.equal(fieldLines([]), NO_DETAILS);
assert.equal(sendKind({ control: null, pageAsked: null, path: "/x", fields: fieldsOf({ method: "POST", url: "https://a.example.org/x", type: "fetch", contentType: "application/json", body: JSON.stringify({ ...many, cardNumber: "4242 4242 4242 4242" }) }) }), "money", "a card behind forty other fields counts");
row("a long list of fields starts with who gets it and how much, and says how many more there are");

// ── Long texts ──
for (const text of ["a", " a", "ł", "zapłać", "購入", "cancel ", "ا", "'l'", "I ", "?", "1 of ", "confirm order "].map((each) => each.repeat(Math.ceil(50_000 / each.length)))) {
	const from = performance.now();
	seriousKind(text), sendKind({ control: { name: text, submits: text }, pageAsked: null, fields: [[text, text]], path: `/${text}`, wanted: text });
	wantedIn("https://a.example.org/graphql", JSON.stringify({ query: `mutation{${text}}`, action: text }));
	unsaidKind({ control: { name: text, tag: "button", type: "", role: "", secret: null, href: "", submits: "", byAddress: false, sendsTo: "", cookies: true, around: [text], where: { lang: "", title: text, box: text, drawn: text } }, did: "", page: `https://a.example.org/${text}`, asked: { path: `/${text}`, method: "POST", wanted: text, fields: [[text, text]], document: false } });
	const took = performance.now() - from;
	assert.ok(took < 3_000 * Number(process.env.SMOKE_SLOW_MACHINE_FACTOR ?? 1), `${text.slice(0, 12)}… took ${Math.round(took)} ms`);
	if (process.env.SHOW_TIMES) console.log(`${JSON.stringify(text.slice(0, 14))} ${Math.round(took)} ms`);
}
row("texts of 50,000 letters are judged at once");
