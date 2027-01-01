import { useState } from "react";
import { language, t } from "../words";
import { chooseLanguage, languageToOffer } from "../words-load";

/** In the language it offers, which its person reads, while the app around it is in English. */
const OFFERS = {
	de: { has: "exxperts gibt es jetzt auf Deutsch", rooms: "Deine Räume antworten weiter in der Sprache, in der du schreibst.", yes: "Auf Deutsch" }, // not shown
	fr: { has: "exxperts existe maintenant en français", rooms: "Vos salons répondent toujours dans la langue où vous écrivez.", yes: "En français" }, // not shown
	es: { has: "exxperts ya está en español", rooms: "Tus salas siguen respondiendo en el idioma en que escribes.", yes: "En español" }, // not shown
	it: { has: "exxperts ora è anche in italiano", rooms: "Le tue stanze rispondono sempre nella lingua in cui scrivi.", yes: "In italiano" }, // not shown
};

/** The question after the update that brought the languages, asked once: the app never turns to another by itself. */
export function LanguageOffer() {
	const [offer, setOffer] = useState(languageToOffer), [problem, setProblem] = useState<string | null>(null), [saving, setSaving] = useState(false);
	if (!offer) return null;
	const { has, rooms, yes } = OFFERS[offer];
	const answer = async (next: typeof offer | "en") => {
		// The page loads again, and a call would end with it.
		if (next !== "en" && document.querySelector(".call-strip, .call-elsewhere")) return setProblem(t("You are on a call. Choose it once the call has ended."));
		setProblem(null);
		setSaving(true);
		if (!(await chooseLanguage(next, language()))) setProblem(t("That didn't save. Try again."));
		else if (next === "en") setOffer(null);
		setSaving(false);
	};
	return (
		<section className="jobs is-offer" aria-label={t("Language")}>
			<div className="job-words" lang={offer}>
				<h2>{has}</h2>
				<p>{rooms}</p>
			</div>
			<div className="job-buttons">
				<button type="button" className="rs-btn rs-btn-sm" lang={offer} disabled={saving} onClick={() => void answer(offer)}>{yes}</button>
				<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" disabled={saving} onClick={() => void answer("en")}>{t("Keep English")}</button>
			</div>
			{problem && <p className="job-failed" role="alert">{problem}</p>}
		</section>
	);
}
