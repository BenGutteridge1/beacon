import type { Block, FileData } from "../text/blocks";
import { isWordChar } from "../text/fold";
import { fuzzyCandidates } from "./fuzzy";
import { hasBlockClause, isFileKind, type Clause, type Query } from "./query";

export interface FileEntry {
	path: string;
	basename: string;
	folder: string;
	/** Folded basename and path. */
	titleFold: string;
	pathFold: string;
	mtime: number;
	/** Folded tags without "#". */
	tags: string[];
	/** Folded property key -> folded value text. */
	props: Map<string, string>;
	data: FileData;
}

export interface Range {
	s: number;
	e: number;
	fuzzy: boolean;
}

export interface Hit {
	entry: FileEntry;
	block: Block;
	score: number;
	/** Ranges in block.plain. */
	ranges: Range[];
	/** Heading index -> ranges in that heading's text, for terms found in the path. */
	crumbs: Map<number, Range[]>;
	fuzzy: boolean;
	/** True when only file-level filters matched and the block is just the note's opening. */
	fileOnly: boolean;
}

export interface EngineContext {
	fuzzy: boolean;
	/** Every folded word in the vault with the number of notes containing it. */
	vocabulary?: Map<string, number>;
	/** Number of notes the document frequencies are counted over. */
	totalFiles: number;
	/** Notes containing a folded term, for rarity weighting. */
	docFrequency?: (term: string) => number;
	/** Don't return headings themselves as hits; they still count as the path above a block. */
	skipHeadings?: boolean;
}

export const WORD_RE = /[\p{L}\p{N}_]+(?:['-][\p{L}\p{N}_]+)*/gu;

const W_WHOLE = 1;
const W_PREFIX = 0.85;
const W_SUFFIX = 0.6;
const W_INNER = 0.5;
const W_PHRASE = 1.25;
const W_CRUMB = 0.45;
const W_FUZZY = 0.38;

interface Prepared {
	clause: Clause;
	needle: string;
	fuzzy: Map<string, number> | null;
	idf: number;
}

interface Occurrence { s: number; e: number; q: number; fuzzy: boolean }

function quality(hay: string, s: number, e: number): number {
	const before = isWordChar(hay[s - 1]);
	const after = isWordChar(hay[e]);
	if (!before && !after) return W_WHOLE;
	if (!before) return W_PREFIX;
	if (!after) return W_SUFFIX;
	return W_INNER;
}

function boundedAt(hay: string, s: number, e: number, needle: string): boolean {
	const startsWord = isWordChar(needle[0]);
	const endsWord = isWordChar(needle[needle.length - 1]);
	if (startsWord && isWordChar(hay[s - 1])) return false;
	if (endsWord && isWordChar(hay[e])) return false;
	return true;
}

function findAll(hay: string, needle: string, whole: boolean, out: Occurrence[], base: number): void {
	if (needle.length === 0) return;
	let from = 0;
	for (;;) {
		const i = hay.indexOf(needle, from);
		if (i < 0) break;
		const e = i + needle.length;
		if (!whole || boundedAt(hay, i, e, needle)) {
			out.push({ s: i, e, q: whole ? base : quality(hay, i, e) * base, fuzzy: false });
		}
		from = i + 1;
		if (out.length > 64) break;
	}
}

function findRegex(hay: string, regex: RegExp, out: Occurrence[]): void {
	const global = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : regex.flags + "g");
	let m: RegExpExecArray | null;
	let guard = 0;
	while ((m = global.exec(hay)) !== null && guard++ < 64) {
		if (m[0].length === 0) { global.lastIndex++; continue; }
		out.push({ s: m.index, e: m.index + m[0].length, q: W_WHOLE, fuzzy: false });
	}
}

function findFuzzy(hay: string, words: Map<string, number>, termLength: number, out: Occurrence[]): void {
	WORD_RE.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = WORD_RE.exec(hay)) !== null) {
		const d = words.get(m[0]);
		if (d !== undefined) {
			out.push({ s: m.index, e: m.index + m[0].length, q: W_FUZZY * (1 - d / (termLength + 1)), fuzzy: true });
			if (out.length > 32) break;
		}
	}
}

function textOccurrences(p: Prepared, hay: string, foldHay: string, out: Occurrence[]): void {
	const c = p.clause;
	if (c.kind === "regex" && c.regex) { findRegex(hay, c.regex, out); return; }
	const target = c.caseSensitive ? hay : foldHay;
	if (c.kind === "phrase") findAll(target, p.needle, true, out, W_PHRASE);
	else findAll(target, p.needle, c.wholeWord, out, W_WHOLE);
}

function fileClauseMatches(c: Clause, entry: FileEntry): boolean {
	const test = (text: string): boolean => {
		if (c.regex) return c.regex.test(text);
		if (c.wholeWord) return text === c.fold;
		return text.includes(c.fold);
	};
	switch (c.kind) {
		case "file": return test(entry.titleFold);
		case "path": return test(entry.pathFold);
		case "tag": {
			const want = c.fold;
			if (c.regex) return entry.tags.some((t) => c.regex?.test(t));
			return entry.tags.some((t) => t === want || t.startsWith(want + "/"));
		}
		case "prop": {
			const key = c.propKey ?? "";
			if (!entry.props.has(key)) return false;
			if (c.fold === "") return true;
			return (entry.props.get(key) ?? "").includes(c.fold);
		}
		default: return true;
	}
}

interface BlockMatch {
	score: number;
	ranges: Range[];
	crumbs: Map<number, Range[]>;
	fuzzy: boolean;
}

function matchBlock(entry: FileEntry, block: Block, group: Prepared[]): BlockMatch | null {
	const ranges: Range[] = [];
	const crumbs = new Map<number, Range[]>();
	let score = 0;
	let fuzzy = false;
	const firstPositions: number[][] = [];
	const lengths: number[] = [];
	const path = entry.data.paths[block.path];

	for (const p of group) {
		const c = p.clause;
		if (isFileKind(c.kind)) continue;

		if (c.kind === "section") {
			let found = false;
			for (const h of path) {
				const heading = entry.data.headings[h];
				const occ: Occurrence[] = [];
				if (c.regex) findRegex(heading.plain, c.regex, occ);
				else findAll(heading.fold, p.needle, c.wholeWord, occ, W_WHOLE);
				if (occ.length > 0) {
					found = true;
					if (!c.negative) {
						const list = crumbs.get(h) ?? [];
						for (const o of occ) list.push({ s: o.s, e: o.e, fuzzy: false });
						crumbs.set(h, list);
					}
				}
			}
			if (found === c.negative) return null;
			if (!c.negative) score += 0.3;
			continue;
		}

		if (c.kind === "task" || c.kind === "task-todo" || c.kind === "task-done") {
			const isTask = block.kind === "task";
			const done = isTask && block.task !== " ";
			let ok = isTask && (c.kind === "task" || (c.kind === "task-todo" ? !done : done));
			if (ok && c.value !== "*") {
				const occ: Occurrence[] = [];
				textOccurrences(p, block.plain, block.fold, occ);
				ok = occ.length > 0;
				if (ok && !c.negative) for (const o of occ) ranges.push({ s: o.s, e: o.e, fuzzy: false });
			}
			if (ok === c.negative) return null;
			if (!c.negative) score += 0.5;
			continue;
		}

		const occ: Occurrence[] = [];
		textOccurrences(p, block.plain, block.fold, occ);
		if (c.negative) {
			if (occ.length > 0) return null;
			continue;
		}
		if (occ.length > 0) {
			let best = 0;
			for (const o of occ) {
				ranges.push({ s: o.s, e: o.e, fuzzy: false });
				if (o.q > best) best = o.q;
			}
			score += best * p.idf;
			firstPositions.push(occ.map((o) => o.s));
			lengths.push(p.needle.length);
			continue;
		}

		let inPath = false;
		if (c.kind !== "regex" && !c.caseSensitive) {
			for (const h of path) {
				const heading = entry.data.headings[h];
				const hOcc: Occurrence[] = [];
				findAll(heading.fold, p.needle, c.kind === "phrase" || c.wholeWord, hOcc, W_WHOLE);
				if (hOcc.length > 0) {
					inPath = true;
					const list = crumbs.get(h) ?? [];
					for (const o of hOcc) list.push({ s: o.s, e: o.e, fuzzy: false });
					crumbs.set(h, list);
				}
			}
		}
		if (inPath) {
			score += W_CRUMB * p.idf;
			continue;
		}

		if (p.fuzzy && p.fuzzy.size > 0) {
			findFuzzy(block.fold, p.fuzzy, p.needle.length, occ);
			if (occ.length > 0) {
				let best = 0;
				for (const o of occ) {
					ranges.push({ s: o.s, e: o.e, fuzzy: true });
					if (o.q > best) best = o.q;
				}
				fuzzy = true;
				score += best * p.idf;
				firstPositions.push(occ.map((o) => o.s));
				lengths.push(p.needle.length);
				continue;
			}
		}
		return null;
	}

	if (firstPositions.length >= 2) {
		// Smallest window that holds one occurrence of every term found in the text.
		const events: { pos: number; term: number }[] = [];
		firstPositions.forEach((list, term) => { for (const pos of list) events.push({ pos, term }); });
		events.sort((a, b) => a.pos - b.pos);
		const need = firstPositions.length;
		const counts = new Array<number>(need).fill(0);
		let have = 0;
		let left = 0;
		let bestSpan = Infinity;
		for (let right = 0; right < events.length; right++) {
			if (counts[events[right].term]++ === 0) have++;
			while (have === need) {
				const span = events[right].pos - events[left].pos;
				if (span < bestSpan) bestSpan = span;
				if (--counts[events[left].term] === 0) have--;
				left++;
			}
		}
		const total = lengths.reduce((a, b) => a + b, 0);
		const slack = Math.max(0, bestSpan - total);
		score += 0.8 / (1 + slack / 25);
	}

	if (block.kind === "h") score *= 1.25;
	score /= 1 + 0.12 * Math.log2(1 + block.plain.length / 160);
	ranges.sort((a, b) => a.s - b.s);
	return { score, ranges: mergeRanges(ranges), crumbs, fuzzy };
}

export function mergeRanges(ranges: Range[]): Range[] {
	const out: Range[] = [];
	for (const r of ranges) {
		const last = out[out.length - 1];
		if (last && r.s <= last.e) {
			if (r.e > last.e) last.e = r.e;
			last.fuzzy = last.fuzzy && r.fuzzy;
		} else out.push({ ...r });
	}
	return out;
}

export class PreparedQuery {
	readonly groups: Prepared[][];
	/** Folded terms a note must contain (per group) before its blocks are scanned. */
	private readonly required: { needle: string; fuzzy: Map<string, number> | null }[][];
	private readonly skipHeadings: boolean;

	constructor(readonly query: Query, ctx: EngineContext) {
		this.skipHeadings = ctx.skipHeadings === true;
		this.groups = query.groups.map((group) =>
			group.map((clause) => {
				const needle = clause.caseSensitive ? clause.value : clause.fold;
				let fuzzy: Map<string, number> | null = null;
				if (ctx.fuzzy && ctx.vocabulary && clause.kind === "text" && !clause.wholeWord && !clause.caseSensitive && !clause.negative) {
					fuzzy = fuzzyCandidates(clause.fold, ctx.vocabulary.keys());
				}
				let idf = 1;
				if ((clause.kind === "text" || clause.kind === "phrase") && ctx.docFrequency && ctx.totalFiles > 0) {
					const df = ctx.docFrequency(clause.fold);
					idf = Math.log(1 + ctx.totalFiles / (1 + df)) / Math.log(1 + ctx.totalFiles);
					idf = 0.5 + idf;
				}
				return { clause, needle, fuzzy, idf };
			}),
		);
		this.required = this.groups.map((group) =>
			group
				.filter((p) => !p.clause.negative && (p.clause.kind === "text" || p.clause.kind === "phrase") && !p.clause.caseSensitive)
				.map((p) => ({ needle: p.needle, fuzzy: p.fuzzy })),
		);
	}

	get empty(): boolean {
		return this.groups.length === 0;
	}

	/** Search one note. Hits come back in note order. */
	searchFile(entry: FileEntry, limit = 400): Hit[] {
		const hits: Hit[] = [];
		const fileFold = entry.data.fold;
		const best = new Map<Block, Hit>();
		this.groups.forEach((group, gi) => {
			const fileOk = group.every((p) => !isFileKind(p.clause.kind) || fileClauseMatches(p.clause, entry) !== p.clause.negative);
			if (!fileOk) return;
			for (const req of this.required[gi]) {
				if (fileFold.includes(req.needle)) continue;
				if (req.fuzzy && [...req.fuzzy.keys()].some((w) => fileFold.includes(w))) continue;
				return;
			}
			if (!hasBlockClause(group.map((p) => p.clause))) {
				const negatives = group.filter((p) => p.clause.negative && !isFileKind(p.clause.kind));
				const first = entry.data.blocks.find((b) => !(this.skipHeadings && b.kind === "h")
					&& negatives.every((p) => matchBlock(entry, b, [p]) !== null));
				if (first && !best.has(first)) {
					best.set(first, { entry, block: first, score: 0.5, ranges: [], crumbs: new Map(), fuzzy: false, fileOnly: true });
				}
				return;
			}
			for (const block of entry.data.blocks) {
				if (this.skipHeadings && block.kind === "h") continue;
				const m = matchBlock(entry, block, group);
				if (!m) continue;
				const prev = best.get(block);
				if (!prev || m.score > prev.score) {
					best.set(block, { entry, block, score: m.score, ranges: m.ranges, crumbs: m.crumbs, fuzzy: m.fuzzy, fileOnly: false });
				}
				if (best.size >= limit) break;
			}
		});
		for (const block of entry.data.blocks) {
			const hit = best.get(block);
			if (hit) hits.push(hit);
		}
		return hits;
	}

	/** True when the note's title holds every positive term, a strong signal in vault search. */
	titleBonus(entry: FileEntry): number {
		const title = entry.titleFold;
		for (const group of this.groups) {
			const terms = group.filter((p) => !p.clause.negative && (p.clause.kind === "text" || p.clause.kind === "phrase"));
			if (terms.length > 0 && terms.every((p) => title.includes(p.clause.fold))) return 0.6;
		}
		return 0;
	}

	/** Folded positive terms, for counting how many notes contain each. */
	terms(): string[] {
		const out = new Set<string>();
		for (const group of this.groups) {
			for (const p of group) {
				if (!p.clause.negative && (p.clause.kind === "text" || p.clause.kind === "phrase")) out.add(p.clause.fold);
			}
		}
		return [...out];
	}
}
