/**
 * Folding for matching: lower case, accents removed, typographic quotes and
 * hyphens made plain. It never changes the length of a string, so an index in
 * the folded text is the same index in the original.
 */

const cache = new Map<number, string>();

const SPECIAL: Record<number, string> = {
	0x2018: "'", 0x2019: "'", 0x201a: "'", 0x201b: "'", 0x2032: "'",
	0x201c: '"', 0x201d: '"', 0x201e: '"', 0x201f: '"', 0x2033: '"',
	0x2010: "-", 0x2011: "-", 0x2012: "-", 0x2212: "-",
	0x00a0: " ", 0x2007: " ", 0x202f: " ", 0x2009: " ", 0x200a: " ",
	0x00ad: "-",
};

export function foldChar(code: number): string {
	if (code < 128) {
		return code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : String.fromCharCode(code);
	}
	let folded = cache.get(code);
	if (folded !== undefined) return folded;
	const special = SPECIAL[code];
	if (special !== undefined) folded = special;
	else if (code >= 0xd800 && code <= 0xdfff) folded = String.fromCharCode(code);
	else {
		const base = String.fromCharCode(code).normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
		folded = base.length >= 1 ? base[0] : String.fromCharCode(code).toLowerCase()[0] ?? String.fromCharCode(code);
	}
	cache.set(code, folded);
	return folded;
}

export function fold(text: string): string {
	let ascii = true;
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) >= 128) { ascii = false; break; }
	}
	if (ascii) return text.toLowerCase();
	let out = "";
	for (let i = 0; i < text.length; i++) out += foldChar(text.charCodeAt(i));
	return out;
}

/** Fold a query term and collapse its whitespace the way block text is collapsed. */
export function foldQuery(text: string): string {
	return fold(text.replace(/\s+/g, " ").trim());
}

const WORD = /[\p{L}\p{N}_]/u;
const wordCache = new Map<string, boolean>();

export function isWordChar(ch: string | undefined): boolean {
	if (ch === undefined || ch === "") return false;
	const c = ch.charCodeAt(0);
	if (c < 128) {
		return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
	}
	let known = wordCache.get(ch);
	if (known === undefined) {
		known = WORD.test(ch);
		wordCache.set(ch, known);
	}
	return known;
}
