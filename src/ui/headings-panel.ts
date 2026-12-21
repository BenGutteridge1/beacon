import { MarkdownView, Platform, type WorkspaceLeaf } from "obsidian";
import type BeaconPlugin from "../main";
import type { Range } from "../search/engine";
import { isDrawing } from "../search/vault-index";
import { buildFile, type FileData } from "../text/blocks";
import { fold } from "../text/fold";
import { hiddenLabel, icon, renderMarked } from "./dom";
import { fitAboveKeyboard } from "./viewport";

const DEPTHS = [2, 3, 4, 6];

interface Row {
	heading: number;
	match: boolean;
	ranges: Range[];
	el: HTMLElement;
}

/** The outline of the focused note, docked to the right of it. */
export class HeadingsPanel {
	private root: HTMLElement | null = null;
	private host: HTMLElement | null = null;
	private view: MarkdownView | null = null;
	private data: FileData | null = null;
	private input!: HTMLInputElement;
	private countEl!: HTMLElement;
	private depthBtn!: HTMLButtonElement;
	private card!: HTMLElement;
	private rows: Row[] = [];
	private nav: number[] = [];
	private sel = -1;
	private cursorLine = 0;
	private unfit: (() => void) | null = null;

	private readonly outside = (e: PointerEvent): void => {
		if (this.root && !this.root.contains(e.target as Node)) this.close(false);
	};

	constructor(private readonly plugin: BeaconPlugin) {}

	get isOpen(): boolean {
		return this.root !== null;
	}

	toggle(): void {
		const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
		if (this.root && this.view === view) { this.close(true); return; }
		this.open();
	}

	open(): void {
		const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view) return;
		this.close(false);
		this.view = view;
		const file = view.file;
		this.data = buildFile(view.editor.getValue(), {
			excalidraw: file ? isDrawing(file.path, this.plugin.app.metadataCache.getFileCache(file)) : false,
			dataHeadings: !this.plugin.settings.excludeExcalidrawDataFromHeadings,
		});
		this.cursorLine = view.editor.getCursor().line;
		this.host = view.contentEl;
		this.host.addClass("beacon-host");
		this.build(this.host);
		activeDocument.addEventListener("pointerdown", this.outside, true);
		this.render();
		if (Platform.isMobile && this.root) {
			// Leave the keyboard down so the whole outline shows; tap the filter to type.
			this.unfit = fitAboveKeyboard(this.root, view.contentEl);
		} else {
			this.input.focus();
		}
	}

	close(restoreFocus = true): void {
		if (!this.root) return;
		activeDocument.removeEventListener("pointerdown", this.outside, true);
		this.unfit?.();
		this.unfit = null;
		this.root.remove();
		this.root = null;
		this.host?.removeClass("beacon-host");
		this.host = null;
		if (restoreFocus && !Platform.isMobile) this.view?.editor.focus();
		this.view = null;
		this.data = null;
		this.rows = [];
		this.nav = [];
	}

	onLeafChange(leaf: WorkspaceLeaf | null): void {
		if (this.root && leaf && leaf.view !== this.view) this.close(false);
	}

	async cycleDepth(): Promise<void> {
		const i = DEPTHS.indexOf(this.plugin.settings.headingDepth);
		this.plugin.settings.headingDepth = DEPTHS[(i + 1) % DEPTHS.length];
		await this.plugin.saveSettings();
		if (!this.root) return;
		this.updateDepth();
		this.render();
	}

	private build(host: HTMLElement): void {
		const root = host.createDiv({ cls: "beacon-headings" });
		const capsule = root.createDiv({ cls: "beacon-capsule" });
		icon(capsule, "search", "beacon-icon beacon-capsule-icon");
		this.input = capsule.createEl("input", { cls: "beacon-input", type: "text", placeholder: "Filter headings" });
		this.input.spellcheck = false;
		this.input.autocomplete = "off";
		const label = capsule.createSpan({ cls: "beacon-sr", text: "Filter headings" });
		label.id = "beacon-headings-label";
		this.input.setAttribute("aria-labelledby", label.id);
		this.countEl = capsule.createSpan({ cls: "beacon-count" });
		this.depthBtn = capsule.createEl("button", { cls: "beacon-depth" });
		this.depthBtn.tabIndex = -1;
		this.depthBtn.addEventListener("mousedown", (e) => e.preventDefault());
		this.depthBtn.addEventListener("click", () => void this.cycleDepth());
		this.updateDepth();

		this.card = root.createDiv({ cls: "beacon-card" });
		this.card.setAttribute("role", "listbox");

		this.input.addEventListener("input", () => this.render());
		this.input.addEventListener("keydown", (e) => this.onKey(e));
		this.root = root;
	}

	private updateDepth(): void {
		const depth = this.plugin.settings.headingDepth;
		this.depthBtn.empty();
		this.depthBtn.createSpan({ text: depth >= 6 ? "All" : `H${depth}`, attr: { "aria-hidden": "true" } });
		hiddenLabel(this.depthBtn, depth >= 6 ? "Showing every heading level" : `Showing heading levels 1 to ${depth}`);
	}

	private render(): void {
		const data = this.data;
		if (!data) return;
		const depth = this.plugin.settings.headingDepth;
		const visible: number[] = [];
		data.headings.forEach((h, i) => { if (h.level <= depth && h.block >= 0) visible.push(i); });
		const terms = fold(this.input.value).split(/\s+/).filter((t) => t.length > 0);

		const show = new Map<number, Range[] | null>();
		let matches = 0;
		if (terms.length === 0) {
			for (const i of visible) show.set(i, null);
		} else {
			for (const i of visible) {
				const h = data.headings[i];
				const ranges: Range[] = [];
				let ok = true;
				for (const t of terms) {
					let at = h.fold.indexOf(t);
					if (at < 0) { ok = false; break; }
					while (at >= 0) { ranges.push({ s: at, e: at + t.length, fuzzy: false }); at = h.fold.indexOf(t, at + t.length); }
				}
				if (!ok) continue;
				matches++;
				ranges.sort((a, b) => a.s - b.s);
				show.set(i, ranges);
				const block = data.blocks[h.block];
				for (const anc of data.paths[block.path]) {
					if (!show.has(anc) && data.headings[anc].level <= depth) show.set(anc, null);
				}
			}
		}

		this.card.empty();
		this.rows = [];
		this.nav = [];
		const shown = [...show.keys()].sort((a, b) => a - b);
		const minLevel = shown.reduce((m, i) => Math.min(m, data.headings[i].level), 6);
		const current = this.cursorHeading(visible);

		const list = this.card.createDiv({ cls: "beacon-list" });
		for (const i of shown) {
			const h = data.headings[i];
			const ranges = show.get(i) ?? null;
			const match = terms.length === 0 || ranges !== null;
			const el = list.createDiv({ cls: "beacon-heading-row" });
			el.setAttribute("role", "option");
			el.style.setProperty("--beacon-indent", String(h.level - minLevel));
			if (!match) el.addClass("is-context");
			if (h.level === minLevel) el.addClass("is-top");
			el.createSpan({ cls: i === current ? "beacon-heading-dot is-here" : "beacon-heading-dot" });
			const text = el.createSpan({ cls: "beacon-heading-text" });
			renderMarked(text, h.plain, ranges ?? []);
			const row: Row = { heading: i, match, ranges: ranges ?? [], el };
			if (match) {
				this.nav.push(this.rows.length);
				el.addEventListener("mousedown", (e) => e.preventDefault());
				el.addEventListener("click", () => this.jump(i));
			}
			this.rows.push(row);
		}

		this.countEl.setText(terms.length === 0 ? String(visible.length) : `${matches} of ${visible.length}`);
		this.card.toggle(shown.length > 0);
		this.sel = -1;
		let start = 0;
		if (terms.length === 0 && current >= 0) {
			const at = this.nav.findIndex((r) => this.rows[r].heading === current);
			if (at >= 0) start = at;
		}
		if (this.nav.length > 0) this.select(start);
	}

	private cursorHeading(visible: number[]): number {
		const data = this.data;
		if (!data) return -1;
		let current = -1;
		for (const i of visible) {
			if (data.headings[i].line <= this.cursorLine) current = i;
			else break;
		}
		return current;
	}

	/** Highlight a row. The note itself stays put until a heading is chosen. */
	private select(navIndex: number): void {
		const old = this.rows[this.nav[this.sel]];
		old?.el.removeClass("is-selected");
		this.sel = navIndex;
		const row = this.rows[this.nav[navIndex]];
		if (!row) return;
		row.el.addClass("is-selected");
		row.el.scrollIntoView({ block: "nearest" });
	}

	private onKey(e: KeyboardEvent): void {
		switch (e.key) {
			case "ArrowDown":
				e.preventDefault();
				if (this.nav.length) this.select(Math.min(this.nav.length - 1, this.sel + 1));
				break;
			case "ArrowUp":
				e.preventDefault();
				if (this.nav.length) this.select(Math.max(0, this.sel - 1));
				break;
			case "Enter": {
				if (e.isComposing) return;
				e.preventDefault();
				const row = this.rows[this.nav[this.sel]];
				if (row) this.jump(row.heading);
				break;
			}
			case "Escape":
				e.preventDefault();
				e.stopPropagation();
				this.close(true);
				break;
		}
	}

	private jump(heading: number): void {
		const view = this.view;
		const data = this.data;
		if (!view || !data) return;
		const h = data.headings[heading];
		const block = data.blocks[h.block];
		const from = block.segs[0];
		const to = block.segs[1];
		this.close(false);
		const editor = view.editor;
		const a = editor.offsetToPos(from);
		const b = editor.offsetToPos(to);
		if (view.getMode() === "preview") {
			view.setEphemeralState({ line: h.line });
			return;
		}
		editor.setSelection(a, b);
		editor.scrollIntoView({ from: a, to: b }, true);
		if (!Platform.isMobile) editor.focus();
	}
}
