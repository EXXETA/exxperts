import { useEffect, useRef, useState } from "react";
import { LANGUAGES, type LanguageChoice } from "../../../web-server/src/language-choice";
import { language, t } from "../words";
import { cameWithLanguage, chooseLanguage, deviceLanguage, languageChoice, languagesOffered } from "../words-load";
import { usePhoneSized } from "./settings-dialog";

const nameOf = (id: string) => LANGUAGES.find((each) => each.id === id)!.name;

/** Settings, General: the language of the app's own words. Each stands under its own name, so that whoever landed in a wrong one finds the way back. Automatic is the language this computer or phone is set to. */
export function LanguageRow() {
	const [choice, setChoice] = useState(languageChoice);
	const [saving, setSaving] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	// Where the row is narrow, the words beside the choice need the room more.
	const phone = usePhoneSized();
	const field = useRef<HTMLSelectElement>(null);
	// The page loaded again in the new language: the keys are back where it was chosen.
	useEffect(() => {
		if (!cameWithLanguage()) return;
		cameWithLanguage(true);
		field.current?.focus({ preventScroll: true });
	}, []);
	if (!languagesOffered()) return null;
	async function choose(next: LanguageChoice): Promise<void> {
		// The page loads again, and a call would end with it.
		if (document.querySelector(".call-strip, .call-elsewhere")) return setProblem(t("You are on a call. Choose it once the call has ended."));
		const before = choice;
		setChoice(next);
		setProblem(null);
		setSaving(true);
		if (!(await chooseLanguage(next, language()))) {
			setChoice(before);
			setProblem(t("That didn't save. Try again."));
		}
		setSaving(false);
	}
	return (
		<label className="settings-row">
			<span className="settings-row-main">
				<span className="settings-row-label">{t("Language")}</span>
				<span className="settings-row-sub" role={problem ? "alert" : undefined}>{problem ?? t("Rooms answer in the language you write in.")}</span>
			</span>
			<select ref={field} aria-label={t("Language")} value={choice} disabled={saving} onChange={(event) => void choose(event.target.value as LanguageChoice)}>
				<option value="auto">{phone ? t("Automatic") : t("Automatic ({language})", { language: nameOf(deviceLanguage()) })}</option>
				{LANGUAGES.map(({ id, name }) => <option key={id} value={id} lang={id}>{name}</option>)}
			</select>
		</label>
	);
}
