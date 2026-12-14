import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import type { MarkdownView } from "obsidian";

export interface SourceRange { from: number; to: number }

interface MatchState { ranges: SourceRange[]; current: number }

const setMatches = StateEffect.define<MatchState | null>();

const faint = Decoration.mark({ class: "beacon-editor-match" });
const solid = Decoration.mark({ class: "beacon-editor-match is-current" });

const field = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(deco, tr) {
		let next = deco.map(tr.changes);
		for (const e of tr.effects) {
			if (!e.is(setMatches)) continue;
			if (!e.value) { next = Decoration.none; continue; }
			const len = tr.state.doc.length;
			const marks = e.value.ranges
				.map((r, i) => ({ from: Math.min(r.from, len), to: Math.min(r.to, len), i }))
				.filter((r) => r.to > r.from)
				.sort((a, b) => a.from - b.from || a.to - b.to)
				.map((r) => (r.i === e.value?.current ? solid : faint).range(r.from, r.to));
			next = Decoration.set(marks, true);
		}
		return next;
	},
	provide: (f) => EditorView.decorations.from(f),
});

export const highlightExtension: Extension = field;

export function editorViewOf(view: MarkdownView): EditorView | null {
	const cm = (view.editor as unknown as { cm?: EditorView }).cm;
	return cm instanceof EditorView ? cm : null;
}

export function showMatches(view: MarkdownView, ranges: SourceRange[], current: number, scroll: boolean): void {
	const cm = editorViewOf(view);
	if (!cm) return;
	const effects: StateEffect<unknown>[] = [setMatches.of({ ranges, current })];
	const target = ranges[current];
	if (scroll && target) effects.push(EditorView.scrollIntoView(Math.min(target.from, cm.state.doc.length), { y: "center" }));
	cm.dispatch({ effects });
}

export function scrollEditorTo(view: MarkdownView, offset: number): void {
	const cm = editorViewOf(view);
	if (!cm) return;
	cm.dispatch({ effects: EditorView.scrollIntoView(Math.min(offset, cm.state.doc.length), { y: "center" }) });
}

export function clearMatches(view: MarkdownView): void {
	const cm = editorViewOf(view);
	if (!cm) return;
	cm.dispatch({ effects: setMatches.of(null) });
}
