# Proposal: search shortcuts

Status: proposal, not started.

Tabspoon keeps its own list of search shortcuts, because no extension can read or change Chrome's search engines. You edit the list as text in a third buffer with `:e search` and `:w`. You use it from the address bar by typing `s` and a space. Suggestions appear as you type, so you don't need to remember the shortcuts.

The list uses Vimium's syntax, `keyword: url description`, so the same lines also work in Vimium's Vomnibar.

```
" keyword: url-template description   (%s encoded, %S raw)
gh: https://github.com/search?q=%s GitHub
ghi: https://github.com/issues?q=%s GitHub issues
npm: https://www.npmjs.com/search?q=%s npm
mdn: https://developer.mozilla.org/search?q=%s MDN
cws: https://chromewebstore.google.com/search/%s Chrome Web Store
mail: https://mail.google.com/ Gmail (no %s: opens the URL)
```

Typing `s gh oil.nvim` in the address bar suggests:

| Keyword | Suggestion | Opens |
| --- | --- | --- |
| `gh` | GitHub: search “oil.nvim” | `github.com/search?q=oil.nvim` |
| `ghi` | GitHub issues | `github.com/issues?q=oil.nvim` |
| `g` | Google (fallback) | `google.com/search?q=gh+oil.nvim` |

The shortcuts above are examples.

## What the browsers allow

| | Chrome | Firefox |
| --- | --- | --- |
| List your engines and keywords | No | Read-only: `browser.search.get()` gives name, alias, favicon and default, but no URL |
| Add, edit or delete engines | No | No |
| Run a search | Only with the default engine (`chrome.search.query`) | With any installed engine (`browser.search.search`) |
| Add an engine of its own | One, through `chrome_settings_overrides`. The Web Store limits extensions that use it to that one purpose. | One per extension |
| Address-bar keyword (`omnibox`) | One keyword per extension | Same |

Chrome stores its list in the `keywords` table of the profile's `Web Data` SQLite file. A script can read it; an extension can't.

## How the omnibox API works

The `omnibox` API (`chrome.omnibox`, `browser.omnibox`) gives an extension one keyword, declared in the manifest. When you type that keyword and a space or Tab, the address bar switches to keyword mode. Everything you type after it goes to the extension instead of to Google.

1. **Enter keyword mode.** Type `s` then Space or Tab. The bar shows the extension's name and grey icon. `onInputStarted` fires once.
2. **Type.** Every keystroke fires `onInputChanged(text, suggest)`. The extension answers with a list of suggestions.
3. **Pick.** Arrow keys move through the suggestions. Descriptions can use `<match>`, `<url>` and `<dim>` markup.
4. **Go.** Enter fires `onInputEntered(text, disposition)`: current tab, new foreground tab (Alt+Enter) or background tab. The extension builds the URL and opens it.

What it can do:

- Show your shortcuts while you type, filtered by what you typed. Typing `s` and nothing else can list the most used ones, which works as a cheat sheet.
- Run any logic: exact keyword, prefix or fuzzy match, a fallback engine, several engines at once.
- Work on every page, including the new tab page and `chrome://` pages, where Vimium's Vomnibar can't run.
- Let you delete suggestions (`deletable`, `onDeleteSuggestion`).

What it can't do:

- Only one keyword per extension, fixed in the manifest. You can't change it at runtime, so `gh foo` without a prefix isn't possible. You always type `s gh foo`.
- Only about five suggestions show at once (not documented; to be tested).
- It can't read or edit Chrome's search engines, and it can't focus the address bar for you.
- Firefox has the same events but likely ignores the description markup (unverified).

## Design

### Data

Each line is `keyword: url-template description`, Vimium's format. `%s` is replaced by the encoded terms, `%S` by the raw terms. A URL without `%s` is a keyword bookmark. Lines starting with `"` or `#` are comments, so you can group shortcuts under headings.

The list is saved as text in `chrome.storage.sync`, so it reaches your other machines. Sync allows about 8 KB per item and 100 KB in total, which is several hundred shortcuts if it's split into chunks.

### Editing

A third buffer next to tabs and bookmarks, using the `Buffer` interface from #77. `:e search` opens it and `:w` checks it and saves it. Errors such as duplicate keywords, a missing URL or a non-HTTP URL are reported the way the tab buffer reports invalid group headers.

### How the address bar resolves input

1. The first word matches a keyword exactly: build the URL from the rest.
2. The first word is the start of one or more keywords: suggest those, with the URL each would open.
3. Nothing matches: suggest by fuzzy match on the descriptions (typing `s github` still finds `gh`).
4. Enter with no match: search the whole input with the default engine through `chrome.search.query`.

Suggestions are sorted by how often each shortcut has been used. Usage counts are kept in `storage.local`, so they don't use up sync space.

### Permissions

Only the manifest key `omnibox` and the `search` permission. Neither shows a warning at install, but both change the manifest, so they need the owner's agreement (AGENTS.md) and an update of the store's permission justifications. Stay away from `chrome_settings_overrides`: it allows a single engine and comes with the strictest Web Store review.

## Features

### First release

Enough to stop using Chrome's settings page.

- `:e search` buffer with checks on `:w`, plus completion of the `%s` placeholder.
- Address-bar keyword `s` with the resolution above and suggestions showing each target URL.
- `s` alone lists the shortcuts: the built-in cheat sheet.
- Keyword bookmarks (no `%s`) and Alt+Enter for a new tab.
- Saving to `storage.sync`.
- Help overlay (`?`) lists all shortcuts while the search buffer is open.

### Next

Bring in what you already have.

- Import from Chrome: a small script reads the `keywords` table in the profile's `Web Data` SQLite file and prints lines in this format to paste into the buffer.
- Vimium by copy-paste: the formats are the same, so pasting between Vimium's options and the buffer is enough.
- Firefox: `browser.search.get()` lists names and aliases but not URLs, so it can only offer a list to fill in.
- Usage-based sorting and the last few queries per shortcut.

### Later

Only if the first two get daily use.

- Turn a results URL into a shortcut: paste `github.com/search?q=foo`, and the word you searched for becomes `%s`.
- Search the selected text with a shortcut from the context menu.
- Several engines at once: `s gh+npm oil` opens one tab each.
- A keyboard command that opens Tabspoon's popup with a search prompt, for when the address bar isn't in reach.

## Vimium

Vimium's options page has a text box where you define engines as `keyword: url description`, with `%s` (encoded) and `%S` (raw). You press `o` (or `O` for a new tab), type `g cherry pie`, and it searches. `map X Vomnibar.activate keyword=g` binds a key that opens the Vomnibar already set to one engine.

Where it falls short:

- It doesn't run on the new tab page, `chrome://` pages or the Web Store. The address-bar keyword works everywhere.
- It has no overview: nothing lists your keywords as you type. Completion only works for engines Vimium knows about.
- It can't read Chrome's search engines either. Its wiki tells you to copy them by hand.
- It registers no address-bar keyword. Vimium C does (`v`) and supports several keywords per engine (`k1|k2: url`).

## Existing extensions

Custom Search Shortcuts has the most features and is maintained. None of them lets you edit the whole list as text, and none uses Vimium's format.

| Extension | Address-bar trigger | Shortcut format | Other features | Status |
| --- | --- | --- | --- | --- |
| [Custom Search Shortcuts](https://github.com/vinayduvvada/custom_search_shortcuts) | `cs` + Tab, then name or alias and the query; ranked live suggestions | `%s`, `%S`, `{{$url}}`, `{{$domain}}`, `{{$title}}`, per-environment `{{var}}` | Context menu with categories, search all (up to 10 tabs), a hotkey per shortcut, command palette, turns a results URL into a template, JSON import and export, sync | Open source (MIT), last push Dec 2026, 167 users, 5.0 from 8 ratings |
| [ContextSearch web-ext](https://github.com/ssborbis/ContextSearch-web-ext) | `cs`, then a keyword or chained hotkeys (`cs aeg socks` searches three engines) | `{searchTerms}`, `{domain}`, `{subdomain}` | Quick menu, sidebar, toolbar and context menus; hotkeys on selected text; adds engines from search forms and OpenSearch; imports Firefox's engines | Mature, Firefox first, last push Dec 2026, 473 stars, no license file |
| [Keyword Navigator](https://chromewebstore.google.com/detail/keyword-navigator/cdobnmclbcickhlecdelbfhkppobhpoc) | `s`, then space or Tab, then keyword and query | `%s`, encoding can be turned off | Add keywords from the address bar, keyword bookmarks, JSON import and export, recovers overwritten keywords | Closed source, about 6 users |
| [Go – Quick Omnibox Shortcuts](https://chromewebstore.google.com/detail/go-quick-omnibox-shortcut/kbpkgjiamlggepaphkhbmigkhejkkdbn) | `go`, then the keyword | Keyword to a fixed URL, no `%s` | Popup editor, import and export, local storage | Closed source, version 1.0, about 10 users |
| [Omnibox Shortcuts](https://github.com/zohaib2002/Omnibox-Shortcuts) | Backtick, Tab, then the keyword | No `%s`: text after the keyword is appended to the URL | JSON through the clipboard, local only | Open source, last update Dec 2023, listing says it shuts down Dec 31, 2026 |
| [CustomSearch Extension](https://chromewebstore.google.com/detail/customsearch-extension/khamgoppldddmfllhbdioligegohpinn?hl=en) | None | Engines you define | Context-menu search of selected text, search bar to pick engines | Closed source, last update Nov 2023, about 200 users |

The Chrome Web Store pages couldn't be loaded directly, so these details come from GitHub, ExtScope (static code inspection) and search snippets. User counts are snapshots from December 2026.

## Decisions to make before building

- **Tabspoon or a separate extension.** Tabspoon reuses the editor and puts everything behind one shortcut. The cost is a wider purpose for the Web Store review: describe it as a keyboard-driven manager for tabs, bookmarks and search shortcuts.
- **The keyword.** `s` is short, but check it doesn't clash with a keyword already used in Chrome. Keyword Navigator uses `s` too. `,` or `;` are alternatives that are easy to type.
- **Try Vimium first.** A week of using Vimium's engines shows whether address-bar access and an overview are what's missing, or whether Vimium is enough.
- **Firefox.** The address bar works the same there, but Firefox has built-in keyword bookmarks and aliases. Decide whether Firefox gets the full feature or only the shared list.
- **To test early:** how many suggestions Chrome shows, whether Firefox renders the markup, and how extension keywords appear in `chrome://settings/searchEngines`.

## Sources

- [Chrome omnibox API](https://developer.chrome.com/docs/extensions/reference/api/omnibox)
- [Chrome settings overrides](https://developer.chrome.com/docs/extensions/reference/manifest/chrome-settings-override)
- [MDN search API](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/search)
- [MDN omnibox API](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/omnibox)
- [Vimium search engines](https://github.com/philc/vimium/wiki/Search-Engines) and [FAQ](https://github.com/philc/vimium/wiki/FAQ)
- [Vimium C search engine rules](https://github.com/gdh1995/vimium-c/wiki/Search-engine-rules)
