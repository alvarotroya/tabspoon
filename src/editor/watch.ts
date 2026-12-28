import type { EditorApp } from './state';
import { updateBar } from './status';
import { watchChanges } from './buffer';
import { vimIdle, whenVimIdle } from './vim';

/**
 * Re-render the tab buffer when the window's tabs or groups change (any window's, in the
 * buffer of all windows), or mark it stale.
 * A buffer with edits, or one in the middle of a Vim command (an open `:` prompt, a pending
 * operator), is not re-rendered: an unedited one is, once Vim is idle again.
 * A popup closes with its window; during a write, once the write ends.
 */
export function watchWindow(app: EditorApp) {
  const scheduleChange = watchChanges(app.buffers.tabs, {
    active: () => true,
    updateBar: () => updateBar(app),
    vimIdle: () => vimIdle(app),
    whenVimIdle: (fn) => whenVimIdle(app, fn),
  });
  const changed = (wid?: number) => {
    if (wid !== undefined && wid !== app.windowId && app.buffers.tabs.scope !== 'all') return;
    scheduleChange();
  };
  chrome.tabs.onCreated.addListener((t) => changed(t.windowId));
  chrome.tabs.onRemoved.addListener((_id, info) => changed(info.windowId));
  chrome.tabs.onMoved.addListener((_id, info) => changed(info.windowId));
  chrome.tabs.onAttached.addListener(() => changed());
  chrome.tabs.onDetached.addListener(() => changed());
  chrome.tabs.onUpdated.addListener((_id, info, tab) => {
    if ('title' in info || 'url' in info || 'pinned' in info || 'groupId' in info || 'favIconUrl' in info)
      changed(tab.windowId);
  });
  chrome.tabGroups.onCreated.addListener((g) => changed(g.windowId));
  chrome.tabGroups.onUpdated.addListener((g) => changed(g.windowId));
  chrome.tabGroups.onRemoved.addListener((g) => changed(g.windowId));
  chrome.windows.onCreated.addListener((w) => changed(w.id));
  chrome.windows.onRemoved.addListener((id) => {
    if (id !== app.windowId || !app.isPopup) changed(id);
    else if (app.buffers.tabs.busy) app.homeClosed = true;
    else window.close();
  });
}
