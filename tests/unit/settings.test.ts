import { beforeEach, describe, expect, it } from 'vitest';

// In-memory chrome.storage.local and .sync whose reads and writes resolve on a later task, as
// Chrome's do. Sync refuses an item over 8192 bytes, as Chrome's QUOTA_BYTES_PER_ITEM does.
const later = () => new Promise((r) => setTimeout(r, 1));
function area(limit?: number) {
  const store: Record<string, unknown> = {};
  return {
    store,
    get: async (keys: string | string[]) => {
      await later();
      return Object.fromEntries([keys].flat().map((k) => [k, structuredClone(store[k])]));
    },
    set: async (items: Record<string, unknown>) => {
      await later();
      for (const [k, v] of Object.entries(items))
        if (limit !== undefined && k.length + JSON.stringify(v).length > limit)
          throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
      Object.assign(store, structuredClone(items));
    },
  };
}
const local = area();
const sync = area(8192);
(globalThis as { chrome?: unknown }).chrome = { storage: { local, sync } };

const { DEFAULTS, loadSettings, normalizeSettings, readSettingsFile, saveSettings, settingsFile, settingsSyncProblem } =
  await import('../../src/settings');

beforeEach(() => {
  for (const a of [local, sync]) for (const k of Object.keys(a.store)) delete a.store[k];
});

describe('normalizeSettings', () => {
  it('gives the defaults for nothing stored, or something that is not an object', () => {
    for (const raw of [undefined, null, 'settings', 3, []]) expect(normalizeSettings(raw)).toEqual(DEFAULTS);
  });

  it('keeps valid values', () => {
    const valid = {
      openIn: 'popup',
      theme: 'system',
      customCss: 'body { color: red }',
      density: 'compact',
      showUrls: { tab: false, popup: true },
      showTitles: { tab: false, popup: false },
      bookmarkView: 'urls',
      confirm: 'simple',
      seenHelp: true,
    };
    expect(normalizeSettings(valid)).toEqual(valid);
  });

  // #45: openIn, customCss, showUrls and showTitles were taken as stored.
  it('replaces each invalid field with its default and drops unknown fields', () => {
    const settings = normalizeSettings({
      openIn: 'window',
      theme: 'no-such-theme',
      customCss: 42,
      density: 'tiny',
      showUrls: { tab: 'yes' },
      showTitles: 'all',
      bookmarkView: 'tree',
      confirm: 'never',
      seenHelp: 'true',
      legacy: 1,
    });
    expect(settings).toEqual(DEFAULTS);
  });

  it('fills in a partly stored per-editor field', () => {
    expect(normalizeSettings({ showUrls: { popup: true } }).showUrls).toEqual({
      tab: DEFAULTS.showUrls.tab,
      popup: true,
    });
  });
});

describe('saveSettings', () => {
  it('keeps both of two saves made together', async () => {
    await Promise.all([saveSettings({ density: 'compact' }), saveSettings({ confirm: 'simple' })]);
    const settings = await loadSettings();
    expect(settings.density).toBe('compact');
    expect(settings.confirm).toBe('simple');
  });

  it('goes on after a failed save', async () => {
    const set = local.set;
    local.set = async () => {
      throw new Error('quota');
    };
    await expect(saveSettings({ seenHelp: true })).rejects.toThrow('quota');
    local.set = set;
    await saveSettings({ openIn: 'popup' });
    expect((await loadSettings()).openIn).toBe('popup');
  });
});

describe('settings in sync storage', () => {
  it('saves to sync storage, with a copy in local storage', async () => {
    await saveSettings({ theme: 'nord' });
    expect(sync.store.settings).toMatchObject({ theme: 'nord' });
    expect(local.store.settings).toMatchObject({ theme: 'nord' });
    expect(settingsSyncProblem()).toBeUndefined();
  });

  it('reads settings synced from another device over the local copy', async () => {
    local.store.settings = { ...DEFAULTS, theme: 'nord' };
    sync.store.settings = { ...DEFAULTS, theme: 'dracula' };
    expect((await loadSettings()).theme).toBe('dracula');
  });

  it('reads settings that an older version kept in local storage only, and moves them on the next save', async () => {
    local.store.settings = { ...DEFAULTS, theme: 'nord', density: 'compact' };
    expect((await loadSettings()).theme).toBe('nord');
    await saveSettings({ confirm: 'simple' });
    expect(sync.store.settings).toMatchObject({ theme: 'nord', density: 'compact', confirm: 'simple' });
  });

  it('keeps custom CSS over 8 KB on this device, without touching sync', async () => {
    await saveSettings({ theme: 'dracula' });
    const before = structuredClone(sync.store);
    const css = `/* ${'x'.repeat(9000)} */`;
    await saveSettings({ customCss: css });
    expect(settingsSyncProblem()).toBeUndefined();
    expect(sync.store).toEqual(before);
    const loaded = await loadSettings();
    expect(loaded.customCss).toBe(css);
    expect(loaded.theme).toBe('dracula');
    await saveSettings({ density: 'compact' });
    expect(settingsSyncProblem()).toBeUndefined();
    expect(sync.store.settings).not.toHaveProperty('customCss');
    expect(await loadSettings()).toMatchObject({ customCss: css, density: 'compact', theme: 'dracula' });
  });

  it('keeps every change on this device while sync refuses writes, and syncs them once it takes one', async () => {
    sync.store.settings = { ...DEFAULTS, theme: 'dracula' };
    const set = sync.set;
    sync.set = async () => {
      throw new Error('MAX_WRITE_OPERATIONS_PER_MINUTE quota exceeded');
    };
    await saveSettings({ theme: 'nord' });
    expect(settingsSyncProblem()).toMatch(/MAX_WRITE_OPERATIONS/);
    await saveSettings({ customCss: 'a { color: red }' });
    await saveSettings({ density: 'compact' });
    expect(await loadSettings()).toMatchObject({ theme: 'nord', density: 'compact', customCss: 'a { color: red }' });
    sync.set = set;
    await saveSettings({ confirm: 'simple' });
    expect(settingsSyncProblem()).toBeUndefined();
    const { customCss: _, ...small } = DEFAULTS;
    expect(sync.store.settings).toStrictEqual({ ...small, theme: 'nord', density: 'compact', confirm: 'simple' });
    sync.store.settings = { ...DEFAULTS, theme: 'dracula' };
    expect((await loadSettings()).theme).toBe('dracula');
  });

  it('moves the custom CSS an older version kept in the settings to its own local key', async () => {
    local.store.settings = { ...DEFAULTS, customCss: 'a { color: red }' };
    sync.store.settings = { ...DEFAULTS, theme: 'nord', customCss: 'b { color: blue }' };
    expect(await loadSettings()).toMatchObject({ theme: 'nord', customCss: 'a { color: red }' });
    await saveSettings({ density: 'compact' });
    expect(local.store.customCss).toBe('a { color: red }');
    expect(sync.store.settings).not.toHaveProperty('customCss');
    expect(await loadSettings()).toMatchObject({ theme: 'nord', density: 'compact', customCss: 'a { color: red }' });
  });

  it('reads the custom CSS from synced settings an older version made, when this device has none', async () => {
    sync.store.settings = { ...DEFAULTS, customCss: 'b { color: blue }' };
    expect((await loadSettings()).customCss).toBe('b { color: blue }');
  });

  it('uses local storage when sync storage cannot be read', async () => {
    const get = sync.get;
    sync.get = async () => {
      throw new Error('sync is disabled');
    };
    local.store.settings = { ...DEFAULTS, theme: 'nord' };
    expect((await loadSettings()).theme).toBe('nord');
    sync.get = get;
  });
});

describe('settings file', () => {
  const mine = { ...DEFAULTS, theme: 'nord', customCss: 'a { color: red }', openIn: 'popup' as const, seenHelp: true };

  it('round-trips the settings, except the first-run help flag', () => {
    const text = settingsFile(mine);
    expect(JSON.parse(text)).toMatchObject({ kind: 'tabspoon-settings', version: 1 });
    expect(text).not.toContain('seenHelp');
    expect(readSettingsFile(text, { ...DEFAULTS, seenHelp: false })).toEqual({ ...mine, seenHelp: false });
  });

  it('keeps fields the file lacks and checks the ones it has', () => {
    const text = JSON.stringify({ kind: 'tabspoon-settings', version: 1, settings: { density: 'compact', theme: 42 } });
    expect(readSettingsFile(text, mine)).toEqual({ ...mine, density: 'compact', theme: DEFAULTS.theme });
  });

  it('refuses a file that is not JSON or not a Tabspoon settings file', () => {
    expect(readSettingsFile('not json', mine)).toMatch(/not JSON/);
    expect(readSettingsFile('{"theme":"nord"}', mine)).toMatch(/not a Tabspoon settings file/);
    expect(readSettingsFile('[]', mine)).toMatch(/not a Tabspoon settings file/);
  });
});
