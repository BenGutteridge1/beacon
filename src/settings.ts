import { PluginSettingTab, Setting, type App } from "obsidian";
import type BeaconPlugin from "./main";
import type { NoteSort, VaultSort } from "./search/results";

export interface BeaconSettings {
	fuzzy: boolean;
	sortNote: NoteSort;
	sortVault: VaultSort;
	headingDepth: number;
	excluded: string;
	recent: string[];
}

export const DEFAULT_SETTINGS: BeaconSettings = {
	fuzzy: false,
	sortNote: "relevance",
	sortVault: "relevance",
	headingDepth: 6,
	excluded: "",
	recent: [],
};

const NOTE_SORTS: NoteSort[] = ["relevance", "position"];
const VAULT_SORTS: VaultSort[] = ["relevance", "modified", "name", "folder"];

/** Read saved data, keeping only values this version understands. */
export function readSettings(raw: unknown): BeaconSettings {
	const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const s: BeaconSettings = { ...DEFAULT_SETTINGS, recent: [] };
	if (typeof data.fuzzy === "boolean") s.fuzzy = data.fuzzy;
	if (NOTE_SORTS.includes(data.sortNote as NoteSort)) s.sortNote = data.sortNote as NoteSort;
	if (VAULT_SORTS.includes(data.sortVault as VaultSort)) s.sortVault = data.sortVault as VaultSort;
	if ([2, 3, 4, 6].includes(data.headingDepth as number)) s.headingDepth = data.headingDepth as number;
	if (typeof data.excluded === "string") s.excluded = data.excluded;
	else if (typeof data.excludedFiles === "string") s.excluded = data.excludedFiles;
	if (Array.isArray(data.recent)) s.recent = data.recent.filter((q): q is string => typeof q === "string").slice(0, 8);
	return s;
}

const KEYS: [string, string][] = [
	["Tab", "Switch between this note and the vault"],
	["⌥⌘S", "Next sort order"],
	["⌥⌘Z", "Fuzzy matching on or off"],
	["↑ ↓", "Move through results"],
	["↵", "Open the result"],
	["⌘↵", "Open the result in a new tab"],
	["Esc", "Close"],
];

export class BeaconSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: BeaconPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Fuzzy matching")
			.setDesc("Also find words with a typo or two. Exact matches always rank first.")
			.addToggle((t) => t.setValue(this.plugin.settings.fuzzy).onChange(async (v) => {
				this.plugin.settings.fuzzy = v;
				await this.plugin.saveSettings();
			}));

		new Setting(containerEl)
			.setName("Excluded paths")
			.setDesc("One folder, path or pattern per line, such as Templates or Archive/**/*.md. These notes are never searched.")
			.addTextArea((t) => {
				t.setValue(this.plugin.settings.excluded).onChange(async (v) => {
					this.plugin.settings.excluded = v;
					await this.plugin.saveSettings();
					this.plugin.applyExclusions();
				});
				t.inputEl.rows = 4;
			});

		new Setting(containerEl)
			.setName("Recent searches")
			.setDesc("Shown when the search bar opens empty.")
			.addButton((b) => b.setButtonText("Clear").onClick(async () => {
				this.plugin.settings.recent = [];
				await this.plugin.saveSettings();
			}));

		new Setting(containerEl).setName("Keys in the search bar").setHeading();
		const list = containerEl.createDiv({ cls: "beacon-settings-keys" });
		for (const [key, what] of KEYS) {
			const row = list.createDiv({ cls: "beacon-settings-key" });
			row.createEl("kbd", { text: key });
			row.createSpan({ text: what });
		}
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text: "Every action is also a command, so you can give it your own hotkey in Settings › Hotkeys.",
		});
	}
}
