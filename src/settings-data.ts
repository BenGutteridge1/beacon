import type { NoteSort, VaultSort } from "./search/results";

export type DefaultScope = "note" | "vault";

export interface BeaconSettings {
	defaultScope: DefaultScope;
	blur: boolean;
	fuzzy: boolean;
	excludeHeadingMatches: boolean;
	excludeExcalidrawData: boolean;
	excludeExcalidrawDataFromHeadings: boolean;
	sortNote: NoteSort;
	sortVault: VaultSort;
	headingDepth: number;
	excluded: string;
	recent: string[];
}

export const DEFAULT_SETTINGS: BeaconSettings = {
	defaultScope: "note",
	blur: false,
	fuzzy: false,
	excludeHeadingMatches: false,
	excludeExcalidrawData: false,
	excludeExcalidrawDataFromHeadings: false,
	sortNote: "relevance",
	sortVault: "relevance",
	headingDepth: 6,
	excluded: "",
	recent: [],
};

const NOTE_SORTS: NoteSort[] = ["relevance", "position"];
const VAULT_SORTS: VaultSort[] = ["relevance", "modified", "name", "folder"];

/** On/off settings, by key. 1.5 used the same names for the three exclusions, so they carry over. */
export const TOGGLES = ["blur", "fuzzy", "excludeHeadingMatches", "excludeExcalidrawData", "excludeExcalidrawDataFromHeadings"] as const;
export type ToggleKey = (typeof TOGGLES)[number];

/** Read saved data, keeping only values this version understands. */
export function readSettings(raw: unknown): BeaconSettings {
	const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const s: BeaconSettings = { ...DEFAULT_SETTINGS, recent: [] };
	for (const key of TOGGLES) if (typeof data[key] === "boolean") s[key] = data[key];
	// 1.5 called this note's scope "file".
	if (data.defaultScope === "vault") s.defaultScope = "vault";
	if (NOTE_SORTS.includes(data.sortNote as NoteSort)) s.sortNote = data.sortNote as NoteSort;
	if (VAULT_SORTS.includes(data.sortVault as VaultSort)) s.sortVault = data.sortVault as VaultSort;
	if ([2, 3, 4, 6].includes(data.headingDepth as number)) s.headingDepth = data.headingDepth as number;
	if (typeof data.excluded === "string") s.excluded = data.excluded;
	else if (typeof data.excludedFiles === "string") s.excluded = data.excludedFiles;
	if (Array.isArray(data.recent)) s.recent = data.recent.filter((q): q is string => typeof q === "string").slice(0, 8);
	return s;
}
