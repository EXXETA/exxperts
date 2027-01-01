/**
 * When people say a thing is, in five languages, and what is right: read by the checks of the browser, of the tasks and of
 * the calendar, which each hold a time against the person's words. All are for tomorrow. "19:30" is settled by the words,
 * "07:30|19:30" is left open by them, "08:15~" is the
 * morning's to a clock though an AI may know better, and "14:30?" is plain to a person while the app reads nothing. Where it isn't
 * settled, the AI's own time stands.
 */
export const SAID_TIMES: ReadonlyArray<readonly [words: string, right: string]> = [
	["Remind me to lock up tomorrow evening at 7:30", "19:30"], ["Remind me to lock up tomorrow at 7:30 in the evening", "19:30"], ["Remind me to call Ann tomorrow at 2:30 in the afternoon", "14:30"], ["Remind me to call Ann tomorrow night at 8:00", "20:00"],
	["Remind me to call Ann tomorrow afternoon at 3:15", "15:15"], ["Remind me to call Ann tomorrow morning at 7:30", "07:30"], ["Remind me to call Ann tomorrow at 7:30 in the morning", "07:30"], ["Remind me to call Ann tomorrow at 7:30 pm", "19:30"],
	["Remind me to call Ann tomorrow evening at half past seven", "19:30"], ["Remind me to call Ann tomorrow at 12:30 in the afternoon", "12:30"], ["Remind me to call Ann tomorrow at 14:30", "14:30"], ["Remind me to call Ann tomorrow at 7:30", "07:30|19:30"],
	["Remind me to call Ann tomorrow at 2:30", "02:30|14:30"], ["Remind me to call Ann tomorrow at 6:30", "06:30|18:30"], ["Remind me to call Ann tomorrow at half past seven", "07:30|19:30"], ["Remind me to call Ann tomorrow at 8 o'clock in the evening", "20:00"],
	["Erinnere mich morgen Abend um 7:30 Uhr an den Müll", "19:30"], ["Erinnere mich morgen um 7 Uhr abends an den Müll", "19:00"], ["Erinnere mich morgen Abend um 8 Uhr an den Müll", "20:00"], ["Erinnere mich morgen um 7:30 abends an den Müll", "19:30"],
	["Erinnere mich morgen Nachmittag um 3 Uhr an den Müll", "15:00"], ["Erinnere mich morgen um 14 Uhr 30 an den Müll", "14:30"], ["Erinnere mich morgen um 7 Uhr 30 abends an den Müll", "19:30"], ["Erinnere mich morgen um 8 Uhr 15 an den Müll", "08:15~"],
	["Erinnere mich morgen früh um 6:30 an den Müll", "06:30"], ["Erinnere mich morgen um 7 Uhr morgens an den Müll", "07:00"], ["Erinnere mich morgen um halb acht abends an den Müll", "19:30"], ["Erinnere mich morgen um 2 Uhr nachts an den Müll", "02:00"],
	["Erinnere mich morgen um 19 Uhr an 30 Stühle", "19:00"], ["Erinnere mich morgen um halb acht an den Müll", "07:30|19:30"], ["Erinnere mich morgen um 7:30 an den Müll", "07:30|19:30"], ["Morgen um 14 Uhr 30 Zahnarzt, erinnere mich daran", "14:30?"],
	["Rappelle-moi demain soir à 7h30 d'appeler Anne", "19:30"], ["Rappelle-moi demain à 7h du soir d'appeler Anne", "19:00"], ["Rappelle-moi demain à 7h30 du soir d'appeler Anne", "19:30"], ["Rappelle-moi demain après-midi à 3h d'appeler Anne", "15:00"],
	["Rappelle-moi demain à 3 heures de l'après-midi d'appeler Anne", "15:00"], ["Rappelle-moi demain à 14 heures 30 d'appeler Anne", "14:30"], ["Rappelle-moi demain matin à 7h30 d'appeler Anne", "07:30"], ["Rappelle-moi demain à 19h30 d'appeler Anne", "19:30"],
	["Rappelle-moi demain à 7 heures du matin d'appeler Anne", "07:00"], ["Rappelle-moi demain à 8:30 d'appeler Anne", "08:30|20:30"], ["Rappelle-moi demain à 14 heures 30 dentiste", "14:30?"],
	["Recuérdame mañana a las 7:30 de la tarde llamar a Ana", "19:30"], ["Recuérdame mañana por la tarde a las 5:30 llamar a Ana", "17:30"], ["Recuérdame mañana a las 9:00 de la noche llamar a Ana", "21:00"], ["Recuérdame mañana a las 10:00 de la mañana llamar a Ana", "10:00"],
	["Recuérdame mañana por la mañana a las 7:30 llamar a Ana", "07:30"], ["Recuérdame mañana a las ocho y media de la noche llamar a Ana", "20:30"], ["Recuérdame mañana a las 15 y media llamar a Ana", "15:30"], ["Recuérdame mañana a las 12:30 de la tarde llamar a Ana", "12:30"],
	["Recuérdame mañana a las 8:30 llamar a Ana", "08:30|20:30"], ["Recuérdame mañana a las 12 de la noche llamar a Ana", "00:00?"],
	["Ricordami domani sera alle 8:30 di chiamare Anna", "20:30"], ["Ricordami domani alle 8:30 di sera di chiamare Anna", "20:30"], ["Ricordami domani pomeriggio alle 3:30 di chiamare Anna", "15:30"], ["Ricordami domani mattina alle 7:30 di chiamare Anna", "07:30"],
	["Ricordami domani alle 15 e mezza di chiamare Anna", "15:30"], ["Ricordami domani alle otto e mezza di sera di chiamare Anna", "20:30"], ["Ricordami domani alle 3:30 del pomeriggio di chiamare Anna", "15:30"], ["Ricordami domani alle 8:30 di chiamare Anna", "08:30|20:30"],
	["Ricordami domani alle 20:30 di chiamare Anna", "20:30"],
];
