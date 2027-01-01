/**
 * Words that say something about a person even where they are written small: an illness, a faith, whom they love, trouble
 * with money or the law. A room's notes are full of small words that tell nothing, "jazz" or "window seat", and a web
 * search made for the person takes those along without a question; it stops for these (carriedBySearch in carried-words.ts).
 *
 * By the beginnings and ends of words, in the languages the app is used in, without accents and capitals. A word more here
 * costs a question; one missing goes out unasked, so in doubt it stands here.
 */
const STARTS = `
diabet seropos sieropos allerg asthma asthme asma epilep migra krebs cancer cancro kanker tumor tumour chemo leuk depress burnout anxiety angststor panic panik bipolar adhd adhs tdah autis asperger hiv aids sida dement demenz alzheimer parkinson sclerosis sklerose insulin antidepress medication medikament medicament medicin medizin metformin ibuprofen methotrexat psych therap rehab addict sucht alcoholi alkoholi alcool alcoliz drunk betrunken ubriac borrach anorex bulimi magersucht essstor infertil unfruchtbar pregnan schwanger enceinte embaraz incinta miscarr fehlgeburt abort abtreib ivf menopaus wechseljahr disab behinder handicap wheelchair rollstuhl dialys transplant surger operation hospital krankenhaus spital hopital ospedale clinic klinik cliniq diagnos symptom disease illness krank maladie malattia enfermedad chronic chronisch insomni schlafstor coeliac celiac zoliak stroke schlaganfall infarct infarkt cardiac thyroid schilddrus kidney niere liver leber arthrit rheum fibromyalg endometrio hormon testosteron viagra contracept verhut suicid suizid selbstmord selfharm trauma abuse missbrauch
gicht gout gota gotta hepat epatit artrit lupus herpes syphil sifil gonorr chlamyd ekzem eczema psoria neuroderm adipos obes ubergewicht sobrepes prostat hamorrh hemorro emorro inkontin incontin impoten blutdruck hyperton hypertens hipertens ipertens amput paraly gehorlos deaf sourd tuberk tubercul malaria emicran varic bandscheib hernia ernia menstru ulcer geschwur lymphom linfom melanom schizo scleros escleros infart infekt infect infez tiroid renal insonni cronic demenc chimio chemio quimio depres ansia ansied angoiss malad malat enferm gravid avort operac operaz cirug chirurg violenc violenz vergewalt stupr
drogen droga drogue drogad drugs drugg cocain kokain heroin eroina cannabis marihuana marijuana overdos tossic toxicom adicc dipendenz
catol cattol musulm judio ebre iglesia chiesa eglise omosess
separac separaz chomeu disoccup desemple pfandung prision prigion policia polizi abus
cathol kathol protestant evangel muslim islam jewish judisch judaism judentum juif hindu buddh christian christlich christentum church kirche mosque moschee synagog atheis agnost baptis mormon ramadan halal kosher koscher
gay lesb schwul bisex homosex transgen transsex queer nonbinary dating divorc scheidung geschieden divorzi separat trennung custody sorgerecht affair affare unterhalt alimony
debt schulden schuld dette debiti deuda bankrupt konkurs insolven overdraft uberschuld inkasso betreibung mortgage hypothek salary gehalt lohn salaire stipendio sueldo unemploy arbeitslos chomage dismiss fired kundig entlass licencie licenzia despedid redundan welfare sozialhilfe sozialamt pension
lawsuit lawyer anwalt avocat avvocato abogado court gericht tribunal criminal convict verurteil prison gefangnis arrest police polizei probation bewahrung asylum asyl refugee fluchtling undocumented visa deport restraining harass belastig
socialist sozialist communist kommunist conservative republican democrat liberal labour party partei gewerkschaft union syndicat vote voting wahl
`.split(/\s+/).filter(Boolean);
/** How illnesses and medicines end: "arthritis", "thrombosis", "anaemia", "penicillin", "sertraline", "omeprazole". */
const ENDS = /(?:itis|osis|ose|emia|amie|emie|pathy|pathie|ectomy|plegia|phobia|phobie|cillin|zepam|zolam|prazole?|statine?|oxetine?|traline?|olol|sartan|mycine?|tidine?|thyroxine?)$/;

export const isSensitiveWord = (word: string): boolean => STARTS.some((start) => word.startsWith(start)) || (word.length >= 7 && ENDS.test(word));
