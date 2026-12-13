/**
 * `work`'s outcome, or `late()`'s once `limitMs` pass first: `late` returns the
 * answer to give instead, or throws the failure. The limit's timer ends as soon
 * as either settles, so work that is done never holds the process open for the
 * rest of its limit. Work still running past the limit is not stopped here.
 */
export async function withinLimit<T>(work: Promise<T>, limitMs: number, late: () => T): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<T>((resolve, reject) => {
		timer = setTimeout(() => {
			try {
				resolve(late());
			} catch (error) {
				reject(error);
			}
		}, limitMs);
	});
	try {
		return await Promise.race([work, limit]);
	} finally {
		clearTimeout(timer);
	}
}
