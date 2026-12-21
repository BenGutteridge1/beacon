import { MarkdownView, Plugin } from "obsidian";
import { highlightExtension } from "./editor/highlight";
import { VaultIndex } from "./search/vault-index";
import { BeaconSettingTab, readSettings, type BeaconSettings } from "./settings";
import { HeadingsPanel } from "./ui/headings-panel";
import { SearchBar } from "./ui/search-bar";

export default class BeaconPlugin extends Plugin {
	settings!: BeaconSettings;
	index!: VaultIndex;
	bar!: SearchBar;
	headings!: HeadingsPanel;

	async onload(): Promise<void> {
		this.settings = readSettings(await this.loadData());
		this.index = new VaultIndex(this.app);
		this.applyCanvasText();
		this.applyExclusions();
		this.registerEditorExtension(highlightExtension);
		this.bar = new SearchBar(this);
		this.headings = new HeadingsPanel(this);

		this.addCommand({
			id: "open-search",
			name: "Open search",
			icon: "search",
			callback: () => this.bar.open(this.settings.defaultScope),
		});
		this.addCommand({
			id: "search-note",
			name: "Search this note",
			icon: "file-search",
			callback: () => this.bar.open("note"),
		});
		this.addCommand({
			id: "search-vault",
			name: "Search the vault",
			icon: "search",
			callback: () => this.bar.open("vault"),
		});
		this.addCommand({
			id: "toggle-scope",
			name: "Switch search between this note and the vault",
			icon: "arrow-left-right",
			callback: () => this.bar.toggleScope(),
		});
		this.addCommand({
			id: "cycle-sort",
			name: "Next sort order",
			icon: "arrow-down-wide-narrow",
			checkCallback: (checking) => {
				if (!this.bar.isOpen) return false;
				if (!checking) this.bar.cycleSort();
				return true;
			},
		});
		this.addCommand({
			id: "toggle-fuzzy",
			name: "Turn fuzzy matching on or off",
			icon: "waves",
			callback: () => void this.bar.toggleFuzzy(),
		});
		this.addCommand({
			id: "heading-navigator",
			name: "Open heading navigator",
			icon: "heading",
			checkCallback: (checking) => {
				if (!this.app.workspace.getActiveViewOfType(MarkdownView)) return false;
				if (!checking) this.headings.toggle();
				return true;
			},
		});
		this.addCommand({
			id: "heading-depth",
			name: "Next heading level filter",
			icon: "list-tree",
			callback: () => void this.headings.cycleDepth(),
		});

		// A one-tap way in on phones, where there are no hotkeys. Hide it from the ribbon menu if not wanted.
		this.addRibbonIcon("search", "Beacon search", () => this.bar.open(this.settings.defaultScope));

		this.addSettingTab(new BeaconSettingTab(this.app, this));

		this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
			this.bar.onLeafChange(leaf);
			this.headings.onLeafChange(leaf);
		}));

		this.app.workspace.onLayoutReady(() => {
			this.index.register(this);
			// Build in the background once Obsidian has settled.
			window.setTimeout(() => void this.index.ready(), 2000);
		});
	}

	onunload(): void {
		this.bar?.close(false);
		this.headings?.close(false);
	}

	applyCanvasText(): void {
		this.index.setCanvasText(!this.settings.excludeExcalidrawData);
	}

	applyExclusions(): void {
		this.index.setExclusions(this.settings.excluded.split("\n"));
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}
