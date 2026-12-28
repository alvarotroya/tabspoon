# Privacy policy

Tabspoon does not collect any data and sends nothing anywhere. The only data that can leave your device is your settings, through your browser's own sync (see below). This policy covers Tabspoon for Chrome and for Firefox.

## What it reads and why

| Permission | Used for |
|---|---|
| `tabs` | Reading the titles, addresses and order of the tabs in the window you open the editor for, or in all your windows after you type `:e windows`, only to show them in the editor, and when each was last used, only to sort them for `:sort recent`. |
| `tabGroups` | Reading the names, colours and collapsed state of tab groups in those windows, to show them as group headers. |
| `favicon` (Chrome only) | Showing each tab's icon from the browser's own icon cache. This does not fetch anything from the web. In Firefox, Tabspoon shows the icon Firefox already holds for each open tab, and nothing else. |
| `storage` | Keeping your settings and, for the bookmark editor, a copy of deleted bookmarks (see below). |
| `bookmarks` (optional) | Reading and changing your bookmarks in the bookmark editor. Asked for only the first time you open it (`:e bookmarks`); you can refuse, and the tab editor still works. |

Tabspoon has no host permissions and no content scripts, so it cannot read or change the content of web pages.

## What it changes

- It changes tabs, tab groups and bookmarks only when you write the buffer (`:w`) and, unless you turned the confirmation off for simple writes, confirm the list of changes.
- Opening a URL you typed into the buffer loads that page in a tab, as typing it in the address bar would.

## What it stores

- In the browser's sync extension storage, with a copy in its local extension storage: your settings (tab or popup, theme, line spacing, which view to use, whether to confirm simple writes, whether the first-run help was shown). If you turned on sync in Chrome or Firefox, the browser copies these settings to your other devices through your Google or Mozilla account, as it does for its own settings. Tabspoon does not see or control that copy. Your tabs and bookmarks are never put in sync storage.
- In the local extension storage only: your custom CSS. It stays on each device and does not sync.
- In the local extension storage, before it deletes bookmarks: a copy of them, so `:undowrite` can restore them. The last 20 writes are kept.
- In session storage, which the browser clears when it closes: the ID of the popup window.
- `:export` saves a bookmarks HTML file, and **Export settings** a settings JSON file, through the browser's normal download, only when you run them.

Nothing else is synced or sent anywhere. Removing the extension removes its storage.

In Firefox, the add-on declares that it collects no data (`data_collection_permissions: none`).

## Network

Tabspoon makes no network requests. It contains no analytics, tracking or advertising code, and none of the libraries it includes make network requests.

## Contact

Questions about this policy: open an issue at https://github.com/alvarotroya/tabspoon/issues.
