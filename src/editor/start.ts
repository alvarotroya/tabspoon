import type { PopupMessage } from '../browser/popup';
import { viewOf } from '../core/render';
import { applyLook, loadSettings, onSettingsChanged, saveSettings } from '../settings';
import { close, retarget } from './close';
import { setupCompletion } from './commandLine';
import { showHelp, showMessage } from './dialogs';
import { defineVimCommands } from './exCommands';
import { EditorApp } from './state';
import { setContext } from './tabs/decorations';
import { reload } from './tabs/buffer';
import { anyModified, context } from './tabs/model';
import { reasonText, uncaughtMessage } from './ui';
import { watchWindow } from './watch';

async function main(app: EditorApp) {
  app.settings = await loadSettings();
  applyLook(app.settings);
  const key = app.isPopup ? 'popup' : 'tab';
  app.buffers.tabs.chosenView = viewOf({ urls: app.settings.showUrls[key], titles: app.settings.showTitles[key] });
  onSettingsChanged((next) => {
    app.settings = next;
    applyLook(next);
    if (app.view && app.active === 'tabs') app.view.dispatch({ effects: setContext.of(context(app)) });
    else if (app.view) app.buffers.bookmarks.refreshContext();
  });
  const self = await chrome.tabs.getCurrent();
  app.windowId = app.requestedWindowId || self?.windowId || (await chrome.windows.getCurrent()).id!;
  app.selfTabId = self?.windowId === app.windowId ? self.id : undefined;
  app.popupWindowId = self?.windowId;
  defineVimCommands(app);
  setupCompletion(app);
  void app.buffers.bookmarks.peek();
  await reload(app);
  app.view.focus();
  watchWindow(app);
  // Saved once help is closed: a popup that closes while help is open shows it again.
  if (!app.settings.seenHelp) void showHelp(app).then(() => saveSettings({ seenHelp: true }));

  chrome.runtime.onMessage.addListener((msg: PopupMessage) => {
    if (msg.type === 'toggle') close(app);
    if (msg.type === 'retarget' && app.isPopup) retarget(app, msg.target);
    if (msg.type === 'from') app.fromTabId = msg.tabId;
  });
  if (app.isPopup) {
    window.addEventListener('blur', () => {
      setTimeout(() => {
        if (!document.hasFocus() && !anyModified(app) && app.dom.confirm.hidden && app.dom.help.hidden) window.close();
      }, 100);
    });
  }
  window.addEventListener('beforeunload', (e) => {
    if (anyModified(app) && !app.closing) e.preventDefault();
  });
  window.addEventListener('focus', () => app.view.focus());

  // The Vim prompt returns focus to the buffer before running the command. If the command
  // throws (an invalid pattern in :s), Enter's default action would then split a line.
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter' && (e.target as HTMLElement).closest?.('.cm-vim-panel')) e.preventDefault();
    },
    true,
  );
}

/** Start the editor page. */
export function startEditor() {
  const app = new EditorApp(location.search, document);
  window.addEventListener('error', (e) => showMessage(app, uncaughtMessage(e.message), 'error'));
  // Most calls into the browser are not awaited; a failed write, reload or switch shows here.
  window.addEventListener('unhandledrejection', (e) =>
    showMessage(app, uncaughtMessage(reasonText(e.reason)), 'error'),
  );
  void main(app).catch((e) =>
    showMessage(app, `Could not load the window: ${e instanceof Error ? e.message : e}`, 'error'),
  );
}
