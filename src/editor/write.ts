import { applyPlan } from '../browser/apply';
import { cannotOpen } from '../browser/platform';
import { isSimple, planBuffer, rearrangedSince } from '../core/plan';
import { windowsOf, type WindowState } from '../core/types';
import { switchTo, tabsName } from './buffers';
import { cursorTabId, jumpToLine } from './cursor';
import { confirmPlan, reportFailures, showMessage } from './dialogs';
import type { EditorApp } from './state';
import { setContext } from './tabs/decorations';
import { readTarget, reload } from './tabs/buffer';
import { bufferView, context } from './tabs/model';
import { appliedMessage, plural } from './ui';

const reopenKey = /Mac/.test(navigator.platform) ? '⌘⇧T' : 'Ctrl+Shift+T';

/** :w in the tab buffer: plan the edits, confirm them and apply them to the window. */
export async function write(app: EditorApp, force = false): Promise<boolean> {
  if (app.buffers.tabs.busy) return false;
  app.buffers.tabs.busy = true;
  // Until the write has asked, applied and reloaded; screen readers and the E2E tests wait on it.
  app.dom.editor.setAttribute('aria-busy', 'true');
  try {
    let current: WindowState;
    try {
      current = await readTarget(app);
    } catch {
      showMessage(app, 'The window was closed', 'error');
      return false;
    }
    const { view } = app;
    const { bookmarks } = app.buffers;
    const result = planBuffer(
      app.buffers.tabs.base,
      {
        ...app.buffers.tabs.rendered,
        urlView: bufferView(app) === 'urls',
        bookmarkUrl: (id) => bookmarks.base?.nodes.get(id)?.url,
        cannotOpen,
        selfWindow: app.selfTabId !== undefined ? app.windowId : undefined,
      },
      view.state.doc.toString(),
      current,
    );
    if (!result.ok) {
      const { errors } = result;
      view.dispatch({ effects: setContext.of(context(app, errors)) });
      const first = errors[0]!;
      jumpToLine(app, first.line);
      showMessage(app, `${plural(errors.length, 'error')}. Line ${first.line + 1}: ${first.message}`, 'error');
      return false;
    }
    const p = result.plan;
    if (p.changes.length === 0 && p.warnings.length === 0) {
      if (p.ignored.length > 0) {
        await reload(app, { fresh: true, keepTab: cursorTabId(view.state) });
        showMessage(app, 'No changes. Tabs and windows cannot be renamed, so the edited names were restored');
      } else showMessage(app, 'No changes');
      return true;
    }
    if (!force && rearrangedSince(app.buffers.tabs.base, current)) {
      showMessage(
        app,
        'W11: The window was rearranged since the buffer was loaded. :e! reloads (drops your edits), :w! applies anyway',
        'error',
      );
      return false;
    }
    const skip = app.settings.confirm === 'simple' && isSimple(p);
    if (!skip && !(await confirmPlan(app, p))) {
      showMessage(app, 'Cancelled');
      return false;
    }
    const keepTab = cursorTabId(view.state);
    const { failures, newWindows } = await applyPlan(p, app.buffers.tabs.base, app.windowId, app.selfTabId);
    // Every tab of the editor's window was closed or moved away. The window closed with
    // them, and a popup closes with it; a tab editor stays.
    const homeShown = windowsOf(app.buffers.tabs.base).some((w) => w.id === app.windowId);
    if (homeShown && !p.entries.some((e) => e.window === p.home) && app.selfTabId === undefined) {
      if (app.isPopup) window.close();
      return true;
    }
    // A new window takes the focus; give it back to the editor.
    if (newWindows > 0) {
      await chrome.windows.update(app.popupWindowId ?? app.windowId, { focused: true }).catch(() => undefined);
    }
    await reload(app, { fresh: true, keepTab });
    if (failures.length > 0) reportFailures(app, failures);
    else showMessage(app, appliedMessage(p, reopenKey));
    return failures.length === 0;
  } finally {
    app.buffers.tabs.busy = false;
    app.dom.editor.removeAttribute('aria-busy');
  }
}

/** :w in whichever buffer is on screen. */
export function writeActive(app: EditorApp, force: boolean): Promise<boolean> {
  return app.buffers[app.active].write(force);
}

/** :wa: write each buffer with unsaved changes, then come back to the one on screen. */
export async function writeAll(app: EditorApp, force: boolean) {
  const start = app.active;
  const results: string[] = [];
  for (const name of ['tabs', 'bookmarks'] as const) {
    const modified = app.buffers[name].isModified();
    if (!modified) continue;
    await switchTo(app, name === 'tabs' ? tabsName(app) : name, undefined, false, true);
    const ok = await app.buffers[name].write(force);
    // A failed write stays on screen with its errors.
    if (!ok) return false;
    results.push(`${name === 'tabs' ? 'Tabs' : 'Bookmarks'}: ${app.dom.message.textContent}`);
  }
  await switchTo(app, start === 'tabs' ? tabsName(app) : start, undefined, false, true);
  showMessage(app, results.length ? results.join(' · ') : 'No changes');
  return true;
}
