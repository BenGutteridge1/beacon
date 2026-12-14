import type { Range } from "./engine";

export const MARK_NONE = 0;
export const MARK_EXACT = 1;
export const MARK_FUZZY = 2;

export interface Piece {
	text: string;
	flags: number;
	mark: number;
}

export interface Snippet {
	pieces: Piece[];
	leading: boolean;
	trailing: boolean;
}

/**
 * Pick the part of a block to show: the first match sits near the start of the
 * window so a two-line clamp can never hide it, however long the paragraph is.
 */
export function snippetWindow(text: string, ranges: Range[], size = 150, lead = 36): [number, number] {
	const length = text.length;
	if (length <= size) return [0, length];
	const first = ranges.length > 0 ? ranges[0].s : 0;
	let start = Math.max(0, first - lead);
	if (start > 0) {
		const space = text.lastIndexOf(" ", start);
		if (space > 0 && start - space < 16) start = space + 1;
		else {
			const after = text.indexOf(" ", start);
			if (after > 0 && after < first && after - start < 12) start = after + 1;
		}
	}
	let end = Math.min(length, start + size);
	if (end < length) {
		const space = text.lastIndexOf(" ", end);
		if (space > start + size * 0.7) end = space;
	}
	return [start, end];
}

/** Split [from, to) of a projected text into styled pieces with match marks. */
export function pieces(text: string, flags: ArrayLike<number>, ranges: Range[], from: number, to: number): Piece[] {
	const out: Piece[] = [];
	let ri = 0;
	let i = from;
	while (i < to) {
		while (ri < ranges.length && ranges[ri].e <= i) ri++;
		const r = ranges[ri];
		const inMark = r !== undefined && r.s <= i && i < r.e;
		const mark = inMark ? (r.fuzzy ? MARK_FUZZY : MARK_EXACT) : MARK_NONE;
		const f = flags[i] ?? 0;
		let j = i + 1;
		const stop = inMark ? Math.min(to, r.e) : Math.min(to, r !== undefined ? r.s : to);
		while (j < stop && (flags[j] ?? 0) === f) j++;
		out.push({ text: text.slice(i, j), flags: f, mark });
		i = j;
	}
	return out;
}

export function buildSnippet(text: string, flags: ArrayLike<number>, ranges: Range[], size?: number, lead?: number): Snippet {
	const [from, to] = snippetWindow(text, ranges, size, lead);
	return { pieces: pieces(text, flags, ranges, from, to), leading: from > 0, trailing: to < text.length };
}
