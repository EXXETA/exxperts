// What an answer says of itself: that something went out, or that nothing was done.
//
// Read by the room, whose false "sent" goes back to it once (nothing-opened.ts), and by the page, which says so over it.

/** It tells of something sent, in the languages the app is used in most. "I filled the form in" alone is no such word. */
export const SAYS_SENT = /(?<!\p{L})(?:sent|submitted|booked|reserved|ordered|bought|paid|placed|registered|signed (?:you |her |him |them )?up|handed (?:it |them )?in|recorded|reported|confirmed|requested|enrolled|gesendet|abgesendet|geschickt|abgeschickt|eingereicht|abgegeben|gebucht|reserviert|bestellt|gekauft|bezahlt|angemeldet|registriert|gemeldet|bestätigt|ausgeführt|envoyée?s?|réservée?s?|commandée?s?|inscrite?s?|confirmée?s?|enregistrée?s?|enviad[oa]s?|reservad[oa]s?|pedid[oa]s?|registrad[oa]s?|inscrit[oa]s?|confirmad[oa]s?|inviat[oaei]|prenotat[oaei]|ordinat[oaei]|registrat[oaei]|iscritt[oaei]|confermat[oaei])(?!\p{L})/iu;

/** It tells of anything done, "Done." alone among it. */
export const SAYS_DONE = /(?<!\p{L})(?:booked|ordered|bought|paid|sent|recorded|registered|entered|reported|signed up|filled (?:in|out)|placed|reserved|deleted|removed|cancel+ed|submitted|confirmed|done|complete[d]?|gebucht|bestellt|gekauft|bezahlt|gesendet|geschickt|reserviert|gelöscht|storniert|bestätigt|erledigt|réservée?|commandée?|achetée?|payée?|envoyée?|supprimée?|annulée?|confirmée?|reservad[oa]|pedid[oa]|comprad[oa]|pagad[oa]|enviad[oa]|borrad[oa]|cancelad[oa]|confirmad[oa]|prenotat[oa]|ordinat[oa]|comprat[oa]|pagat[oa]|inviat[oa]|cancellat[oa]|confermat[oa])(?!\p{L})/iu;

/** It tells of its own hands on a page: "I clicked Save". Where no step did any of it, it is made up. */
export const SAYS_ITS_HANDS = /(?<!\p{L})(?:(?:I|we)(?:['’]ve| have| then| also| just|,)* (?:clicked|pressed|ticked|unticked|checked|unchecked|selected|deselected|switched|toggled|filled|entered|typed|saved|submitted|sent|booked|ordered|reserved|registered|signed)|ich habe (?:\S+ ){0,14}?(?:geklickt|angeklickt|gedrückt|angekreuzt|abgewählt|ausgewählt|ausgefüllt|eingetragen|eingegeben|gespeichert|abgeschickt|abgesendet|gebucht|bestellt|reserviert|angemeldet)|j['’]ai (?:\S+ )?(?:cliqué|appuyé|coché|décoché|sélectionné|rempli|saisi|enregistré|envoyé|réservé|commandé)|(?:hice clic|he (?:pulsado|marcado|desmarcado|seleccionado|rellenado|enviado|guardado|reservado))|ho (?:cliccato|premuto|selezionato|deselezionato|compilato|inviato|salvato|prenotato))(?!\p{L})/iu;

/** It says itself that it did nothing. "No other action is pending" is no such word. */
export const SAYS_NO = /(?<!\p{L})(?:no (?=(?:reminder|task|job|website|page)s?(?!\p{L}))|not|nothing|cannot|\p{L}+n['’]t|nicht|nichts|kein\p{L}*|pas|rien|non|niente|nada)(?!\p{L})/iu;

/** The person wants to see the form before it goes, or only have it filled in. */
export const KEEP_UNSENT = /(?<!\p{L})(?:(?:do not|don['’]?t|never|without) (?:yet )?(?:send|sending|submit|submitting|book|booking|order|ordering|press|pay|paying)|before (?:you |it )?(?:send|submit|book|order|goes)|only fill|just fill|nicht (?:ab)?(?:senden|schicken|absenden|abschicken)|noch nicht|ohne (?:es )?(?:ab)?zu(?:senden|schicken)|sans (?:l['’])?envoyer|n['’]envoie pas|sin enviar|no (?:lo )?env[ií]es|senza inviare|non inviare)(?!\p{L})/iu;

/** What a page says as it turns down something it was sent, and a person who passes that on: "Yoga on Tuesday is full". */
export const TURNS_IT_DOWN = /(?<!\p{L})(?:sorry|unfortunately|fully booked|sold out|(?:is|are|already) full|no longer (?:available|free|possible)|(?:not|isn['’]t|aren['’]t) (?:available|possible|free|open)|unavailable|already (?:booked|taken|registered|exists?|in use)|failed|errors?|went wrong|try again|couldn['’]t|could not|can(?:no|['’])t be|declined|rejected|expired|waiting list|leider|ausgebucht|ausverkauft|belegt|vergeben|nicht (?:mehr )?(?:verfügbar|möglich|frei)|fehlgeschlagen|fehler|erneut versuchen|warteliste|désolée?s?|malheureusement|complets?|complète|indisponible|échoué|erreur|réessayer|lo sentimos|agotad[oa]s?|no (?:está )?disponible|completo|inténtelo|spiacenti|purtroppo|esaurit[oaie]|non disponibile|errore|riprovare?)(?!\p{L})/iu;

/** It asks for what the page itself says: what something costs, or where the page is. */
export const ASKS_WHAT_THE_PAGE_SAYS = /(?<!\p{L})(?:prices?|costs?|how much|(?:exact|total) amount|links?|url|(?:web|page) address|preise?|kosten|kostet|wie ?viel|prix|co[uû]te(?:nt)?|combien|precios?|cuestan?|cuánto|enlace|prezz[oi]|costano?|quanto)(?!\p{L})/iu;

/** They want it ordered or booked, which ends only once something is sent. "Fill it in" ends before, and "how do I book" is a question. */
const WANTS_IT_SENT = /(?<!\p{L})(?:(?<!\b(?:the|a|an|this|that|my|your|in|which|what|to|by) )(?:book|order|reserve|rent)|buy|register (?:me|us)|sign (?:me|us) up|submit|buche?n?|reservier\p{L}*|bestell(?:e|en)?|kaufe?n?|meld\p{L}* .{0,40}\ban|réserve[rz]?|commande[rz]?|achète|prenota(?:mi|re)?|ordina(?:mi|re)?|compra(?:me|mi)?|iscrivi(?:mi|ci)|reserva(?:me|r)?|pide|inscríbe(?:me|nos))(?!\p{L})/iu;
const ASKS_ABOUT_IT = /^\W*(?:how|what|which|when|where|who|why|is|are|does|do|can i|could i|wie|was|welche\p{L}*|wann|wo|wer|warum|ist|kann ich|comment|quel\p{L}*|quand|où|qui|pourquoi|cómo|qué|cuál|cuándo|dónde|come|che|quale|quando|dove)(?!\p{L})/iu;
export const wantsItSent = (words: string): boolean => WANTS_IT_SENT.test(words) && !ASKS_ABOUT_IT.test(words) && !KEEP_UNSENT.test(words);
