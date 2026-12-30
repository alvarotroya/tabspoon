import { describe, expect, it } from 'vitest';
import { TAB_LINES } from '../../src/core/ids';
import {
  cleanUrl,
  cleanUrls,
  closeTabs,
  dedupLines,
  domainOf,
  groupByDomain,
  sortLines,
  detectView,
  switchView,
  moveLines,
  parseAddress,
  type TabInfo,
} from '../../src/core/transforms';

const tabs: Record<number, TabInfo> = {
  1: { url: 'https://mail.example.com/', pinned: true, active: false },
  2: { url: 'https://github.com/b', pinned: false, active: false },
  3: { url: 'https://www.github.com/a', pinned: false, active: false },
  4: { url: 'https://news.site/x', pinned: false, active: true },
  5: { url: 'https://github.com/b#readme', pinned: false, active: false },
  6: { url: 'https://docs.rs/', pinned: false, active: false },
  7: { url: 'https://docs.rs/', pinned: false, active: false },
};
const lookup = (id: number) => tabs[id];

describe('sortLines', () => {
  const buffer = ['/1 Mail', '/4 zeta', '/2 Beta', '## G (blue)', '    /7 b', '    /6 A', '/3 alpha'];
  const all = (o: Parameters<typeof sortLines>[3]) => sortLines(buffer, 0, buffer.length - 1, o, lookup);

  it('sorts each run by title, case-insensitively, keeping pinned tabs and groups', () => {
    expect(all({ key: 'title', reverse: false })).toEqual([
      '/1 Mail',
      '/2 Beta',
      '/4 zeta',
      '## G (blue)',
      '    /6 A',
      '    /7 b',
      '/3 alpha',
    ]);
  });

  it('reverses', () => {
    expect(all({ key: 'title', reverse: true }).slice(1, 3)).toEqual(['/4 zeta', '/2 Beta']);
  });

  it('sorts by url and by domain', () => {
    expect(all({ key: 'url', reverse: false }).slice(1, 3)).toEqual(['/2 Beta', '/4 zeta']);
    expect(all({ key: 'domain', reverse: false }).slice(1, 3)).toEqual(['/2 Beta', '/4 zeta']);
  });

  it('only touches the given range', () => {
    expect(sortLines(buffer, 4, 5, { key: 'title', reverse: false }, lookup)).toEqual([
      ...buffer.slice(0, 4),
      '    /6 A',
      '    /7 b',
      '/3 alpha',
    ]);
  });
});

describe('sortLines by recent use', () => {
  const used: Record<number, TabInfo> = {
    1: { url: 'https://a/', pinned: true, active: false, lastAccessed: 50 },
    2: { url: 'https://b/', pinned: false, active: false, lastAccessed: 10 },
    3: { url: 'https://c/', pinned: false, active: false, lastAccessed: 30 },
    4: { url: 'https://d/', pinned: false, active: true, lastAccessed: 20 },
    5: { url: 'https://e/', pinned: false, active: false },
    6: { url: 'https://f/', pinned: false, active: false, lastAccessed: 40 },
    7: { url: 'https://g/', pinned: false, active: false, lastAccessed: 5 },
  };
  const recent = (lines: string[], reverse = false) =>
    sortLines(lines, 0, lines.length - 1, { key: 'recent', reverse }, (id) => used[id]);

  it('puts the most recently used tab first, keeping pinned tabs and groups', () => {
    expect(recent(['/1 A', '/2 B', '/3 C', '/4 D', '## G (blue)', '    /7 G', '    /6 F'])).toEqual([
      '/1 A',
      '/3 C',
      '/4 D',
      '/2 B',
      '## G (blue)',
      '    /6 F',
      '    /7 G',
    ]);
  });

  it('reverses, with tabs of unknown use and new lines last either way', () => {
    const lines = ['/5 E', 'example.com', '/2 B', '/3 C'];
    expect(recent(lines)).toEqual(['/3 C', '/2 B', '/5 E', 'example.com']);
    expect(recent(lines, true)).toEqual(['/2 B', '/3 C', '/5 E', 'example.com']);
  });
});

describe('closeTabs', () => {
  const buffer = ['/1 Mail', '/2 B', '## G (blue)', '    /3 A', '    /5 B2', '/4 News', 'example.com', '/6 Docs'];

  it('closes the tabs above the cursor, keeping pinned tabs and new lines', () => {
    expect(closeTabs(buffer, 5, 'left', lookup)).toEqual({
      lines: ['/1 Mail', '/4 News', 'example.com', '/6 Docs'],
      removed: 3,
    });
  });

  it('closes the tabs below the cursor', () => {
    expect(closeTabs(buffer, 3, 'right', lookup)).toEqual({
      lines: ['/1 Mail', '/2 B', '## G (blue)', '    /3 A', 'example.com'],
      removed: 3,
    });
  });

  it('closes all other tabs, and a group header left empty', () => {
    expect(closeTabs(buffer, 1, 'others', lookup)).toEqual({ lines: ['/1 Mail', '/2 B', 'example.com'], removed: 4 });
  });

  it('keeps a group header that still has lines', () => {
    expect(closeTabs(buffer, 4, 'left', lookup)).toEqual({
      lines: ['/1 Mail', '## G (blue)', '    /5 B2', '/4 News', 'example.com', '/6 Docs'],
      removed: 2,
    });
  });

  it('refuses :closeothers on a group header, with or without a hidden group id', () => {
    expect(closeTabs(['/1 Mail', '## Work', '    /2 B', '/4 News'], 1, 'others', lookup)).toMatch(/tab line/);
    expect(closeTabs(buffer, 2, 'others', lookup)).toMatch(/tab line/);
    expect(closeTabs(['/1 Mail', '/g3 ## G (blue)', '    /2 B'], 1, 'others', lookup)).toMatch(/tab line/);
  });

  it('in a buffer of all windows, closes only tabs of the cursor window', () => {
    const windows = [
      '/w1 # Window 1',
      '/2 B',
      '/w8 # Window 2 (current)',
      '/3 A',
      '/4 News',
      '/6 Docs',
      '# Window 3',
      '/7 Rs',
    ];
    expect(closeTabs(windows, 4, 'left', lookup)).toEqual({
      lines: ['/w1 # Window 1', '/2 B', '/w8 # Window 2 (current)', '/4 News', '/6 Docs', '# Window 3', '/7 Rs'],
      removed: 1,
    });
    expect(closeTabs(windows, 4, 'right', lookup)).toEqual({
      lines: ['/w1 # Window 1', '/2 B', '/w8 # Window 2 (current)', '/3 A', '/4 News', '# Window 3', '/7 Rs'],
      removed: 1,
    });
    expect(closeTabs(windows, 4, 'others', lookup)).toEqual({
      lines: ['/w1 # Window 1', '/2 B', '/w8 # Window 2 (current)', '/4 News', '# Window 3', '/7 Rs'],
      removed: 2,
    });
    expect(closeTabs(windows, 2, 'others', lookup)).toMatch(/tab line/);
  });

  it('changes nothing when no tab is on that side', () => {
    expect(closeTabs(buffer, 0, 'left', lookup)).toEqual({ lines: buffer, removed: 0 });
    expect(closeTabs(['/1 Mail', '/2 B'], 1, 'left', lookup)).toEqual({ lines: ['/1 Mail', '/2 B'], removed: 0 });
  });
});

describe('groupByDomain', () => {
  it('groups ungrouped tabs sharing a domain at the first one', () => {
    const r = groupByDomain(['/1 Mail', '/2 B', '/4 News', '/3 A', '/6 Docs'], lookup);
    expect(r.lines).toEqual(['/1 Mail', '## github.com', '    /2 B', '    /3 A', '/4 News', '/6 Docs']);
    expect(r.groups).toBe(1);
  });

  it('adds to an existing group of the same name', () => {
    const r = groupByDomain(['/6 Docs', '/g9 ## docs.rs (red)', '    /7 Docs 2', '/2 B'], lookup);
    expect(r.lines).toEqual(['/g9 ## docs.rs (red)', '    /7 Docs 2', '    /6 Docs', '/2 B']);
  });

  it('leaves the buffer alone when nothing repeats', () => {
    const lines = ['/2 B', '/4 News'];
    expect(groupByDomain(lines, lookup)).toEqual({ lines, groups: 0 });
  });

  it('ignores non-web URLs', () => {
    expect(domainOf('chrome://extensions')).toBeUndefined();
    expect(domainOf('https://www.a.com/x')).toBe('a.com');
  });
});

describe('dedupLines', () => {
  it('keeps one tab per URL, ignoring fragments, preferring pinned then active then first', () => {
    const r = dedupLines(['/2 B', '/5 B readme', '/6 Docs', '## G', '    /7 Docs'], 0, 4, lookup);
    expect(r.lines).toEqual(['/2 B', '/6 Docs', '## G']);
    expect(r.removed).toBe(2);
  });

  it('prefers the active tab', () => {
    const local = (id: number) => (id === 7 ? { ...tabs[7]!, active: true } : tabs[id]);
    expect(dedupLines(['/6 Docs', '/7 Docs'], 0, 1, local).lines).toEqual(['/7 Docs']);
  });
});

describe('view switching', () => {
  const f = {
    titles: new Map([
      [2, 'Beta'],
      [3, 'alpha'],
      [4, 'https://same.com/'],
    ]),
    urls: new Map([
      [2, 'https://github.com/b'],
      [3, 'https://www.github.com/a'],
      [4, 'https://same.com/'],
    ]),
  };
  const both = ['/2 Beta\thttps://github.com/b', '## G (blue)', '    /3 alpha\thttps://edited.com/', 'new.com'];

  it('hides unedited URLs and keeps edited ones', () => {
    const titles = switchView(both, f, 'both', 'titles', TAB_LINES);
    expect(titles).toEqual(['/2 Beta', '## G (blue)', '    /3 alpha\thttps://edited.com/', 'new.com']);
    expect(switchView(titles, f, 'titles', 'both', TAB_LINES)).toEqual(both);
  });

  it('shows only URLs, keeping edited titles and edited URLs', () => {
    const urls = switchView(
      ['/2 Beta\thttps://github.com/b', '/3 alphabet\thttps://www.github.com/a', '/4 https://same.com/'],
      f,
      'both',
      'urls',
      TAB_LINES,
    );
    expect(urls).toEqual(['/2 https://github.com/b', '/3 alphabet\thttps://www.github.com/a', '/4 https://same.com/']);
    expect(switchView(['/2 https://edited.com/'], f, 'urls', 'titles', TAB_LINES)).toEqual([
      '/2 Beta\thttps://edited.com/',
    ]);
    expect(switchView(['/2 https://github.com/b'], f, 'urls', 'both', TAB_LINES)).toEqual([
      '/2 Beta\thttps://github.com/b',
    ]);
  });

  it('reads the view from unedited lines, so it follows undo', () => {
    expect(detectView(both, f, 'urls', TAB_LINES)).toBe('both');
    expect(detectView(['/4 https://same.com/', '/2 Beta'], f, 'both', TAB_LINES)).toBe('titles');
    expect(detectView(['/2 https://github.com/b'], f, 'both', TAB_LINES)).toBe('urls');
    expect(detectView(['/4 https://same.com/'], f, 'urls', TAB_LINES)).toBe('urls');
  });
});

describe('cleanUrls', () => {
  it('removes tracking parameters only', () => {
    expect(cleanUrl('https://a.com/x?utm_source=x&id=3&fbclid=y')).toBe('https://a.com/x?id=3');
    expect(cleanUrl('https://a.com/x?id=3')).toBeUndefined();
  });

  it('writes the cleaned URL on the line, also when URLs are hidden', () => {
    const t: Record<number, TabInfo> = { 1: { url: 'https://a.com/?utm_medium=m', pinned: false, active: false } };
    const r = cleanUrls(['/1 A', '/1 A\thttps://a.com/?gclid=1', 'b.com/?utm_x=1'], 0, 2, (id) => t[id]);
    expect(r.lines).toEqual(['/1 A\thttps://a.com/', '/1 A\thttps://a.com/', 'https://b.com/']);
    expect(r.changed).toBe(3);
  });

  it('replaces the URL in the URL view instead of adding a title', () => {
    const t: Record<number, TabInfo> = { 1: { url: 'https://a.com/?utm_medium=m', pinned: false, active: false } };
    expect(cleanUrls(['/1 https://a.com/?utm_medium=m&x=1'], 0, 0, (id) => t[id], 'urls').lines).toEqual([
      '/1 https://a.com/?x=1',
    ]);
  });
});

describe(':m and :t', () => {
  const l = ['a', 'b', 'c', 'd', 'e'];

  it('reads addresses like Vim', () => {
    expect(['0', '3', '.', '$', '+2', '-1', '.+1', '$-1', '+', ''].map((a) => parseAddress(a, 2, 5))).toEqual([
      0,
      3,
      3,
      5,
      5,
      2,
      4,
      4,
      4,
      undefined,
    ]);
    expect(parseAddress('6', 0, 5)).toBeUndefined();
    expect(parseAddress('-2', 0, 5)).toBeUndefined();
  });

  it('moves lines up, down and to the top', () => {
    expect(moveLines(l, 3, 4, 0, false)).toEqual(['d', 'e', 'a', 'b', 'c']);
    expect(moveLines(l, 0, 1, 5, false)).toEqual(['c', 'd', 'e', 'a', 'b']);
    expect(moveLines(l, 1, 1, 3, false)).toEqual(['a', 'c', 'b', 'd', 'e']);
    expect(moveLines(l, 1, 2, 3, false)).toEqual(l);
  });

  it('refuses to move lines into themselves', () => {
    expect(moveLines(l, 1, 3, 2, false)).toMatch(/E134/);
  });

  it('copies lines below the address', () => {
    expect(moveLines(l, 0, 0, 0, true)).toEqual(['a', 'a', 'b', 'c', 'd', 'e']);
    expect(moveLines(l, 1, 2, 5, true)).toEqual([...l, 'b', 'c']);
  });
});
