/**
 * Typo tolerance at the word level: a query word matches a word in a note when
 * it is within a small edit distance (insert, delete, substitute or swap two
 * neighbouring letters). Short words allow one edit, long words two. Letters
 * merely appearing in order somewhere in a line never count as a match.
 */

export function maxEdits(term: string): number {
	if (term.length < 4) return 0;
	if (term.length < 8) return 1;
	return 2;
}

/** Optimal-string-alignment distance, or `limit + 1` once it is certain to exceed `limit`. */
export function editDistance(a: string, b: string, limit: number): number {
	const la = a.length;
	const lb = b.length;
	if (Math.abs(la - lb) > limit) return limit + 1;
	if (la === 0) return lb;
	if (lb === 0) return la;
	let prev2 = new Array<number>(lb + 1).fill(0);
	let prev = new Array<number>(lb + 1);
	let cur = new Array<number>(lb + 1);
	for (let j = 0; j <= lb; j++) prev[j] = j;
	for (let i = 1; i <= la; i++) {
		cur[0] = i;
		let rowMin = cur[0];
		const ca = a.charCodeAt(i - 1);
		for (let j = 1; j <= lb; j++) {
			const cb = b.charCodeAt(j - 1);
			const cost = ca === cb ? 0 : 1;
			let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
			if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
				v = Math.min(v, prev2[j - 2] + 1);
			}
			cur[j] = v;
			if (v < rowMin) rowMin = v;
		}
		if (rowMin > limit) return limit + 1;
		const t = prev2;
		prev2 = prev;
		prev = cur;
		cur = t;
	}
	return prev[lb];
}

/**
 * The vocabulary words a term could be a typo of, with their distance.
 * Words that already contain the term are left out: they match exactly.
 */
export function fuzzyCandidates(term: string, vocabulary: Iterable<string>): Map<string, number> {
	const limit = maxEdits(term);
	const out = new Map<string, number>();
	if (limit === 0 || !/^[\p{L}\p{N}_'-]+$/u.test(term)) return out;
	const first = term[0];
	for (const word of vocabulary) {
		if (Math.abs(word.length - term.length) > limit) continue;
		if (word.includes(term)) continue;
		// A typo in the first letter is rare and letting it through floods results.
		if (word[0] !== first && word[1] !== first) continue;
		const d = editDistance(term, word, limit);
		if (d <= limit) out.set(word, d);
	}
	return out;
}
