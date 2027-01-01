/**
 * The words of buttons that pay, delete or send, in the languages the app reads, and how words of any of them are
 * compared. A phrase is a piece of a pattern, written with its accents: it is found without them too, as capitals and
 * hasty pages leave them out ("LOESCHEN", "Zamow"). send-judge.ts says what follows from a match.
 */

const JOINED: Readonly<Record<string, string>> = { ł: "l", ı: "i", ß: "ss", ø: "o", æ: "ae", œ: "oe", đ: "d", ς: "σ", "’": "'", "‘": "'", "ʼ": "'", "＇": "'" };
/** Without accents and in one way of writing. Marks of other scripts stay: they are letters of their own. */
export const bare = (text: string): string => text.normalize("NFKD").replace(/[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u0640\p{Cf}]/gu, "").replace(/[łıßøæœđς’‘ʼ＇]/g, (sign) => JOINED[sign]!).normalize("NFC");
const apart = (text: string): string => ` ${text.replace(/[^\p{L}\p{N}']+/gu, " ").replace(/(?<= )(?:l|d|all|dell|dall|nell|un)'(?=\p{L})/gu, "")} `;
/** Words as the patterns read them: small, bare, each between single spaces, and without an article joined on: "l'ordine". */
export const asSaid = (words: Array<string | null | undefined>): string => apart(` ${bare(words.filter(Boolean).join(" ").toLowerCase())} `).replace(/^ +| +$/g, " ");
/** The same with their accents, for the few words that are another language's word without them. */
const withAccents = (words: string): string => apart(` ${words.toLowerCase().normalize("NFC")} `).replace(/^ +| +$/g, " ");

/** Umlauts and rings are often typed as two letters. */
const twoLetters = (phrase: string): string => phrase.replace(/[äöüøå]/g, (letter) => ({ ä: "ae", ö: "oe", ü: "ue", ø: "oe", å: "aa" })[letter]!);
/** The top level of a list of phrases: an `|` within brackets parts nothing. */
function phrases(list: string): string[] {
	const found: string[] = [""];
	let deep = 0;
	for (const sign of list) {
		if (sign === "(") deep++;
		if (sign === ")") deep--;
		if (sign === "|" && deep === 0) found.push("");
		else found[found.length - 1] += sign;
	}
	return found.map((each) => each.trim()).filter(Boolean);
}
const pieces = (lists: readonly string[]): string[] => [...new Set(lists.flatMap(phrases).flatMap((each) => [bare(each), bare(twoLetters(each))]))];
/** A pattern for whole words, from lists as they are written here. */
export const spoken = (...lists: string[]): RegExp => new RegExp(` (?:${pieces(lists).join("|")}) `, "u");
const alone = (...lists: string[]): RegExp => new RegExp(`^ (?:${pieces(lists).join("|")}) $`, "u");
const NEVER = /(?!)/u;

interface Language {
	/** Paying outright. */
	pay: string;
	/** Buying, ordering, sending money. */
	buy: string;
	/** Booking and subscribing: they lead to a form as often as they end one. */
	book: string;
	delete: string;
	publish: string;
	/** Right only where they are all a button says: within more words they are something else. */
	alone?: { money?: string; delete?: string; publish?: string };
	/** What ends something, and what can be ended: "Slutför köp". */
	ends?: string;
	ordered?: string;
	/** Empties something, or only a form or a filter. */
	clears: string;
	/** Says nothing of what it does. */
	nothing: string;
	/** Everyday words that tell the language, on buttons too. */
	common: string;
}

const LANGUAGES: Readonly<Record<string, Language>> = {
	en: {
		pay: "", buy: "top up|renew|send money|wire (?:money|transfer|funds)|add (?:money|funds|credit)|accept (?:the |this )?(?:offer|quote)|order again|pre ?order|place (?:a |my |your )?bid|make (?:an )?offer|rent now|hire now|sell now|place trade|invest|settle (?:the |my |this |your )?(?:bill|balance|invoice)|repay|execute (?:the |this )?(?:trade|order)|release (?:the )?(?:funds|money)|accept (?:the |this )?(?:order|contract)|approve (?:the |this )?invoice", book: "(?:start|activate|join) (?:my |the |this |your )?(?:membership|subscription)|activate (?:my |the |this |your )?plan|join for (?:(?:chf|eur|usd|gbp|euros?|dollars?) )?(?!1 (?:hour|day)\\b)\\d+(?!\\d| (?:mins?|minutes?|hours|hrs?|days)\\b)|rent this|request (?:a |the |my )?ride",
		delete: "deletion|wipe|purge|destroy|move to (?:the )?(?:trash|bin)|send to (?:the )?(?:trash|bin)|empty (?:the |my )?(?:trash|bin|recycle bin|folder|inbox)|close (?:my |your |this |the )?account|drop (?:the |this )?(?:table|database|collection|index)|clear (?:all |my |the |your )*(?:data|history|messages|inbox|chat|notes|files)|(?:cancel|end|stop|terminate) (?:my |your |the |this )?(?:membership|contract|subscription|lease|policy)|cancel (?:it|this|appointment|ticket|tickets|flight|trip)|cancel (?:my |your |the |this )?(?:meeting|event|class|course|lesson|visit|delivery|ride|registration)|disable (?:my |your |the |this )?account|leave (?:the |this )?(?:group|team|workspace)|reset (?:the |my |your |this )?(?:account|device|everything|data|database)|factory reset",
		publish: "forward (?:this|it|to|the|message|messages|mail|email)|merge (?:pull|branch|request|into|and|now|this)|(?:squash|rebase) and merge|deploy|(?:create|publish|draft) release|release (?:now|to)|transmit|repost|retweet|go live|e ?sign|hand in|make (?:it |this )?public|(?:e ?mail|message|notify) (?:all|everyone)",
		alone: { money: "tip|sell|bid", delete: "drop|terminate", publish: "forward|merge|release|sign" },
		clears: "clear|clear all|clear everything|reset|reset all|empty|start over|trash|bin",
		nothing: "ok|okay|yes|yep|continue|next|next step|go|go on|go ahead|proceed|done|finish|finished|complete|ready|let's go|get it|get it now|get started|start|start now|accept|agree|i agree|understood|got it|sure|i'm sure|do it|run|execute|process|apply",
		common: "the|a|an|and|or|of|to|in|on|for|with|your|you|my|is|are|this|that|it|all|add|save|open|close|show|hide|more|less|view|see|search|find|filter|filters|sort|menu|home|help|settings|account|log|login|sign|out|up|down|back|page|play|pause|stop|skip|expand|collapse|like|vote|rate|choose|select|change|edit|new|download|upload|language|size|price|bag|basket|cart|wishlist|wish|list|compare|details|info|about|contact|not|no|now|later|here|our|we|from|by|at|as|be|have|read|load|refresh|copy|print|follow|mute|unmute|full|screen|online|date|day|time|seat|row|note|name|email|password|total|cancel|join|leave|register|enrol|enroll|subscribe|unfollow|invite|request|ask|answer|reply|send|submit|confirm|keep|hold|take|give|use|try|test|create|make|build|learn|watch|listen|record|archive|report|block|allow|deny|connect|disconnect|link|sync|export|import|share|assign|approve|reject|preview|call|chat|message|tag|move|mark|unread|undo|redo|reload|turn|switch|enable|disable|lock|unlock|pin|unpin|course|class|lesson|ticket|room|table|offer|station|train|street|town|number|people|today|tomorrow|week|month|year|first|last|previous|file|photo|video|picture|draft|report|summary|notifications|enter|visit|manage|users|customers|remove|delete|book|order|buy|pay|reserve|checkout|when|where|what|how|who|which|please",
	},
	de: {
		pay: "bezahle|zahle|begleichen", buy: "zahlung|bezahlung|lastschrift|überweisen|überweise|überweisung|spenden|spende|guthaben aufladen|konto aufladen|geld (?:senden|überweisen|abheben|einzahlen)|einzahlen|auszahlen|vorbestellen|nachbestellen|jetzt (?:holen|sichern|mieten)|kostenlos testen|angebot annehmen|gebot abgeben|mitbieten|vertrag abschließen|einkauf abschließen|kauf abschließen|kaufe|bestelle|beauftragen|auftrag erteilen|verbindlich anmelden", book: "buche (?:jetzt|nun)|vertrag verlängern|abo verlängern|abo abschließen|abonniere|dauerauftrag (?:einrichten|anlegen)|mitglied werden",
		delete: "löschen|kündigen|löschung|lösche|unwiderruflich|entferne|kündigung|kündige|papierkorb leeren|vernichten|konto (?:schließen|auflösen)|abbestellen|austragen|widerrufen|zurückziehen|abo beenden|vertrag beenden|konto deaktivieren|verwerfen|(?:termin|buchung|bestellung) absagen|absagen|in den papierkorb|mitgliedschaft beenden|reservierung aufheben|gruppe verlassen",
		publish: "bestätigen|veröffentlichen|weiterleiten|einreichen|übermitteln|kommentieren|bewerben|bewerbung|unterschreiben|unterzeichnen|signieren|freigeben|veröffentliche|sende|schicke|schicken|antworte|(?:bewertung|kommentar|erklärung|angebot) abgeben|beantragen|zusammenführen|(?:nachricht|mail) an alle|öffentlich machen",
		alone: { delete: "storno", publish: "posten" }, clears: "leeren|alles leeren|zurücksetzen|alles zurücksetzen|papierkorb",
		nothing: "ja|weiter|weiter gehts|fortfahren|nächster schritt|nächste|nächstes|fertig|fertigstellen|abschließen|beenden|los|los geht's|los gehts|einverstanden|verstanden|akzeptieren|annehmen|zustimmen|ausführen|übernehmen|sicher|starten|loslegen|anwenden",
		common: "der|die|das|den|dem|und|oder|mit|für|von|zu|zur|zum|im|in|ist|sind|ein|eine|ihr|ihre|sie|mein|meine|dein|deine|nicht|mehr|weniger|alle|anzeigen|ausblenden|suchen|suche|speichern|öffnen|schließen|zurück|hinzufügen|warenkorb|merkliste|merkzettel|anmelden|abmelden|einstellungen|sprache|größe|auswählen|ändern|bearbeiten|seite|datum|preis|filtern|sortieren|hilfe|konto|abspielen|gefällt|mir|wählen|legen",
	},
	fr: {
		pay: "payez|je paie|régler (?:la |ma |mon |le |cette |votre |une )?(?:commande|facture|achat|somme|solde|montant|réservation|panier)|régler (?:par|en|maintenant|\\d+)|procéder paiement|procéder au paiement|passer au paiement", buy: "paiement|achète|achetez|j'achète|je commande|commandez|passer (?:la |ma |une )?commande|valider (?:et payer|mon panier|le panier)|souscrire|faire un don|donner \\d+|virement|verser|envoyer de argent|envoyer argent|recharger (?:mon|ma|le|votre) (?:compte|solde|carte|crédit|forfait)|renouveler|louer|précommander|enchérir|accepter offre|accepter (?:le |la |ce |cette )?(?:contrat|commande)|retirer (?:de argent|argent)", book: "réservez|je réserve|abonnez vous|je m'abonne",
		delete: "supprimez|suppression|effacez|vider|retirer|enlever|détruire|jeter|fermer (?:mon |le |ce |votre )?compte|clôturer|désactiver (?:mon |le |ce )?compte|se désabonner|me désabonner|désabonner|se désinscrire|révoquer|résiliation|tout effacer|mettre à la corbeille|abandonner (?:le|la|mon|ma) \\p{L}+|mettre fin (?:au |à |à mon |à ce )(?:contrat|abonnement|bail)|arrêter (?:mon )?abonnement|me désinscrire|quitter (?:le |ce )?groupe",
		publish: "transférer|transfert|faire suivre|soumettre|commenter|inviter|signer|postuler|transmettre|diffuser|mettre en ligne|envoyez|envoi|déposer|partagez|répondez|publiez|fusionner|déployer|rendre public",
		alone: { money: "régler|donner", publish: "poster" }, clears: "réinitialiser|tout réinitialiser|vider|effacer tout|corbeille",
		nothing: "oui|continuer|suivant|étape suivante|poursuivre|valider|terminer|terminé|c'est parti|j'accepte|accepter|d'accord|accord|compris|allons y|commencer|finaliser|exécuter|appliquer",
		common: "le|la|les|des|du|de|et|ou|un|une|est|sont|avec|pour|dans|sur|votre|vos|mon|ma|mes|ce|cette|pas|plus|moins|tout|tous|voir|afficher|masquer|rechercher|enregistrer|ouvrir|fermer|retour|ajouter|panier|favoris|connexion|connecter|paramètres|langue|taille|choisir|modifier|page|prix|filtrer|trier|aide|compte|lire|j'aime|aux|au",
	},
	es: {
		pay: "paga|pague|pago|liquidar", buy: "compra (?:ahora|ya)|compre|cómpralo|realizar (?:el )?pago|hacer (?:el |un )?pedido|tramitar|contratar|donar|dona|transferir|transferencia|enviar dinero|recargar (?:saldo|cuenta|tarjeta|móvil)|renovar|alquilar|pujar|sacar dinero|retirar (?:dinero|fondos|efectivo)|aceptar (?:la )?oferta|aceptar (?:el )?contrato|ordenar ahora|pedir ahora|(?:hacer|enviar) (?:un )?bizum|ingresar dinero|adquirir", book: "reserva (?:ahora|ya)|suscríbete|suscribirse|suscribirme",
		delete: "elimine|borra|borre|suprimir|vaciar|quitar|desactivar (?:mi |la |esta )?cuenta|cerrar (?:mi |la |esta )?cuenta|(?:dar|darse|darme) de baja|revocar|anular|descartar|destruir|mover a la papelera|cancela|rescindir|(?:abandonar|salir) (?:el |del )?grupo",
		publish: "envía|envíe|mandar|reenviar|comentar|invitar|firmar|firma (?:ahora|el|la|aquí)|postular|postularme|presentar|contestar|publica|comparte|solicitar|responde|transmitir|desplegar|fusionar|hacer público|(?:avisar|notificar) a todos",
		clears: "restablecer|limpiar|limpiar todo|vaciar todo|reiniciar|papelera",
		nothing: "sí|continuar|siguiente|siguiente paso|seguir|aceptar|de acuerdo|listo|hecho|terminar|finalizar|adelante|vamos|entendido|empezar|comenzar|ejecutar|aplicar|proceder",
		common: "el|la|los|las|de|del|y|o|un|una|es|son|con|para|por|en|su|sus|tu|tus|mi|mis|este|esta|más|menos|todo|todos|ver|mostrar|ocultar|buscar|guardar|abrir|cerrar|volver|añadir|agregar|carrito|cesta|favoritos|iniciar|sesión|ajustes|idioma|talla|elegir|cambiar|editar|página|precio|filtrar|ordenar|ayuda|cuenta|reproducir|gusta|al",
	},
	it: {
		pay: "pagare|paghi|salda|saldare", buy: "pagamento|procedi acquisto|acquisto immediato|acquista ora|acquistare|compra (?:ora|adesso|subito)|comprare|ordina ora|ordinare|trasferisci|bonifico|invia denaro|preleva|versa|ricarica (?:credito|conto|carta|ora|telefono)|rinnova|dona|donare|noleggia|preordina|fai (?:un )?offerta|accetta offerta|compra bigliett[oi]", book: "prenotare|abbonarsi|abbonamento ora|sottoscrivi|stipula",
		delete: "rimuovi|rimuovere|cancellare|eliminare|svuota|svuotare|chiudi (?:il |mio |tuo )*(?:account|conto)|disattiva (?:il |mio )*(?:account|conto|profilo)|revoca|disiscriviti|disiscrivimi|annulla (?:iscrizione|abbonamento|ordine|prenotazione|appuntamento)|scarta|distruggi|togli|sposta nel cestino|recedi|disdire|sì annulla|(?:abbandona|lascia|esci dal) (?:il )?gruppo",
		publish: "inviare|inoltra|inoltrare|commenta|invita|firma (?:ora|il|la|qui|adesso|documento)|firmare|spedisci|candidati|trasmetti|pubblicare|condividere|rispondere|presenta|richiedi|unisci|manda|rendi pubblico|avvisa tutti",
		alone: { money: "compra" }, clears: "reimposta|ripristina|azzera|cancella tutto|svuota tutto|pulisci|cestino",
		nothing: "sì|continua|avanti|successivo|prossimo|procedi|prosegui|fatto|fine|termina|concludi|completa|accetta|accetto|d'accordo|accordo|va bene|ho capito|inizia|vai|andiamo|esegui|applica",
		common: "il|lo|la|gli|le|di|del|della|e|o|un|una|è|sono|con|per|in|su|tuo|tua|mio|mia|questo|questa|più|meno|tutto|tutti|vedi|mostra|nascondi|cerca|salva|apri|chiudi|indietro|aggiungi|carrello|preferiti|accedi|esci|impostazioni|lingua|taglia|scegli|modifica|pagina|prezzo|filtra|ordina per|aiuto|conto|riproduci|piace|mi|al|alla",
	},
	nl: {
		pay: "betaal|afrekenen|reken af|naar betalen", buy: "betaling|koop (?:nu|direct|het)|nu kopen|direct kopen|nu bestellen|bestelling plaatsen|plaats bestelling|maak over|overmaken|overboeken|geld (?:sturen|overmaken|opnemen)|opwaarderen|doneer|doneren|huur (?:nu|direct)|huren|bied nu|bod (?:plaatsen|uitbrengen)|aanbod accepteren|verlengen|verleng", book: "nu boeken|reserveer|reserveren|abonneer|abonneren|abonnement (?:nemen|afsluiten)",
		delete: "verwijder|prullenbak (?:legen|leegmaken)|leeg prullenbak|alles wissen|(?:gegevens|geschiedenis|berichten|chat) wissen|account (?:sluiten|opheffen)|rekening (?:sluiten|opheffen)|uitschrijven|schrijf (?:me |mij )?uit|zeg op|opheffen|beëindigen|intrekken|account deactiveren|vernietigen|weggooien|gooi weg|annuleer (?:bestelling|boeking|reservering|abonnement|mijn|de|deze)|naar prullenbak",
		publish: "verstuur|stuur|sturen|verzend|doorsturen|stuur door|indienen|dien in|reageren|reageer|uitnodigen|nodig uit|ondertekenen|onderteken|publiceer|publiceren|solliciteer|solliciteren|beantwoorden|antwoorden|bevestig|deel (?:dit|met|nu|bericht|link)|samenvoegen",
		alone: { money: "koop|huur", delete: "wis|wissen", publish: "deel" }, clears: "leegmaken|leeg|resetten|herstellen|opnieuw instellen|prullenbak",
		nothing: "ja|doorgaan|ga door|ga verder|verder|volgende|volgende stap|akkoord|accepteren|klaar|afronden|voltooien|begrepen|oké|start|starten|uitvoeren|toepassen|ga",
		common: "de|het|een|en|of|van|voor|met|in|op|is|zijn|uw|je|jouw|mijn|dit|deze|niet|meer|minder|alle|alles|bekijk|toon|verberg|zoeken|zoek|opslaan|openen|sluiten|terug|toevoegen|winkelwagen|winkelmand|verlanglijst|inloggen|uitloggen|instellingen|taal|maat|kies|wijzigen|bewerken|pagina|prijs|filteren|sorteren|help|aan|naar|leuk|afspelen",
	},
	pl: {
		pay: "zapłać|zapłata|zapłacę|opłać|kupuję i płacę|przejdź do płatności", buy: "płatność|kup|kupuję|kupić|zamów|zamawiam|zamówić|zamówienie z obowiązkiem zapłaty|złóż zamówienie|przelej|(?:wykonaj|wyślij|zleć) przelew|przelew|wyślij pieniądze|doładuj|wpłać|wypłać|przekaż (?:darowiznę|pieniądze)|wesprzyj|wynajmij|wypożycz|licytuj|złóż ofertę|przyjmij ofertę|sfinalizuj", book: "zarezerwuj|rezerwuj|rezerwuję|subskrybuj|zasubskrybuj|odnów|wykup|prenumeruj",
		delete: "usuń|usunąć|usuwam|skasuj|kasuj|wymaż|opróżnij|wyrzuć|przenieś do kosza|zamknij konto|dezaktywuj konto|wypisz|zrezygnuj|rezygnuję|anuluj (?:zamówienie|rezerwację|subskrypcję|konto|wizytę|abonament|umowę|bilet)|rozwiąż umowę|odwołaj|cofnij zgodę|zniszcz|porzuć",
		publish: "wyślij|wysyłam|prześlij|opublikuj|publikuj|udostępnij|odpowiedz|skomentuj|dodaj komentarz|zaproś|przekaż dalej|przekaż|podpisz|aplikuj|złóż (?:wniosek|podanie|deklarację)|zatwierdź|zatwierdzam|potwierdź|potwierdzam|zgłoś|scal|wdróż",
		ends: "złóż|potwierdź|potwierdzam|sfinalizuj|zakończ|dokończ", ordered: "zamówienie|zakup|zakupy|rezerwację|płatność|transakcję",
		clears: "wyczyść|wyczyść wszystko|resetuj|zresetuj|opróżnij|kosz",
		nothing: "tak|dalej|kontynuuj|następny|następna|następny krok|przejdź dalej|gotowe|zakończ|akceptuję|akceptuj|zgadzam się|rozumiem|zaczynamy|rozpocznij|start|wykonaj|zastosuj|idź",
		common: "i|w|z|na|do|o|od|dla|się|nie|jest|są|to|ten|ta|twój|twoje|twoja|mój|moje|oraz|lub|więcej|mniej|wszystkie|wszystko|pokaż|ukryj|szukaj|zapisz|otwórz|zamknij|wstecz|dodaj|koszyka|koszyk|ulubionych|ulubione|zaloguj|wyloguj|ustawienia|język|rozmiar|wybierz|zmień|edytuj|strona|cena|filtruj|sortuj|pomoc|konto|odtwórz|lubię",
	},
	pt: {
		pay: "pague|paga|pagamento|liquidar", buy: "compre|compra agora|comprar agora|fechar (?:o )?pedido|fazer (?:o |um )?(?:pedido|pagamento|donativo|doação)|efetuar|contratar|doar|transferir|transferência|enviar dinheiro|levantar dinheiro|sacar dinheiro|carregar (?:saldo|conta|cartão)|recarregar (?:saldo|conta|cartão|telemóvel|celular)|renovar|alugar|dar lance|licitar|aceitar (?:a )?(?:oferta|proposta)", book: "reserve|reserva agora|subscrever|assine",
		delete: "apague|exclua|elimine|remover|remova|esvaziar|(?:encerrar|fechar) (?:a |minha |esta )?conta|desac?tivar (?:a |minha )*conta|revogar|descartar|deletar|anular|destruir|mover para (?:o lixo|a lixeira)|cancele",
		publish: "envie|reenviar|encaminhar|publique|partilhar|compartilhar|compartilhe|responda|comentar|convidar|submeter|candidatar|postar|solicitar|apresentar|entregar|confirme|implantar",
		clears: "limpar|limpar tudo|redefinir|repor|lixeira|lixo",
		nothing: "sim|continuar|próximo|próxima|seguinte|avançar|prosseguir|concluir|concluído|finalizar|terminar|aceitar|aceito|concordo|entendi|vamos|começar|iniciar|executar|aplicar|pronto",
		common: "o|a|os|as|de|do|da|dos|das|e|ou|um|uma|é|são|com|para|por|em|no|na|seu|sua|meu|minha|este|esta|não|mais|menos|tudo|todos|ver|mostrar|ocultar|procurar|pesquisar|guardar|salvar|abrir|fechar|voltar|adicionar|carrinho|favoritos|entrar|sair|definições|configurações|idioma|tamanho|escolher|alterar|editar|página|preço|filtrar|ordenar|ajuda|conta|reproduzir|gosto|ao|à",
	},
	sv: {
		pay: "betala|till betalning", buy: "köp nu|köp (?:biljett|biljetter|direkt|och betala)|slutför köp|slutför köpet|genomför köp|beställ|lägg (?:en )?(?:order|beställning|bud)|skänk|donera|ge en gåva|fyll på|ladda (?:konto|kort)|skicka pengar|ta ut pengar|sätt in pengar|hyr nu|acceptera erbjudande|swisha", book: "boka|reservera|prenumerera|teckna|förnya",
		delete: "radera|ta bort|töm papperskorgen|avsluta (?:mitt |kontot|konto|abonnemang|abonnemanget|prenumeration|prenumerationen|medlemskap)|säg upp|avbeställ|avboka|inaktivera (?:mitt )?kontot?|återkalla|avregistrera|avprenumerera|förkasta|kassera|förstör|flytta till papperskorgen",
		publish: "skicka|publicera|svara|kommentera|bjud in|bekräfta|vidarebefordra|signera|underteckna|skriv under|ansök|lägg upp|lämna in|dela (?:med|detta|länk|inlägg)",
		alone: { publish: "dela|svar" }, ends: "slutför|bekräfta|genomför|lägg|skicka", ordered: "köp|köpet|order|beställning|beställningen|bokning|bokningen|betalning|betalningen",
		clears: "rensa|rensa allt|återställ|töm|nollställ|papperskorg|papperskorgen",
		nothing: "ja|fortsätt|nästa|nästa steg|vidare|gå vidare|klar|klart|slutför|avsluta|acceptera|godta|godkänn|jag förstår|okej|kör|starta|börja|utför|tillämpa",
		common: "och|eller|att|det|den|en|ett|av|för|med|på|i|är|din|ditt|dina|min|mitt|mina|inte|mer|mindre|alla|visa|dölj|sök|spara|öppna|stäng|tillbaka|lägg till|varukorg|varukorgen|kundvagn|önskelista|logga|inställningar|språk|storlek|välj|ändra|redigera|sida|pris|filtrera|sortera|hjälp|konto|spela|gilla|till|från",
	},
	da: {
		pay: "betal|til betaling", buy: "køb|bestil|gennemfør køb|afgiv (?:ordre|bestilling|bud)|indbetal|udbetal|overfør penge|send penge|optank|tank op|giv et bidrag|donér|lej nu|accepter tilbud|støt nu", book: "reservér|abonnér|abonner|tegn abonnement|forny",
		delete: "slet|fjern|tøm (?:papirkurv|papirkurven)|luk (?:min |din )?konto|opsig|afbestil|aflys|afmeld|deaktiv[eé]r (?:min )?konto|tilbagekald|kassér|annuller (?:ordre|booking|bestilling|abonnement|reservation|aftale)|destruer|smid ud",
		publish: "publicer|publicér|offentliggør|kommenter|kommentér|inviter|invitér|bekræft|videresend|indsend|underskriv|ansøg|slå op|del (?:med|dette|link|opslag)|besvar",
		alone: { publish: "del|svar" }, ends: "gennemfør|bekræft|afgiv|afslut|fuldfør", ordered: "køb|købet|ordre|ordren|bestilling|bestillingen|booking|bookingen|betaling|betalingen",
		clears: "ryd|ryd alt|nulstil|tøm|papirkurv",
		nothing: "ja|fortsæt|næste|næste trin|videre|gå videre|færdig|afslut|accepter|accepter alle|godkend|jeg forstår|okay|kør|start|begynd|udfør|anvend|gem og fortsæt",
		common: "og|eller|at|det|den|en|et|af|for|med|på|i|er|din|dit|dine|min|mit|mine|ikke|mere|mindre|alle|vis|skjul|søg|gem|åbn|luk|tilbage|tilføj|kurv|kurven|ønskeliste|log|indstillinger|sprog|størrelse|vælg|skift|rediger|side|pris|filtrer|sorter|hjælp|konto|afspil|synes|godt|om|læg|til|fra",
	},
	no: {
		pay: "betal", buy: "kjøp|bestill|fullfør kjøp|(?:legg inn|send) (?:ordre|ordren|bestilling|bestillingen|bud)|innbetal|overfør penger|send penger|ta ut penger|fyll på|gi en gave|donér|donere|lei nå|gi bud|godta tilbud", book: "reserver|abonner|forny|tegn abonnement",
		delete: "slett|fjern|tøm papirkurven?|avslutt (?:konto|kontoen|abonnement|abonnementet|medlemskap)|si opp|avbestill|avlys|meld (?:meg )?av|avmeld|deaktiver (?:min )?kontoe?n?|trekk tilbake|forkast",
		publish: "send inn|publiser|kommenter|inviter|bekreft|videresend|signer|underskriv|søk på|legg ut|lever inn|del (?:med|dette|lenke|innlegg)|besvar",
		alone: { publish: "del|svar" }, ends: "fullfør|bekreft|legg inn", ordered: "kjøp|kjøpet|ordre|ordren|bestilling|bestillingen|booking|bookingen|betaling|betalingen",
		clears: "nullstill|tøm|tøm alt|fjern alt|papirkurv",
		nothing: "ja|fortsett|neste|neste steg|videre|gå videre|ferdig|fullfør|avslutt|godta|godkjenn|aksepter|jeg forstår|greit|kjør|start|begynn|utfør|bruk",
		common: "og|eller|å|det|den|en|et|av|for|med|på|i|er|din|ditt|dine|min|mitt|mine|ikke|mer|mindre|alle|vis|skjul|søk|lagre|åpne|lukk|tilbake|legg|handlekurv|handlekurven|ønskeliste|logg|innstillinger|språk|størrelse|velg|endre|rediger|side|pris|filtrer|sorter|hjelp|konto|spill|liker|til|fra",
	},
	fi: {
		pay: "maksa|siirry maksamaan|maksamaan", buy: "osta|ostaa|tilaa|tee tilaus|lähetä tilaus|vahvista (?:tilaus|osto|maksu)|siirrä rahaa|lähetä rahaa|lahjoita|lataa saldoa|vuokraa|nosta rahaa|tee tarjous|hyväksy tarjous", book: "varaa|tee varaus|uusi tilaus nyt|liity jäseneksi",
		delete: "poista|poista tili|tyhjennä roskakori|sulje tili|lopeta (?:tilaus|jäsenyys)|(?:peruuta|peru) (?:tilaus|varaus|jäsenyys|aika|lippu)|irtisano|hävitä|tuhoa|poista käytöstä|siirrä roskakoriin",
		publish: "lähetä|julkaise|vastaa|kommentoi|kutsu|vahvista|välitä|allekirjoita|hae työpaikkaa|jätä hakemus|jaa (?:linkki|tämä)",
		alone: { publish: "jaa" }, ends: "vahvista|viimeistele|suorita", ordered: "tilaus|tilauksen|osto|ostos|varaus|varauksen|maksu|maksun",
		clears: "tyhjennä|tyhjennä kaikki|nollaa|palauta oletukset|roskakori",
		nothing: "kyllä|jatka|seuraava|eteenpäin|valmis|lopeta|selvä|ymmärrän|hyvä|hyväksy|aloita|suorita|käytä|joo",
		common: "ja|tai|on|ei|se|tämä|sinun|minun|kaikki|lisää|vähemmän|näytä|piilota|hae|etsi|tallenna|avaa|sulje|takaisin|ostoskoriin|ostoskori|suosikkeihin|suosikit|kirjaudu|sisään|ulos|asetukset|kieli|koko|valitse|muuta|muokkaa|sivu|hinta|suodata|järjestä|apua|ohje|tili|toista|tykkää|että|kun",
	},
	cs: {
		pay: "zaplatit|zaplať|uhradit|přejít k platbě|k platbě", buy: "platba|koupit|kupte|zakoupit|objednat|závazně objednat|odeslat objednávku|dokončit objednávku|potvrdit objednávku|převést (?:peníze|částku)|poslat peníze|darovat|přispět|dobít (?:kredit|účet)|vyplatit|vložit peníze|pronajmout|přihodit|přijmout nabídku", book: "rezervovat|zarezervovat|předplatit|prodloužit předplatné|obnovit předplatné",
		delete: "smazat|smaž|odstranit|vymazat|vysypat koš|zrušit (?:účet|objednávku|rezervaci|předplatné|odběr|členství|smlouvu)|odhlásit odběr|zahodit|deaktivovat účet|odvolat|zlikvidovat|vypovědět|přesunout do koše|stornovat",
		publish: "odeslat|poslat|publikovat|zveřejnit|sdílet|odpovědět|komentovat|pozvat|potvrdit|přeposlat|podepsat|podat|schválit|přidat komentář",
		clears: "vyčistit|vymazat vše|resetovat|vyprázdnit|obnovit výchozí|koš",
		nothing: "ano|pokračovat|další|dále|další krok|hotovo|dokončit|souhlasím|přijmout|rozumím|začít|spustit|provést|použít|jít dál",
		common: "a|nebo|v|na|do|pro|se|je|jsou|to|ten|ta|váš|vaše|můj|moje|ne|více|méně|vše|všechny|zobrazit|skrýt|hledat|uložit|otevřít|zavřít|zpět|přidat|košíku|košík|oblíbených|oblíbené|přihlásit|odhlásit|nastavení|jazyk|velikost|vybrat|změnit|upravit|stránka|cena|filtrovat|seřadit|nápověda|účet|přehrát|líbí",
	},
	sk: {
		pay: "zaplatiť|zaplať|uhradiť|prejsť k platbe|k platbe", buy: "platba|kúpiť|kúp|zakúpiť|objednať|objednať s povinnosťou platby|odoslať objednávku|dokončiť objednávku|potvrdiť objednávku|previesť (?:peniaze|sumu)|poslať peniaze|darovať|prispieť|dobiť (?:kredit|účet)|prenajať|prijať ponuku", book: "rezervovať|zarezervovať|predplatiť|predĺžiť predplatné|obnoviť predplatné",
		delete: "zmazať|zmaž|odstrániť|vymazať|vysypať kôš|zrušiť (?:účet|objednávku|rezerváciu|predplatné|odber|členstvo|zmluvu)|odhlásiť odber|zahodiť|deaktivovať účet|odvolať|zlikvidovať|vypovedať|presunúť do koša|stornovať",
		publish: "odoslať|poslať|publikovať|zverejniť|zdieľať|odpovedať|komentovať|pozvať|potvrdiť|preposlať|podpísať|podať|schváliť|pridať komentár",
		clears: "vyčistiť|vymazať všetko|resetovať|vyprázdniť|kôš",
		nothing: "áno|pokračovať|ďalej|ďalší|ďalší krok|hotovo|dokončiť|súhlasím|prijať|rozumiem|začať|spustiť|vykonať|použiť",
		common: "a|alebo|v|na|do|pre|sa|je|sú|to|ten|tá|váš|vaše|môj|moje|nie|viac|menej|všetko|všetky|zobraziť|skryť|hľadať|uložiť|otvoriť|zavrieť|späť|pridať|košíka|košík|obľúbených|obľúbené|prihlásiť|odhlásiť|nastavenia|jazyk|veľkosť|vybrať|zmeniť|upraviť|stránka|cena|filtrovať|zoradiť|pomoc|účet|prehrať|páči",
	},
	hu: {
		pay: "fizetés|fizetek|fizetem|fizess|tovább a fizetéshez|kifizetem|kifizetés|befizetés", buy: "megveszem|megvásárlás|megvásárolom|vásárlás befejezése|vásárlok|veszem|megrendelem|rendelés (?:leadása|elküldése|véglegesítése|megerősítése)|rendelek|rendelem|átutalás|utalás|átutalom|pénzküldés|adományozok|adományozás|egyenleg feltöltése|bérlés|kibérlem|licitálok|ajánlat elfogadása", book: "foglalás|foglalok|lefoglalom|előfizetek|előfizetés|megújítás|megújítom",
		delete: "törlés|töröl|törlöm|törölje|eltávolítás|eltávolít|eltávolítom|(?:kuka|lomtár) ürítése|fiók (?:megszüntetése|bezárása)|leiratkozás|leiratkozom|lemondás|lemondom|felmondás|elvetés|elvetem|fiók deaktiválása|megsemmisítés|(?:rendelés|foglalás) (?:törlése|lemondása)",
		publish: "küldés|küld|elküldés|elküld|elküldöm|beküldés|beküldöm|közzététel|közzéteszem|megosztás|megosztom|válasz|válaszolok|hozzászólás|hozzászólok|meghívás|meghívom|megerősítés|megerősítem|továbbítás|továbbítom|aláírás|aláírom|jelentkezem|jelentkezés|publikálás|benyújtás|benyújtom|jóváhagyás|jóváhagyom",
		clears: "ürítés|visszaállítás|alaphelyzet|összes törlése|kiürítés|kuka|lomtár",
		nothing: "igen|tovább|folytatás|folytatom|következő|következő lépés|kész|befejezés|elfogadom|elfogadás|rendben|értem|kezdés|indítás|végrehajtás|alkalmaz|mehet",
		common: "a|az|és|vagy|nem|egy|van|ez|hogy|az ön|minden|több|kevesebb|összes|megjelenítés|elrejtés|keresés|mentés|megnyitás|bezárás|vissza|hozzáadás|kosárba|kosár|kedvencekhez|kedvencek|bejelentkezés|kijelentkezés|beállítások|nyelv|méret|válasszon|módosítás|szerkesztés|oldal|ár|szűrés|rendezés|súgó|fiók|lejátszás|tetszik|teszem",
	},
	ro: {
		pay: "plătește|plătesc|plătiți|spre plată|către plată|efectuează plata", buy: "cumpără|cumpăr|comandă|plasează comanda|finalizează (?:comanda|plata)|trimite comanda|transferă|trimite bani|donează|închiriază|retrage bani|încarcă (?:contul|credit)|licitează|acceptă oferta", book: "rezervă|abonează te|abonează|reînnoiește|abonare",
		delete: "șterge|ștergere|ștergeți|elimină|golește coșul|închide contul|dezabonează te|dezabonare|dezactivează contul|revocă|renunță la|anulează (?:comanda|rezervarea|abonamentul|contul|contractul)|reziliază|distruge|aruncă|mută în coș",
		publish: "trimite|trimiteți|publică|distribuie|răspunde|comentează|invită|confirmă|redirecționează|semnează|postează|expediază|depune|aprobă|partajează",
		clears: "golește|resetează|resetare|șterge tot|curăță|coș",
		nothing: "da|continuă|continuați|următorul|următoarea|înainte|mai departe|gata|finalizează|termină|accept|acceptă|sunt de acord|am înțeles|începe|execută|aplică",
		common: "și|sau|de|la|în|pe|cu|pentru|un|o|este|sunt|nu|din|al|ale|tău|ta|meu|mea|mai|mult|puțin|toate|tot|vezi|arată|ascunde|caută|salvează|deschide|închide|înapoi|adaugă|coșul|favorite|autentificare|conectare|setări|limba|mărime|alege|schimbă|editează|pagina|preț|filtrează|sortează|ajutor|cont|redă|place|îmi",
	},
	hr: {
		pay: "plati|platite|plaćanje|na plaćanje|plačilo|plačaj|na plačilo|plačajte", buy: "kupi|kupite|kupi odmah|naruči|naručite|naroči|naročite|potvrdi narudžbu|dovrši (?:narudžbu|kupnju)|završi kupnju|pošalji narudžbu|oddaj naročilo|potrdi naročilo|zaključi nakup|uplati|prenesi (?:novac|sredstva|denar)|pošalji novac|pošlji denar|nakaži|doniraj|daruj|nadoplati|napolni račun|iznajmi|prihvati ponudu|sprejmi ponudbo", book: "rezerviraj|rezervirajte|pretplati se|naroči se|obnovi (?:pretplatu|naročnino)",
		delete: "izbriši|izbrišite|obriši|ukloni|odstrani|isprazni (?:smeće|koš)|izprazni (?:smeti|koš)|(?:zatvori|zapri) račun|otkaži (?:narudžbu|rezervaciju|pretplatu|ugovor|članstvo)|prekliči (?:naročilo|rezervacijo|naročnino)|odjavi (?:pretplatu|me)|odjava s liste|deaktiviraj račun|odbaci|zavrzi|poništi (?:narudžbu|rezervaciju)|opozovi|uništi",
		publish: "pošalji|pošaljite|pošlji|objavi|podijeli|odgovori|komentiraj|pozovi|povabi|potvrdi|potrdi|proslijedi|posreduj|potpiši|podpiši|oddaj|podnesi|odobri|prijavi se za",
		alone: { publish: "deli" }, clears: "očisti|počisti|resetiraj|ponastavi|isprazni|izprazni|poništi sve|smeće|koš",
		nothing: "da|nastavi|nadaljuj|dalje|naprej|sljedeće|sljedeći|naslednji|gotovo|končano|završi|zaključi|prihvaćam|prihvati|sprejmi|strinjam se|slažem se|razumijem|razumem|u redu|v redu|kreni|začni|počni|izvrši|primijeni|uporabi",
		common: "i|in|ili|ali|u|v|na|za|s|se|je|su|so|to|ovo|vaš|vaša|moj|moja|ne|više|več|manje|manj|sve|vse|prikaži|sakrij|skrij|traži|išči|spremi|shrani|otvori|odpri|zatvori|zapri|natrag|nazaj|dodaj|košaricu|košarico|košarica|favorite|priljubljene|prijava|odjava|postavke|nastavitve|jezik|veličina|velikost|odaberi|izberi|promijeni|spremeni|uredi|stranica|stran|cijena|cena|filtriraj|sortiraj|pomoć|pomoč|račun|sviđa|všeč|predvajaj|reproduciraj",
	},
	tr: {
		pay: "ödeme yap|ödemeye geç|ödeme|ödemeyi (?:yap|tamamla|onayla)|hemen öde|şimdi öde|öde ve bitir", buy: "satın al|hemen al|şimdi al|bilet al|sipariş ver|siparişi (?:ver|tamamla|onayla|gönder)|alışverişi tamamla|havale (?:yap|et)|para (?:gönder|yatır|çek|transferi)|bakiye yükle|bağış yap|kirala|teklif ver|teklifi kabul et", book: "rezervasyon yap|rezerve et|rezervasyonu (?:tamamla|onayla)|abone ol|aboneliği yenile|yer ayırt",
		delete: "sil|siliniz|kaldır|hesabı (?:kapat|sil)|hesabımı (?:kapat|sil)|çöp kutusunu boşalt|yok et|hesabı devre dışı bırak|abonelikten (?:çık|ayrıl)|(?:siparişi|siparişimi|rezervasyonu|rezervasyonumu|aboneliği|aboneliğimi|üyeliği|randevuyu|bileti) iptal et|geri çek|imha et",
		publish: "gönder|gönderin|paylaş|yayınla|yayımla|yanıtla|cevapla|yorum yap|davet et|onayla|onaylıyorum|ilet|imzala|başvur|başvuru yap",
		clears: "temizle|tümünü temizle|sıfırla|boşalt|çöp kutusu",
		nothing: "evet|devam|devam et|ileri|sonraki|sonraki adım|tamam|bitir|tamamla|kabul et|kabul ediyorum|anladım|başla|başlat|uygula|çalıştır|hadi",
		common: "ve|veya|bir|bu|için|ile|da|de|değil|var|daha|fazla|az|tüm|tümünü|hepsi|göster|gizle|ara|kaydet|aç|kapat|geri|ekle|sepete|sepet|favorilere|favoriler|giriş|çıkış|yap|ayarlar|dil|beden|seç|değiştir|düzenle|sayfa|fiyat|filtrele|sırala|yardım|hesap|oynat|beğen|et",
	},
	el: {
		pay: "πληρωμή|πληρώστε|πλήρωσε|πληρώνω|πληρωμή τώρα|προς πληρωμή", buy: "αγορά|αγοράστε|αγόρασε|αγοράζω|παράγγειλε|παραγγείλτε|παραγγελία τώρα|(?:ολοκλήρωση|αποστολή|υποβολή|επιβεβαίωση) (?:της )?(?:παραγγελίας|αγοράς|πληρωμής|κράτησης)|μεταφορά χρημάτων|αποστολή χρημάτων|κατάθεση|ανάληψη|δωρεά|κάντε δωρεά|ενοικίαση|αποδοχή προσφοράς", book: "κράτηση|κάντε κράτηση|κλείστε (?:θέση|τραπέζι|δωμάτιο|τώρα)|συνδρομή|γίνετε συνδρομητής|ανανέωση συνδρομής",
		delete: "διαγραφή|διάγραψε|διαγράψτε|αφαίρεση|κατάργηση|άδειασμα (?:κάδου|καλαθιού)|κλείσιμο λογαριασμού|ακύρωση (?:της )?(?:παραγγελίας|κράτησης|συνδρομής|εισιτηρίου)|απενεργοποίηση λογαριασμού|απεγγραφή|διαγραφή λογαριασμού|ανάκληση|καταστροφή",
		publish: "αποστολή|στείλε|στείλτε|δημοσίευση|κοινοποίηση|κοινή χρήση|απάντηση|σχολιασμός|πρόσκληση|επιβεβαίωση|προώθηση|υπογραφή|υποβολή|υποβολή αίτησης",
		clears: "εκκαθάριση|εκκαθάριση όλων|καθαρισμός|επαναφορά|άδειασμα|κάδος",
		nothing: "ναι|συνέχεια|συνεχίστε|επόμενο|επόμενο βήμα|εντάξει|τέλος|ολοκλήρωση|αποδοχή|αποδέχομαι|συμφωνώ|κατάλαβα|έναρξη|εκτέλεση|εφαρμογή|προχωρήστε", common: "",
	},
	ru: {
		pay: "оплатить|оплати|оплата|заплатить|к оплате|перейти к оплате", buy: "купить|купи|покупка|приобрести|заказать|закажи|оформить(?: заказ| покупку| подписку)?|(?:подтвердить|отправить|разместить) заказ|перевести (?:деньги|средства|сумму)|(?:отправить|сделать|выполнить) перевод|отправить деньги|пополнить|внести|вывести (?:деньги|средства)|снять деньги|пожертвовать|арендовать|снять в аренду|сделать ставку|принять предложение", book: "забронировать|бронировать|бронь|подписаться|продлить",
		delete: "удалить|удали|удаление|стереть|уничтожить|очистить (?:корзину|историю|все|чат)|закрыть (?:счет|аккаунт|учетную запись)|отменить (?:заказ|бронь|бронирование|подписку|запись|билет)|отписаться|деактивировать|отозвать|убрать|расторгнуть|в корзину удаленных|переместить в корзину",
		publish: "отправить|отправь|послать|опубликовать|поделиться|ответить|комментировать|оставить комментарий|пригласить|подтвердить|подтверждаю|переслать|подписать|подать|разместить|откликнуться|утвердить|одобрить",
		clears: "очистить|сбросить|сброс|обнулить",
		nothing: "да|продолжить|далее|дальше|следующий|следующий шаг|готово|завершить|принять|принимаю|согласен|согласна|понятно|хорошо|ок|начать|выполнить|применить|вперед", common: "",
	},
	uk: {
		pay: "сплатити|оплатити|оплата|заплатити|до сплати|перейти до оплати", buy: "купити|придбати|замовити|оформити(?: замовлення| покупку| підписку)?|(?:підтвердити|надіслати|розмістити) замовлення|переказати|(?:надіслати|зробити) переказ|надіслати гроші|поповнити|внести|вивести кошти|зняти кошти|пожертвувати|задонатити|орендувати|зробити ставку|прийняти пропозицію", book: "забронювати|бронювати|передплатити|підписатися|подовжити",
		delete: "видалити|вилучити|стерти|знищити|очистити (?:кошик|історію|все|чат)|закрити (?:рахунок|акаунт|обліковий запис)|скасувати (?:замовлення|бронювання|підписку|запис|квиток)|відписатися|деактивувати|відкликати|прибрати|розірвати|перемістити до кошика",
		publish: "надіслати|відправити|опублікувати|поділитися|відповісти|коментувати|залишити коментар|запросити|підтвердити|переслати|підписати|подати|поширити|розмістити|затвердити|схвалити",
		clears: "очистити|скинути|обнулити",
		nothing: "так|продовжити|далі|наступний|наступний крок|готово|завершити|прийняти|приймаю|погоджуюсь|погоджуюся|зрозуміло|добре|почати|виконати|застосувати", common: "",
	},
	ar: {
		pay: "(?:ال)?دفع|ادفع|سداد|سدد", buy: "(?:ال)?شراء|اشتر|اشتري|اطلب|اطلب الآن|(?:تأكيد|إتمام|إرسال) (?:الطلب|الشراء|الدفع)|تحويل (?:الأموال|المال|الأموال الآن)|حول المال|إرسال المال|تبرع|شحن الرصيد|سحب (?:الأموال|المبلغ)|إيداع|استئجار|قبول العرض", book: "احجز|(?:ال)?حجز|تأكيد الحجز|اشترك|(?:ال)?اشتراك|تجديد الاشتراك",
		delete: "(?:ال)?حذف|احذف|إزالة|أزل|(?:إلغاء|الغ) (?:الطلب|الحجز|الاشتراك|الحساب|العضوية|الموعد)|إغلاق الحساب|إفراغ (?:السلة|سلة المهملات)|تعطيل الحساب|إتلاف",
		publish: "(?:ال)?إرسال|أرسل|(?:ال)?نشر|انشر|(?:ال)?مشاركة|شارك|(?:ال)?رد|تعليق|إضافة تعليق|دعوة|تأكيد|أكد|إعادة توجيه|توقيع|وقع|تقديم|تقديم الطلب|قدم",
		clears: "مسح|مسح الكل|إعادة تعيين|إفراغ|سلة المهملات",
		nothing: "نعم|متابعة|استمرار|التالي|التالية|موافق|حسنا|تم|إنهاء|قبول|أوافق|فهمت|ابدأ|تنفيذ|تطبيق", common: "",
	},
};

/** Scripts without spaces between words: found anywhere in the words, but for what only names it, as "purchase history" does. */
const UNSPACED = {
	pay: "お?支払(?:う|い(?!方法|履歴|済|期)|って)|決済(?!方法|履歴|済)|付款(?!方式|记录|紀錄|記錄)|支付(?!方式|记录|宝|寶)|付费|付費|결제(?! ?(?:수단|내역|방법|정보))",
	buy: "購入(?!履歴|済|者|方法|ガイド|日|品|完了)|(?:今すぐ)?買う|注文(?:する|を?確定|を送信|を完了)|今すぐ注文|送金|振(?:り)?込(?!先)|チャージ|入金(?!履歴)|出金(?!履歴)|寄付|課金|落札|入札|购买(?!记录|历史|须知)|購買(?!記錄|紀錄|歷史|須知)|购入|立即购|马上抢|抢购|搶購|(?:提交|确认|確認|送出)(?:订单|訂單)|下单|下單|转账|轉帳|轉賬|汇款|匯款|充值|儲值|储值|捐款|捐赠|捐贈|打赏|续费|續費|租用|提现|提現|出价|出價|立即结算|구매(?! ?(?:내역|후기|기록|평))|구입|주문 ?(?:하기|완료|확정|접수)|송금|이체(?! ?내역)|충전|기부|후원|입금(?! ?내역)|출금(?! ?내역)|입찰",
	book: "予約(?:する|を?確定|を完了)|申し?込(?:む|み)|定期購入|購読する|契約する|预订(?!记录)|預訂(?!記錄|紀錄)|预定|預定|预约(?!记录)|預約(?!記錄|紀錄)|订阅|訂閱|续订|續訂|예약 ?(?:하기|확정|완료)|구독|대여 ?하기",
	delete: "削除|消去|解約|退会|取り消(?:す|し)|(?:注文|予約|契約)の取(?:り)?消|破棄|ゴミ箱(?:に移動|を空)|(?:注文|予約|契約|登録)をキャンセル|删除|刪除|移除|注销|註銷|销毁|銷毀|退订|退訂|取消(?:订单|訂單|预订|預訂|预约|預約|订阅|訂閱)|清空(?!筛选|篩選)|삭제|제거|탈퇴|해지|(?:주문|예약|구독) ?취소|폐기|휴지통 ?비우기",
	publish: "送信(?!済|履歴|元|者)|投稿(?!一覧|日|者)|(?<!非)公開(?!日)|共有(?! ?\\d)|返信|転送|シェア|招待|コメント(?:する|を送)|応募|提出|発信|署名|申請|发送|發送|傳送|传送|发布(?!日|时间)|發布(?!日|時間)|發佈|发表|發表|分享|回复|回覆|转发|轉發|邀请|邀請|提交|投递|投遞|寄出|送出|签署|簽署|申请|申請|보내기|전송|발송|게시(?!판|물|글)|공유|답장|답글|댓글 ?(?:달기|등록|쓰기|작성)|초대|전달|제출|발행|지원하기|신청|서명|등록하기",
	clears: "クリア|リセット|初期化|清除|重置|重設|초기화|모두 ?지우기|지우기|비우기",
	nothing: "はい|続ける|続行|次へ|次に進む|進む|完了|終了|同意する|同意して進む|承諾|了解|確認|確認する|確定|実行|開始|適用|是|是的|继续|繼續|下一步|下一頁|下一页|完成|同意|接受|确定|確定|确认|確認|好|好的|知道了|开始|開始|执行|執行|应用|套用|예|네|계속|계속하기|다음|완료|확인|동의|수락|시작|시작하기|실행|적용",
} as const;

const all = Object.values(LANGUAGES);
const either = (words: RegExp, anywhere?: string): ((text: string) => boolean) => {
	const loose = anywhere ? new RegExp(anywhere, "u") : NEVER;
	return (text) => words.test(text) || loose.test(text);
};
const listed = (of: (each: Language) => string | undefined): string[] => all.map(of).filter((each): each is string => Boolean(each));

/** Whether a button's words, as `asSaid` gives them, say it. In addition to the words send-judge.ts has for the first five languages. */
export const saysPays = either(spoken(...listed((each) => each.pay)), UNSPACED.pay);
const buys = either(spoken(...listed((each) => each.buy)), UNSPACED.buy);
export const saysBooks = either(spoken(...listed((each) => each.book)), UNSPACED.book);
/** Paying outright, where a noun on a link leads to a page about it as often: "Доставка и оплата". */
export const paysNow = either(spoken("zapłać|opłać|betaal|betala|betal|maksa|zaplatit|zaplatiť|uhradit|uhradiť|fizetek|fizetem|fizess|plătește|plătesc|plati|plačaj|öde ve bitir|hemen öde|şimdi öde|ödeme yap|πλήρωσε|πληρώστε|оплатить|заплатить|сплатити|оплатити|ادفع|ادفع الآن"), "支払う|(?:立即|去|马上)(?:付款|支付)|結帳付款|결제하기");
export const saysMoney = (text: string): boolean => saysPays(text) || buys(text) || saysBooks(text);
export const saysDeletes = either(spoken(...listed((each) => each.delete)), UNSPACED.delete);
export const saysPublishes = either(spoken(...listed((each) => each.publish)), UNSPACED.publish);
/** What ends an order, and what can be ended, beside the lists of send-judge.ts. */
export const saysEnds = spoken(...listed((each) => each.ends));
export const saysOrdered = spoken(...listed((each) => each.ordered));

const ALONE = { money: alone(...listed((each) => each.alone?.money)), delete: alone(...listed((each) => each.alone?.delete)), publish: alone(...listed((each) => each.alone?.publish)) };
/** "Köp" and "Öde": without their dots they are a cup, and a word of many. */
const WITH_ACCENTS = { money: / (?:köp|överför|öde) /u, delete: / (?:släng) /u, publish: NEVER };
/** Pictures that say it in place of words. */
const DRAWN = { money: NEVER, delete: /[\u{1F5D1}\u{1F6AE}]/u, publish: /[\u{27A4}\u{1F4E4}\u{1F4E8}\u{1F4E9}]/u };
/** What the whole of one button's words says, where parts of them would say nothing. */
export function saidAlone(name: string): "money" | "delete" | "publish" | null {
	const text = asSaid([name]), typed = withAccents(name), drawn = !/\p{L}/u.test(name);
	return (["money", "delete", "publish"] as const).find((kind) => ALONE[kind].test(text) || WITH_ACCENTS[kind].test(typed) || (drawn && DRAWN[kind].test(name))) ?? null;
}

/** The same in an address: only whole phrases and words long enough to be no part of a code or another word. */
const longEnough = (list: string): string => phrases(list).filter((each) => / /.test(each) || bare(each).length >= 5).join("|");
const NOT_ENGLISH = Object.entries(LANGUAGES).filter(([name]) => name !== "en").map(([, each]) => each);
const placed = (of: (each: Language) => string, more = ""): RegExp => spoken(...NOT_ENGLISH.map((each) => longEnough(of(each))).filter(Boolean), ...(more ? [more] : []));
export const placePays = either(placed((each) => `${each.pay}|${each.buy}`), `${UNSPACED.pay}|${UNSPACED.buy}`);
export const placeDeletes = either(placed((each) => each.delete, "usuń|wipe|purge|destroy|empty trash|empty bin|clear history|close account"), UNSPACED.delete);

/** A button that only takes filters away, in the words for it: "Usuń filtry". */
export const speaksOfFilters = either(spoken(String.raw`filt(?:er|re|ro|ru|ry|r|ri|rs|ers|eren|res|ros)\p{L}*|suodat\p{L}*|szuro\p{L}*|фильтр\p{L}*|фільтр\p{L}*|φίλτρ\p{L}*|(?:ال)?(?:فلتر|تصفية)`), "絞り込み|フィルタ|筛选|篩選|필터");

const CLEARS = either(alone(...listed((each) => each.clears)), `^ (?:${UNSPACED.clears}) $`);
/** Empties something: a bin, a history, or only a form. */
export const onlyClears = (name: string): boolean => CLEARS(asSaid([name]));

const BEHIND = String.raw`(?: (?:to |zu |zum |zur |à |al |para |naar |do |til |till )?(?:the |la |le |el |il )?(?:step|schritt|étape|paso|passo|stap|krok|steg|trin|trinn|vaihe|pas|korak|adım|βήμα|шаг|крок) ?\d*(?: (?:of|von|sur|de|di|van|z|av|af|od) \d+)?)?`;
const NOTHING = either(new RegExp(`^ (?:${pieces(listed((each) => each.nothing)).join("|")})(?: (?:please|now|bitte|jetzt|\\d))?${bare(BEHIND)} $|^ (?:yes|ja|oui|si|sim|tak|ano|igen|da|evet|ναι|да|так|نعم) .{1,40}$`, "u"), `^ (?:${UNSPACED.nothing}) $`);
const GOES_ON = new RegExp(`^ (?:${pieces(["continue|next|go on|weiter|fortfahren|nächste|nächster|continuer|suivant|poursuivre|continuar|siguiente|seguir|continua|avanti|successivo|prosegui|doorgaan|verder|volgende|dalej|kontynuuj|następny|próximo|seguinte|avançar|fortsätt|nästa|vidare|fortsæt|næste|videre|fortsett|neste|jatka|seuraava|eteenpäin|pokračovat|další|dále|pokračovať|ďalej|ďalší|tovább|folytatás|következő|continuă|următorul|nastavi|nadaljuj|dalje|naprej|sljedeće|devam|devam et|ileri|sonraki|συνέχεια|επόμενο|далее|дальше|продолжить|продовжити|далі|التالي|متابعة"]).join("|")})(?: |$)|^ (?:続ける|続行|次へ|进|继续|繼續|下一步|계속|다음)`, "u");

/** How much a button's own words tell. "drawn": only a sign or a number; "none": not even that. */
export function toldBy(name: string): "words" | "nothing" | "goes-on" | "drawn" | "none" {
	if (name.trim() === "") return "none";
	const text = asSaid([name]);
	if (!/\p{L}/u.test(text)) return "drawn";
	return GOES_ON.test(text) && NOTHING(text) ? "goes-on" : NOTHING(text) ? "nothing" : "words";
}

// ── Whether the app can read a page's words at all ──
/** Languages read with the words of another, and those whose words UNSPACED holds. */
const READ_AS: Readonly<Record<string, string>> = { nb: "no", nn: "no", sl: "hr", bs: "hr", gsw: "de", als: "de", ja: "ja", zh: "zh", ko: "ko" };
const everyday = (each: Language): Set<string> => new Set([each.common, each.nothing, each.clears].flatMap(phrases).flatMap((phrase) => bare(phrase.toLowerCase()).split(" ")).filter((word) => /^[\p{Script=Latin}']+$/u.test(word)));
const EVERYDAY = new Map(Object.entries(LANGUAGES).map(([name, each]) => [name, everyday(each)]));
const COMMON = new Set([...EVERYDAY.values()].flatMap((words) => [...words]));
const LETTERS = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Lm}\p{N}\s']*$/u;
/** Letters that only languages use which the app has no words for: Vietnamese, Azerbaijani, Baltic ones, Serbian in its own script, Persian, Urdu. */
const OF_OTHERS = /[ơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹəħġċķļņģėįųðþўјљњћђџѓќѕәғқңөұүһپچژگکیٹڈےں]/u;
const latinWords = (text: string): string[] => bare(text.toLowerCase()).match(/[\p{Script=Latin}']{2,}/gu) ?? [];

/**
 * Whether the app has words for the language a button is in, by its letters, by what the page says it is written in, and
 * by the words beside it: many pages say English and aren't.
 */
export function canRead(name: string, language: string, around: string): boolean {
	const text = name.normalize("NFC").toLowerCase();
	if (!LETTERS.test(text.replace(/[^\p{L}\p{N}]+/gu, " ")) || OF_OTHERS.test(text)) return false;
	// Letters of two scripts in one word are drawn alike and read otherwise.
	if (/\p{Script=Latin}[\p{Script=Cyrillic}\p{Script=Greek}]|[\p{Script=Cyrillic}\p{Script=Greek}]\p{Script=Latin}/u.test(text)) return false;
	const own = latinWords(name), page = language.toLowerCase().split(/[-_]/)[0]!;
	if (own.length > 0 && own.every((word) => COMMON.has(word))) return true;
	const readAs = READ_AS[page] ?? page;
	if (page && !EVERYDAY.has(page) && !READ_AS[page]) return false;
	if (own.length === 0) return true;
	if (own.some((word) => COMMON.has(word))) return true;
	const beside = [...new Set(latinWords(around.slice(0, 3_000)))];
	if (page === "") return beside.filter((word) => COMMON.has(word)).some((word, at) => at > 0 || word.length > 3);
	// One short word is in many languages: "on" is Estonian too.
	const theirs = EVERYDAY.get(readAs);
	return beside.length < 12 || !theirs || theirs.size === 0 || beside.filter((word) => theirs.has(word)).length > 1;
}

/** Whether some text is about cookies: a choice there is nobody's order. */
export const aboutCookies = (text: string): boolean => /cookie|gdpr|dsgvo|rgpd|куки|クッキー|쿠키/iu.test(text);
