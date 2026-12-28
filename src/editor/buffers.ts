import { EditorSelection } from '@codemirror/state';
import { cursorAt } from './cursor';
import { showMessage } from './dialogs';
import type { EditorApp } from './state';
import { updateBar } from './status';
import { reload } from './tabs/buffer';
import { isModified } from './tabs/model';
import { swapState } from './vim';

/** The name `switchTo` takes for the tab buffer as it is: one window or all of them. */
export function tabsName(app: EditorApp): 'tabs' | 'windows' {
  return app.buffers.tabs.scope === 'all' ? 'windows' : 'tabs';
}

/**
 * Put the tab or bookmark buffer on screen. `windows` is the tab buffer showing every
 * window, `tabs` the tab buffer showing the editor's window. The bookmark buffer is read,
 * after asking for the permission, the first time or when `path` names a folder to root it at.
 */
export async function switchTo(
  app: EditorApp,
  name: 'tabs' | 'windows' | 'bookmarks',
  path?: string,
  force = false,
  quiet = false,
) {
  const { bookmarks, tabs } = app.buffers;
  let rescoped = false;
  if (name === 'tabs' || name === 'windows') {
    const scope = name === 'windows' ? 'all' : 'window';
    if (tabs.scope !== scope) {
      if (isModified(app) && !force) {
        return showMessage(app, 'E37: No write since last change in tabs (add ! to override)', 'error');
      }
      tabs.scope = scope;
      rescoped = true;
    }
    if (app.active === 'tabs' && !rescoped) return;
    await afterVimCommand();
    if (app.active !== 'tabs') {
      app.active = 'tabs';
      bookmarks.parked = swapState(app, tabs.parked!);
      tabs.parked = undefined;
    }
  } else if (!bookmarks.loaded || path !== undefined) {
    if (app.active === 'bookmarks' && bookmarks.isModified() && !force) {
      return showMessage(app, 'E37: No write since last change (add ! to override)', 'error');
    }
    // Before any await: Firefox only shows the permission prompt during the key press.
    const permitted = bookmarks.permit();
    showMessage(app, 'Asking for permission to read and change your bookmarks…');
    if (!(await permitted)) {
      return showMessage(
        app,
        'Tabspoon needs permission to read and change your bookmarks. :e bookmarks asks again',
        'error',
      );
    }
    const state = await bookmarks.open(path || undefined);
    if (typeof state === 'string') return showMessage(app, state, 'error');
    const previous = swapState(app, state);
    if (app.active === 'tabs') app.buffers.tabs.parked = previous;
    app.active = 'bookmarks';
    app.view.dispatch({ selection: EditorSelection.cursor(cursorAt(app.view.state.doc, 0)) });
  } else {
    if (app.active === 'bookmarks') return;
    await afterVimCommand();
    app.active = 'bookmarks';
    app.buffers.tabs.parked = swapState(app, bookmarks.parked!);
    bookmarks.parked = undefined;
  }
  updateBar(app);
  app.dom.help.dataset.buffer = app.active;
  app.view.focus();
  if (rescoped) await reload(app, { fresh: true });
  else if (app.active === 'tabs' && tabs.stale && !isModified(app)) await reload(app);
  if (!quiet) showMessage(app, switchMessage(app));
}

function switchMessage(app: EditorApp): string {
  if (app.active === 'bookmarks') return `${app.buffers.bookmarks.name()}: Ctrl-^ goes back to tabs`;
  if (app.buffers.tabs.scope === 'window') return 'Tabs';
  return 'All windows. Move a line under another # header to move the tab there; a new # line opens a window';
}

/**
 * Let the Vim command that asked for a switch (`:e tabs`, Ctrl-^) finish first: it still
 * works on the editor's adapter, which swapping the state replaces.
 */
function afterVimCommand(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve));
}

/** Ctrl-^ and :e #: the other buffer. */
export function alternate(app: EditorApp) {
  void switchTo(app, app.active === 'tabs' ? 'bookmarks' : tabsName(app));
}
