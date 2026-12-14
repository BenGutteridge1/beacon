/**
 * Turns Markdown source into the text a reader sees, keeping a map from every
 * visible character back to its offset in the source and a set of style flags
 * per character. Search runs on the visible text, so `**what-ness**`,
 * `[what-ness](url)` and `what-ness` are the same words; the map lets a result
 * select the exact source range, and the flags let a snippet render inline
 * formatting without Obsidian's full Markdown renderer.
 */

export const F_BOLD = 1;
export const F_ITALIC = 2;
export const F_STRIKE = 4;
export const F_HIGHLIGHT = 8;
export const F_CODE = 16;
export const F_LINK = 32;
export const F_TAG = 64;
export const F_COMMENT = 128;
export const F_MATH = 256;

export interface Projection {
	plain: string;
	/** Source offset of each character of `plain`. */
	map: Int32Array;
	/** Style flags of each character of `plain`. */
	flags: Uint16Array;
}

class Emitter {
	chars: string[] = [];
	map: number[] = [];
	flags: number[] = [];
	emit(ch: string, at: number, flags: number): void {
		if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
			const n = this.chars.length;
			if (n === 0 || this.chars[n - 1] === " ") return;
			this.chars.push(" ");
			this.map.push(at);
			this.flags.push(flags & ~(F_TAG));
			return;
		}
		this.chars.push(ch);
		this.map.push(at);
		this.flags.push(flags);
	}
	finish(): Projection {
		while (this.chars.length > 0 && this.chars[this.chars.length - 1] === " ") {
			this.chars.pop();
			this.map.pop();
			this.flags.pop();
		}
		return { plain: this.chars.join(""), map: Int32Array.from(this.map), flags: Uint16Array.from(this.flags) };
	}
}

const ESCAPABLE = new Set("\\`*_{}[]()#+-.!|~=<>$%^\"'");
const HTML_TAG = /^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>\n]*)?\/?>/;
const AUTOLINK = /^<((?:https?|mailto|obsidian):[^<>\s]+)>/;
const BLOCK_ID = /^\^[A-Za-z0-9-]+[ \t]*(?:\n|$)/;
const TAG_CHAR = /[\p{L}\p{N}_/-]/u;

function isSpace(ch: string | undefined): boolean {
	return ch === undefined || ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isAlnum(ch: string | undefined): boolean {
	return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

class Scanner {
	constructor(private src: string, private vmap: number[], private out: Emitter) {}

	private at(i: number): number {
		return this.vmap[i];
	}

	/** Index of the bracket that closes the one at `open`, or -1. */
	private matchBracket(open: number, to: number, openCh: string, closeCh: string): number {
		let depth = 0;
		for (let i = open; i < to; i++) {
			const c = this.src[i];
			if (c === "\\") { i++; continue; }
			if (c === "`") {
				const close = this.findCodeClose(i, to);
				if (close.end > 0) { i = close.end - 1; continue; }
			}
			if (c === openCh) depth++;
			else if (c === closeCh) {
				depth--;
				if (depth === 0) return i;
			}
			if (c === "\n" && this.src[i + 1] === "\n") return -1;
		}
		return -1;
	}

	private findCodeClose(i: number, to: number): { n: number; contentEnd: number; end: number } {
		let n = 0;
		while (this.src[i + n] === "`") n++;
		let j = i + n;
		while (j < to) {
			if (this.src[j] === "`") {
				let m = 0;
				while (this.src[j + m] === "`") m++;
				if (m === n) return { n, contentEnd: j, end: j + m };
				j += m;
			} else j++;
		}
		return { n, contentEnd: -1, end: -1 };
	}

	/** Position of the closing emphasis delimiter for the opener at `i`, or -1. */
	private findEmphasisClose(i: number, to: number, d: string): number {
		const len = d.length;
		for (let j = i + len + 1; j <= to - len; j++) {
			const c = this.src[j];
			if (c === "\\") { j++; continue; }
			if (c === "`") {
				const close = this.findCodeClose(j, to);
				if (close.end > 0) { j = close.end - 1; continue; }
			}
			if (c === "\n" && this.src[j + 1] === "\n") return -1;
			if (this.src.startsWith(d, j)) {
				if (isSpace(this.src[j - 1])) continue;
				if (len === 1 && (this.src[j + 1] === d || this.src[j - 1] === d)) continue;
				if (d === "_" && isAlnum(this.src[j + 1])) continue;
				return j;
			}
		}
		return -1;
	}

	scan(from: number, to: number, flags: number): void {
		const s = this.src;
		const out = this.out;
		let i = from;
		while (i < to) {
			const c = s[i];

			if (c === "\\" && i + 1 < to && ESCAPABLE.has(s[i + 1])) {
				out.emit(s[i + 1], this.at(i + 1), flags);
				i += 2;
				continue;
			}

			if (c === "`") {
				const close = this.findCodeClose(i, to);
				if (close.end > 0) {
					let a = i + close.n;
					let b = close.contentEnd;
					if (b - a >= 2 && s[a] === " " && s[b - 1] === " ") { a++; b--; }
					for (let k = a; k < b; k++) out.emit(s[k], this.at(k), flags | F_CODE);
					i = close.end;
					continue;
				}
				let n = 0;
				while (s[i + n] === "`") n++;
				for (let k = 0; k < n; k++) out.emit("`", this.at(i + k), flags);
				i += n;
				continue;
			}

			if (c === "%" && s[i + 1] === "%") {
				const close = s.indexOf("%%", i + 2);
				if (close >= 0 && close + 2 <= to) {
					this.scan(i + 2, close, flags | F_COMMENT);
					i = close + 2;
					continue;
				}
			}

			if ((c === "!" && s[i + 1] === "[" && s[i + 2] === "[") || (c === "[" && s[i + 1] === "[")) {
				const open = c === "!" ? i + 1 : i;
				const close = s.indexOf("]]", open + 2);
				const newline = s.indexOf("\n", open);
				if (close >= 0 && close < to && (newline < 0 || newline > close)) {
					const inner = open + 2;
					const pipe = s.indexOf("|", inner);
					let a = inner;
					let b = close;
					if (pipe >= 0 && pipe < close) a = pipe + 1;
					else {
						const hash = s.indexOf("#", inner);
						if (hash === inner) a = inner + 1;
					}
					for (let k = a; k < b; k++) {
						const ch = s[k];
						out.emit(ch === "#" || ch === "^" ? " " : ch, this.at(k), flags | F_LINK);
					}
					i = close + 2;
					continue;
				}
			}

			if (c === "[" && s[i + 1] === "^") {
				const close = s.indexOf("]", i + 2);
				if (close > i + 2 && close < to && !/\s/.test(s.slice(i + 2, close))) {
					i = close + 1;
					continue;
				}
			}

			if (c === "[" || (c === "!" && s[i + 1] === "[")) {
				const open = c === "!" ? i + 1 : i;
				const close = this.matchBracket(open, to, "[", "]");
				if (close > 0 && s[close + 1] === "(") {
					const paren = this.matchBracket(close + 1, to, "(", ")");
					if (paren > 0) {
						this.scan(open + 1, close, flags | F_LINK);
						i = paren + 1;
						continue;
					}
				}
			}

			if (c === "<") {
				const rest = s.slice(i, Math.min(to, i + 300));
				const auto = AUTOLINK.exec(rest);
				if (auto) {
					for (let k = 0; k < auto[1].length; k++) out.emit(auto[1][k], this.at(i + 1 + k), flags | F_LINK);
					i += auto[0].length;
					continue;
				}
				const tag = HTML_TAG.exec(rest);
				if (tag) {
					out.emit(" ", this.at(i), flags);
					i += tag[0].length;
					continue;
				}
			}

			if (c === "*" || c === "_" || c === "~" || c === "=") {
				let d = c;
				if (s[i + 1] === c) d = c + c;
				const single = d.length === 1;
				const usable = !((c === "~" || c === "=") && single);
				const next = s[i + d.length];
				const leftFlanking = next !== undefined && !isSpace(next) && !(single && next === c);
				const intraword = c === "_" && isAlnum(s[i - 1]);
				if (usable && leftFlanking && !intraword) {
					const close = this.findEmphasisClose(i, to, d);
					if (close > 0) {
						const flag = d === "**" || d === "__" ? F_BOLD
							: d === "~~" ? F_STRIKE
							: d === "==" ? F_HIGHLIGHT
							: F_ITALIC;
						this.scan(i + d.length, close, flags | flag);
						i = close + d.length;
						continue;
					}
				}
				for (let k = 0; k < d.length; k++) out.emit(s[i + k], this.at(i + k), flags);
				i += d.length;
				continue;
			}

			if (c === "#" && (i === 0 || isSpace(s[i - 1]) || s[i - 1] === "(") && s[i + 1] !== undefined && TAG_CHAR.test(s[i + 1]) && !/^#\d+\b(?![\p{L}_/-])/u.test(s.slice(i, i + 12))) {
				let j = i + 1;
				while (j < to && TAG_CHAR.test(s[j])) j++;
				for (let k = i; k < j; k++) out.emit(s[k], this.at(k), flags | F_TAG);
				i = j;
				continue;
			}

			if (c === "^" && isSpace(s[i - 1])) {
				const id = BLOCK_ID.exec(s.slice(i, Math.min(to, i + 80)));
				if (id) {
					i += id[0].length;
					continue;
				}
			}

			if (c === "$" && s[i + 1] !== "$" && s[i + 1] !== undefined && !isSpace(s[i + 1])) {
				let j = i + 1;
				while (j < to && s[j] !== "$" && s[j] !== "\n") j++;
				if (j < to && s[j] === "$" && !isSpace(s[j - 1]) && !/\d/.test(s[j + 1] ?? "")) {
					for (let k = i + 1; k < j; k++) out.emit(s[k], this.at(k), flags | F_MATH);
					i = j + 1;
					continue;
				}
			}

			out.emit(c, this.at(i), flags);
			i++;
		}
	}
}

/**
 * Project the source ranges `segs` (flat [start, end, start, end, ...]) of `source`
 * as one run of text, joining the ranges with a space.
 */
export function project(source: string, segs: ArrayLike<number>, literal = false): Projection {
	const parts: string[] = [];
	const vmap: number[] = [];
	for (let k = 0; k < segs.length; k += 2) {
		const a = segs[k];
		const b = segs[k + 1];
		if (k > 0) {
			parts.push("\n");
			vmap.push(Math.max(0, a - 1));
		}
		parts.push(source.slice(a, b));
		for (let p = a; p < b; p++) vmap.push(p);
	}
	const text = parts.join("");
	const out = new Emitter();
	if (literal) {
		for (let i = 0; i < text.length; i++) out.emit(text[i], vmap[i], F_CODE);
	} else {
		new Scanner(text, vmap, out).scan(0, text.length, 0);
	}
	return out.finish();
}
