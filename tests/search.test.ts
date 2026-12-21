import { test } from "node:test";
import assert from "node:assert/strict";
import { makeEntry } from "../src/search/entry";
import { PreparedQuery, type FileEntry, type Hit } from "../src/search/engine";
import { parseQuery } from "../src/search/query";
import { buildSnippet } from "../src/search/snippet";
import { buildFile, projectBlock } from "../src/text/blocks";
import { readSettings } from "../src/settings-data";
import { project, F_BOLD, F_LINK } from "../src/text/project";

function words(entry: FileEntry): Map<string, number> {
	const vocab = new Map<string, number>();
	const re = /[\p{L}\p{N}_]+(?:['-][\p{L}\p{N}_]+)*/gu;
	for (const m of entry.data.fold.matchAll(re)) vocab.set(m[0], 1);
	return vocab;
}

function search(entry: FileEntry, q: string, fuzzy = false): Hit[] {
	const query = parseQuery(q);
	assert.equal(query.error, undefined, `query error for ${q}`);
	const prepared = new PreparedQuery(query, { fuzzy, vocabulary: words(entry), totalFiles: 1 });
	return prepared.searchFile(entry);
}

function marked(hit: Hit): string[] {
	return hit.ranges.map((r) => hit.block.plain.slice(r.s, r.e));
}

// Built like the passage in the Tester vault: one long Markdown link whose text has bold,
// quotes and a hyphenated word far from the start, then the same word written three ways.
const LONG = "[The **saving** of the **saving power** is to bring forth an entity into its **essence** where **essence** means **unconcealment** which is **truth** as **establishment**. **Essence** means this where **essence** is coming to **presence** of an entity, which has the same meaning as 'to last or **endure**', shared with the Greeks also. **Essence** is not a **'what-ness'** but a **'how-ness'** where **essence** has its being as an **essencing**.](Technology.md#^hyekyAmj) This **essencing** that [**endures** or **preserves**](Question%20Concerning%20Technology.pdf#page=29&selection=120,0,134,1|Question) is what makes it possible.";
const NOTE = [
	"# Tester",
	"",
	"> [!note] A callout",
	"> %%> i am writing somthing %%",
	"> This is my introductory paragraph:",
	"",
	LONG,
	"[^1]: ",
	"",
	"what-ness",
	"",
	"**'what-ness'**",
	"",
	"[**'what-ness'**](asd)",
].join("\n");

test("what-ness is found inside a long link paragraph, bold, plain and linked", () => {
	const entry = makeEntry("Tester.md", NOTE);
	const hits = search(entry, "what-ness");
	assert.equal(hits.length, 4, hits.map((h) => h.block.plain.slice(0, 40)).join(" | "));
	for (const hit of hits) assert.deepEqual(marked(hit), ["what-ness"]);
	const long = hits[0];
	assert.ok(long.block.plain.startsWith("The saving of the saving power"));
	assert.ok(!long.block.plain.includes("**"), "markdown markers are not part of the text");
	assert.ok(!long.block.plain.includes("Technology.md"), "link targets are not part of the text");
});

test("the snippet of a long paragraph starts near the match", () => {
	const entry = makeEntry("Tester.md", NOTE);
	const hit = search(entry, "what-ness")[0];
	const p = projectBlock(entry.data, hit.block);
	const snip = buildSnippet(p.plain, p.flags, hit.ranges);
	assert.ok(snip.leading, "the window does not start at the paragraph's start");
	const text = snip.pieces.map((x) => x.text).join("");
	const at = text.indexOf("what-ness");
	assert.ok(at >= 0 && at < 45, `match at ${at} in "${text}"`);
	const mark = snip.pieces.find((x) => x.mark === 1);
	assert.equal(mark?.text, "what-ness");
	assert.ok((mark?.flags ?? 0) & F_BOLD && (mark?.flags ?? 0) & F_LINK, "keeps bold + link styling");
});

test("the source map points back at the exact source characters", () => {
	const entry = makeEntry("Tester.md", NOTE);
	const hit = search(entry, "what-ness")[0];
	const p = projectBlock(entry.data, hit.block);
	const r = hit.ranges[0];
	const from = p.map[r.s];
	const to = p.map[r.e - 1] + 1;
	assert.equal(entry.data.source.slice(from, to), "what-ness");
});

test("quoted phrases match whole words in order across formatting", () => {
	const entry = makeEntry("a.md", "Being-in-the-world is **care** itself.\n\nThe world of care.\n\ncareful words");
	assert.equal(search(entry, '"care"').length, 2);
	assert.equal(search(entry, '"is care itself"').length, 1);
	assert.equal(search(entry, '"care itself is"').length, 0);
});

test("all terms must be in the same block, or in the headings above it", () => {
	const entry = makeEntry("a.md", "# Search design\n\n## Index\n\nThe index keeps one entry per block.\n\n## Other\n\nSearch is fast.\n\nAn index here.");
	const hits = search(entry, "search index");
	const texts = hits.map((h) => h.block.plain);
	assert.ok(texts.includes("The index keeps one entry per block."), texts.join(" | "));
	assert.ok(texts.includes("Index"), "the heading itself matches via its parent heading");
	const inBlock = hits.find((h) => h.block.plain.startsWith("The index"));
	assert.ok(inBlock && inBlock.crumbs.size === 1, "search is highlighted in the path");
});

test("exclusions, OR, regex and operators", () => {
	const entry = makeEntry("Projects/Atlas.md", "- [ ] draft the plan\n- [x] review the plan\n\nThe roadmap is final.\n\nA roadmap draft.", { tags: ["#project"] });
	assert.equal(search(entry, "roadmap -draft").length, 1);
	assert.equal(search(entry, "final OR review").length, 2);
	assert.equal(search(entry, "/road\\w+ is/").length, 1);
	assert.equal(search(entry, "task-todo:plan").length, 1);
	assert.equal(search(entry, "task-done:*").length, 1);
	assert.equal(search(entry, "tag:project roadmap").length, 2);
	assert.equal(search(entry, "tag:other roadmap").length, 0);
	assert.equal(search(entry, "path:projects final").length, 1);
	assert.equal(search(entry, "file:atlas").length, 1, "file-only query gives the note once");
	assert.equal(search(entry, "match-case:The").length, 1);
});

test("syntax errors become short hints", () => {
	assert.equal(parseQuery('"search index').error, "Close the quote");
	assert.equal(parseQuery("/abc").error, "Close the pattern");
	assert.equal(parseQuery("/a(b/").error, "Check the pattern");
	assert.equal(parseQuery("a/b").error, undefined);
});

test("fuzzy finds typos but not scattered letters", () => {
	const entry = makeEntry("a.md", "The search index keeps blocks.\n\nSomething else entirely.\n\nSmooth sailing.");
	assert.equal(search(entry, "serch indx", true).length, 1);
	assert.equal(search(entry, "somrth", true).length, 0, "somrth is not something");
	assert.equal(search(entry, "serch indx", false).length, 0);
	const hit = search(entry, "serch", true)[0];
	assert.ok(hit.fuzzy && hit.ranges[0].fuzzy);
});

test("accents, case and curly quotes fold", () => {
	const entry = makeEntry("a.md", "Café “quoted” Dasein’s being");
	assert.equal(search(entry, "cafe").length, 1);
	assert.equal(search(entry, '"dasein\'s"').length, 1);
	assert.equal(search(entry, "DASEIN").length, 1);
});

test("projection handles wikilinks, embeds, tags, code, comments and block ids", () => {
	const src = "See [[Note#Part|the part]] and [[Other]] with `code *x*` #tag ==hi== ~~old~~ ^abc123";
	const p = project(src, [0, src.length]);
	assert.equal(p.plain, "See the part and Other with code *x* #tag hi old");
});

test("excalidraw data and frontmatter are skipped; headings form paths", () => {
	const entry = makeEntry("a.md", "---\ntitle: x\n---\n# A\n## B\ntext one\n# Excalidraw Data\n## Text Elements\nhidden\n# C\ntext two");
	const plains = entry.data.blocks.map((b) => b.plain);
	assert.deepEqual(plains, ["A", "B", "text one", "C", "text two"]);
	const textOne = entry.data.blocks[2];
	assert.deepEqual(entry.data.paths[textOne.path].map((h) => entry.data.headings[h].plain), ["A", "B"]);
});

// Shaped like "(Original) When Man Becomes God" in the Tester vault: an Excalidraw note whose
// writing is ordinary Markdown above the drawing's data.
const DRAWING = [
	"---",
	"excalidraw-plugin: parsed",
	"---",
	"# Notes",
	"- Cherishing is the saving power.",
	"# Modern Technology",
	"## Transhumanism",
	"Enframing reveals the world as standing-reserve.",
	"# Excalidraw Data",
	"",
	"## Text Elements",
	"Technicity ^pvKMnYBO",
	"",
	"The Transhumanist World View ^R0B8M1t7",
	"",
	"## Element Links",
	"R0B8M1t7: [[Technology]]",
	"",
	"%%",
	"## Drawing",
	"```compressed-json",
	"N4KAkARALgngDgUwgLgAQQQDwMYEMA2AlgCYBOuA7hADTgQBuCpAzoQPYB2KqATLZMzYBXUtiRoIACyhQ4zZAHoFAc0JRJQgEYA6bGwC2CgF7N6hbEcK4Om",
	"```",
	"%%",
].join("\n");

test("an Excalidraw note's own Markdown and its canvas text are both searched", () => {
	const entry = makeEntry("When Man Becomes God.md", DRAWING, {}, { excalidraw: true, canvasText: true });
	const plains = entry.data.blocks.map((b) => b.plain);
	assert.deepEqual(plains, [
		"Notes", "Cherishing is the saving power.", "Modern Technology", "Transhumanism",
		"Enframing reveals the world as standing-reserve.", "Technicity", "The Transhumanist World View",
	]);
	assert.equal(search(entry, "standing-reserve").length, 1);
	assert.equal(search(entry, "technicity").length, 1);
	assert.equal(search(entry, "compressed").length, 0);
	assert.equal(search(entry, "N4KAkARALgngDgUwgLgAQQQDwMYEMA2AlgCYBOuA7hADTgQBuCpAzoQPYB2KqATLZMzYBXUtiRoIACyhQ4zZAHoFAc0JRJQgEYA6bGwC2CgF7N6hbEcK4Om").length, 0);
	// Headings above the data form paths; canvas words sit outside them.
	const enframing = entry.data.blocks[4];
	assert.deepEqual(entry.data.paths[enframing.path].map((h) => entry.data.headings[h].plain), ["Modern Technology", "Transhumanism"]);
	assert.deepEqual(entry.data.paths[entry.data.blocks[5].path], []);
	assert.deepEqual(entry.data.headings.map((h) => h.plain), ["Notes", "Modern Technology", "Transhumanism"]);
});

test("older drawings with top-level Text Elements and Drawing sections", () => {
	const old = "---\nexcalidraw-plugin: parsed\n---\n# Text Elements\nOn the canvas ^abc123\n# Drawing\n```json\n{\"type\":\"excalidraw\"}\n```";
	const plains = makeEntry("old.md", old, {}, { excalidraw: true, canvasText: true }).data.blocks.map((b) => b.plain);
	assert.deepEqual(plains, ["On the canvas"]);
});

test("Exclude Excalidraw data leaves out the canvas words but keeps the note's own writing", () => {
	const entry = makeEntry("When Man Becomes God.md", DRAWING, {}, { excalidraw: true, canvasText: false });
	assert.equal(search(entry, "technicity").length, 0);
	assert.equal(search(entry, "standing-reserve").length, 1);
});

test("the heading navigator can list the Excalidraw data headings", () => {
	const shown = buildFile(DRAWING, { excalidraw: true, dataHeadings: true });
	assert.deepEqual(shown.headings.map((h) => h.plain), [
		"Notes", "Modern Technology", "Transhumanism", "Excalidraw Data", "Text Elements", "Element Links", "Drawing",
	]);
	assert.equal(shown.headings.every((h) => h.block >= 0), true);
	const hidden = buildFile(DRAWING, { excalidraw: true });
	assert.deepEqual(hidden.headings.map((h) => h.plain), ["Notes", "Modern Technology", "Transhumanism"]);
});

test("Exclude heading matches drops heading hits but headings still lead to the text under them", () => {
	const entry = makeEntry("a.md", "# Beauty of things\nThe cherry blossom falls.\n# Other\nbeauty in passing");
	const find = (q: string, skipHeadings: boolean): string[] => {
		const prepared = new PreparedQuery(parseQuery(q), { fuzzy: false, vocabulary: words(entry), totalFiles: 1, skipHeadings });
		return prepared.searchFile(entry).map((h) => h.block.plain);
	};
	// A word in a heading also finds the text under that heading.
	assert.deepEqual(find("beauty", false), ["Beauty of things", "The cherry blossom falls.", "beauty in passing"]);
	assert.deepEqual(find("beauty", true), ["The cherry blossom falls.", "beauty in passing"]);
	assert.deepEqual(find("beauty blossom", true), ["The cherry blossom falls."]);
});

test("1.5 settings carry over", () => {
	const s = readSettings({ defaultScope: "file", excludeExcalidrawData: true, excludeExcalidrawDataFromHeadings: true, excludeHeadingMatches: true, blurBackground: true, excludedFiles: "Archive/" });
	assert.equal(s.defaultScope, "note");
	assert.equal(s.excludeExcalidrawData, true);
	assert.equal(s.excludeExcalidrawDataFromHeadings, true);
	assert.equal(s.excludeHeadingMatches, true);
	assert.equal(s.blur, false);
	assert.equal(s.excluded, "Archive/");
	assert.equal(readSettings({ defaultScope: "vault" }).defaultScope, "vault");
});

test("tables, lists, quotes and code each become blocks", () => {
	const entry = makeEntry("a.md", "| a | b |\n|---|---|\n| one | two |\n\n- item one\n  continued\n- item two\n\n> quoted\n> more\n\n```js\nconst x = 1;\n```");
	const plains = entry.data.blocks.map((b) => `${b.kind}:${b.plain}`);
	assert.deepEqual(plains, ["table:a b", "table:one two", "li:item one continued", "li:item two", "quote:quoted more", "code:const x = 1;"]);
});

import { roomBelow } from "../src/ui/viewport";

test("mobile list room stops at the nearest edge: keyboard, toolbar or view", () => {
	// Bar ends at 100; keyboard top at 500, toolbar at 456, view bottom at 800.
	assert.equal(roomBelow(106, [800, 900, 500, 456]), 342);
	// With no keyboard the view bottom is the limit.
	assert.equal(roomBelow(106, [800, 900]), 686);
	// Never collapses below the minimum, and ignores missing edges.
	assert.equal(roomBelow(400, [410, NaN, 0]), 120);
	assert.equal(roomBelow(100, []), 120);
});
