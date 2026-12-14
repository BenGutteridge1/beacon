import { Platform, PluginSettingTab, Setting, type App, type SettingDefinitionItem } from "obsidian";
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
	["⌥⌘Z", "Turn fuzzy matching on or off"],
	["↑ ↓", "Move through results"],
	["↵", "Open the result"],
	["⌘↵", "Open the result in a new tab"],
	["Esc", "Close the sort menu, then the bar"],
];

const TEXT = {
	fuzzyName: "Fuzzy matching",
	fuzzyDesc: "Also find words with a typo or two. Exact matches always rank first.",
	excludedName: "Excluded paths",
	excludedDesc: "One folder, path or pattern per line, such as Templates or Archive/**/*.md. These notes are never searched.",
	recentName: "Recent searches",
	recentDesc: "Shown when the search bar opens empty.",
	keysHeading: "Keys in the search bar",
	keysNote: "Every action is also a command, so you can give it your own hotkey in Settings › Hotkeys.",
};

type SettingKey = "fuzzy" | "excluded";

export class BeaconSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: BeaconPlugin) {
		super(app, plugin);
	}

	/** Obsidian 1.13 and later: drawn by Obsidian and included in settings search. */
	getSettingDefinitions(): SettingDefinitionItem<SettingKey>[] {
		return [
			{ name: TEXT.fuzzyName, desc: TEXT.fuzzyDesc, control: { type: "toggle", key: "fuzzy" } },
			{
				name: TEXT.excludedName,
				desc: TEXT.excludedDesc,
				control: { type: "textarea", key: "excluded", rows: 4 },
			},
			{
				name: TEXT.recentName,
				desc: TEXT.recentDesc,
				render: (setting) => {
					setting.addButton((b) => b.setButtonText("Clear").onClick(() => void this.clearRecent()));
				},
			},
			{
				type: "group",
				heading: TEXT.keysHeading,
				// Phones have no keyboard shortcuts to list.
				visible: !Platform.isPhone,
				items: [
					...KEYS.map(([key, what]) => ({ name: what, desc: key, aliases: ["beacon", "hotkey", "shortcut"] })),
					{ name: "Custom hotkeys", desc: TEXT.keysNote },
				],
			},
		];
	}

	getControlValue(key: string): unknown {
		return key === "fuzzy" ? this.plugin.settings.fuzzy : key === "excluded" ? this.plugin.settings.excluded : undefined;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		if (key === "fuzzy" && typeof value === "boolean") this.plugin.settings.fuzzy = value;
		else if (key === "excluded" && typeof value === "string") this.plugin.settings.excluded = value;
		else return;
		await this.plugin.saveSettings();
		if (key === "excluded") this.plugin.applyExclusions();
	}

	private async clearRecent(): Promise<void> {
		this.plugin.settings.recent = [];
		await this.plugin.saveSettings();
	}

	/** Fallback for Obsidian versions before 1.13, which don't read the definitions above. */
	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName(TEXT.fuzzyName)
			.setDesc(TEXT.fuzzyDesc)
			.addToggle((t) => t.setValue(this.plugin.settings.fuzzy).onChange((v) => this.setControlValue("fuzzy", v)));

		new Setting(containerEl)
			.setName(TEXT.excludedName)
			.setDesc(TEXT.excludedDesc)
			.addTextArea((t) => {
				t.setValue(this.plugin.settings.excluded).onChange((v) => this.setControlValue("excluded", v));
				t.inputEl.rows = 4;
			});

		new Setting(containerEl)
			.setName(TEXT.recentName)
			.setDesc(TEXT.recentDesc)
			.addButton((b) => b.setButtonText("Clear").onClick(() => void this.clearRecent()));

		if (Platform.isPhone) return;
		new Setting(containerEl).setName(TEXT.keysHeading).setHeading();
		for (const [key, what] of KEYS) new Setting(containerEl).setName(what).setDesc(key);
		new Setting(containerEl).setName("Custom hotkeys").setDesc(TEXT.keysNote);
	}
}
