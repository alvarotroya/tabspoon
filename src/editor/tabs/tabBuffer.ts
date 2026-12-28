import type { EditorState } from '@codemirror/state';
import { chromeTabs } from '../../browser/tabsApi';
import type { Rendered, View } from '../../core/render';
import type { WindowState } from '../../core/types';
import { cleanUrls, dedupLines, sortLines, type Lookup, type SortKey } from '../../core/transforms';
import type { Buffer } from '../buffer';
import { goToTab } from '../close';
import { rewrite } from '../cursor';
import type { EditorApp } from '../state';
import { plural } from '../ui';
import { write } from '../write';
import { reload, setField } from './buffer';
import { bufferStats, bufferView, isModified, lookup } from './model';

/** The tab buffer's operations, using the editor page's tab state. */
export class TabBuffer implements Buffer {
  base!: WindowState;
  /** The editor's window, or every window, each under a `# Window` header (:e windows). */
  scope: 'window' | 'all' = 'window';
  rendered!: Rendered;
  renderedTexts: string[] = [];
  chosenView: View = 'both';
  stale = false;
  busy = false;
  parked?: EditorState;
  get label() {
    return this.scope === 'all' ? 'all windows' : 'tabspoon';
  }
  get changedLabel() {
    return this.scope === 'all' ? 'windows' : 'window';
  }
  readonly hints: [string, string, boolean?][] = [
    [':w', 'apply', true],
    ['q', 'close'],
    ['gd', 'URLs'],
    ['gD', 'titles'],
    ['g?', 'help', true],
  ];
  constructor(private app: EditorApp) {}
  isFolderLine(text: string) {
    return /^\s*\/g\d+ /.test(text);
  }
  stats() {
    const groups = new Set(this.base.tabs.map((t) => t.groupId).filter((g) => g !== -1)).size;
    const { dup, edited } = bufferStats(this.app);
    const parts = [plural(this.base.tabs.length, 'tab'), plural(groups, 'group')];
    if (this.base.windows) parts.unshift(plural(this.base.windows.length, 'window'));
    if (dup) parts.push(`${dup} dup`);
    if (edited) parts.push(`~${edited}`);
    return { parts };
  }
  isModified() {
    return isModified(this.app);
  }
  bufferView() {
    return bufferView(this.app);
  }
  write(force = false) {
    return write(this.app, force);
  }
  reload(fresh = false) {
    return reload(this.app, { fresh });
  }
  setField(field: 'urls' | 'titles', on: boolean) {
    setField(this.app, field, on);
  }
  enter() {
    void goToTab(this.app);
  }
  sort(from: number, to: number | undefined, key: SortKey, reverse: boolean) {
    if (key !== 'recent') return this.sortBy(from, to, key, reverse, lookup(this.app));
    const windowIds = this.base.windows?.map((w) => w.id) ?? [this.app.windowId];
    void Promise.all(windowIds.map((id) => chromeTabs.query(id))).then((windows) => {
      const used = new Map(windows.flat().map((t) => [t.id, t.lastAccessed]));
      const known = lookup(this.app);
      this.sortBy(from, to, key, reverse, (id) => {
        const tab = known(id);
        return tab && { ...tab, lastAccessed: used.get(id) };
      });
    });
  }
  private sortBy(from: number, to: number | undefined, key: SortKey, reverse: boolean, look: Lookup) {
    rewrite(this.app, (lines) => {
      const out = sortLines(lines, from, to ?? lines.length - 1, { key, reverse }, look);
      const how = `by ${key === 'recent' ? 'recent use' : key}${reverse ? ', reversed' : ''}`;
      return {
        lines: out,
        message: out.some((l, i) => l !== lines[i]) ? `Sorted ${how}. :w to apply` : `Already sorted ${how}`,
      };
    });
  }
  dedup(from: number, to: number | undefined) {
    rewrite(this.app, (lines) => {
      const r = dedupLines(lines, from, to ?? lines.length - 1, lookup(this.app));
      return {
        lines: r.lines,
        message: r.removed
          ? `Removed ${r.removed} duplicate${r.removed === 1 ? '' : 's'}. :w to close them`
          : 'No duplicates',
      };
    });
  }
  cleanUrls(from: number, to: number | undefined) {
    const view = this.bufferView();
    rewrite(this.app, (lines) => {
      const r = cleanUrls(lines, from, to ?? lines.length - 1, lookup(this.app), view);
      return {
        lines: r.lines,
        message: r.changed
          ? `Removed tracking parameters from ${plural(r.changed, 'URL')}. :w to load them`
          : 'No tracking parameters',
      };
    });
  }
}
