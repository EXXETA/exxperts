// What a room offers about one of its tasks, as the server says it and the page draws it. Nothing in it changes the task:
// that takes the person's press.

export interface OfferedTiming { type: "interval" | "cron"; schedule: string; timeZone?: string }
export interface ReportOffer {
	roomId: string;
	/** The room's name. */
	room: string;
	jobId: string;
	name: string;
	/** `over`: every day the task names has passed. `unread`: its last reports were never opened. */
	why: "over" | "unread";
	/** For `over`: the last of its days, YYYY-MM-DD. */
	day?: string;
	/** For `unread`: how many. */
	count?: number;
	/** Its slower time, where there is one to offer. */
	less?: OfferedTiming;
	/** The task as it was read: an answer to one that changed since does nothing. */
	updatedAt: string;
}
export type ReportOfferAnswer = "less" | "stop" | "keep";
export interface ReportOffersView { offers: ReportOffer[]; /** The zone of times without their own. */ timeZone: string }
