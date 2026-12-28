import { describe, expect, it } from 'vitest';
import { applyPlan } from '../../src/browser/apply';
import { readAllWindows } from '../../src/browser/state';
import { parseLine } from '../../src/core/parse';
import { isSimple, planBuffer, rearrangedSince } from '../../src/core/plan';
import { render } from '../../src/core/render';
import { groupByDomain, sortLines } from '../../src/core/transforms';
import { NO_GROUP, type TabState, type WindowState } from '../../src/core/types';
import { FakeBrowser, type FakeWindow } from './fakes';

const tab = (id: number, extra: Partial<TabState> = {}): TabState => ({
  id,
  title: `Tab ${id}`,
  url: `https://example.com/${id}`,
  pinned: false,
  active: false,
  groupId: NO_GROUP,
  ...extra,
});

/** Three windows: the editor's, a second one, and a private one. */
const all: WindowState = {
  windowId: 1,
  windows: [
    { id: 1, incognito: false },
    { id: 2, incognito: false },
    { id: 3, incognito: true },
  ],
  tabs: [
    tab(11, { windowId: 1, active: true }),
    tab(12, { windowId: 1, groupId: 10 }),
    tab(13, { windowId: 1, groupId: 10 }),
    tab(21, { windowId: 2, active: true }),
    tab(22, { windowId: 2 }),
    tab(31, { windowId: 3, active: true }),
  ],
  groups: [{ id: 10, title: 'Research', color: 'blue', collapsed: false }],
};

const BUFFER = [
  '/w1 # Window 1 (current)',
  '/11 Tab 11',
  '/g10 ## Research (blue)',
  '    /12 Tab 12',
  '    /13 Tab 13',
  '/w2 # Window 2',
  '/21 Tab 21',
  '/22 Tab 22',
  '/w3 # Window 3 (private)',
  '/31 Tab 31',
];

function planLines(lines: string[], state = all) {
  return planBuffer(state, render(state, { urls: false }), lines.join('\n'));
}

function planned(lines: string[], state = all) {
  const r = planLines(lines, state);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.plan;
}

function errorsOf(lines: string[]) {
  const r = planLines(lines);
  return r.ok ? [] : r.errors.map((e) => `${e.line}: ${e.message}`);
}

/** Each line index of BUFFER, rearranged. */
const pick = (...idx: (number | string)[]) => idx.map((i) => (typeof i === 'number' ? BUFFER[i]! : i));

describe('buffer of all windows', () => {
  it('renders each window under a header with a hidden id', () => {
    const r = render(all, { urls: false });
    expect(r.text.split('\n')).toEqual(BUFFER);
    expect(r.lines[5]).toEqual({ kind: 'window', id: 2 });
    expect(r.windows?.get(3)).toBe('# Window 3 (private)');
  });

  it('parses window headers apart from group headers and tab titles', () => {
    expect(parseLine('/w2 # Window 2', 0)).toEqual({ kind: 'window', line: 0, id: 2, text: '# Window 2' });
    expect(parseLine('# Reading', 0)).toEqual({ kind: 'window', line: 0, id: undefined, text: '# Reading' });
    expect(parseLine('## Group', 0).kind).toBe('header');
    expect(parseLine('/5 # a tab title', 0).kind).toBe('tab');
    expect(parseLine('/w2 Window 2', 0)).toEqual({
      kind: 'invalid-header',
      line: 0,
      message: 'Window header must start with #',
    });
  });

  it('reads every window, in the order they were opened', async () => {
    const state = await readAllWindows(1, new FakeBrowser(all));
    expect(state.windows).toEqual(all.windows);
    expect(state.tabs.map((t) => [t.id, t.windowId])).toEqual(all.tabs.map((t) => [t.id, t.windowId]));
    expect(state.groups.map((g) => g.id)).toEqual([10]);
  });

  it('plans no changes for the buffer as rendered, or with windows in another order', () => {
    expect(planned(BUFFER).changes).toEqual([]);
    expect(planned(pick(5, 6, 7, 0, 1, 2, 3, 4, 8, 9)).changes).toEqual([]);
  });

  it('moves a tab under another window header to that window', () => {
    const p = planned(pick(0, 2, 3, 4, 5, 6, 1, 7, 8, 9));
    expect(p.changes).toEqual([{ kind: 'move-to-window', title: 'Tab 11', from: 'Window 1', to: 'Window 2' }]);
    expect(isSimple(p)).toBe(true);
  });

  it('opens a new window for a typed header with tabs under it', () => {
    const p = planned([...BUFFER.slice(0, 7), ...BUFFER.slice(8), '# Reading', BUFFER[7]!, 'example.org']);
    expect(p.changes).toEqual([
      { kind: 'create-window', name: 'new window', size: 2 },
      { kind: 'open', url: 'https://example.org/' },
      { kind: 'move-to-window', title: 'Tab 22', from: 'Window 2', to: 'new window' },
    ]);
    expect(isSimple(p)).toBe(false);
  });

  it('opens a new window for a pasted copy of a header', () => {
    const p = planned([...BUFFER.slice(0, 7), BUFFER[5]!, BUFFER[7]!, ...BUFFER.slice(8)]);
    expect(p.changes).toEqual([
      { kind: 'create-window', name: 'new window', size: 1 },
      { kind: 'move-to-window', title: 'Tab 22', from: 'Window 2', to: 'new window' },
    ]);
  });

  it('closes a window whose header and tabs are deleted, or whose tabs all move away', () => {
    expect(planned(pick(0, 1, 2, 3, 4, 8, 9)).changes).toEqual([
      { kind: 'close', tabId: 21, title: 'Tab 21' },
      { kind: 'close', tabId: 22, title: 'Tab 22' },
      { kind: 'close-window', name: 'Window 2' },
    ]);
    // Without its header, a window's tabs join the window above.
    expect(planned(pick(0, 1, 2, 3, 4, 6, 7, 8, 9)).changes).toEqual([
      { kind: 'close-window', name: 'Window 2' },
      { kind: 'move-to-window', title: 'Tab 21', from: 'Window 2', to: 'Window 1' },
      { kind: 'move-to-window', title: 'Tab 22', from: 'Window 2', to: 'Window 1' },
    ]);
  });

  it('does not close a window that closed meanwhile, or one that got a new tab meanwhile', () => {
    const text = pick(0, 1, 2, 3, 4, 8, 9).join('\n');
    const closed: WindowState = {
      ...all,
      windows: all.windows!.filter((w) => w.id !== 2),
      tabs: all.tabs.filter((t) => t.windowId !== 2),
    };
    const r1 = planBuffer(all, render(all, { urls: false }), pick(...BUFFER.keys()).join('\n'), closed);
    expect(r1.ok && r1.plan.changes.filter((c) => c.kind === 'close-window')).toEqual([]);

    const opened: WindowState = { ...all, tabs: [...all.tabs, tab(23, { windowId: 2 })] };
    const r2 = planBuffer(all, render(all, { urls: false }), text, opened);
    expect(r2.ok && r2.plan.changes.filter((c) => c.kind === 'close-window')).toEqual([]);
    expect(r2.ok && r2.plan.closeIds).toEqual([21, 22]);
  });

  it('counts moves within each window, not across them', () => {
    const p = planned(pick(0, 1, 2, 3, 4, 5, 7, 6, 8, 9));
    expect(p.changes).toEqual([{ kind: 'move', title: 'Tab 22' }]);
  });

  it('moves a group with its tabs', () => {
    const p = planned(pick(0, 1, 5, 6, 2, 3, 4, 7, 8, 9));
    expect(p.changes).toEqual([
      { kind: 'move-to-window', title: 'Tab 12', from: 'Window 1', to: 'Window 2' },
      { kind: 'move-to-window', title: 'Tab 13', from: 'Window 1', to: 'Window 2' },
    ]);
    expect(p.groups).toEqual([expect.objectContaining({ key: 'g10', window: 'w2' })]);
  });

  it('ignores an edited window header', () => {
    const p = planned([BUFFER[0]!.replace('Window 1', 'Work'), ...BUFFER.slice(1)]);
    expect(p.changes).toEqual([]);
    expect(p.ignored).toEqual([{ line: 0, message: 'Windows cannot be renamed: "# Work (current)"' }]);
  });

  it('keeps pinned tabs first in their own window', () => {
    const state: WindowState = {
      ...all,
      tabs: all.tabs.map((t) => (t.id === 21 ? { ...t, pinned: true } : t)),
    };
    expect(planLines(BUFFER, state).ok).toBe(true);
    const r = planLines(pick(0, 1, 2, 3, 4, 5, 7, 6, 8, 9), state);
    expect(r.ok ? [] : r.errors).toEqual([{ line: 7, message: 'Pinned tabs must stay above unpinned tabs' }]);
  });

  it('refuses tabs above the first header, empty new windows and private tabs in normal windows', () => {
    expect(errorsOf(pick(1, 0, 2, 3, 4, 5, 6, 7, 8, 9))).toEqual([
      '0: Put tabs and groups under a window header: # Window',
    ]);
    expect(errorsOf([...BUFFER, '# Empty'])).toEqual(['10: New window has no tabs. Put tab lines under it']);
    expect(errorsOf(pick(0, 1, 9, 2, 3, 4, 5, 6, 7, 8))).toEqual([
      '2: Tabs cannot move between private and normal windows',
    ]);
    expect(errorsOf([...BUFFER, '# New', BUFFER[1]!.replace('/11', '/31'), BUFFER[7]!])).toEqual([
      '12: Tabs cannot move between private and normal windows',
    ]);
  });

  it('counts a tab moved to another window as a rearrangement, but not a new window order', () => {
    const moved: WindowState = { ...all, tabs: all.tabs.map((t) => (t.id === 22 ? { ...t, windowId: 1 } : t)) };
    expect(rearrangedSince(all, moved)).toBe(true);
    const reordered: WindowState = { ...all, windows: [...all.windows!].reverse() };
    expect(rearrangedSince(all, reordered)).toBe(false);
  });

  it('refuses a # header in the single-window buffer', () => {
    const one: WindowState = { windowId: 1, tabs: [tab(1), tab(2), tab(3)], groups: [] };
    const r = planLines(['/1 Tab 1', '/3 Tab 3', '# Later', '/2 Tab 2'], one);
    expect(r.ok ? [] : r.errors).toEqual([
      { line: 2, message: '"# Later" is not a URL. Window headers work in :e windows' },
    ]);
  });

  it('does not close a window that showed no tabs, or the one holding the editor', () => {
    // A window whose only tab is the editor's own, which the buffer leaves out.
    const withEditorWindow: WindowState = { ...all, windows: [...all.windows!, { id: 4, incognito: false }] };
    const lines = render(withEditorWindow, { urls: false }).text.split('\n');
    expect(lines.at(-1)).toBe('/w4 # Window 4');
    expect(planned(lines, withEditorWindow).changes).toEqual([]);

    // Every tab of the editor's window moves away; the editor tab keeps the window open.
    const text = pick(0, 5, 6, 7, 1, 2, 3, 4, 8, 9).join('\n');
    const r = planBuffer(all, { ...render(all, { urls: false }), selfWindow: 1 }, text);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(r.plan.changes.filter((c) => c.kind === 'close-window')).toEqual([]);
    expect(r.plan.changes.filter((c) => c.kind === 'move-to-window')).toHaveLength(3);
    const elsewhere = planBuffer(all, { ...render(all, { urls: false }), selfWindow: 2 }, text);
    expect(elsewhere.ok && elsewhere.plan.changes).toContainEqual({ kind: 'close-window', name: 'Window 1' });
  });
});

describe('buffer rewrites in the buffer of all windows', () => {
  const lookup = (id: number) => {
    const t = all.tabs.find((x) => x.id === id);
    return t && { url: t.url, pinned: t.pinned, active: t.active };
  };

  it(':sort stops at window headers', () => {
    const lines = ['/w1 # Window 1', '/2 b', '/1 a', '/w2 # Window 2', '/4 d', '/3 c'];
    expect(sortLines(lines, 0, lines.length - 1, { key: 'title', reverse: false }, lookup)).toEqual([
      '/w1 # Window 1',
      '/1 a',
      '/2 b',
      '/w2 # Window 2',
      '/3 c',
      '/4 d',
    ]);
  });

  it(':groupby groups each window on its own', () => {
    const lines = [
      '/w1 # Window 1',
      'a.com/1',
      'b.com/1',
      '/w2 # Window 2',
      'a.com/2',
      'a.com/3',
      'b.com/2',
      '/w3 # Window 3',
      'b.com/3',
    ];
    const r = groupByDomain(lines, lookup);
    expect(r.groups).toBe(1);
    expect(r.lines).toEqual([
      '/w1 # Window 1',
      'a.com/1',
      'b.com/1',
      '/w2 # Window 2',
      '## a.com',
      '    a.com/2',
      '    a.com/3',
      'b.com/2',
      '/w3 # Window 3',
      'b.com/3',
    ]);
  });
});

/** Plan an edited buffer of all windows and apply it to fakes of those windows. */
async function write(edit: (lines: string[]) => string[], state = all) {
  const result = planLines(edit(render(state, { urls: false }).text.split('\n')), state);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const fake = new FakeBrowser(state);
  const applied = await applyPlan(result.plan, state, state.windowId, undefined, fake);
  return { fake, plan: result.plan, ...applied };
}

const layout = (w: FakeWindow) =>
  w.tabs.map((t) => (t.groupId === NO_GROUP ? t.title : `${t.title} [${w.groupInfo.get(t.groupId)?.title}]`));

/** Each window's tabs, by window id. */
const layouts = (fake: FakeBrowser) => Object.fromEntries([...fake.all].map(([id, w]) => [id, layout(w)]));

describe('applying a plan across windows', () => {
  it('moves a tab into another window, in place', async () => {
    const { fake, failures, newWindows } = await write(() => pick(0, 2, 3, 4, 5, 6, 1, 7, 8, 9));
    expect(failures).toEqual([]);
    expect(newWindows).toBe(0);
    expect(layouts(fake)).toEqual({
      1: ['Tab 12 [Research]', 'Tab 13 [Research]'],
      2: ['Tab 21', 'Tab 11', 'Tab 22'],
      3: ['Tab 31'],
    });
  });

  it('opens a new window with an existing tab and a new one', async () => {
    const { fake, failures, newWindows } = await write(() => [
      ...pick(0, 1, 2, 3, 4, 5, 6, 8, 9),
      '# Reading',
      'https://new.example.com/',
      BUFFER[7]!,
    ]);
    expect(failures).toEqual([]);
    expect(newWindows).toBe(1);
    const [, created] = [...fake.all].find(([id]) => id > 3)!;
    expect(layout(created)).toEqual(['https://new.example.com/', 'Tab 22']);
    expect(layout(fake.all.get(2)!)).toEqual(['Tab 21']);
  });

  it('opens a new window from a URL alone', async () => {
    const { fake, failures } = await write(() => [...BUFFER, '# ', 'https://new.example.com/']);
    expect(failures).toEqual([]);
    expect(fake.all.size).toBe(4);
    expect(layout([...fake.all.values()].at(-1)!)).toEqual(['https://new.example.com/']);
  });

  it('recreates a group with its name and colour in the window it moved to', async () => {
    const { fake, failures } = await write(() => pick(0, 1, 5, 6, 2, 3, 4, 7, 8, 9));
    expect(failures).toEqual([]);
    expect(layouts(fake)).toEqual({
      1: ['Tab 11'],
      2: ['Tab 21', 'Tab 12 [Research]', 'Tab 13 [Research]', 'Tab 22'],
      3: ['Tab 31'],
    });
    const group = fake.all.get(2)!.groupInfo;
    expect([...group.values()]).toEqual([{ title: 'Research', color: 'blue', collapsed: false }]);
  });

  it('opens a window again when moving tabs out closed it first', async () => {
    // Window 2's tabs go to window 1, which closes window 2 before its new tabs arrive.
    const { fake, failures } = await write(() => pick(0, 6, 7, 5, 1, 2, 3, 4, 8, 9));
    expect(failures).toEqual([]);
    expect(Object.values(layouts(fake))).toEqual([
      ['Tab 21', 'Tab 22'],
      ['Tab 31'],
      ['Tab 11', 'Tab 12 [Research]', 'Tab 13 [Research]'],
    ]);
  });

  it('keeps a window whose own tabs close while a tab from another window moves in', async () => {
    const { fake, failures, newWindows } = await write(() => pick(0, 2, 3, 4, 5, 1, 8, 9));
    expect(failures).toEqual([]);
    expect(newWindows).toBe(0);
    expect(layouts(fake)).toEqual({
      1: ['Tab 12 [Research]', 'Tab 13 [Research]'],
      2: ['Tab 11'],
      3: ['Tab 31'],
    });
  });

  it('closes a window with its tabs', async () => {
    const { fake, failures } = await write(() => pick(0, 1, 2, 3, 4, 8, 9));
    expect(failures).toEqual([]);
    expect(fake.all.has(2)).toBe(false);
  });

  it("keeps each window's active tab", async () => {
    const { fake } = await write(() => pick(0, 1, 2, 3, 4, 5, 7, 6, 8, 9));
    expect(fake.all.get(2)!.tabs.find((t) => t.active)?.id).toBe(21);
    expect(fake.all.get(1)!.tabs.find((t) => t.active)?.id).toBe(11);
  });

  it("opens a window's new tab before a new window takes its last tab", async () => {
    // Window 2 has one tab; it goes to a new window and a typed URL takes its place.
    const lone: WindowState = { ...all, tabs: all.tabs.filter((t) => t.id !== 22) };
    const { fake, failures, newWindows } = await write(
      (lines) => [...lines.slice(0, 6), 'example.org', ...lines.slice(7), '# Later', lines[6]!],
      lone,
    );
    expect(failures).toEqual([]);
    expect(newWindows).toBe(1);
    expect(layout(fake.all.get(2)!)).toEqual(['https://example.org/']);
    const [, created] = [...fake.all].find(([id]) => id > 3)!;
    expect(layout(created)).toEqual(['Tab 21']);
  });

  it('opens a private window for private tabs', async () => {
    const { fake, failures, newWindows } = await write(() => [
      ...pick(0, 1, 2, 3, 4, 5, 6, 7),
      '# Private',
      BUFFER[9]!,
    ]);
    expect(failures).toEqual([]);
    expect(newWindows).toBe(1);
    expect(fake.all.has(3)).toBe(false);
    const [id, created] = [...fake.all].find(([wid]) => wid > 3)!;
    expect(layout(created)).toEqual(['Tab 31']);
    expect(fake.incognito.has(id)).toBe(true);
  });
});
