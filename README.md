# Beacon for Obsidian

Beacon is a compact search bar for Obsidian. It floats over the note you're working in and searches either that note or the whole vault. A separate heading navigator lets you jump around the note's outline. Colours come from your theme and accent colour.

![Beacon searching the vault, with results grouped by note](./assets/vault-search-dark.png)

## Search

Run **Beacon: Search this note** or **Beacon: Search the vault**, or **Beacon: Open search** to start in your default scope. The bar opens centred at the top of the note, in three parts:

- **Scope bubble** on the left: switches between this note and the vault. **Tab** does the same.
- **Search field** in the middle: shows the match count and has a fuzzy-matching toggle.
- **Sort bubble** on the right: opens the sort menu.

The field only ever holds what you typed. Switching scope never adds a path or folder to the query.

![Searching the current note: each match shows its heading path, and the selected one is highlighted in the note](./assets/note-search-dark.png)

- **Note results** show the heading path above each match and its line number. Every match is highlighted in the note, the selected one most strongly. The note stays where you are until you open a result.
- **Vault results** are grouped by note, with the note's folder, when it was last changed, and how many matches it has. Each note shows two matches at first; press **↓** to load the rest.
- **Previews** keep bold, italics, links, tags and code from the note. The window starts at the match, so a match deep inside a long paragraph is still visible.
- **Opening a result** selects the exact match in the note. **⌘/Ctrl+Enter** opens it in a new tab.
- **Empty search** shows your recent searches.
- **No match in the note**: Beacon offers to search the vault and says how many matches are there.
- **Unfinished syntax**, such as an open quote, is pointed out instead of returning wrong results.

Matching ignores letter case, accents, curly quotes and hyphen variants. Bold, links, aliases and other formatting don't hide a match, so `what-ness` is found in all of these: `what-ness`, `**what-ness**`, `[what-ness](url)`, and inside `[[note|what-ness]]`.

### Sorting

- **Note results:** Relevance or Position in note.
- **Vault results:** Relevance, Recently modified, Name A–Z or Folder.

Each scope remembers its own sort order across restarts.

![The sort menu for vault results](./assets/sort-menu-dark.png)

### Fuzzy matching

When fuzzy matching is on, Beacon also finds words with a typo or two. It only uses real words from your vault, and the first letter must match, so you don't get unrelated results. Fuzzy matches have a dotted underline, and the count says "fuzzy".

## Heading navigator

Run **Beacon: Open heading navigator**. A panel opens on the right of the note with the note's headings, indented by level.

![The heading navigator docked on the right of the note](./assets/headings-dark.png)

- A gold dot marks the heading your cursor is under, and it starts selected.
- Type to filter. The headings above each match stay visible, dimmed, so you can see where it sits.
- The **H2 / H3 / H4 / All** chip sets how deep the outline goes, and Beacon remembers it.
- **↑↓** move through the headings. The note stays where you are until **Enter** or a click jumps to the one you chose.
- **Esc** or a click outside closes the panel.

## Light mode

Beacon takes its colours from your theme, so it fits in light mode too.

![Vault search in light mode](./assets/vault-search-light.png)

![The heading navigator in light mode](./assets/headings-light.png)

## Keys

| Key | In the search bar |
| --- | --- |
| `↑` `↓` | Move through results |
| `Enter` | Open the selected result |
| `⌘/Ctrl+Enter` | Open in a new tab |
| `Tab` | Switch between this note and the vault |
| `⌥⌘S` / `Alt+Ctrl+S` | Next sort order |
| `⌥⌘Z` / `Alt+Ctrl+Z` | Fuzzy matching on or off |
| `Esc` | Close the sort menu, then the bar |

Every action is also a command, so you can give it any hotkey under **Settings → Hotkeys**. Commands have no default hotkeys.

## Query syntax

| Syntax | Meaning |
| --- | --- |
| `atlas plan` | Both words, in the same paragraph, list item, heading or table row (heading paths count too) |
| `"project atlas"` | Exact phrase |
| `"atlas"` | Whole word only |
| `atlas OR roadmap` | Either side |
| `atlas -draft` | Leave out matches containing `draft` |
| `/atlas\s+plan/i` | Regular expression |
| `file:Atlas` | Note name contains `Atlas` |
| `path:Research` | Note path contains `Research` |
| `tag:project` | Note has the tag `#project` |
| `[status:active]` | Note property `status` is `active` |
| `section:Findings` | Inside a section whose heading contains `Findings` |
| `task:` `task-todo:` `task-done:` | Tasks, open tasks, finished tasks |
| `match-case:Atlas` | Case-sensitive match |
| `content:atlas` `line:atlas` | Match in the text only |
| `path:/Daily.*2026/` | Regular expression inside an operator |

## Settings

**Search**

- **Default scope**: this note or the vault. It sets where the ribbon button and **Beacon: Open search** start.
- **Blur background**: blur the note behind the search bar while it's open.
- **Fuzzy matching** on or off.
- **Exclude heading matches**: don't list matches on heading lines. Headings still show as the path above a match.
- **Excluded paths**: one folder, path or glob per line, such as `Templates` or `Archive/**/*.md`. These notes are never searched.
- **Clear recent searches**.

**Excalidraw**

An Excalidraw note's own writing is searched like any note. The words on its canvas are searched too, and its encoded drawing data never is.

- **Exclude Excalidraw data**: leave out the drawing's Excalidraw Data section, including the words on the canvas.
- **Exclude Excalidraw data from the heading navigator**: hide the Excalidraw Data heading and the headings under it.

## Performance

Beacon builds its vault index in the background, in short slices so typing never stalls. It then updates the index note by note as you edit. An unfinished search is cancelled as soon as you type again, and long result lists render as you scroll. Searching the current note always uses the live editor text.

## Install manually

Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/BenGutteridge1/beacon/releases/latest). Put them in `<vault>/.obsidian/plugins/vault-searchlight/`, then enable **Beacon** under **Settings → Community plugins**.

Each release file has a build attestation you can check with `gh attestation verify <file> --repo BenGutteridge1/beacon`.

## Development

```bash
npm install
npm test
npm run lint
npm run build
```

## License

MIT
