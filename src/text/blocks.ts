import { fold } from "./fold";
import { project, type Projection } from "./project";

export type BlockKind = "p" | "h" | "li" | "task" | "quote" | "code" | "table" | "fn";

export interface Block {
	kind: BlockKind;
	/** 0-based source line the block starts on. */
	line: number;
	/** Source ranges that make up the block's text, flat [start, end, ...]. */
	segs: number[];
	/** Index into FileData.paths: the headings above this block. */
	path: number;
	/** Heading level for "h" blocks. */
	level: number;
	/** Task state character for "task" blocks (" " or "x" ...). */
	task: string;
	literal: boolean;
	plain: string;
	fold: string;
}

export interface Heading {
	level: number;
	line: number;
	block: number;
	plain: string;
	fold: string;
}

export interface FileData {
	source: string;
	blocks: Block[];
	headings: Heading[];
	/** Each path is a list of heading indexes, outermost first. */
	paths: number[][];
	/** Folded text of the whole file, for a cheap "can this file match at all" check. */
	fold: string;
	lineStarts: Int32Array;
}

const FENCE = /^(\s*)(`{3,}|~{3,})/;
const ATX = /^(#{1,6})(?:[ \t]+|$)/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const CALLOUT = /^\[!([^\]]+)\][+-]?[ \t]*/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+|$)(\[(.)\][ \t]+)?/;
const FOOTNOTE = /^\[\^[^\]]+\]:[ \t]*/;
const BLOCK_ID_LINE = /^\s*\^[A-Za-z0-9-]+\s*$/;
const QUOTE = /^(?:[ \t]{0,3}>[ \t]?)+/;

/** Section headings of an Excalidraw drawing's data, in older drawings that have no "Excalidraw Data" heading. */
const DRAWING_SECTIONS = new Set(["text elements", "element links", "embedded files", "drawing"]);

export interface BuildOptions {
	/** The note is an Excalidraw drawing, so older top-level data sections are recognised too. */
	excalidraw?: boolean;
	/** Index the words on a drawing's canvas, from the "Text Elements" part of its Excalidraw data. */
	canvasText?: boolean;
	/** List the Excalidraw data heading and the headings under it (for the heading navigator). */
	dataHeadings?: boolean;
}

export function lineStartsOf(source: string): Int32Array {
	const starts = [0];
	for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) starts.push(i + 1);
	return Int32Array.from(starts);
}

export function lineOf(starts: Int32Array, offset: number): number {
	let lo = 0;
	let hi = starts.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (starts[mid] <= offset) lo = mid;
		else hi = mid - 1;
	}
	return lo;
}

export function buildFile(source: string, options: BuildOptions = {}): FileData {
	const lineStarts = lineStartsOf(source);
	const blocks: Block[] = [];
	const headings: Heading[] = [];
	const paths: number[][] = [[]];
	const pathKeys = new Map<string, number>([["", 0]]);
	const stack: number[] = [];
	let currentPath = 0;

	let open: Block | null = null;
	let fence: { ch: string; len: number } | null = null;
	let mathFence = false;
	let skipLevel = 0;
	/** Inside a drawing's "Text Elements" section, which is indexed although its parent data section is not. */
	let excalidrawText = false;

	const internPath = (): number => {
		const key = stack.join(",");
		let id = pathKeys.get(key);
		if (id === undefined) {
			id = paths.length;
			paths.push(stack.slice());
			pathKeys.set(key, id);
		}
		return id;
	};

	const flush = (): void => {
		if (!open) return;
		const p = project(source, open.segs, open.literal);
		if (p.plain.length > 0) {
			open.plain = p.plain;
			open.fold = fold(p.plain);
			blocks.push(open);
		}
		open = null;
	};

	const start = (kind: BlockKind, line: number, a: number, b: number, literal = false): Block => {
		flush();
		open = { kind, line, segs: [a, b], path: currentPath, level: 0, task: "", literal, plain: "", fold: "" };
		return open;
	};

	let firstLine = 0;
	if (/^---[ \t]*$/.test(source.slice(0, lineStarts.length > 1 ? lineStarts[1] - 1 : source.length))) {
		for (let l = 1; l < lineStarts.length; l++) {
			const a = lineStarts[l];
			const b = l + 1 < lineStarts.length ? lineStarts[l + 1] - 1 : source.length;
			if (/^(---|\.\.\.)[ \t]*$/.test(source.slice(a, b))) {
				firstLine = l + 1;
				break;
			}
		}
	}

	for (let l = firstLine; l < lineStarts.length; l++) {
		const lineStart = lineStarts[l];
		let lineEnd = l + 1 < lineStarts.length ? lineStarts[l + 1] - 1 : source.length;
		if (source.charCodeAt(lineEnd - 1) === 13) lineEnd--;
		const text = source.slice(lineStart, lineEnd);

		if (fence) {
			const close = FENCE.exec(text);
			if (close && close[2][0] === fence.ch && close[2].length >= fence.len && /^\s*[`~]+\s*$/.test(text)) {
				fence = null;
				continue;
			}
			if ((skipLevel === 0 || excalidrawText) && text.trim().length > 0) {
				start("code", l, lineStart, lineEnd, true);
				flush();
			}
			continue;
		}
		if (mathFence) {
			if (/^\s*\$\$\s*$/.test(text)) { mathFence = false; continue; }
			if (skipLevel === 0 && text.trim().length > 0) { start("code", l, lineStart, lineEnd, true); flush(); }
			continue;
		}

		const quote = QUOTE.exec(text);
		const q = quote ? quote[0].length : 0;
		const rest = text.slice(q);
		const restStart = lineStart + q;

		if (rest.trim().length === 0) { flush(); continue; }

		const heading = q === 0 ? ATX.exec(rest) : null;
		if (heading) {
			flush();
			const level = heading[1].length;
			let a = restStart + heading[0].length;
			let b = lineEnd;
			const trailing = /[ \t]+#+[ \t]*$/.exec(source.slice(a, b));
			if (trailing) b -= trailing[0].length;
			while (b > a && /\s/.test(source[b - 1])) b--;
			const proj = project(source, [a, b]);
			const plainLower = proj.plain.toLowerCase();

			let inData = false;
			if (skipLevel > 0) {
				if (level > skipLevel) inData = true;
				else skipLevel = 0;
			}
			// A drawing's data: "# Excalidraw Data" today, or top-level sections in older drawings.
			if (!inData && (plainLower === "excalidraw data" || (options.excalidraw && DRAWING_SECTIONS.has(plainLower)))) {
				inData = true;
				skipLevel = level;
				// The data sits outside the note's own headings.
				stack.length = 0;
			}
			if (inData) {
				excalidrawText = options.canvasText === true && plainLower === "text elements";
				if (!options.dataHeadings) {
					currentPath = internPath();
					continue;
				}
			} else {
				excalidrawText = false;
			}

			while (stack.length > 0 && headings[stack[stack.length - 1]].level >= level) stack.pop();
			currentPath = internPath();
			const hIndex = headings.length;
			const block: Block = { kind: "h", line: l, segs: [a, b], path: currentPath, level, task: "", literal: false, plain: proj.plain, fold: fold(proj.plain) };
			headings.push({ level, line: l, block: blocks.length, plain: proj.plain, fold: block.fold });
			if (proj.plain.length > 0) blocks.push(block);
			else headings[hIndex].block = -1;
			stack.push(hIndex);
			currentPath = internPath();
			continue;
		}

		if (skipLevel > 0 && !excalidrawText) continue;

		const fenceOpen = FENCE.exec(rest);
		if (fenceOpen) {
			flush();
			fence = { ch: fenceOpen[2][0], len: fenceOpen[2].length };
			continue;
		}
		if (/^\s*\$\$\s*$/.test(rest)) { flush(); mathFence = true; continue; }
		if (HR.test(rest)) { flush(); continue; }
		if (BLOCK_ID_LINE.test(rest)) { flush(); continue; }

		if (q > 0) {
			const callout = CALLOUT.exec(rest);
			if (callout) {
				flush();
				const a = restStart + callout[0].length;
				if (a < lineEnd) { start("quote", l, a, lineEnd); flush(); }
				continue;
			}
		}

		if (TABLE_SEP.test(rest) && rest.includes("-")) { flush(); continue; }
		if (rest.trimStart().startsWith("|")) {
			flush();
			const segs: number[] = [];
			let cellStart = restStart;
			for (let k = restStart; k <= lineEnd; k++) {
				const ch = k < lineEnd ? source[k] : "|";
				if (ch === "\\") { k++; continue; }
				if (ch === "|") {
					let a = cellStart;
					let b = k;
					while (a < b && /\s/.test(source[a])) a++;
					while (b > a && /\s/.test(source[b - 1])) b--;
					if (b > a) segs.push(a, b);
					cellStart = k + 1;
				}
			}
			if (segs.length > 0) {
				open = { kind: "table", line: l, segs, path: currentPath, level: 0, task: "", literal: false, plain: "", fold: "" };
				flush();
			}
			continue;
		}

		const list = LIST.exec(rest);
		if (list && (list[3].length > 0 || rest.length === list[0].length)) {
			const a = restStart + list[0].length;
			const block = start(list[4] ? "task" : "li", l, a, lineEnd);
			if (list[4]) block.task = list[5];
			continue;
		}

		const footnote = FOOTNOTE.exec(rest);
		if (footnote) {
			start("fn", l, restStart + footnote[0].length, lineEnd);
			continue;
		}

		const current: Block | null = open;
		if (current && !current.literal && current.kind !== "table") {
			let a = restStart;
			while (a < lineEnd && (source[a] === " " || source[a] === "\t")) a++;
			current.segs.push(a, lineEnd);
			continue;
		}
		let a = restStart;
		while (a < lineEnd && (source[a] === " " || source[a] === "\t")) a++;
		start(q > 0 ? "quote" : "p", l, a, lineEnd);
	}
	flush();

	const foldParts: string[] = [];
	for (const b of blocks) foldParts.push(b.fold);
	return { source, blocks, headings, paths, fold: foldParts.join("\n"), lineStarts };
}

/** Re-project a block with its source map and style flags, for display and selection. */
export function projectBlock(data: FileData, block: Block): Projection {
	return project(data.source, block.segs, block.literal);
}
