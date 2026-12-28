import type { EditorState } from '@codemirror/state';
import { parseLine } from '../../core/parse';
import { readTabLine } from '../../core/plan';
import type { View } from '../../core/render';
import { TAB_LINES } from '../../core/ids';
import { detectView, duplicateKey, type Lookup } from '../../core/transforms';
import type { LineError } from '../../core/types';
import type { EditorApp } from '../state';
import { fitTitleWidth } from '../ui';
import { contextField, type DecorationContext } from './decorations';

/** The tab buffer's state, on screen or parked. */
export function tabState(app: EditorApp): EditorState {
  return app.active === 'tabs' ? app.view.state : app.buffers.tabs.parked!;
}

/** Whether the tab buffer has unsaved changes. */
export function isModified(app: EditorApp): boolean {
  return !app.buffers.tabs.renderedTexts.includes(tabState(app).doc.toString());
}

/** Whether either buffer has unsaved changes. */
export function anyModified(app: EditorApp): boolean {
  return isModified(app) || (app.buffers.bookmarks.loaded === true && app.buffers.bookmarks.isModified());
}

/** The view the tab buffer is in, which follows undo and redo of a view switch. */
export function bufferView(app: EditorApp): View {
  return app.view
    ? detectView(
        tabState(app).doc.toString().split('\n'),
        app.buffers.tabs.rendered,
        app.buffers.tabs.chosenView,
        TAB_LINES,
      )
    : app.buffers.tabs.chosenView;
}

/** Counts for the status line: duplicate lines and lines whose URL was edited. */
export function bufferStats(app: EditorApp): { dup: number; edited: number } {
  const { base, rendered } = app.buffers.tabs;
  const doc = app.view.state.doc;
  const urlView = bufferView(app) === 'urls';
  const counts = new Map<string, number>();
  let edited = 0;
  for (let i = 1; i <= doc.lines; i++) {
    const pl = parseLine(doc.line(i).text, i - 1);
    if ('message' in pl || pl.kind !== 'tab') continue;
    if (pl.id !== undefined) {
      const read = readTabLine(pl, rendered.titles.get(pl.id) ?? '', rendered.urls.get(pl.id), urlView);
      if (!('message' in read) && read.url !== undefined) edited++;
    }
    const lineUrl = urlView && pl.id !== undefined && rendered.urls.has(pl.id) ? pl.title : undefined;
    const url = pl.url || lineUrl || (pl.id !== undefined ? base.tabs.find((t) => t.id === pl.id)?.url : undefined);
    if (url) counts.set(duplicateKey(url), (counts.get(duplicateKey(url)) ?? 0) + 1);
  }
  let dup = 0;
  for (const n of counts.values()) if (n > 1) dup += n;
  return { dup, edited };
}

/** Widest title column for this window, up to --tb-title-width. */
export function titleWidth(app: EditorApp): number {
  const cap =
    Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue('--tb-title-width'), 10) || 80;
  return app.view ? fitTitleWidth(app.view.scrollDOM.clientWidth, app.view.defaultCharacterWidth, cap) : cap;
}

/** What the tab buffer's decorations are drawn from. */
export function context(
  app: EditorApp,
  errors: LineError[] = app.view?.state.field(contextField, false)?.errors ?? [],
): DecorationContext {
  return {
    tabs: new Map(app.buffers.tabs.base.tabs.map((t) => [t.id, t])),
    groups: new Map(app.buffers.tabs.base.groups.map((g) => [g.id, g])),
    titles: app.buffers.tabs.rendered.titles,
    urls: app.buffers.tabs.rendered.urls,
    windows: app.buffers.tabs.rendered.windows,
    errors,
    titleWidth: titleWidth(app),
    view: bufferView(app),
  };
}

/** What the buffer commands need to know about a tab line. */
export function lookup(app: EditorApp): Lookup {
  return (id) => {
    const tab = app.buffers.tabs.base.tabs.find((t) => t.id === id);
    return (
      tab && {
        url: tab.url,
        pinned: tab.pinned,
        lastAccessed: tab.lastAccessed,
        active: app.fromTabId !== undefined ? id === app.fromTabId : tab.active,
      }
    );
  };
}
