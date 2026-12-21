import { EditorView, placeholder } from '@codemirror/view';
import { saveSettings } from '../settings';
import { BookmarkBuffer } from './bookmarks/buffer';
import { openBookmark } from './close';
import { jumpToLine, rewrite } from './cursor';
import { confirmSections, reportFailures, showMessage } from './dialogs';
import { makeState, refused } from './setup';
import type { EditorApp } from './state';
import { updateBar } from './status';
import { titleWidth } from './tabs/model';
import { swapState, vimIdle, whenVimIdle } from './vim';

export function createBookmarkBuffer(app: EditorApp): BookmarkBuffer {
  return new BookmarkBuffer(
    {
      view: () => app.view,
      active: () => app.active === 'bookmarks',
      swapState: (state) => swapState(app, state),
      makeState: (text, own) =>
        makeState(app, text, 0, [
          EditorView.contentAttributes.of({ 'aria-label': 'Bookmarks buffer' }),
          placeholder('No bookmarks. Type a URL on an indented line and :w to add one'),
          own,
        ]),
      showMessage: (text, kind) => showMessage(app, text, kind),
      confirm: (title, sections) => confirmSections(app, title, sections),
      reportFailures: (failures, note) => reportFailures(app, failures, note),
      rewrite: (fn) => rewrite(app, fn),
      updateBar: () => updateBar(app),
      jumpToLine: (line) => jumpToLine(app, line),
      titleWidth: () => titleWidth(app),
      tabs: (id) => {
        const t = app.buffers.tabs.base.tabs.find((tab) => tab.id === id);
        return t && { title: t.title, url: t.url };
      },
      initialView: () => app.settings.bookmarkView,
      saveView: (v) => void saveSettings({ bookmarkView: v }),
      openUrl: (url) => void openBookmark(app, url),
      vimIdle: () => vimIdle(app),
      whenVimIdle: (fn) => whenVimIdle(app, fn),
    },
    refused(app),
  );
}
