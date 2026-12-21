import { Platform, PluginSettingTab, Setting, type App, type SettingDefinitionItem } from "obsidian";
import type BeaconPlugin from "./main";
import { TOGGLES, type DefaultScope, type ToggleKey } from "./settings-data";

export { DEFAULT_SETTINGS, readSettings, type BeaconSettings, type DefaultScope } from "./settings-data";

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
	searchHeading: "Search",
	scopeName: "Default scope",
	scopeDesc: "Where the ribbon button and the Open search command start. Tab switches at any time.",
	blurName: "Blur background",
	blurDesc: "Blur the note behind the search bar while it's open.",
	fuzzyName: "Fuzzy matching",
	fuzzyDesc: "Also find words with a typo or two. Exact matches always rank first.",
	headingMatchesName: "Exclude heading matches",
	headingMatchesDesc: "Don't list matches on heading lines. Headings still show as the path above a match, and words in a heading still find the text under it.",
	excludedName: "Excluded paths",
	excludedDesc: "One folder, path or pattern per line, such as Templates or Archive/**/*.md. These notes are never searched.",
	recentName: "Recent searches",
	recentDesc: "Shown when the search bar opens empty.",
	drawingHeading: "Excalidraw",
	dataName: "Exclude Excalidraw data",
	dataDesc: "Leave out a drawing's Excalidraw Data section, including the words on its canvas. The drawing's encoded data is never searched.",
	dataHeadingsName: "Exclude Excalidraw data from the heading navigator",
	dataHeadingsDesc: "Hide the Excalidraw Data heading and the headings under it.",
	keysHeading: "Keys in the search bar",
	keysNote: "Every action is also a command, so you can give it your own hotkey in Settings › Hotkeys.",
};

const SCOPES: Record<DefaultScope, string> = { note: "This note", vault: "The vault" };

type SettingKey = ToggleKey | "defaultScope" | "excluded";

export class BeaconSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: BeaconPlugin) {
		super(app, plugin);
	}

	/** Obsidian 1.13 and later: drawn by Obsidian and included in settings search. */
	getSettingDefinitions(): SettingDefinitionItem<SettingKey>[] {
		const toggle = (key: ToggleKey, name: string, desc: string) => ({ name, desc, control: { type: "toggle" as const, key } });
		return [
			{
				type: "group",
				heading: TEXT.searchHeading,
				items: [
					{ name: TEXT.scopeName, desc: TEXT.scopeDesc, control: { type: "dropdown", key: "defaultScope", options: SCOPES } },
					toggle("blur", TEXT.blurName, TEXT.blurDesc),
					toggle("fuzzy", TEXT.fuzzyName, TEXT.fuzzyDesc),
					toggle("excludeHeadingMatches", TEXT.headingMatchesName, TEXT.headingMatchesDesc),
					{ name: TEXT.excludedName, desc: TEXT.excludedDesc, control: { type: "textarea", key: "excluded", rows: 4 } },
					{
						name: TEXT.recentName,
						desc: TEXT.recentDesc,
						render: (setting) => {
							setting.addButton((b) => b.setButtonText("Clear").onClick(() => void this.clearRecent()));
						},
					},
				],
			},
			{
				type: "group",
				heading: TEXT.drawingHeading,
				items: [
					toggle("excludeExcalidrawData", TEXT.dataName, TEXT.dataDesc),
					toggle("excludeExcalidrawDataFromHeadings", TEXT.dataHeadingsName, TEXT.dataHeadingsDesc),
				],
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
		const settings = this.plugin.settings;
		if (key === "defaultScope" || key === "excluded") return settings[key];
		if ((TOGGLES as readonly string[]).includes(key)) return settings[key as ToggleKey];
		return undefined;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings;
		if (key === "defaultScope" && (value === "note" || value === "vault")) settings.defaultScope = value;
		else if (key === "excluded" && typeof value === "string") settings.excluded = value;
		else if ((TOGGLES as readonly string[]).includes(key) && typeof value === "boolean") settings[key as ToggleKey] = value;
		else return;
		await this.plugin.saveSettings();
		if (key === "excluded") this.plugin.applyExclusions();
		if (key === "excludeExcalidrawData") this.plugin.applyCanvasText();
	}

	private async clearRecent(): Promise<void> {
		this.plugin.settings.recent = [];
		await this.plugin.saveSettings();
	}

	/** Fallback for Obsidian versions before 1.13, which don't read the definitions above. */
	display(): void {
		const { containerEl } = this;
		const settings = this.plugin.settings;
		containerEl.empty();
		const toggle = (key: ToggleKey, name: string, desc: string): void => {
			new Setting(containerEl).setName(name).setDesc(desc)
				.addToggle((t) => t.setValue(settings[key]).onChange((v) => this.setControlValue(key, v)));
		};

		new Setting(containerEl).setName(TEXT.searchHeading).setHeading();
		new Setting(containerEl)
			.setName(TEXT.scopeName)
			.setDesc(TEXT.scopeDesc)
			.addDropdown((d) => d.addOptions(SCOPES).setValue(settings.defaultScope).onChange((v) => this.setControlValue("defaultScope", v)));
		toggle("blur", TEXT.blurName, TEXT.blurDesc);
		toggle("fuzzy", TEXT.fuzzyName, TEXT.fuzzyDesc);
		toggle("excludeHeadingMatches", TEXT.headingMatchesName, TEXT.headingMatchesDesc);
		new Setting(containerEl)
			.setName(TEXT.excludedName)
			.setDesc(TEXT.excludedDesc)
			.addTextArea((t) => {
				t.setValue(settings.excluded).onChange((v) => this.setControlValue("excluded", v));
				t.inputEl.rows = 4;
			});
		new Setting(containerEl)
			.setName(TEXT.recentName)
			.setDesc(TEXT.recentDesc)
			.addButton((b) => b.setButtonText("Clear").onClick(() => void this.clearRecent()));

		new Setting(containerEl).setName(TEXT.drawingHeading).setHeading();
		toggle("excludeExcalidrawData", TEXT.dataName, TEXT.dataDesc);
		toggle("excludeExcalidrawDataFromHeadings", TEXT.dataHeadingsName, TEXT.dataHeadingsDesc);

		if (Platform.isPhone) return;
		new Setting(containerEl).setName(TEXT.keysHeading).setHeading();
		for (const [key, what] of KEYS) new Setting(containerEl).setName(what).setDesc(key);
		new Setting(containerEl).setName("Custom hotkeys").setDesc(TEXT.keysNote);
	}
}
