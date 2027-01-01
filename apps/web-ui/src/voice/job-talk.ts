import type { SpokenLanguage } from "../../../web-server/src/voice-language";
import type { JobDo } from "../room-jobs";
import { answersByName, answersQuestion, mayAnswer, misheard, IS_THAT_FOR, IS_THAT_IT, NOT_PASSED_ON, OR_TAKE_BACK, takesBack } from "./job-answer";
import { asksAgain, asksHowFar, howFarAloud, jobAsksAloud, jobCalled, jobEndedAloud, jobMeant, NOT_TAKEN, optionOf, shortVersionAsked, STILL_WAITS, taken, type TalkJob, TWO_FIT, wantsScreen } from "./job-lines";
import { CHOOSE_ON_SCREEN, onlyChooses, onlyYes, plain, saysNo, saysYesAnd, TAKEN_AS_NO } from "./spoken-lines";

/**
 * A room's long jobs in its conversation. They run beside the chat, so nothing
 * of the conversation tells how they stand: a job that needs the person asks
 * aloud as soon as nobody speaks, one that ended says so, and what is said back
 * goes to the job. A yes to a permission stays on the screen like every other;
 * words from before a question was heard never answer it.
 */

/** What this needs of the conversation around it. */
export type JobTalkHost = {
	language(): SpokenLanguage;
	/** Nobody speaks, nothing is under way and nothing waits, for this long. */
	quietFor(): number;
	/** Whether the room itself said something since then: "no" then answers that. */
	answeredSince(at: number): boolean;
	/** The voice has just read an answer of the room's to its end. */
	answerJustEnded(): boolean;
	/** The room's own last sentence was a question: a bare "no" is for that. */
	roomAsked(): boolean;
	/** A line of the app's own; whoever listens may talk over it. */
	say(lines: string[], asks?: boolean): void;
	/** Goes to the room as a message of the person's. */
	send(text: string): void;
	yesLine(): string;
	act(job: TalkJob, what: JobDo): Promise<unknown>;
	/** Whether something waits for the person has changed. */
	changed(): void;
};

/** Nobody is cut short: this much silence comes before a job has the word, and more after the room's own answer, which may want one back. */
const QUIET_MS = 900;
const QUIET_AFTER_ANSWER_MS = 4000;
/** At the end of an answer that asks nothing back it comes at once: whoever talks on and on would hear of it only much later. */
const QUIET_BEHIND_ANSWER_MS = 250;
/** Into the question by this much, the listener knows what is asked: a word from before that is about something else. */
const HEARD_AFTER_MS = 1200;
/** An answer in own words comes soon after the question; later, the same words are for the room. */
const OWN_WORDS_MS = 20_000;
const OFFER_MS = 20_000;
/** An answer goes to the job after this much silence: until then it can be taken back. */
const BACK_WITHIN_MS = 3000;
/** Nothing said to "is that your answer?": then the words were for the room. */
const DOUBT_MS = 8000;
const LOOK_MS = 250;
/** A question that nobody heard to its middle is asked again this often. */
const TIMES_ASKED = 3;

/** A yes that says what it allows. */
const ALLOWS = /(?:^| )(?:open|allow\w*|approve\w*|offne\w*|erlaub\w*|ouvre\w*|autorise\w*|abre\w*|permit\w*)(?= |$)/;

type Asking = { job: TalkJob; key: string; line: string; saidAt: number; /** From when on words may answer it. */ heardAt: number; times: number; reminded: boolean };

/** For the question it was given to: the job may have moved on, and asked another, before it arrives. */
const answerTo = (job: TalkJob, words: string): JobDo => ({ do: "answer", words, askedAt: job.question?.askedAt, spoken: true });
const keyOf = (job: TalkJob): string => `${job.id} ${String(job.card?.id ?? job.question?.askedAt ?? "")}`;
const active = (job: TalkJob) => job.state === "waiting" || job.state === "working" || job.state === "needs_you";

export class JobTalk {
	private jobs: readonly TalkJob[] = [];
	private readonly told = new Set<string>();
	private asking: Asking | null = null;
	/** Ended and not told yet. */
	private ended: TalkJob[] = [];
	/** Words that may be an answer or not, and the line that asks. */
	private doubt: { asking: Asking; text: string; line: string; saidAt: number } | null = null;
	/** An answer that was said back, and goes to the job in a moment. */
	private holding: { asking: Asking; words: string } | null = null;
	private saidHowBack = false;
	private offered: { job: TalkJob; line: string; saidAt: number } | null = null;
	private timer = 0;
	private readonly began = Date.now();

	constructor(private readonly host: JobTalkHost) {}

	/** The room's jobs as they stand now. */
	stand(jobs: readonly TalkJob[]): void {
		const before = this.jobs;
		this.jobs = jobs.filter((job) => !job.scheduled);
		for (const job of this.jobs) {
			const key = `${job.id} ended ${job.endedAt}`;
			if ((job.state !== "done" && job.state !== "failed") || this.told.has(key)) continue;
			this.told.add(key);
			// Ended before the conversation began, or a step a scheduled task left, which the person answered themselves: no news.
			if ((job.endedAt ?? 0) >= this.began && !job.held) this.ended.push(job);
		}
		this.ended = this.ended.filter((job) => this.jobs.some((now) => now.id === job.id && now.state === job.state));
		// Answered on the screen meanwhile.
		if (this.holding && !this.jobs.some((job) => job.state === "needs_you" && keyOf(job) === this.holding!.asking.key)) this.holding = null;
		if (this.asking) {
			const now = this.jobs.find((job) => this.isAsked(job));
			if (now) this.asking.job = now;
			else {
				// The words that were asked about have no question any more.
				const words = this.doubt?.text;
				this.asking = this.doubt = null;
				if (words) this.host.send(words);
				this.host.changed();
			}
		}
		if (before !== this.jobs) this.look();
	}

	private isAsked(job: TalkJob): boolean {
		return job.state === "needs_you" && !!this.asking && keyOf(job) === this.asking.key;
	}

	/** A job works on: what it needs or brings will be said, so the conversation isn't left alone. */
	get working(): boolean {
		return this.jobs.some((job) => job.state === "working" || job.state === "waiting");
	}

	/** A job's permission stands on the screen, asked aloud already or not. */
	get mayRefuse(): boolean {
		return this.jobs.some((job) => job.state === "needs_you" && job.card);
	}

	/** What waits for the person now, for the panel. */
	get waits(): { caption: string; takesNo: boolean } | null {
		if (!this.asking || (this.asking.saidAt === Infinity && !this.doubt)) return null;
		return { caption: this.asking.job.card ? "" : this.doubt?.line ?? this.asking.line, takesNo: !!this.asking.job.card };
	}

	/** Those that go on after a goodbye. */
	goOn(): string[] {
		return this.jobs.filter(active).map((job) => this.called(job));
	}

	/** The voice begins a sentence, or falls silent (null), by itself or `cut` off. */
	says(text: string | null, cut = false): void {
		const now = performance.now();
		const { asking } = this;
		if (asking && text === asking.line) {
			asking.saidAt = now;
			asking.heardAt = now + HEARD_AFTER_MS;
			asking.times++;
			this.host.changed();
		} else if (asking && asking.saidAt !== Infinity) {
			if (!cut) asking.heardAt = Math.min(asking.heardAt, now);
			// Cut off before anyone could know what was asked: it is still to be asked.
			else if (now < asking.heardAt && asking.times < TIMES_ASKED) asking.saidAt = asking.heardAt = Infinity;
		}
		if (this.doubt && text === this.doubt.line) this.doubt.saidAt = now;
		if (text === null) { this.look(); return; }
		if (this.offered && text === this.offered.line) this.offered.saidAt = now;
	}

	/** "Stop" said to the question, or pressed: it is left on the screen. False when there was none to stop. */
	leave(): boolean {
		if (!this.asking || (this.asking.saidAt !== Infinity && this.host.answeredSince(this.asking.saidAt))) return false;
		this.told.add(this.asking!.key);
		this.asking = this.doubt = null;
		this.host.changed();
		return true;
	}

	/** The conversation is over. Returns words nobody has decided about yet. */
	stop(): string {
		window.clearTimeout(this.timer);
		const { doubt, holding } = this;
		this.doubt = this.holding = null;
		// It was said back, and nobody took it back.
		if (holding) void this.host.act(holding.asking.job, answerTo(holding.asking.job, holding.words)).catch(() => {});
		return doubt?.text ?? "";
	}

	/**
	 * A no to a job's permission, whatever the room says or does just now: the
	 * card is on the screen all the time, and nothing happens by a no.
	 */
	refuses(text: string): boolean {
		const card = this.asking?.job.card ? this.asking.job : this.jobs.find((job) => job.state === "needs_you" && job.card);
		if (!card?.card || this.doubt) return false;
		const sentences = text.trim().split(/(?<=[.!?])\s+/);
		let noes = 0;
		while (noes < sentences.length && saysNo(sentences[noes])?.more === false) noes++;
		if (noes === 0) return false;
		if (sentences.slice(0, noes).join(" ").split(/\s+/).length < 3 && this.host.roomAsked()) return false;
		this.told.add(keyOf(card));
		this.does(card, { do: "card", card: card.card.id, answer: { notNow: true } }, TAKEN_AS_NO[this.host.language()]);
		const rest = sentences.slice(noes).join(" ");
		if (rest) this.host.send(rest);
		return true;
	}

	/**
	 * Words that were said while nothing of the room's was under way; true when
	 * they were for a job or about one. `at`: when they began.
	 */
	takes(text: string, at: number): boolean {
		const offered = this.offered;
		if (this.doubt) { this.decides(text); return true; }
		if (this.holding && this.takesBack(text)) return true;
		if (offered && offered.saidAt !== Infinity) {
			this.offered = null;
			if (at >= offered.saidAt && at - offered.saidAt < OFFER_MS && !this.host.answeredSince(offered.saidAt)) {
				if (saysNo(text)?.more === false) { this.say(["Okay."]); return true; }
				if (onlyYes(text)) { this.host.send(shortVersionAsked(offered.job.name, this.host.language())); return true; }
				const yes = saysYesAnd(text);
				if (yes?.rest) { this.host.send(`${shortVersionAsked(offered.job.name, this.host.language())} ${yes.rest.charAt(0).toUpperCase()}${yes.rest.slice(1)}`); return true; }
			}
		}
		if (this.asking && this.asking.saidAt !== Infinity && at >= this.asking.heardAt && this.answers(this.asking, text, at)) return true;
		if (this.namesWhatWaits(text)) return true;
		return this.howFar(text);
	}

	/** Words that fit only what stands on the screen, though the voice hasn't asked it yet or has said something else since. */
	namesWhatWaits(text: string): boolean {
		if (this.doubt || this.holding) return false;
		const between = this.host.roomAsked();
		const waiting = this.jobs.filter((job) => job.state === "needs_you");
		// To the room's AI this would be a wish to open something itself.
		if (!between && onlyYes(text) && ALLOWS.test(plain(text)) && waiting.some((job) => job.card || (job.question && wantsScreen(job.question)))) { this.say([this.host.yesLine()]); return true; }
		const meant = waiting.filter((job) => job.question && !wantsScreen(job.question) && answersByName(text, job.question));
		if (meant.length === 0 && !between) {
			const open = waiting.filter((job) => job.question && !wantsScreen(job.question));
			if (waiting.length !== 1 || open.length !== 1 || !mayAnswer(text)) return false;
			this.asking = this.asking && this.isAsked(open[0]) ? this.asking : this.fresh(open[0]);
			this.asks(this.asking, text.trim(), IS_THAT_FOR[this.host.language()](this.called(open[0])));
			return true;
		}
		if (meant.length !== 1) return false;
		const [job] = meant;
		const fits = optionOf(text, job.question!.options ?? []);
		const asking = this.asking && this.isAsked(job) ? this.asking : this.fresh(job);
		const words = fits && fits !== "two" ? fits.option : text.trim();
		if (!between) { this.hold(asking, words); return true; }
		this.asking = asking;
		this.asks(asking, words, IS_THAT_FOR[this.host.language()](this.called(job)));
		return true;
	}

	private answers(asking: Asking, text: string, at: number): boolean {
		const { job } = asking;
		// The room has spoken since: a bare "no" or "the first one" is for what it said last.
		const later = this.host.answeredSince(asking.saidAt);
		if (asksAgain(text) || (asksHowFar(text) && this.meant(text, job))) { this.repeat(asking); return true; }
		if (job.card) {
			const no = saysNo(text);
			if (no && !(later && text.trim().split(/\s+/).length < 3)) {
				this.does(job, { do: "card", card: job.card.id, answer: { notNow: true } }, TAKEN_AS_NO[this.host.language()]);
				if (no.more) this.host.send(text.replace(/^\W*\p{L}+(?:'\p{L}+)?[\s,.;:!–-]+/u, ""));
				return true;
			}
			if (later) return false;
			if (onlyYes(text)) { this.say([this.host.yesLine()]); return true; }
			const yes = saysYesAnd(text);
			if (yes) { if (yes.rest) this.host.send(yes.rest); this.say([this.host.yesLine()]); return true; }
			if (onlyChooses(text)) { this.say([CHOOSE_ON_SCREEN[this.host.language()]]); return true; }
			return false;
		}
		const question = job.question!;
		const screen = wantsScreen(question);
		if (screen && !later && (onlyYes(text) || saysYesAnd(text))) { this.say([this.host.yesLine()]); return true; }
		const fits = optionOf(text, question.options ?? []);
		if (fits && fits !== "two" && !(later && !fits.plainly)) {
			// What it would set going for good can only be refused by voice.
			if (screen && !saysNo(text)) { this.say([CHOOSE_ON_SCREEN[this.host.language()]]); return true; }
			if (screen) this.does(job, answerTo(job, fits.option), taken(fits.option, this.host.language()));
			else this.hold(asking, fits.option);
			return true;
		}
		if (later || screen) return false;
		if (fits === "two") { this.say([TWO_FIT[this.host.language()]], true); return true; }
		if (at - asking.saidAt > OWN_WORDS_MS) return false;
		const fit = answersQuestion(text, question);
		if (fit === "no") return false;
		if (fit === "yes") { this.hold(asking, text.trim()); return true; }
		const line = IS_THAT_IT[this.host.language()](/[.?!]$/.test(question.text) ? question.text : `${question.text}?`);
		this.asks(asking, text.trim(), line);
		return true;
	}

	/** Whether these words were for the job. */
	private asks(asking: Asking, text: string, line: string): void {
		this.doubt = { asking, text, line, saidAt: Infinity };
		this.host.changed();
		this.say([line], true);
	}

	/** Said back first, and passed on when nobody objects. */
	private hold(asking: Asking, words: string): void {
		this.told.add(asking.key);
		this.asking = this.doubt = null;
		this.holding = { asking, words };
		this.host.changed();
		this.say([taken(words, this.host.language()), ...(this.saidHowBack ? [] : [OR_TAKE_BACK[this.host.language()]])]);
		this.saidHowBack = true;
		this.look();
	}

	private passOn(): void {
		const { holding } = this;
		if (!holding) return;
		this.holding = null;
		void this.host.act(holding.asking.job, answerTo(holding.asking.job, holding.words)).catch(() => this.say([NOT_TAKEN[this.host.language()]]));
	}

	/** Said to an answer that isn't passed on yet; true when it was about that. */
	private takesBack(text: string): boolean {
		const holding = this.holding!;
		const wrong = misheard(text);
		if (wrong?.instead) { this.holding = null; this.corrects(holding.asking, wrong.instead); return true; }
		const back = takesBack(text);
		if (!back) { this.passOn(); return false; }
		this.holding = null;
		if (back === "for the room") {
			// Still open: it is asked again when the room has answered.
			this.told.delete(holding.asking.key);
			this.host.send(holding.words);
			return true;
		}
		this.askAnew(holding.asking);
		return true;
	}

	/** The words were heard wrong: nobody gets them, and what was meant is asked for. */
	private askAnew(asking: Asking): void {
		const line = NOT_PASSED_ON[this.host.language()];
		this.asking = { ...asking, line, saidAt: Infinity, heardAt: Infinity, times: 0 };
		this.host.changed();
		this.say([line], true);
	}

	/** Heard wrong, and said again at once: the new words are the answer, said back like any other. */
	private corrects(asking: Asking, words: string): void {
		const question = asking.job.question!, fits = optionOf(words, question.options ?? []);
		if (fits && fits !== "two") { this.hold(asking, fits.option); return; }
		if (fits === "two") { this.askAnew(asking); return; }
		if (answersQuestion(words, question) !== "no") { this.hold(asking, words); return; }
		// Something for the room after all: the job's question is asked again when it has answered.
		this.told.delete(asking.key);
		asking.reminded = false;
		this.host.send(words);
	}

	/** Said to "is that your answer?". Whatever it is, the words before it get where they belong. */
	private decides(text: string): void {
		const doubt = this.doubt!;
		this.doubt = null;
		this.host.changed();
		if (onlyYes(text)) { this.hold(doubt.asking, doubt.text); return; }
		const wrong = misheard(text);
		if (wrong) { if (wrong.instead) this.corrects(doubt.asking, wrong.instead); else this.askAnew(doubt.asking); return; }
		// "Yes, lunch should be there": the answer itself, said once more.
		if (doubt.asking.job.question && answersByName(text, doubt.asking.job.question)) { this.hold(doubt.asking, text.trim()); return; }
		// Not asked again until the room has answered.
		doubt.asking.reminded = false;
		this.host.send(!text || takesBack(text) ? doubt.text : `${doubt.text} ${text}`);
	}

	/** Said to the job first: "okay" is true only once it was taken. */
	private does(job: TalkJob, what: JobDo, done: string): void {
		if (this.asking) this.told.add(this.asking.key);
		this.asking = null;
		this.host.changed();
		void this.host.act(job, what).then(() => this.say([done]), () => this.say([NOT_TAKEN[this.host.language()]]));
	}

	private repeat(asking: Asking): void {
		const who = STILL_WAITS[this.host.language()](this.called(asking.job));
		this.ask(asking, [who]);
	}

	private howFar(text: string): boolean {
		if (!asksHowFar(text)) return false;
		const running = this.jobs.filter(active);
		const job = jobMeant(text, running);
		if (job && job.state !== "needs_you") { this.say([howFarAloud(job, this.called(job), Date.now(), this.host.language())]); return true; }
		if (job) { this.repeat(this.asking && this.isAsked(job) ? this.asking : this.asking = this.fresh(job)); return true; }
		if (running.length !== 2 || jobMeant(text, this.jobs)) return false;
		// Two can still be told in one breath; more are for the room's AI to sum up.
		this.say(running.map((one) => (one.state === "needs_you" ? STILL_WAITS[this.host.language()](this.called(one)) : howFarAloud(one, this.called(one), Date.now(), this.host.language()))));
		return true;
	}

	private meant(text: string, job: TalkJob): boolean {
		const running = this.jobs.filter(active);
		const named = jobMeant(text, running);
		return named ? named.id === job.id : running.length < 2;
	}

	private called(job: TalkJob): string {
		return jobCalled(job, this.jobs, this.host.language());
	}

	private say(lines: string[], asks = false): void {
		this.host.say(lines, asks);
	}

	/** Has the word when there is something to say and nobody speaks. */
	private look(): void {
		window.clearTimeout(this.timer);
		const quiet = this.host.quietFor();
		const asks = this.asking ? undefined : this.jobs.filter((job) => job.state === "needs_you" && (job.card || job.question) && !this.told.has(keyOf(job))).sort((a, b) => askedAt(a) - askedAt(b))[0];
		const again = this.asking && this.asking.saidAt === Infinity ? this.asking : null;
		const remind = this.asking && this.asking.saidAt !== Infinity && !this.asking.reminded && this.host.answeredSince(this.asking.saidAt) ? this.asking : null;
		const ended = this.ended[0];
		if (this.doubt) {
			if (this.doubt.saidAt !== Infinity && quiet >= DOUBT_MS) { this.decides(""); return; }
		} else if (this.holding) {
			if (quiet >= BACK_WITHIN_MS) this.passOn();
		} else if (!asks && !again && !remind && !ended) return;
		else if (quiet >= (this.host.roomAsked() || (remind && !ended) ? QUIET_AFTER_ANSWER_MS : this.host.answerJustEnded() ? QUIET_BEHIND_ANSWER_MS : QUIET_MS)) {
			if (asks) { this.begin(asks); return; }
			if (again) { this.ask(again, []); return; }
			if (ended) { this.ended.shift(); this.tell(ended); return; }
			if (remind) { remind.reminded = true; this.ask(remind, [STILL_WAITS[this.host.language()](this.called(remind.job))]); return; }
		}
		this.timer = window.setTimeout(() => this.look(), LOOK_MS);
	}

	private fresh(job: TalkJob): Asking {
		return { job, key: keyOf(job), line: "", saidAt: Infinity, heardAt: Infinity, times: 0, reminded: false };
	}

	private begin(job: TalkJob): void {
		this.asking = this.fresh(job);
		this.ask(this.asking, []);
	}

	private ask(asking: Asking, before: string[]): void {
		const lines = jobAsksAloud(asking.job, this.called(asking.job), this.host.language());
		asking.line = lines[0];
		// Not heard yet as it is said now, but it still waits: the panel keeps saying so.
		this.say([...before, ...lines], true);
	}

	private tell(job: TalkJob): void {
		const lines = jobEndedAloud(job, this.called(job), this.host.language());
		this.offered = lines.length > 1 ? { job, line: lines[1], saidAt: Infinity } : null;
		this.say(lines);
	}
}

const askedAt = (job: TalkJob): number => Number(job.card?.askedAt ?? job.question?.askedAt ?? 0);
