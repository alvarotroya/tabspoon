import type { BookmarksApi, JournalStore } from '../../src/browser/bookmarks';
import type { TabsApi } from '../../src/browser/tabsApi';
import { NO_GROUP, windowOfTab, windowsOf, type WindowState } from '../../src/core/types';
import type { JournalEntry } from '../../src/core/bookmarks/journal';
import type { BookmarkNode } from '../../src/core/bookmarks/types';

/** An in-memory chrome.bookmarks with Chrome's rules for the root and managed nodes. */
export class FakeApi implements BookmarksApi {
  next = 100;
  calls: string[] = [];
  constructor(
    public root: BookmarkNode,
    private newId: () => string = () => String(this.next++),
  ) {
    this.index(root);
  }
  private index(n: BookmarkNode) {
    n.children?.forEach((c, i) => {
      c.parentId = n.id;
      c.index = i;
      this.index(c);
    });
  }
  private find(id: string, n: BookmarkNode = this.root): BookmarkNode | undefined {
    if (n.id === id) return n;
    for (const c of n.children ?? []) {
      const f = this.find(id, c);
      if (f) return f;
    }
    return undefined;
  }
  private check(n: BookmarkNode) {
    if (n.parentId === this.root.id || n.id === this.root.id)
      throw new Error("Can't modify the root bookmark folders.");
    if (n.unmodifiable) throw new Error("Can't modify managed bookmarks.");
  }
  private detach(n: BookmarkNode) {
    const p = this.find(n.parentId!)!;
    p.children!.splice(p.children!.indexOf(n), 1);
    this.index(p);
  }
  async getTree() {
    return [structuredClone(this.root)];
  }
  async getChildren(id: string) {
    return structuredClone(this.find(id)!.children ?? []);
  }
  async getSubTree(id: string) {
    return [structuredClone(this.find(id)!)];
  }
  async create(b: { parentId: string; index?: number; title: string; url?: string }) {
    const p = this.find(b.parentId)!;
    if (p.unmodifiable || p.id === this.root.id) throw new Error("Can't modify the root bookmark folders.");
    const n: BookmarkNode = { id: this.newId(), title: b.title, ...(b.url ? { url: b.url } : { children: [] }) };
    p.children!.splice(b.index ?? p.children!.length, 0, n);
    this.index(p);
    this.calls.push(`create ${b.title}`);
    return structuredClone(n);
  }
  async move(id: string, to: { parentId: string; index: number }) {
    const n = this.find(id)!;
    this.check(n);
    let index = to.index;
    // Chrome: within the same folder, an index past the old position counts before removal.
    if (n.parentId === to.parentId && index > n.index!) index--;
    this.detach(n);
    const p = this.find(to.parentId)!;
    p.children!.splice(index, 0, n);
    this.index(p);
    this.calls.push(`move ${n.title}`);
    return structuredClone(n);
  }
  async update(id: string, c: { title?: string; url?: string }) {
    const n = this.find(id)!;
    this.check(n);
    Object.assign(n, c);
    this.calls.push(`update ${n.title}`);
    return structuredClone(n);
  }
  async remove(id: string) {
    const n = this.find(id)!;
    this.check(n);
    if (n.children?.length) throw new Error("Can't remove non-empty folder (use recursive to force).");
    this.detach(n);
    this.calls.push(`remove ${n.title}`);
  }
  async removeTree(id: string) {
    const n = this.find(id)!;
    this.check(n);
    this.detach(n);
    this.calls.push(`removeTree ${n.title}`);
  }
}

export class MemoryJournal implements JournalStore {
  entries: JournalEntry[] = [];
  async load() {
    return this.entries;
  }
  async save(e: JournalEntry[]) {
    this.entries = e;
  }
}

export interface FakeTab {
  id: number;
  groupId: number;
  pinned: boolean;
  active: boolean;
  title: string;
  url: string;
}

/**
 * An in-memory browser window with Chrome's rules for `chrome.tabs` and `chrome.tabGroups`:
 * pinned tabs come first, a group's tabs stay next to each other, and a move's index is the
 * final position. Calls are counted in `calls`.
 */
export class FakeWindow implements TabsApi {
  tabs: FakeTab[];
  groupInfo = new Map<number, { title: string; color: string; collapsed: boolean }>();
  calls: string[] = [];

  constructor(
    state: WindowState,
    readonly windowId = state.windowId,
    /** The next tab and group ids; windows of one FakeBrowser share them. */
    private ids = { tab: 1000, group: 900 },
  ) {
    this.tabs = state.tabs.map((t) => ({
      id: t.id,
      groupId: t.groupId,
      pinned: t.pinned,
      active: t.active,
      title: t.title,
      url: t.url,
    }));
    for (const g of state.groups) this.groupInfo.set(g.id, { title: g.title, color: g.color, collapsed: g.collapsed });
  }

  private at(id: number): number {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i === -1) throw new Error(`No tab with id: ${id}.`);
    return i;
  }
  dropEmptyGroups() {
    for (const id of this.groupInfo.keys()) if (!this.tabs.some((t) => t.groupId === id)) this.groupInfo.delete(id);
  }
  private lastOfGroup(groupId: number): number {
    return this.tabs.findLastIndex((t) => t.groupId === groupId);
  }

  async query(windowId: number) {
    return windowId === this.windowId ? this.tabs.map((t, index) => ({ ...t, index, windowId })) : [];
  }
  async create(p: { windowId: number; url: string; active: boolean }) {
    const tab = { id: this.ids.tab++, groupId: NO_GROUP, pinned: false, active: false, title: p.url, url: p.url };
    this.tabs.push(tab);
    this.calls.push('create');
    return { id: tab.id };
  }
  async duplicate(tabId: number) {
    const i = this.at(tabId);
    // Chrome and Firefox make the copy the active tab.
    for (const t of this.tabs) t.active = false;
    const tab = { ...this.tabs[i]!, id: this.ids.tab++, active: true };
    this.tabs.splice(i + 1, 0, tab);
    this.calls.push('duplicate');
    return { id: tab.id };
  }
  async remove(tabIds: number | number[]) {
    const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
    for (const id of ids) this.at(id);
    this.tabs = this.tabs.filter((t) => !ids.includes(t.id));
    this.dropEmptyGroups();
    this.calls.push('remove');
  }
  async update(tabId: number, p: { url?: string; active?: boolean }) {
    const tab = this.tabs[this.at(tabId)]!;
    if (p.url !== undefined) tab.url = p.url;
    if (p.active) for (const t of this.tabs) t.active = t === tab;
    this.calls.push('update');
    return tab;
  }
  async move(tabId: number, p: { index: number }) {
    const tab = this.tabs.splice(this.at(tabId), 1)[0]!;
    const pinned = this.tabs.filter((t) => t.pinned).length;
    let index = p.index === -1 ? this.tabs.length : p.index;
    // Pinned tabs stay in front of the others.
    index = tab.pinned ? Math.min(index, pinned) : Math.max(index, pinned);
    index = Math.min(index, this.tabs.length);
    this.tabs.splice(index, 0, tab);
    // Inside another group's tabs it joins that group; next to its own group it stays; else it leaves.
    const left = this.tabs[index - 1];
    const right = this.tabs[index + 1];
    if (left && right && left.groupId === right.groupId && left.groupId !== NO_GROUP) tab.groupId = left.groupId;
    else if (tab.groupId !== NO_GROUP && left?.groupId !== tab.groupId && right?.groupId !== tab.groupId)
      tab.groupId = NO_GROUP;
    this.dropEmptyGroups();
    this.calls.push('move');
    return tab;
  }
  async group(o: { groupId?: number; tabIds: number[]; createProperties?: { windowId: number } }) {
    const tabs = o.tabIds.map((id) => this.tabs[this.at(id)]!);
    if (tabs.some((t) => t.pinned)) throw new Error('Cannot group pinned tabs.');
    if (o.groupId !== undefined && !this.groupInfo.has(o.groupId)) throw new Error(`No group with id: ${o.groupId}.`);
    const groupId = o.groupId ?? this.ids.group++;
    if (o.groupId === undefined) this.groupInfo.set(groupId, { title: '', color: 'grey', collapsed: false });
    // A new group forms where its first tab is; an existing one takes the tabs at its end.
    const anchor = o.groupId === undefined ? tabs[0]! : this.tabs[this.lastOfGroup(groupId)]!;
    const following = this.tabs.slice(this.tabs.indexOf(anchor) + 1).find((t) => !tabs.includes(t));
    this.tabs = this.tabs.filter((t) => !tabs.includes(t));
    let at = following ? this.tabs.indexOf(following) : this.tabs.length;
    // Never inside another group: after it.
    const left = this.tabs[at - 1];
    if (left && left.groupId !== NO_GROUP && left.groupId !== groupId && this.tabs[at]?.groupId === left.groupId) {
      at = this.lastOfGroup(left.groupId) + 1;
    }
    for (const t of tabs) t.groupId = groupId;
    this.tabs.splice(at, 0, ...tabs);
    this.dropEmptyGroups();
    this.calls.push('group');
    return groupId;
  }
  async ungroup(tabIds: number[]) {
    for (const id of tabIds) {
      const i = this.at(id);
      const tab = this.tabs[i]!;
      const old = tab.groupId;
      tab.groupId = NO_GROUP;
      // A tab from the middle of a group moves out after it.
      if (old !== NO_GROUP && this.tabs[i + 1]?.groupId === old && this.tabs[i - 1]?.groupId === old) {
        this.tabs.splice(i, 1);
        this.tabs.splice(this.lastOfGroup(old) + 1, 0, tab);
      }
    }
    this.dropEmptyGroups();
    this.calls.push('ungroup');
  }
  async groups(windowId: number) {
    return windowId === this.windowId ? [...this.groupInfo].map(([id, g]) => ({ id, windowId, ...g })) : [];
  }
  async getGroup(groupId: number) {
    const g = this.groupInfo.get(groupId);
    if (!g) throw new Error(`No group with id: ${groupId}.`);
    return { id: groupId, windowId: this.windowId, ...g };
  }
  async updateGroup(groupId: number, p: { title?: string; color?: string; collapsed?: boolean }) {
    const g = this.groupInfo.get(groupId);
    if (!g) throw new Error(`No group with id: ${groupId}.`);
    Object.assign(g, p);
    this.calls.push('updateGroup');
    return g;
  }
  async windows() {
    return [{ id: this.windowId, incognito: false }];
  }
  async createWindow(): Promise<{ id?: number }> {
    throw new Error('FakeWindow has one window; use FakeBrowser');
  }
  /** Take a tab out, as moving it to another window does: it leaves its group. */
  take(id: number): FakeTab {
    const tab = this.tabs.splice(this.at(id), 1)[0]!;
    tab.groupId = NO_GROUP;
    if (tab.active && this.tabs[0]) this.tabs[0].active = true;
    tab.active = false;
    this.dropEmptyGroups();
    return tab;
  }
}

/**
 * Fake windows that share tab and group ids, as in Chrome: tabs move between windows, a
 * window closes with its last tab, and `createWindow` opens one.
 */
export class FakeBrowser implements TabsApi {
  all = new Map<number, FakeWindow>();
  incognito = new Set<number>();
  calls: string[] = [];
  private ids = { tab: 1000, group: 900 };
  private nextWindow = 500;

  constructor(state: WindowState) {
    for (const w of windowsOf(state)) {
      const tabs = state.tabs.filter((t) => windowOfTab(t, state) === w.id);
      const groups = state.groups.filter((g) => tabs.some((t) => t.groupId === g.id));
      this.all.set(w.id, new FakeWindow({ windowId: w.id, tabs, groups }, w.id, this.ids));
      if (w.incognito) this.incognito.add(w.id);
    }
  }

  private holder(tabId: number): FakeWindow {
    for (const w of this.all.values()) if (w.tabs.some((t) => t.id === tabId)) return w;
    throw new Error(`No tab with id: ${tabId}.`);
  }
  private window(id: number): FakeWindow {
    const w = this.all.get(id);
    if (!w) throw new Error(`No window with id: ${id}.`);
    return w;
  }
  private withGroup(groupId: number): FakeWindow {
    for (const w of this.all.values()) if (w.groupInfo.has(groupId)) return w;
    throw new Error(`No group with id: ${groupId}.`);
  }
  private prune() {
    for (const [id, w] of this.all) if (w.tabs.length === 0) this.all.delete(id);
  }

  async query(windowId: number) {
    return this.all.get(windowId)?.query(windowId) ?? [];
  }
  async create(p: { windowId: number; url: string; active: boolean }) {
    return this.window(p.windowId).create(p);
  }
  async duplicate(tabId: number) {
    return this.holder(tabId).duplicate(tabId);
  }
  async remove(tabIds: number | number[]) {
    const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
    const holders = ids.map((id) => this.holder(id));
    ids.forEach((id, i) => void holders[i]!.remove(id));
    this.prune();
  }
  async update(tabId: number, p: { url?: string; active?: boolean }) {
    return this.holder(tabId).update(tabId, p);
  }
  async move(tabId: number, p: { index: number; windowId?: number }) {
    const from = this.holder(tabId);
    if (p.windowId === undefined || p.windowId === from.windowId) return from.move(tabId, p);
    const to = this.window(p.windowId);
    if (this.incognito.has(to.windowId) !== this.incognito.has(from.windowId))
      throw new Error('Tabs can only be moved to and from normal windows.');
    to.tabs.push(from.take(tabId));
    this.prune();
    this.calls.push('move to window');
    return to.move(tabId, { index: p.index });
  }
  async group(o: { groupId?: number; tabIds: number[]; createProperties?: { windowId: number } }) {
    const w = o.groupId !== undefined ? this.withGroup(o.groupId) : this.window(o.createProperties!.windowId);
    return w.group(o);
  }
  async ungroup(tabIds: number[]) {
    for (const id of tabIds) await this.holder(id).ungroup([id]);
  }
  async groups(windowId: number) {
    return this.all.get(windowId)?.groups(windowId) ?? [];
  }
  async getGroup(groupId: number) {
    return this.withGroup(groupId).getGroup(groupId);
  }
  async updateGroup(groupId: number, p: { title?: string; color?: string; collapsed?: boolean }) {
    return this.withGroup(groupId).updateGroup(groupId, p);
  }
  async windows() {
    return [...this.all.keys()].map((id) => ({ id, incognito: this.incognito.has(id) }));
  }
  /** As in Chrome, the window is private only with `incognito`, and takes only tabs of its kind. */
  async createWindow(p: { tabId?: number; url?: string; incognito?: boolean }) {
    const id = this.nextWindow++;
    const w = new FakeWindow({ windowId: id, tabs: [], groups: [] }, id, this.ids);
    if (p.tabId !== undefined) {
      const from = this.holder(p.tabId);
      if (this.incognito.has(from.windowId) !== (p.incognito ?? false))
        throw new Error('Tabs can only be moved between windows in the same profile.');
      w.tabs.push({ ...from.take(p.tabId), active: true });
    } else {
      await w.create({ windowId: id, url: p.url!, active: true });
      w.tabs[0]!.active = true;
    }
    this.all.set(id, w);
    if (p.incognito) this.incognito.add(id);
    this.prune();
    this.calls.push('createWindow');
    return { id, tabs: w.tabs.map((t) => ({ id: t.id })) };
  }
}
