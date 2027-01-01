// Where a sentence ends, for what reads an ask to forget and what was told of it. A full stop with a space behind it is
// no end in "12. Juni 2027", "Dr. Alder" or "Nr. 14". Cut there, "Vergiss alles über Dr. Alder" asked about nobody, and
// of "bis 12. Juni 2027, Kosten 9'400" the second half was not known as the forgotten note's words: in the next chat the
// room told the day and the price again.

const MONTH = "(?:[Jj]an(?:uar)?|[Jj]änner|[Ff]eb(?:ruar)?|[Mm]ärz?|[Aa]pr(?:il)?|[Mm]ai|[Jj]uni?|[Jj]uli?|[Aa]ug(?:ust)?|[Ss]ept?(?:ember)?|[Oo]kt(?:ober)?|[Nn]ov(?:ember)?|[Dd]ez(?:ember)?)(?!\\p{L})";
/** A name behind its title, not the next sentence: "Maple Dr. The dentist is at four." */
const A_NAME = "(?!(?:The|It|He|She|We|I|They|You|My|And|But|Der|Die|Das|Es|Er|Sie|Wir|Ich|Il|Elle|On|Nous|Je|El|Ella)(?![\\p{L}-]))\\p{Lu}";
/** Each as what stands before the space, and what must stand behind it. */
const NO_ENDS: ReadonlyArray<readonly [before: string, behind: string]> = [
	["(?<!\\d)\\d{1,2}\\.", MONTH],
	["(?<!\\p{L})(?:Jan|Feb|Mär|Apr|Jun|Jul|Aug|Sept?|Okt|Oct|Nov|Dez|Dec)\\.", "\\d"],
	["(?<!\\p{L})(?:Dr|Prof|Mr|Mrs|Ms|Mme|Mlle|Hr|Sra?|Srta|Dra|Dott|Dhr|Mevr|St)\\.", A_NAME],
	["(?<!\\p{L})(?:de|à|avec|chez|pour|par|sur|et|que) M\\.", A_NAME],
	["(?<!\\p{L})(?:Frau|Herrn?|Mr|Mrs|Ms|Mme|Madame|Monsieur|Sig|Signora?|Sra?|Señora?|Dr|Prof)\\.? \\p{Lu}\\.", A_NAME],
	// "Lane No. 14", never the answer in "Is it ready? No. 14 days more."
	["\\p{L} No\\.", "\\d"],
	["(?:(?<!\\p{L})(?:Nr|ca|approx|Tel)|str)\\.", "\\d"],
];
const NOT_AN_END = NO_ENDS.map(([before, behind]) => `(?!(?<=${before})\\s+${behind})`).join("");
export const SENTENCE_ENDS = new RegExp(`\\n+|(?<=[.!?？])${NOT_AN_END}\\s+`, "u");
