import { F_BOLD, F_CODE, F_COMMENT, F_HIGHLIGHT, F_ITALIC, F_LINK, F_MATH, F_STRIKE, F_TAG } from "../text/project";
import { MARK_EXACT, MARK_FUZZY, type Piece, type Snippet } from "../search/snippet";
import type { Range } from "../search/engine";

/** Line icons drawn on a 24-unit grid, matching the design canvas. */
export const ICONS = {
	note: ["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", "M14 2v4a2 2 0 0 0 2 2h4M8 13h8M8 17h5"],
	file: ["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", "M14 2v4a2 2 0 0 0 2 2h4"],
	vault: ["m16 6 4 14M12 6v14M8 8v12M4 4v16"],
	search: ["M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14z", "m20 20-4-4"],
	fuzzy: ["M3 9.5c3-3 6-3 9 0s6 3 9 0M3 15.5c3-3 6-3 9 0s6 3 9 0"],
	sort: ["m3 16 4 4 4-4M7 20V4M11 4h10M11 8h7M11 12h4"],
	relevance: ["M2 20h.01M7 20v-4M12 20v-8M17 20V8M22 4v16"],
	position: ["M10 12h11M10 18h11M10 6h11M4 10h2M4 6h1v4M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"],
	modified: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z", "M12 7v5l3 2"],
	name: ["m3 16 4 4 4-4M7 20V4M20 8h-5M15 10V6.5a2.5 2.5 0 0 1 5 0V10M15 14h5l-5 6h5"],
	folder: ["M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z"],
	recent: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z", "M12 7v5l3 2"],
} as const;

export type IconName = keyof typeof ICONS;

export function icon(parent: HTMLElement, name: IconName, cls = "beacon-icon"): SVGSVGElement {
	const svg = parent.createSvg("svg", {
		cls: cls.split(/\s+/).filter((c) => c.length > 0),
		attr: {
			viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
			"stroke-width": "1.9", "stroke-linecap": "round", "stroke-linejoin": "round",
			"aria-hidden": "true",
		},
	});
	for (const d of ICONS[name]) svg.createSvg("path", { attr: { d } });
	return svg;
}

export function setIconTo(svgHost: HTMLElement, name: IconName, cls = "beacon-icon"): void {
	svgHost.empty();
	icon(svgHost, name, cls);
}

let labelSeq = 0;

/**
 * A label for screen readers that is not an `aria-label`: Obsidian turns every
 * aria-label into a hover tooltip, and the design has none.
 */
export function hiddenLabel(target: HTMLElement, text: string): HTMLElement {
	const id = `beacon-label-${++labelSeq}`;
	const span = target.createSpan({ cls: "beacon-sr", text });
	span.id = id;
	target.setAttribute("aria-labelledby", id);
	return span;
}

const FLAG_CLASSES: [number, string][] = [
	[F_BOLD, "is-bold"], [F_ITALIC, "is-italic"], [F_STRIKE, "is-strike"], [F_HIGHLIGHT, "is-highlight"],
	[F_CODE, "is-code"], [F_LINK, "is-link"], [F_TAG, "is-tag"], [F_COMMENT, "is-comment"], [F_MATH, "is-code"],
];

function renderPiece(parent: HTMLElement, piece: Piece): void {
	const classes: string[] = [];
	for (const [flag, cls] of FLAG_CLASSES) if (piece.flags & flag) classes.push(cls);
	if (piece.mark === MARK_EXACT) classes.push("beacon-mark");
	else if (piece.mark === MARK_FUZZY) classes.push("beacon-mark", "is-fuzzy");
	if (classes.length === 0) parent.appendText(piece.text);
	else parent.createSpan({ cls: classes.join(" "), text: piece.text });
}

export function renderSnippet(parent: HTMLElement, snippet: Snippet): void {
	if (snippet.leading) parent.appendText("…");
	for (const piece of snippet.pieces) renderPiece(parent, piece);
	if (snippet.trailing) parent.appendText("…");
}

/** Plain text with marked ranges (headings, recent queries). */
export function renderMarked(parent: HTMLElement, text: string, ranges: Range[]): void {
	let i = 0;
	for (const r of ranges) {
		if (r.s > i) parent.appendText(text.slice(i, r.s));
		parent.createSpan({ cls: r.fuzzy ? "beacon-mark is-fuzzy" : "beacon-mark", text: text.slice(r.s, r.e) });
		i = r.e;
	}
	if (i < text.length) parent.appendText(text.slice(i));
}

export function relativeTime(mtime: number, now = Date.now()): string {
	const diff = now - mtime;
	const minute = 60_000;
	const hour = 60 * minute;
	if (diff < minute) return "Just now";
	if (diff < hour) return `${Math.floor(diff / minute)} min ago`;
	const today = new Date(now);
	today.setHours(0, 0, 0, 0);
	if (mtime >= today.getTime()) return `${Math.floor(diff / hour)} h ago`;
	if (mtime >= today.getTime() - 24 * hour) return "Yesterday";
	const date = new Date(mtime);
	const sameYear = date.getFullYear() === today.getFullYear();
	return date.toLocaleDateString(undefined, sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}
