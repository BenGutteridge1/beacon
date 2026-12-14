import type { FileEntry, Hit, PreparedQuery } from "./engine";

export type NoteSort = "relevance" | "position";
export type VaultSort = "relevance" | "modified" | "name" | "folder";

export interface NoteGroup {
	entry: FileEntry;
	hits: Hit[];
	score: number;
}

export interface VaultResult {
	groups: NoteGroup[];
	total: number;
	fuzzy: boolean;
}

export function sortNoteHits(hits: Hit[], sort: NoteSort): Hit[] {
	if (sort === "position") return hits.slice();
	return hits.slice().sort((a, b) => b.score - a.score || a.block.line - b.block.line);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortGroups(groups: NoteGroup[], sort: VaultSort): NoteGroup[] {
	const out = groups.slice();
	switch (sort) {
		case "relevance": out.sort((a, b) => b.score - a.score || collator.compare(a.entry.basename, b.entry.basename)); break;
		case "modified": out.sort((a, b) => b.entry.mtime - a.entry.mtime); break;
		case "name": out.sort((a, b) => collator.compare(a.entry.basename, b.entry.basename)); break;
		case "folder": out.sort((a, b) => collator.compare(a.entry.folder, b.entry.folder) || collator.compare(a.entry.basename, b.entry.basename)); break;
	}
	for (const g of out) {
		g.hits = sort === "relevance"
			? g.hits.slice().sort((a, b) => b.score - a.score || a.block.line - b.block.line)
			: g.hits.slice().sort((a, b) => a.block.line - b.block.line);
	}
	return out;
}

function groupScore(prepared: PreparedQuery, entry: FileEntry, hits: Hit[]): number {
	let best = 0;
	let rest = 0;
	for (const h of hits) {
		if (h.score > best) { rest += best; best = h.score; } else rest += h.score;
	}
	return best + Math.min(0.6, rest * 0.08) + prepared.titleBonus(entry);
}

export interface CancelToken { cancelled: boolean }

/** Search every note in slices, yielding to the UI; null when cancelled by a newer search. */
export async function searchVault(
	prepared: PreparedQuery,
	entries: Iterable<FileEntry>,
	token: CancelToken,
	budgetMs = 10,
): Promise<VaultResult | null> {
	const groups: NoteGroup[] = [];
	let total = 0;
	let fuzzy = false;
	let slice = performance.now();
	for (const entry of entries) {
		if (token.cancelled) return null;
		const hits = prepared.searchFile(entry, 200);
		if (hits.length > 0) {
			groups.push({ entry, hits, score: groupScore(prepared, entry, hits) });
			total += hits.length;
			if (!fuzzy && hits.some((h) => h.fuzzy)) fuzzy = true;
		}
		if (performance.now() - slice > budgetMs) {
			await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
			if (token.cancelled) return null;
			slice = performance.now();
		}
	}
	return { groups, total, fuzzy };
}
