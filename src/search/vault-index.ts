import { getAllTags, Platform, TFile, type App, type CachedMetadata, type Plugin } from "obsidian";
import type { FileEntry } from "./engine";
import { WORD_RE } from "./engine";
import { makeEntry } from "./entry";

/** Work time between pauses; shorter on phones and tablets so typing stays smooth. */
const SLICE_MS = Platform.isMobile ? 6 : 10;

function yieldToUi(): Promise<void> {
	return new Promise((resolve) => window.setTimeout(resolve, 0));
}

/** An Excalidraw drawing stored as Markdown. */
export function isDrawing(path: string, cache: CachedMetadata | null): boolean {
	return path.endsWith(".excalidraw.md") || cache?.frontmatter?.["excalidraw-plugin"] !== undefined;
}

export function globToRegex(pattern: string): RegExp {
	const p = pattern.trim().replace(/^\/+/, "");
	if (!/[*?]/.test(p)) {
		const escaped = p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\/$/, "");
		return new RegExp(`^${escaped}(?:/|$)`, "i");
	}
	let re = "";
	for (let i = 0; i < p.length; i++) {
		const c = p[i];
		if (c === "*") {
			if (p[i + 1] === "*") { re += ".*"; i++; if (p[i + 1] === "/") i++; }
			else re += "[^/]*";
		} else if (c === "?") re += "[^/]";
		else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
	}
	return new RegExp(`^${re}$`, "i");
}

/**
 * Every Markdown note, split into blocks, kept current from Obsidian's own
 * change events. Built in small slices while Obsidian is idle.
 */
export class VaultIndex {
	readonly entries = new Map<string, FileEntry>();
	/** Folded word -> number of notes containing it. */
	readonly vocabulary = new Map<string, number>();
	private readonly wordsByPath = new Map<string, Set<string>>();
	private readonly dfCache = new Map<string, number>();
	private exclusions: RegExp[] = [];
	/** Index the words on Excalidraw canvases. */
	private canvasText = true;
	private building: Promise<void> | null = null;
	private built = false;
	progress = 0;
	/** Bumped on every change, so callers can tell a result is stale. */
	version = 0;

	constructor(private readonly app: App) {}

	setExclusions(patterns: string[]): void {
		this.exclusions = patterns.map((p) => p.trim()).filter((p) => p.length > 0).map(globToRegex);
		if (this.built) {
			for (const path of [...this.entries.keys()]) if (this.isExcluded(path)) this.remove(path);
			this.built = false;
			this.building = null;
			void this.ready();
		}
	}

	/** Include or leave out the words on Excalidraw canvases, rebuilding the index if that changes. */
	setCanvasText(on: boolean): void {
		if (on === this.canvasText) return;
		this.canvasText = on;
		// Before the first build there's nothing to redo; the build will read the new setting.
		if (!this.built && !this.building) return;
		for (const path of [...this.entries.keys()]) this.remove(path);
		this.built = false;
		this.building = null;
		void this.ready();
	}

	isExcluded(path: string): boolean {
		return this.exclusions.some((re) => re.test(path));
	}

	get isBuilt(): boolean {
		return this.built;
	}

	register(plugin: Plugin): void {
		const meta = this.app.metadataCache;
		plugin.registerEvent(meta.on("changed", (file, data, cache) => {
			if (this.isExcluded(file.path)) return;
			this.put(file, data, cache);
		}));
		plugin.registerEvent(this.app.vault.on("delete", (file) => {
			if (file instanceof TFile) this.remove(file.path);
		}));
		plugin.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
			if (!(file instanceof TFile)) return;
			const old = this.entries.get(oldPath);
			this.remove(oldPath);
			if (old && file.extension === "md" && !this.isExcluded(file.path)) {
				this.put(file, old.data.source, meta.getFileCache(file));
			}
		}));
	}

	ready(): Promise<void> {
		if (this.built) return Promise.resolve();
		if (!this.building) this.building = this.build();
		return this.building;
	}

	private async build(): Promise<void> {
		const files = this.app.vault.getMarkdownFiles().filter((f) => !this.isExcluded(f.path));
		let slice = performance.now();
		for (let i = 0; i < files.length; i++) {
			const file = files[i];
			const known = this.entries.get(file.path);
			if (!known || known.mtime !== file.stat.mtime) {
				try {
					const source = await this.app.vault.cachedRead(file);
					this.put(file, source, this.app.metadataCache.getFileCache(file));
				} catch {
					// Unreadable notes are skipped; they'll come back through "changed".
				}
			}
			this.progress = (i + 1) / Math.max(1, files.length);
			if (performance.now() - slice > SLICE_MS) {
				await yieldToUi();
				slice = performance.now();
			}
		}
		this.built = true;
		this.progress = 1;
	}

	/** Build (or rebuild) one note's entry from its text. */
	put(file: TFile, source: string, cache: CachedMetadata | null): FileEntry {
		const entry = makeEntry(file.path, source, {
			tags: cache ? getAllTags(cache) ?? [] : [],
			props: cache?.frontmatter ?? {},
			mtime: file.stat.mtime,
		}, {
			excalidraw: isDrawing(file.path, cache),
			canvasText: this.canvasText,
		});
		this.remove(file.path);
		this.entries.set(file.path, entry);
		const words = new Set<string>();
		for (const m of entry.data.fold.matchAll(WORD_RE)) {
			if (m[0].length > 1 && m[0].length < 40) words.add(m[0]);
		}
		for (const w of words) this.vocabulary.set(w, (this.vocabulary.get(w) ?? 0) + 1);
		this.wordsByPath.set(file.path, words);
		this.dfCache.clear();
		this.version++;
		return entry;
	}

	remove(path: string): void {
		if (!this.entries.delete(path)) return;
		const words = this.wordsByPath.get(path);
		if (words) {
			for (const w of words) {
				const n = (this.vocabulary.get(w) ?? 1) - 1;
				if (n <= 0) this.vocabulary.delete(w);
				else this.vocabulary.set(w, n);
			}
		}
		this.wordsByPath.delete(path);
		this.dfCache.clear();
		this.version++;
	}

	/** Number of notes whose text contains a folded term. */
	docFrequency(term: string): number {
		const cached = this.dfCache.get(term);
		if (cached !== undefined) return cached;
		let n = 0;
		for (const entry of this.entries.values()) if (entry.data.fold.includes(term)) n++;
		this.dfCache.set(term, n);
		return n;
	}
}
