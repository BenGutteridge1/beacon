import { buildFile, type BuildOptions } from "../text/blocks";
import { fold } from "../text/fold";
import type { FileEntry } from "./engine";

export interface EntryMeta {
	tags?: string[];
	props?: Record<string, unknown>;
	mtime?: number;
}

function valueText(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (Array.isArray(value)) return value.map(valueText).join(" ");
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return JSON.stringify(value) ?? "";
}

/** Build a searchable entry from a note's path and text. Pure: no Obsidian APIs. */
export function makeEntry(path: string, source: string, meta: EntryMeta = {}, options: BuildOptions = {}): FileEntry {
	const slash = path.lastIndexOf("/");
	const name = path.slice(slash + 1);
	const basename = name.replace(/\.md$/i, "");
	const props = new Map<string, string>();
	for (const [key, value] of Object.entries(meta.props ?? {})) props.set(fold(key), fold(valueText(value)));
	return {
		path,
		basename,
		folder: slash >= 0 ? path.slice(0, slash) : "",
		titleFold: fold(basename),
		pathFold: fold(path),
		mtime: meta.mtime ?? 0,
		tags: (meta.tags ?? []).map((t) => fold(t.replace(/^#/, ""))),
		props,
		data: buildFile(source, options),
	};
}
