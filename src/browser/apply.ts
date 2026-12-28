import { longestIncreasing, type Plan, type TargetGroup } from '../core/plan';
import { NO_GROUP, windowsOf, type WindowState } from '../core/types';
import { readWindow } from './state';
import { chromeTabs, type TabsApi } from './tabsApi';

export interface ApplyResult {
  failures: string[];
  /** How many windows were opened; the browser may have focused one. */
  newWindows: number;
}

const MAX_ROUNDS = 3;

type Attempt = <T>(what: string, fn: () => Promise<T>) => Promise<T | undefined>;

/** A tab of the plan: its id once it exists, its URL while it is still to be opened. */
interface Wanted {
  id?: number;
  url?: string;
  group?: string;
  window: string;
}

/**
 * Carry out a plan, as computed against `base`, in the window `windowId` or, for a buffer of
 * all windows, in each window of the plan.
 *
 * Tabs are duplicated and the new tabs of existing windows opened first, then new windows
 * open and get their new tabs, and tabs from other windows move in, before any tab is
 * closed, so a window the plan keeps never runs out of tabs midway; then tabs with a changed
 * URL load it; the manager's own tab, if it is to close, closes at the very end.
 * Chrome adjusts groups when tabs move across them, so in each window ungroup, move and
 * group run in rounds until the window matches the plan. Group properties are only sent
 * when they differ from `base`.
 */
export async function applyPlan(
  p: Plan,
  base: WindowState,
  windowId: number,
  selfTabId?: number,
  api: TabsApi = chromeTabs,
): Promise<ApplyResult> {
  const failures: string[] = [];
  const attempt: Attempt = async (what, fn) => {
    try {
      return await fn();
    } catch (e) {
      failures.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    }
  };

  // The real id of each window of the plan; new windows get theirs when they open.
  const windowIds = new Map<string, number>();
  for (const w of p.windows) if (w.existingId !== undefined) windowIds.set(w.key, w.existingId);
  const baseWindows = base.windows ? windowsOf(base).map((w) => w.id) : [windowId];

  const activeIds = new Map<number, number>();
  for (const wid of baseWindows) {
    const active = (await api.query(wid)).find((t) => t.active)?.id;
    if (active !== undefined) activeIds.set(wid, active);
  }

  const wanted: Wanted[] = [];
  for (const e of p.entries) {
    const t = e.tab;
    const w: Wanted = { group: e.group, window: e.window };
    if (t.kind === 'existing') w.id = t.tabId;
    else if (t.kind === 'open') w.url = t.url;
    else {
      w.id = (await attempt('Duplicate tab', () => api.duplicate(t.sourceId)))?.id;
      if (w.id === undefined) continue;
    }
    wanted.push(w);
  }

  const openTabs = async () => {
    for (const w of wanted) {
      const wid = windowIds.get(w.window);
      if (w.url === undefined || wid === undefined) continue;
      const url = w.url;
      w.id = (await attempt(`Open ${url}`, () => api.create({ windowId: wid, url, active: false })))?.id;
      w.url = undefined;
    }
  };
  // Before a new window takes a window's last tab, which would close that window.
  await openTabs();

  // A new window opens with its first existing or duplicated tab, else with its first URL.
  let newWindows = 0;
  for (const w of p.windows) {
    if (w.existingId !== undefined) continue;
    const mine = wanted.filter((x) => x.window === w.key);
    const first = mine.find((x) => x.id !== undefined) ?? mine[0];
    if (!first) continue;
    const created = await attempt('Open a new window', () =>
      api.createWindow({
        ...(first.id !== undefined ? { tabId: first.id } : { url: first.url! }),
        incognito: w.incognito,
      }),
    );
    if (created?.id === undefined) continue;
    newWindows++;
    windowIds.set(w.key, created.id);
    if (first.id === undefined) {
      first.id = created.tabs?.[0]?.id;
      first.url = undefined;
    }
  }
  await openTabs();

  const placed: { w: (typeof p.windows)[number]; wid: number; targets: (Wanted & { id: number })[] }[] = [];
  for (const w of p.windows) {
    const mine = wanted.filter((x): x is Wanted & { id: number } => x.window === w.key && x.id !== undefined);
    const alive = await liveTabs([...baseWindows, ...windowIds.values()], api);
    const targets = mine.filter((x) => alive.has(x.id));
    if (targets.length === 0) continue;
    let wid = windowIds.get(w.key);
    // Moving its last tab to another window, earlier in this loop, closed it: open it again.
    if (wid === undefined || (await api.query(wid)).length === 0) {
      const created = await attempt('Open a new window', () =>
        api.createWindow({ tabId: targets[0]!.id, incognito: w.incognito }),
      );
      if (created?.id === undefined) continue;
      newWindows++;
      wid = created.id;
      windowIds.set(w.key, wid);
    }
    const here = new Set((await api.query(wid)).map((t) => t.id));
    for (const x of targets) {
      if (!here.has(x.id))
        await attempt('Move tab to another window', () => api.move(x.id, { windowId: wid, index: -1 }));
    }
    placed.push({ w, wid, targets });
  }

  // Close after opening and moving in, so a window the plan keeps never runs out of tabs,
  // and before arranging, so closing tabs do not sit inside groups. Only tabs that still
  // exist: one missing id makes Chrome reject the whole batch.
  const live = await liveTabs([...baseWindows, ...windowIds.values()], api);
  const toClose = p.closeIds.filter((id) => id !== selfTabId && live.has(id));
  if (toClose.length > 0) {
    try {
      await api.remove(toClose);
    } catch {
      for (const id of toClose) await attempt('Close tab', () => api.remove(id));
    }
  }
  for (const n of p.navigate) {
    if (live.has(n.tabId)) await attempt(`Load ${n.url}`, () => api.update(n.tabId, { url: n.url }));
  }

  const groupIds = new Map<string, number>();
  for (const g of p.groups) if (g.existingId !== undefined) groupIds.set(g.key, g.existingId);

  for (const { w, wid, targets } of placed) {
    const groups = p.groups.filter((g) => g.window === w.key);
    await arrangeWindow(wid, targets, groups, groupIds, api, attempt, failures);
  }

  const baseGroups = new Map(base.groups.map((g) => [g.id, g]));
  for (const g of p.groups) {
    const gid = groupIds.get(g.key);
    const wid = windowIds.get(g.window);
    if (gid === undefined || wid === undefined) continue;
    const old = g.existingId === gid ? baseGroups.get(gid) : undefined;
    const props: { title?: string; color?: string; collapsed?: boolean } = {};
    if (!old || g.name !== old.title.replace(/\s+/g, ' ').trim()) props.title = g.name;
    if (g.color && g.color !== old?.color) props.color = g.color;
    if (g.collapsed !== undefined && g.collapsed !== old?.collapsed) props.collapsed = g.collapsed;
    if (Object.keys(props).length === 0) continue;
    await attempt(`Update group "${g.name}"`, async () => {
      if ((await api.groups(wid)).some((x) => x.id === gid)) {
        await api.updateGroup(gid, props);
      }
    });
  }

  // Each window's active tab stays active, unless it closed or went to another window. Tabs
  // outside the buffer, such as the editor's own, stay where they are.
  const windowOfEntry = new Map(p.entries.flatMap((e) => (e.tab.kind === 'existing' ? [[e.tab.tabId, e.window]] : [])));
  for (const [wid, activeId] of activeIds) {
    const to = windowOfEntry.get(activeId);
    if (p.closeIds.includes(activeId) || (to !== undefined && windowIds.get(to) !== wid)) continue;
    await api.update(activeId, { active: true }).catch(() => undefined);
  }

  if (selfTabId !== undefined && p.closeIds.includes(selfTabId)) {
    await api.remove(selfTabId).catch(() => undefined);
  }
  return { failures, newWindows };
}

/** The ids of the tabs in these windows. */
async function liveTabs(windowIds: number[], api: TabsApi): Promise<Set<number>> {
  const tabs = await Promise.all([...new Set(windowIds)].map((id) => api.query(id)));
  return new Set(tabs.flat().map((t) => t.id!));
}

/** Ungroup, move and group the tabs of one window, in rounds until it matches the plan. */
async function arrangeWindow(
  windowId: number,
  targetsIn: { id: number; group?: string }[],
  groups: TargetGroup[],
  groupIds: Map<string, number>,
  api: TabsApi,
  attempt: Attempt,
  failures: string[],
) {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let state = await readWindow(windowId, api);
    const present = new Map(state.tabs.map((t) => [t.id, t]));
    const targets = targetsIn.filter((w) => present.has(w.id));

    const ungroup = targets.filter((w) => !w.group && present.get(w.id)!.groupId !== NO_GROUP).map((w) => w.id);
    if (ungroup.length > 0) await attempt('Ungroup tabs', () => api.ungroup(ungroup));

    await arrange(
      targets.map((t) => t.id),
      windowId,
      api,
      attempt,
    );

    for (const g of groups) {
      const tabIds = targets.filter((w) => w.group === g.key).map((w) => w.id);
      if (tabIds.length === 0) continue;
      const existing = groupIds.get(g.key);
      // Checked right before grouping: taking a group's last tab into an earlier group of
      // this loop deletes it, and a group whose tabs went to another window stays behind.
      const gid = await attempt(`Group "${g.name}"`, async () =>
        existing !== undefined && (await api.groups(windowId)).some((x) => x.id === existing)
          ? api.group({ groupId: existing, tabIds })
          : api.group({ tabIds, createProperties: { windowId } }),
      );
      if (gid !== undefined) groupIds.set(g.key, gid);
    }

    state = await readWindow(windowId, api);
    if (matches(state.tabs, targets, groupIds)) break;
    if (round === MAX_ROUNDS - 1)
      failures.push('Could not fully arrange the tabs. Reload with Ctrl-L to see the result');
  }
}

/**
 * Put `ids` in the given order. The longest run of them that is already in order stays;
 * each other tab is moved right after the one before it in `ids` (the first one: right
 * before the first tab that stays). Tabs that are not in the list (opened since the buffer
 * was rendered, for example) keep their place. Moving the first tab to the end is one move.
 */
async function arrange(ids: number[], windowId: number, api: TabsApi, attempt: Attempt) {
  let order = await liveOrder(windowId, api);
  const present = ids.filter((id) => order.includes(id));
  const stay = longestIncreasing(present.map((id) => order.indexOf(id)));
  for (let i = 0; i < present.length; i++) {
    if (stay.has(i)) continue;
    const id = present[i]!;
    const rest = order.filter((x) => x !== id);
    // `index` is the final position, counted after the tab is taken out.
    const index = i === 0 ? rest.indexOf(present.find((_, k) => stay.has(k))!) : rest.indexOf(present[i - 1]!) + 1;
    if (order.indexOf(id) === index) continue;
    if ((await attempt('Move tab', () => api.move(id, { index }))) === undefined) {
      order = await liveOrder(windowId, api);
      continue;
    }
    rest.splice(index, 0, id);
    order = rest;
  }
}

async function liveOrder(windowId: number, api: TabsApi): Promise<number[]> {
  const tabs = await api.query(windowId);
  return tabs.sort((a, b) => a.index - b.index).map((t) => t.id!);
}

function matches(
  tabs: { id: number; groupId: number }[],
  targets: { id: number; group?: string }[],
  groupIds: Map<string, number>,
): boolean {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const ids = new Set(targets.map((t) => t.id));
  const actual = tabs.filter((t) => ids.has(t.id)).map((t) => t.id);
  if (actual.join() !== targets.map((t) => t.id).join()) return false;
  return targets.every((w) => {
    const g = byId.get(w.id)!.groupId;
    return w.group ? g === groupIds.get(w.group) : g === NO_GROUP;
  });
}
