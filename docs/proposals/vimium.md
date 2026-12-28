# Vimium and Tabspoon

Status: items 1, 3, 4 and 6 of [Features to port](#features-to-port) and the README section are done (item 1 is `:e windows`); the other items are open.

Keep Vimium and Tabspoon as two extensions. Port the Vimium tab features that fit an editor: buffer edits or Ex commands that apply on `:w`.

The two extensions do not conflict because they run in different places:

| | Vimium | Tabspoon |
| --- | --- | --- |
| Runs in | Every web page and frame (content scripts) | Its own extension page |
| Acts on | The current tab, one key for each action | The whole window as text, applied on `:w` |
| Cannot run on | New tab page, `chrome://`, Chrome Web Store, PDF viewer, extension pages | (opens from a browser shortcut on any page) |
| Permissions | 12 permissions and `<all_urls>` | `tabs`, `tabGroups`, `favicon`, `storage`, optional `bookmarks` |
| Code | About 14,500 lines of JavaScript, no bundler | About 6,700 lines of TypeScript, WXT |

Vimium does not run on extension pages. Thus, inside Tabspoon only the Tabspoon Vim keys are active. `Alt+Shift+O` is a browser shortcut, so it also works on pages where Vimium cannot run.

## Vimium facts

Source: commit e66c09c (2026-11-27) of [philc/vimium](https://github.com/philc/vimium).

- **Version**: 2.4.2 (March 2026). 2.5.0 is in progress, with work on find mode.
- **Manifest**: Manifest V3. One manifest for Chrome 117+ and Firefox 140+. On Firefox, the user grants access to all sites manually.
- **Tooling**: plain JavaScript, Deno build scripts, dprint, tests in three layers (unit, DOM, Puppeteer end-to-end).
- **License**: MIT.
- **Contribution policy**: CONTRIBUTING.md asks for PRs of about 50 lines or fewer. It sends niche features to forks.
- **Permissions**: `tabs`, `bookmarks`, `history`, `storage`, `sessions`, `notifications`, `scripting`, `favicon`, `webNavigation`, `search`, `clipboardRead`, `clipboardWrite`, and the host permission `<all_urls>`.

## Feature breakdown

The keys are the defaults from `background_scripts/commands.js`. The Tabspoon column uses these values:

- **Has**: Tabspoon already does this.
- **Port**: fits the editor.
- **Maybe**: possible, with unclear value.
- **No**: needs code inside web pages.

### Tabs and windows

| Keys | Vimium | Tabspoon | Notes |
| --- | --- | --- | --- |
| `t` | Open a new tab (any URL, position, window) | Has | Add a line with a URL. `:t` copies a line. |
| `J` `K` `gT` `gt` | Previous or next tab | Has | `j` and `k` on lines, then `Enter` |
| `g0` `g$` | First or last tab. `ng0` goes to tab N. | Has | `gg`, `G`, `NG`, then `Enter` |
| `^` | Previous tab by recency | Has | `:sort recent` sorts by `tabs.lastAccessed`. |
| `yt` | Duplicate tab | Has | `yyp`, then `:w` |
| `x` | Close the tab, or N tabs with a count | Has | `dd`, `Ndd` |
| `X` | Restore the last closed tab | Port | `sessions.restore`. Needs the `sessions` permission. |
| (no key) | Close the tabs to the left, to the right, or all other tabs | Has | `:closeleft`, `:closeright`, `:closeothers`; pinned tabs stay |
| `<a-p>` | Pin or unpin the tab | Maybe | [design.md](../design.md#non-goals-for-the-mvp) lists pinning as a non-goal. |
| `<a-m>` | Mute the tab, all tabs or the other tabs | Maybe | Possible as a marker on the line |
| `<<` `>>` | Move the tab left or right | Has | `ddp`, `:m` |
| `W` | Move the tab, or N tabs, to a new window | Has | In `:e windows`, put the lines under a new `#` header |
| `r` `R` | Reload the tab, or N tabs. `R` ignores the cache. | Maybe | `:reload` on a range |

### Vomnibar and search

| Keys | Vimium | Tabspoon | Notes |
| --- | --- | --- | --- |
| `T` | Search the open tabs of all windows, then go to one | Has | `:e windows`, `/`, `Enter` |
| `b` `B` | Search bookmarks, then open one | Has | `:e bookmarks`, `/`, `Enter` |
| `o` `O` | Search URLs, bookmarks, history, tabs and search engines | Maybe | History needs a new permission. For search engines, see [search shortcuts](search-shortcuts.md) (PR #78). |
| `ge` `gE` | Edit the current URL | Has | Edit the URL on the line (`gd` shows URLs). |
| `:` | Run a command by its name | Has | Ex command line with completion |
| (options) | Search engines: `keyword: url %s` | Port | The same format as the search shortcuts proposal |

### URLs, marks and settings

| Keys | Vimium | Tabspoon | Notes |
| --- | --- | --- | --- |
| `yy` | Copy the URL of the current page | Has | `yy` on a line, in the URL view |
| `p` `P` | Open the URL from the clipboard | Has | Paste a URL as a new line. |
| `gu` `gU` | Go up one level of the URL path, or to the root | No | Changes the current page |
| `m` `` ` `` (a–z) | Local marks: a scroll position in a page | No | The page stores them. |
| `m` `` ` `` (A–Z) | Global marks: a URL with a scroll position | Maybe | Similar to bookmarks. The scroll position needs the page. |
| (options) | Key mappings: `map`, `unmap`, `unmapAll`, options such as `count=` | Port | Tabspoon has fixed mappings. A saved mappings text, similar to a vimrc, is new. |
| (options) | Exclusion rules for each site, with pass keys | No | Tabspoon runs on no site. |
| (options) | Custom CSS for hints, Vomnibar and HUD | Has | Custom CSS and themes |
| (options) | Settings sync, backup to a JSON file | Has | Settings in `storage.sync` (custom CSS stays local); **Export settings** and **Import settings** on the settings page |

### The page

These features need a content script in the page. Tabspoon does not port them.

| Keys | Vimium |
| --- | --- |
| `j` `k` `h` `l` `d` `u` `gg` `G` | Scroll |
| `f` `F` `yf` `<a-f>` | Link hints: open, open in a new tab, copy, open more than one |
| `/` `n` `N` `*` `#` | Find in the page |
| `v` `V` | Visual mode and caret mode on the text of the page |
| `i` | Insert mode: send keys to the page |
| `gf` `gF` | Next frame, main frame |
| `gi` | Focus the Nth input |
| `[[` `]]` | Follow the previous or next link |
| `H` `L` | Back and forward in the history of the tab |
| `gs` | View source |
| `zi` `zo` `z0` | Zoom. `tabs.setZoom` works without page access, but a batch zoom has little value. |

## How the Vimium code works

- **Key capture**: content scripts run in every frame from `document_start`. `vimium_frontend.js` listens for keys in the capture phase on `window`. Thus, the page cannot get a key before Vimium.
- **Modes**: each key event goes through a stack of modes (`lib/handler_stack.js`): normal, insert, find, visual, caret and link hints. Each mode handles the key, sends it to the page or stops it.
- **Key mappings**: the background compiles the mappings text into a trie and stores it in `storage.session`. `KeyHandlerMode` reads the trie. It handles counts and pass keys.
- **Command dispatch**: a command runs in the current frame (scroll), in the top frame (Vomnibar, help) or in the background (all tab commands). Content scripts send one `runtime.sendMessage` for each command. The background routes on a `handler` field. Each tab command is one `chrome.tabs`, `windows` or `sessions` call in `BackgroundCommands` (`main.js`).
- **UI**: the Vomnibar, the HUD and the help dialog are extension pages in an iframe inside a shadow root. The page and the iframe use a `MessageChannel`, with a random secret for each browser session.
- **Vomnibar**: completers in the background search bookmarks, history, domains, open tabs, search engines and commands. The Vomnibar ranks and merges the results. The user selects one entry and goes to it. It cannot close, move or edit an entry. `Shift+Delete` maps to a "remove" action, but the code only logs the entry.
- **Link hints**: a coordinator in the background gets all frames from `webNavigation.getAllFrames`. It collects the hint positions from each frame and sends them to the other frames.
- **Public API**: none. Vimium has no `onMessageExternal` and no manifest `commands`. Another extension cannot send commands to Vimium. Vimium can open the URL of another extension.

## Integration

The `createTab` command of Vimium accepts any URL. Thus, a Vimium key can open the Tabspoon editor:

```
map ,t createTab chrome-extension://<tabspoon id>/manager.html
```

This result comes from the code. It is not tested. The Chrome Web Store ID is the same on all machines. On Firefox, the `moz-extension://` address is random for each installation, so the mapping works on one machine only. `Alt+Shift+O` stays the better default, because it also works where Vimium cannot run.

## Features to port

Each item keeps the Tabspoon model: edit the buffer, apply on `:w`, no access to web pages. The list starts with the highest value.

1. **A buffer of all windows** (Vimium `T` and `W`). Show each window under a header line, as with groups. Move a line under another window header to move the tab to that window. Add a header to create a window. Search across windows with `/`. This is the largest item: `plan.ts` and `apply.ts` must know about windows.
2. **Restore closed tabs** (Vimium `X`). Add `:undoclose` with `sessions.restore`, similar to `:undowrite` for bookmarks. Needs the `sessions` permission.
3. **Sort by recency** (Vimium `^`). Add `:sort recent` with `tabs.lastAccessed`. It is pure core code and one more field in the rendered state.
4. **Close to the left, to the right, or all other tabs.** Add Ex commands that delete lines relative to the cursor and keep pinned tabs. `:w` confirms as usual.
5. **Search shortcuts** (Vimium search engines). See [search shortcuts](search-shortcuts.md). It uses the Vimium line format, so lists copy between the two extensions.
6. **Settings sync and backup.** Move the settings to `storage.sync`. Add an export and an import of a JSON file.

The page features stay in Vimium. A port makes Tabspoon a second Vimium and needs access to all sites.

## One extension or two

Reasons against one extension:

- **Permissions**: the privacy policy and the store listing of Tabspoon rely on no site access, no content scripts and a strict content security policy. Vimium needs `<all_urls>`, `scripting` and `history`. These give the broadest install warning.
- **Design**: Vimium is a key handler inside pages. Tabspoon is an editor page. They have no shared code: the key handling, the UI and the language are different.
- **Upstream**: the Vimium maintainers do not accept large features, so a Tabspoon mode in Vimium is not realistic. A fork means maintenance of 14,500 lines of other code.
- **Value**: a user gets all Vimium features if they install Vimium next to Tabspoon.

Reasons for one extension, and the answer:

- **One key system**: Tabspoon already uses Vim keys, and the Vimium mappings are configurable. Defaults that agree (`x`, `J`, `K`) give most of this.
- **Tab search across windows**: item 1 of [Features to port](#features-to-port) gives this without a merge.
- **Less setup**: one shared format (search engines) and a documented Vimium mapping are sufficient.

## Decisions

- Open issues for items 1 to 4, or start with the buffer of all windows only.
- Decide on the `sessions` permission for item 2. It changes the manifest, so [AGENTS.md](../../AGENTS.md) requires the agreement of the owner. Check its install warning first.
- Add a short Vimium section to the README: the `createTab` mapping, and the fact that the two extensions do not conflict.
