import { ItemView, MarkdownView, Platform, TFile, type WorkspaceLeaf } from "obsidian";
import type BeaconPlugin from "../main";
import { PreparedQuery, type FileEntry, type Hit, type Range } from "../search/engine";
import { parseQuery, type Query } from "../search/query";
import { searchVault, sortGroups, sortNoteHits, type CancelToken, type NoteGroup, type NoteSort, type VaultResult, type VaultSort } from "../search/results";
import { buildSnippet } from "../search/snippet";
import { projectBlock, lineOf } from "../text/blocks";
import { fold } from "../text/fold";
import type { Projection } from "../text/project";
import { clearMatches, showMatches, type SourceRange } from "../editor/highlight";
import { fitAboveKeyboard } from "./viewport";
import { hiddenLabel, icon, relativeTime, renderMarked, renderSnippet, type IconName } from "./dom";

type Scope = "note" | "vault";

interface GroupView {
	group: NoteGroup;
	shown: number;
	rowsEl: HTMLElement;
	moreItem: Item | null;
}

type Item =
	| { kind: "hit"; hit: Hit; el: HTMLElement; group?: GroupView }
	| { kind: "more"; group: GroupView; el: HTMLElement }
	| { kind: "recent"; query: string; el: HTMLElement }
	| { kind: "switch"; el: HTMLElement };

const NOTE_SORTS: { id: NoteSort; label: string; icon: IconName }[] = [
	{ id: "relevance", label: "Relevance", icon: "relevance" },
	{ id: "position", label: "Position in note", icon: "position" },
];
const VAULT_SORTS: { id: VaultSort; label: string; icon: IconName }[] = [
	{ id: "relevance", label: "Relevance", icon: "relevance" },
	{ id: "modified", label: "Recently modified", icon: "modified" },
	{ id: "name", label: "Name A–Z", icon: "name" },
	{ id: "folder", label: "Folder", icon: "folder" },
];

const NOTE_PAGE = 60;
const VAULT_PAGE = 25;
/** Work time between pauses while searching; shorter on phones and tablets. */
const SEARCH_SLICE_MS = Platform.isMobile ? 6 : 10;
const ROWS_PER_NOTE = 2;

export class SearchBar {
	private root: HTMLElement | null = null;
	private host: HTMLElement | null = null;
	private input!: HTMLInputElement;
	private capsule!: HTMLElement;
	private countEl!: HTMLElement;
	private fuzzyBtn!: HTMLButtonElement;
	private scopeBtn!: HTMLButtonElement;
	private sortBtn!: HTMLButtonElement;
	private card!: HTMLElement;
	private menu: HTMLElement | null = null;

	private scope: Scope = "note";
	private view: MarkdownView | null = null;
	private leaf: WorkspaceLeaf | null = null;
	private lastQuery: Record<Scope, string> = { note: "", vault: "" };

	private items: Item[] = [];
	private sel = -1;
	private token: CancelToken = { cancelled: true };
	private timer = 0;
	private progressTimer = 0;
	private onScroll: (() => void) | null = null;
	private unfit: (() => void) | null = null;

	private noteHits: Hit[] = [];
	private noteRanges: SourceRange[] = [];
	private hitRangeStart = new Map<Hit, number>();
	private noteFuzzy = false;
	private vaultResult: VaultResult | null = null;
	private projections = new WeakMap<Hit, Projection>();
	private resultCount = 0;

	private readonly outside = (e: PointerEvent): void => {
		if (this.root && !this.root.contains(e.target as Node)) this.close(false);
	};

	constructor(private readonly plugin: BeaconPlugin) {}

	get isOpen(): boolean {
		return this.root !== null;
	}

	open(scope: Scope): void {
		const ws = this.plugin.app.workspace;
		const view = ws.getActiveViewOfType(MarkdownView);
		const leaf = view?.leaf ?? ws.getMostRecentLeaf();
		if (scope === "note" && !view?.file) scope = "vault";

		if (this.root && this.leaf === leaf) {
			this.setScope(scope);
			this.input.focus();
			this.input.select();
			return;
		}
		this.close(false);

		this.view = view?.file ? view : null;
		this.leaf = leaf;
		this.scope = scope;
		const target = view ?? leaf?.view;
		const host = target instanceof ItemView ? target.contentEl : target?.containerEl ?? ws.containerEl;
		this.host = host;
		host.addClass("beacon-host");
		host.toggleClass("beacon-blur", this.plugin.settings.blur);
		try {
			this.build(host);
		} catch (error) {
			host.querySelector(":scope > .beacon-search")?.remove();
			host.removeClass("beacon-host", "beacon-blur");
			throw error;
		}
		this.input.value = this.lastQuery[scope];
		this.updateScopeButton();
		this.updateSortButton();
		this.updateFuzzyButton();
		activeDocument.addEventListener("pointerdown", this.outside, true);
		if (Platform.isMobile && this.root) this.unfit = fitAboveKeyboard(this.root, host);
		this.input.focus();
		this.input.select();
		this.run();
	}

	close(restoreFocus = true): void {
		if (!this.root) return;
		this.token.cancelled = true;
		window.clearTimeout(this.timer);
		window.clearInterval(this.progressTimer);
		activeDocument.removeEventListener("pointerdown", this.outside, true);
		this.unfit?.();
		this.unfit = null;
		const query = this.input.value.trim();
		if (query.length >= 2 && this.resultCount > 0) this.remember(query);
		if (this.view) clearMatches(this.view);
		this.root.remove();
		this.root = null;
		this.menu = null;
		this.host?.removeClass("beacon-host", "beacon-blur");
		this.host = null;
		// On phones and tablets, focusing the editor would raise the keyboard.
		if (restoreFocus && this.view && !Platform.isMobile) this.view.editor.focus();
		this.items = [];
		this.noteHits = [];
		this.vaultResult = null;
	}

	onLeafChange(leaf: WorkspaceLeaf | null): void {
		if (this.root && leaf && leaf !== this.leaf) this.close(false);
	}

	toggleScope(): void {
		if (!this.root) { this.open("note"); return; }
		this.setScope(this.scope === "note" ? "vault" : "note");
	}

	cycleSort(): void {
		if (this.scope === "note") {
			const i = NOTE_SORTS.findIndex((s) => s.id === this.plugin.settings.sortNote);
			this.setSort(NOTE_SORTS[(i + 1) % NOTE_SORTS.length].id);
		} else {
			const i = VAULT_SORTS.findIndex((s) => s.id === this.plugin.settings.sortVault);
			this.setSort(VAULT_SORTS[(i + 1) % VAULT_SORTS.length].id);
		}
	}

	async toggleFuzzy(): Promise<void> {
		this.plugin.settings.fuzzy = !this.plugin.settings.fuzzy;
		await this.plugin.saveSettings();
		if (!this.root) return;
		this.updateFuzzyButton();
		this.run();
	}

	// ---------------------------------------------------------------- building

	private build(host: HTMLElement): void {
		const root = host.createDiv({ cls: "beacon-search" });
		const bar = root.createDiv({ cls: "beacon-bar" });

		this.scopeBtn = bar.createEl("button", { cls: "beacon-bubble beacon-scope" });
		this.scopeBtn.tabIndex = -1;
		this.keepFocus(this.scopeBtn);
		this.scopeBtn.addEventListener("click", () => this.toggleScope());

		this.capsule = bar.createDiv({ cls: "beacon-capsule" });
		icon(this.capsule, "search", "beacon-icon beacon-capsule-icon");
		this.input = this.capsule.createEl("input", { cls: "beacon-input", type: "text" });
		this.input.spellcheck = false;
		this.input.autocomplete = "off";
		this.input.setAttribute("autocapitalize", "off");
		hiddenLabel(this.capsule, "Search");
		this.input.setAttribute("aria-labelledby", this.capsule.getAttribute("aria-labelledby") ?? "");
		this.capsule.removeAttribute("aria-labelledby");
		this.countEl = this.capsule.createSpan({ cls: "beacon-count" });
		this.fuzzyBtn = this.capsule.createEl("button", { cls: "beacon-fuzzy" });
		this.fuzzyBtn.tabIndex = -1;
		icon(this.fuzzyBtn, "fuzzy");
		hiddenLabel(this.fuzzyBtn, "Fuzzy matching");
		this.keepFocus(this.fuzzyBtn);
		this.fuzzyBtn.addEventListener("click", () => void this.toggleFuzzy());

		this.sortBtn = bar.createEl("button", { cls: "beacon-bubble beacon-sort" });
		this.sortBtn.tabIndex = -1;
		this.keepFocus(this.sortBtn);
		this.sortBtn.addEventListener("click", () => this.toggleMenu());

		this.card = root.createDiv({ cls: "beacon-card" });
		this.card.setAttribute("role", "listbox");
		this.card.hide();

		this.input.addEventListener("input", () => this.schedule());
		this.input.addEventListener("keydown", (e) => this.onKey(e));
		this.root = root;
	}

	private keepFocus(el: HTMLElement): void {
		el.addEventListener("mousedown", (e) => e.preventDefault());
	}

	private updateScopeButton(): void {
		this.scopeBtn.empty();
		icon(this.scopeBtn, this.scope === "note" ? "note" : "vault");
		hiddenLabel(this.scopeBtn, this.scope === "note" ? "Searching this note" : "Searching the vault");
		this.scopeBtn.toggleClass("is-active", this.scope === "vault");
		this.input.placeholder = this.scope === "note" ? "Search this note" : "Search the vault";
	}

	private currentSortIcon(): IconName {
		if (this.scope === "note") return this.plugin.settings.sortNote === "position" ? "position" : "sort";
		const sort = this.plugin.settings.sortVault;
		return sort === "relevance" ? "sort" : VAULT_SORTS.find((s) => s.id === sort)?.icon ?? "sort";
	}

	private updateSortButton(): void {
		this.sortBtn.empty();
		icon(this.sortBtn, this.currentSortIcon());
		const label = this.scope === "note"
			? NOTE_SORTS.find((s) => s.id === this.plugin.settings.sortNote)?.label
			: VAULT_SORTS.find((s) => s.id === this.plugin.settings.sortVault)?.label;
		hiddenLabel(this.sortBtn, `Sort: ${label ?? "Relevance"}`);
		this.sortBtn.setAttribute("aria-expanded", this.menu ? "true" : "false");
		this.sortBtn.toggleClass("is-active", this.menu !== null);
	}

	private updateFuzzyButton(): void {
		this.fuzzyBtn.toggleClass("is-active", this.plugin.settings.fuzzy);
		this.fuzzyBtn.setAttribute("aria-pressed", this.plugin.settings.fuzzy ? "true" : "false");
	}

	private setScope(scope: Scope): void {
		if (scope === "note" && !this.view) return;
		if (scope === this.scope) return;
		this.closeMenu();
		this.scope = scope;
		if (scope === "vault" && this.view) clearMatches(this.view);
		this.updateScopeButton();
		this.updateSortButton();
		this.run();
	}

	private setSort(sort: NoteSort | VaultSort): void {
		if (this.scope === "note") this.plugin.settings.sortNote = sort as NoteSort;
		else this.plugin.settings.sortVault = sort as VaultSort;
		void this.plugin.saveSettings();
		this.closeMenu();
		this.updateSortButton();
		if (this.scope === "note" && this.noteHits.length > 0) this.renderNote();
		else if (this.scope === "vault" && this.vaultResult) this.renderVault();
	}

	// ---------------------------------------------------------------- sort menu

	private toggleMenu(): void {
		if (this.menu) { this.closeMenu(); return; }
		const menu = this.root?.createDiv({ cls: "beacon-menu" });
		if (!menu) return;
		this.menu = menu;
		menu.setAttribute("role", "menu");
		menu.createDiv({ cls: "beacon-menu-title", text: this.scope === "note" ? "Sort note results" : "Sort vault results" });
		const current = this.scope === "note" ? this.plugin.settings.sortNote : this.plugin.settings.sortVault;
		const options = this.scope === "note" ? NOTE_SORTS : VAULT_SORTS;
		for (const option of options) {
			const row = menu.createEl("button", { cls: "beacon-menu-item" });
			row.tabIndex = -1;
			row.setAttribute("role", "menuitemradio");
			row.setAttribute("aria-checked", option.id === current ? "true" : "false");
			row.toggleClass("is-selected", option.id === current);
			icon(row, option.icon);
			row.createSpan({ cls: "beacon-menu-label", text: option.label });
			row.createSpan({ cls: "beacon-menu-check", text: option.id === current ? "✓" : "" });
			this.keepFocus(row);
			row.addEventListener("click", () => this.setSort(option.id));
		}
		this.updateSortButton();
	}

	private closeMenu(): void {
		if (!this.menu) return;
		this.menu.remove();
		this.menu = null;
		this.updateSortButton();
	}

	// ---------------------------------------------------------------- keys

	private onKey(e: KeyboardEvent): void {
		const mod = Platform.isMacOS ? e.metaKey : e.ctrlKey;
		if (e.altKey && mod && e.code === "KeyS") { e.preventDefault(); e.stopPropagation(); this.cycleSort(); return; }
		if (e.altKey && mod && e.code === "KeyZ") { e.preventDefault(); e.stopPropagation(); void this.toggleFuzzy(); return; }
		switch (e.key) {
			case "ArrowDown":
				e.preventDefault();
				this.move(1);
				break;
			case "ArrowUp":
				e.preventDefault();
				this.move(-1);
				break;
			case "Enter":
				if (e.isComposing) return;
				e.preventDefault();
				this.activate(this.items[this.sel], mod);
				break;
			case "Tab":
				e.preventDefault();
				this.toggleScope();
				break;
			case "Escape":
				e.preventDefault();
				e.stopPropagation();
				if (this.menu) this.closeMenu();
				else this.close(true);
				break;
		}
	}

	private move(delta: number): void {
		if (this.items.length === 0) return;
		const next = Math.max(0, Math.min(this.items.length - 1, this.sel + delta));
		const item = this.items[next];
		if (delta > 0 && item.kind === "more") {
			const firstNew = this.expand(item.group);
			if (firstNew >= 0) { this.select(firstNew); return; }
		}
		this.select(next);
	}

	/** Highlight a result. The note keeps its place until a result is opened. */
	private select(index: number): void {
		const old = this.items[this.sel];
		old?.el.removeClass("is-selected");
		this.sel = index;
		const item = this.items[index];
		if (!item) return;
		item.el.addClass("is-selected");
		item.el.scrollIntoView({ block: "nearest" });
		if (item.kind === "recent" || item.kind === "switch") {
			for (const it of this.items) it.el.querySelector(".beacon-hint")?.toggleClass("is-visible", it === item);
		}
		if (this.scope === "note" && item.kind === "hit") {
			this.updateCount();
			if (this.view) {
				const at = this.hitRangeStart.get(item.hit) ?? -1;
				showMatches(this.view, this.noteRanges, at);
			}
		}
	}

	private activate(item: Item | undefined, newTab: boolean): void {
		if (!item) return;
		switch (item.kind) {
			case "hit": void this.openHit(item.hit, newTab); break;
			case "more": {
				const first = this.expand(item.group);
				if (first >= 0) this.select(first);
				break;
			}
			case "recent":
				this.input.value = item.query;
				this.input.setSelectionRange(item.query.length, item.query.length);
				this.run();
				break;
			case "switch": this.setScope("vault"); break;
		}
	}

	// ---------------------------------------------------------------- searching

	private schedule(): void {
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => this.run(), this.scope === "note" ? 30 : 90);
	}

	private run(): void {
		if (!this.root) return;
		window.clearTimeout(this.timer);
		this.token.cancelled = true;
		const token: CancelToken = { cancelled: false };
		this.token = token;
		const text = this.input.value;
		this.lastQuery[this.scope] = text;
		this.setError(null);

		if (text.trim().length === 0) {
			if (this.view) clearMatches(this.view);
			this.resultCount = 0;
			this.countEl.setText("");
			this.renderRecent();
			return;
		}
		const query = parseQuery(text);
		if (query.error) {
			if (this.view) clearMatches(this.view);
			this.resultCount = 0;
			this.setError(query.error);
			this.renderSyntax();
			return;
		}
		if (query.groups.length === 0) {
			this.countEl.setText("");
			this.renderRecent();
			return;
		}
		if (this.scope === "note") this.runNote(query);
		else void this.runVault(query, token);
	}

	private prepare(query: Query): PreparedQuery {
		const index = this.plugin.index;
		return new PreparedQuery(query, {
			fuzzy: this.plugin.settings.fuzzy,
			vocabulary: index.vocabulary,
			totalFiles: index.entries.size,
			docFrequency: index.isBuilt ? (t) => index.docFrequency(t) : undefined,
			skipHeadings: this.plugin.settings.excludeHeadingMatches,
		});
	}

	private noteEntry(): FileEntry | null {
		const view = this.view;
		const file = view?.file;
		if (!view || !file) return null;
		const source = view.editor.getValue();
		const known = this.plugin.index.entries.get(file.path);
		if (known && known.data.source === source) return known;
		return this.plugin.index.put(file, source, this.plugin.app.metadataCache.getFileCache(file));
	}

	private runNote(query: Query): void {
		const entry = this.noteEntry();
		if (!entry) { this.setScope("vault"); return; }
		const prepared = this.prepare(query);
		const hits = prepared.searchFile(entry, 3000);
		this.noteRanges = [];
		this.hitRangeStart.clear();
		this.noteFuzzy = hits.some((h) => h.fuzzy);
		for (const hit of hits) {
			const p = this.projection(hit);
			if (hit.ranges.length === 0) continue;
			this.hitRangeStart.set(hit, this.noteRanges.length);
			for (const r of hit.ranges) {
				if (this.noteRanges.length >= 2000) break;
				this.noteRanges.push({ from: p.map[r.s], to: p.map[r.e - 1] + 1 });
			}
		}
		this.noteHits = hits;
		this.resultCount = hits.length;
		if (hits.length === 0) {
			if (this.view) clearMatches(this.view);
			this.renderNoMatch(query);
			return;
		}
		this.renderNote();
	}

	private async runVault(query: Query, token: CancelToken): Promise<void> {
		const index = this.plugin.index;
		if (!index.isBuilt) {
			this.showProgress();
			await index.ready();
			window.clearInterval(this.progressTimer);
			if (token.cancelled) return;
		}
		const prepared = this.prepare(query);
		const result = await searchVault(prepared, index.entries.values(), token, SEARCH_SLICE_MS);
		if (!result || token.cancelled || !this.root) return;
		this.vaultResult = result;
		this.resultCount = result.total;
		this.renderVault();
	}

	private showProgress(): void {
		const update = (): void => {
			this.countEl.setText(`Indexing ${Math.round(this.plugin.index.progress * 100)}%`);
		};
		update();
		window.clearInterval(this.progressTimer);
		this.progressTimer = window.setInterval(update, 150);
	}

	private projection(hit: Hit): Projection {
		let p = this.projections.get(hit);
		if (!p) {
			p = projectBlock(hit.entry.data, hit.block);
			this.projections.set(hit, p);
		}
		return p;
	}

	// ---------------------------------------------------------------- rendering

	private setError(error: string | null): void {
		this.capsule.toggleClass("is-error", error !== null);
		this.countEl.toggleClass("is-error", error !== null);
		if (error) this.countEl.setText(error);
	}

	private updateCount(): void {
		if (this.scope === "note") {
			const n = this.noteHits.length;
			if (n === 0) { this.countEl.setText("0"); return; }
			if (this.noteFuzzy) { this.countEl.setText(`${n} · fuzzy`); return; }
			const item = this.items[this.sel];
			const at = item && item.kind === "hit" ? this.items.filter((it) => it.kind === "hit").indexOf(item) + 1 : 1;
			this.countEl.setText(`${at} of ${n}`);
		} else {
			const r = this.vaultResult;
			if (!r) return;
			const notes = r.groups.length;
			const base = `${r.total} in ${notes} ${notes === 1 ? "note" : "notes"}`;
			this.countEl.setText(r.fuzzy ? `${base} · fuzzy` : base);
		}
	}

	private resetCard(): HTMLElement {
		this.card.empty();
		this.card.scrollTop = 0;
		if (this.onScroll) this.card.removeEventListener("scroll", this.onScroll);
		this.onScroll = null;
		this.items = [];
		this.sel = -1;
		this.card.show();
		return this.card.createDiv({ cls: "beacon-list" });
	}

	private paginate(more: () => boolean): void {
		const handler = (): void => {
			if (this.card.scrollTop + this.card.clientHeight >= this.card.scrollHeight - 80) {
				if (!more()) {
					this.card.removeEventListener("scroll", handler);
					if (this.onScroll === handler) this.onScroll = null;
				}
			}
		};
		this.onScroll = handler;
		this.card.addEventListener("scroll", handler);
	}

	private renderRecent(): void {
		const recent = this.plugin.settings.recent.slice(0, 5);
		this.vaultResult = null;
		this.noteHits = [];
		if (recent.length === 0) {
			this.card.empty();
			this.card.hide();
			this.items = [];
			this.sel = -1;
			return;
		}
		const list = this.resetCard();
		list.createDiv({ cls: "beacon-section-title", text: "Recent" });
		for (const query of recent) {
			const el = list.createDiv({ cls: "beacon-simple-row" });
			el.setAttribute("role", "option");
			icon(el, "recent");
			el.createSpan({ cls: "beacon-simple-text", text: query });
			el.createSpan({ cls: "beacon-hint", text: "↵" });
			const item: Item = { kind: "recent", query, el };
			this.bindRow(el, item);
			this.items.push(item);
		}
		this.select(0);
	}

	private renderSyntax(): void {
		this.vaultResult = null;
		this.noteHits = [];
		const list = this.resetCard();
		list.createDiv({ cls: "beacon-section-title", text: "Syntax" });
		const rows: [string, string][] = [
			['"exact phrase"', "whole words, in order"],
			["-word  a OR b  /regex/", "exclude, either, pattern"],
			["file: path: tag: section: task:", ""],
		];
		for (const [code, desc] of rows) {
			const el = list.createDiv({ cls: "beacon-simple-row is-static" });
			el.createSpan({ cls: "beacon-syntax-code", text: code });
			if (desc) el.createSpan({ cls: "beacon-syntax-desc", text: desc });
		}
	}

	private renderNoMatch(query: Query): void {
		this.countEl.setText("0");
		const list = this.resetCard();
		const name = this.view?.file?.basename ?? "this note";
		list.createDiv({ cls: "beacon-simple-row is-static is-muted", text: `No matches in ${name}` });
		const el = list.createDiv({ cls: "beacon-simple-row" });
		el.setAttribute("role", "option");
		icon(el, "vault");
		const label = el.createSpan({ cls: "beacon-simple-text", text: "Search the vault" });
		el.createSpan({ cls: "beacon-hint is-visible", text: "Tab" });
		const item: Item = { kind: "switch", el };
		this.bindRow(el, item);
		this.items.push(item);
		this.select(0);

		const token = this.token;
		void (async () => {
			const index = this.plugin.index;
			await index.ready();
			if (token.cancelled) return;
			const result = await searchVault(this.prepare(query), index.entries.values(), token, SEARCH_SLICE_MS);
			if (!result || token.cancelled) return;
			if (result.total === 0) {
				el.addClass("is-static", "is-muted");
				el.empty();
				el.setText("No matches in the vault either");
				this.items = [];
				this.sel = -1;
				return;
			}
			const notes = result.groups.length;
			label.setText(`Search the vault: ${result.total} ${result.total === 1 ? "match" : "matches"} in ${notes} ${notes === 1 ? "note" : "notes"}`);
		})();
	}

	private bindRow(el: HTMLElement, item: Item): void {
		el.addEventListener("mousedown", (e) => e.preventDefault());
		el.addEventListener("click", (e) => {
			const index = this.items.indexOf(item);
			if (index >= 0) this.select(index);
			this.activate(item, Platform.isMacOS ? e.metaKey : e.ctrlKey);
		});
	}

	private renderNote(): void {
		const hits = sortNoteHits(this.noteHits, this.plugin.settings.sortNote);
		const list = this.resetCard();
		let rendered = 0;
		const page = (): boolean => {
			const end = Math.min(hits.length, rendered + NOTE_PAGE);
			for (; rendered < end; rendered++) {
				const hit = hits[rendered];
				const el = list.createDiv({ cls: "beacon-result" });
				el.setAttribute("role", "option");
				const main = el.createDiv({ cls: "beacon-result-main" });
				this.renderCrumbs(main.createDiv({ cls: "beacon-crumbs" }), hit, true);
				this.renderHitSnippet(main, hit, 150, 36);
				el.createDiv({ cls: "beacon-line", text: `L${this.lineNumber(hit)}` });
				const item: Item = { kind: "hit", hit, el };
				this.bindRow(el, item);
				this.items.push(item);
			}
			return rendered < hits.length;
		};
		page();
		this.paginate(page);
		this.select(0);
		this.updateCount();
	}

	private lineNumber(hit: Hit): number {
		const p = this.projection(hit);
		const at = hit.ranges.length > 0 ? p.map[hit.ranges[0].s] : p.map[0] ?? 0;
		return lineOf(hit.entry.data.lineStarts, at) + 1;
	}

	private renderCrumbs(el: HTMLElement, hit: Hit, marked: boolean): void {
		const data = hit.entry.data;
		const path = data.paths[hit.block.path];
		if (path.length === 0) {
			el.createSpan({ cls: "beacon-crumb is-last", text: marked ? hit.entry.basename : "" });
			if (!marked) el.hide();
			return;
		}
		path.forEach((h, i) => {
			if (i > 0) el.createSpan({ cls: "beacon-crumb-sep", text: "›" });
			const crumb = el.createSpan({ cls: i === path.length - 1 ? "beacon-crumb is-last" : "beacon-crumb" });
			const ranges = marked ? hit.crumbs.get(h) ?? [] : [];
			renderMarked(crumb, data.headings[h].plain, ranges);
		});
	}

	private renderHitSnippet(parent: HTMLElement, hit: Hit, size: number, lead: number): void {
		const p = this.projection(hit);
		const snippet = buildSnippet(p.plain, p.flags, hit.ranges, size, lead);
		const el = parent.createDiv({ cls: "beacon-snippet" });
		if (hit.block.kind === "h") el.addClass("is-heading");
		if (hit.block.kind === "code") el.addClass("is-codeblock");
		renderSnippet(el, snippet);
	}

	private renderVault(): void {
		const result = this.vaultResult;
		if (!result) return;
		this.updateCount();
		if (result.groups.length === 0) {
			const list = this.resetCard();
			list.createDiv({ cls: "beacon-simple-row is-static is-muted", text: "No matches in the vault" });
			return;
		}
		const groups = sortGroups(result.groups, this.plugin.settings.sortVault);
		result.groups = groups;
		const list = this.resetCard();
		const terms = this.titleTerms();
		let rendered = 0;
		const page = (): boolean => {
			const end = Math.min(groups.length, rendered + VAULT_PAGE);
			for (; rendered < end; rendered++) this.renderGroup(list, groups[rendered], terms);
			return rendered < groups.length;
		};
		page();
		this.paginate(page);
		this.select(0);
	}

	private titleTerms(): string[] {
		const query = parseQuery(this.input.value);
		const out: string[] = [];
		for (const g of query.groups) for (const c of g) {
			if (!c.negative && (c.kind === "text" || c.kind === "phrase" || c.kind === "file") && c.fold) out.push(c.fold);
		}
		return out;
	}

	private renderGroup(list: HTMLElement, group: NoteGroup, terms: string[]): void {
		const el = list.createDiv({ cls: "beacon-group" });
		const head = el.createDiv({ cls: "beacon-group-head" });
		icon(head, "file", "beacon-icon beacon-group-icon");
		const title = head.createSpan({ cls: "beacon-group-title" });
		renderMarked(title, group.entry.basename, titleRanges(group.entry.basename, terms));
		if (group.entry.folder) head.createSpan({ cls: "beacon-group-folder", text: group.entry.folder.split("/").join(" / ") });
		head.createSpan({ cls: "beacon-spacer" });
		head.createSpan({ cls: "beacon-group-when", text: relativeTime(group.entry.mtime) });
		head.createSpan({ cls: "beacon-group-count", text: String(group.hits.length) });
		head.addEventListener("mousedown", (e) => e.preventDefault());
		head.addEventListener("click", (e) => {
			const first = group.hits[0];
			if (first) void this.openHit(first, Platform.isMacOS ? e.metaKey : e.ctrlKey);
		});

		const rowsEl = el.createDiv({ cls: "beacon-group-rows" });
		const view: GroupView = { group, shown: 0, rowsEl, moreItem: null };
		const initial = Math.min(ROWS_PER_NOTE, group.hits.length);
		for (let i = 0; i < initial; i++) this.items.push(this.vaultRow(view, group.hits[i], null));
		view.shown = initial;
		const rest = group.hits.length - initial;
		if (rest > 0) {
			const more = rowsEl.createDiv({ cls: "beacon-more" });
			more.setAttribute("role", "option");
			more.setText(`${rest} more in ${group.entry.basename} · ↓ to load`);
			const item: Item = { kind: "more", group: view, el: more };
			view.moreItem = item;
			this.bindRow(more, item);
			this.items.push(item);
		}
	}

	private vaultRow(view: GroupView, hit: Hit, before: HTMLElement | null): Item {
		const el = createDiv({ cls: "beacon-result is-nested" });
		if (before) view.rowsEl.insertBefore(el, before);
		else view.rowsEl.appendChild(el);
		el.setAttribute("role", "option");
		const main = el.createDiv({ cls: "beacon-result-main" });
		const crumbs = main.createDiv({ cls: "beacon-crumbs is-flat" });
		const path = hit.entry.data.paths[hit.block.path];
		if (path.length > 0) crumbs.setText(path.map((h) => hit.entry.data.headings[h].plain).join(" › "));
		else crumbs.hide();
		this.renderHitSnippet(main, hit, 140, 32);
		const item: Item = { kind: "hit", hit, el, group: view };
		this.bindRow(el, item);
		return item;
	}

	/** Show the rest of a note's matches; returns the item index of the first new one. */
	private expand(view: GroupView): number {
		const moreItem = view.moreItem;
		if (!moreItem) return -1;
		const at = this.items.indexOf(moreItem);
		if (at < 0) return -1;
		const added: Item[] = [];
		for (let i = view.shown; i < view.group.hits.length; i++) added.push(this.vaultRow(view, view.group.hits[i], moreItem.el));
		view.shown = view.group.hits.length;
		moreItem.el.remove();
		view.moreItem = null;
		if (this.sel === at) this.sel = -1;
		else if (this.sel > at) this.sel += added.length - 1;
		this.items.splice(at, 1, ...added);
		return added.length > 0 ? at : -1;
	}

	// ---------------------------------------------------------------- opening

	private remember(query: string): void {
		const recent = this.plugin.settings.recent.filter((q) => q !== query);
		recent.unshift(query);
		this.plugin.settings.recent = recent.slice(0, 8);
		void this.plugin.saveSettings();
	}

	private async openHit(hit: Hit, newTab: boolean): Promise<void> {
		const app = this.plugin.app;
		const file = app.vault.getAbstractFileByPath(hit.entry.path);
		if (!(file instanceof TFile)) return;
		const p = this.projection(hit);
		const r: Range | undefined = hit.ranges[0];
		const from = r ? p.map[r.s] : p.map[0] ?? 0;
		const to = r ? p.map[r.e - 1] + 1 : from;
		const line = lineOf(hit.entry.data.lineStarts, from);
		const query = this.input.value.trim();
		if (query.length >= 2) this.remember(query);
		const sameLeaf = !newTab && this.scope === "note" ? this.leaf : null;
		this.close(false);

		const leaf = sameLeaf ?? app.workspace.getLeaf(newTab ? "tab" : false);
		const currentFile = leaf.view instanceof MarkdownView ? leaf.view.file : null;
		if (currentFile?.path !== file.path) await leaf.openFile(file, { active: true });
		app.workspace.setActiveLeaf(leaf, { focus: !Platform.isMobile });
		const view = leaf.view;
		if (!(view instanceof MarkdownView)) return;
		if (view.getMode() === "preview") {
			view.setEphemeralState({ line });
			return;
		}
		const editor = view.editor;
		const a = editor.offsetToPos(from);
		const b = editor.offsetToPos(to);
		editor.setSelection(a, b);
		editor.scrollIntoView({ from: a, to: b }, true);
		if (!Platform.isMobile) editor.focus();
	}
}

function titleRanges(title: string, terms: string[]): Range[] {
	if (terms.length === 0) return [];
	const folded = fold(title);
	const out: Range[] = [];
	for (const t of terms) {
		let i = folded.indexOf(t);
		while (i >= 0 && t.length > 0) {
			out.push({ s: i, e: i + t.length, fuzzy: false });
			i = folded.indexOf(t, i + t.length);
		}
	}
	out.sort((a, b) => a.s - b.s);
	const merged: Range[] = [];
	for (const r of out) {
		const last = merged[merged.length - 1];
		if (last && r.s <= last.e) last.e = Math.max(last.e, r.e);
		else merged.push(r);
	}
	return merged;
}
