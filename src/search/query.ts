import { foldQuery } from "../text/fold";

export type ClauseKind =
	| "text" | "phrase" | "regex"
	| "file" | "path" | "tag" | "prop"
	| "section" | "task" | "task-todo" | "task-done";

export interface Clause {
	kind: ClauseKind;
	negative: boolean;
	/** The term as typed, whitespace collapsed. */
	value: string;
	/** The folded term (lower case, accents removed). */
	fold: string;
	regex?: RegExp;
	caseSensitive: boolean;
	/** A quoted single word: match whole words only. */
	wholeWord: boolean;
	propKey?: string;
}

export interface Query {
	groups: Clause[][];
	/** A short hint shown in place of the count when the query can't run yet. */
	error?: string;
}

const OPERATORS = new Set([
	"file", "path", "tag", "section", "task", "task-todo", "task-done",
	"match-case", "ignore-case", "content", "line",
]);

interface Token { text: string; quoted: boolean; negative: boolean; bracket: boolean }

function tokenize(input: string): { tokens: Token[]; error?: string } {
	const tokens: Token[] = [];
	let i = 0;
	const n = input.length;
	while (i < n) {
		while (i < n && /\s/.test(input[i])) i++;
		if (i >= n) break;
		let negative = false;
		if (input[i] === "-" && i + 1 < n && !/\s/.test(input[i + 1])) {
			negative = true;
			i++;
		}
		if (input[i] === "[") {
			const close = input.indexOf("]", i + 1);
			if (close > i + 1) {
				tokens.push({ text: input.slice(i + 1, close), quoted: false, negative, bracket: true });
				i = close + 1;
				continue;
			}
		}
		let text = "";
		let quoted = false;
		while (i < n && !/\s/.test(input[i])) {
			const c = input[i];
			if (c === '"') {
				const close = input.indexOf('"', i + 1);
				if (close < 0) return { tokens, error: "Close the quote" };
				text += input.slice(i + 1, close);
				quoted = true;
				i = close + 1;
				continue;
			}
			if (c === "/" && (text === "" || /^[\w-]+:$/.test(text))) {
				let j = i + 1;
				let escaped = false;
				while (j < n) {
					if (escaped) escaped = false;
					else if (input[j] === "\\") escaped = true;
					else if (input[j] === "/") break;
					j++;
				}
				if (j >= n) {
					if (text === "" && i + 1 < n) return { tokens, error: "Close the pattern" };
					text += c;
					i++;
					continue;
				}
				let k = j + 1;
				while (k < n && /[a-z]/.test(input[k])) k++;
				text += input.slice(i, k);
				i = k;
				continue;
			}
			text += c;
			i++;
		}
		if (text.length > 0 || quoted) tokens.push({ text, quoted, negative, bracket: false });
	}
	return { tokens };
}

function toRegex(text: string): RegExp | null | undefined {
	const m = /^\/(.+)\/([a-z]*)$/s.exec(text);
	if (!m) return undefined;
	try {
		const flags = m[2].replace(/[gy]/g, "");
		return new RegExp(m[1], flags.includes("i") ? flags : flags);
	} catch {
		return null;
	}
}

function clause(kind: ClauseKind, value: string, negative: boolean, extra: Partial<Clause> = {}): Clause {
	const collapsed = value.replace(/\s+/g, " ").trim();
	return { kind, negative, value: collapsed, fold: foldQuery(collapsed), caseSensitive: false, wholeWord: false, ...extra };
}

export function parseQuery(input: string): Query {
	const { tokens, error } = tokenize(input);
	if (error) return { groups: [], error };
	const groups: Clause[][] = [[]];
	for (const token of tokens) {
		if (!token.quoted && !token.negative && !token.bracket && token.text === "OR") {
			if (groups[groups.length - 1].length > 0) groups.push([]);
			continue;
		}
		const group = groups[groups.length - 1];
		if (token.bracket) {
			const colon = token.text.indexOf(":");
			const key = (colon >= 0 ? token.text.slice(0, colon) : token.text).trim();
			let value = colon >= 0 ? token.text.slice(colon + 1).trim() : "";
			if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1);
			if (key) group.push(clause("prop", value, token.negative, { propKey: foldQuery(key) }));
			continue;
		}
		if (!token.quoted) {
			const regex = toRegex(token.text);
			if (regex === null) return { groups: [], error: "Check the pattern" };
			if (regex) {
				group.push(clause("regex", token.text, token.negative, { regex }));
				continue;
			}
		}
		const colon = token.text.indexOf(":");
		if (colon > 0) {
			const op = token.text.slice(0, colon).toLowerCase();
			let operand = token.text.slice(colon + 1);
			if (OPERATORS.has(op) && (operand.length > 0 || op.startsWith("task"))) {
				const regex = toRegex(operand);
				if (regex === null) return { groups: [], error: "Check the pattern" };
				const quotedOperand = token.quoted;
				if (op === "match-case" || op === "ignore-case" || op === "content" || op === "line") {
					if (regex) { group.push(clause("regex", operand, token.negative, { regex })); continue; }
					const isPhrase = /\s/.test(operand.trim());
					group.push(clause(isPhrase ? "phrase" : "text", operand, token.negative, {
						caseSensitive: op === "match-case", wholeWord: quotedOperand && !isPhrase,
					}));
					continue;
				}
				if (op === "tag") operand = operand.replace(/^#/, "");
				if (op === "task" && operand === "") operand = "*";
				group.push(clause(op as ClauseKind, operand, token.negative, { regex: regex ?? undefined, wholeWord: quotedOperand }));
				continue;
			}
		}
		const text = token.text;
		if (text.trim().length === 0) continue;
		if (token.quoted) {
			const isPhrase = /\s/.test(text.trim());
			group.push(clause(isPhrase ? "phrase" : "text", text, token.negative, { wholeWord: !isPhrase }));
		} else {
			group.push(clause("text", text, token.negative));
		}
	}
	return { groups: groups.filter((g) => g.length > 0) };
}

/** True when a group has a clause that must be found inside a block. */
export function hasBlockClause(group: Clause[]): boolean {
	return group.some((c) => !c.negative && isBlockKind(c.kind));
}

export function isBlockKind(kind: ClauseKind): boolean {
	return kind === "text" || kind === "phrase" || kind === "regex" || kind === "section" || kind.startsWith("task");
}

export function isFileKind(kind: ClauseKind): boolean {
	return kind === "file" || kind === "path" || kind === "tag" || kind === "prop";
}
