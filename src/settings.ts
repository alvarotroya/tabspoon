import type { View } from './core/render';
import { SYSTEM_THEME, themeById, themeCss } from './themes';

export type OpenIn = 'tab' | 'popup';

export type ThemeId = string;

export type Density = 'comfortable' | 'compact';

export type ConfirmMode = 'always' | 'simple';

export interface Settings {
  openIn: OpenIn;
  theme: ThemeId;
  /** Applied after the theme, so it can override any variable or rule. */
  customCss: string;
  density: Density;
  /** Show URLs when the editor opens, per kind of editor; `gd` toggles and remembers. */
  showUrls: Record<OpenIn, boolean>;
  /** Show titles when the editor opens; `gD` toggles and remembers. Off with URLs on is the URL view. */
  showTitles: Record<OpenIn, boolean>;
  /** The view the bookmark buffer opens in; `gd` and `gD` there change it. */
  bookmarkView: View;
  /** 'simple': skip the dialog when nothing closes, opens or loads a new URL. */
  confirm: ConfirmMode;
  /** Whether help was shown on first use. */
  seenHelp: boolean;
}

export const DEFAULTS: Settings = {
  openIn: 'tab',
  theme: 'system',
  customCss: '',
  density: 'comfortable',
  showUrls: { tab: true, popup: false },
  showTitles: { tab: true, popup: true },
  confirm: 'always',
  bookmarkView: 'both',
  seenHelp: false,
};

const KEY = 'settings';

const OPEN_IN: readonly OpenIn[] = ['tab', 'popup'];
const VIEWS: readonly View[] = ['both', 'titles', 'urls'];

/** An object's fields, or an empty record for anything else. */
function fieldsOf(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

const oneOf = <T>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

function perEditor(v: unknown, fallback: Record<OpenIn, boolean>): Record<OpenIn, boolean> {
  const f = fieldsOf(v);
  return { tab: bool(f.tab, fallback.tab), popup: bool(f.popup, fallback.popup) };
}

/**
 * Whatever is in storage, made into settings the code can trust: each field of the wrong
 * type or with an unknown value falls back to its default, and unknown fields are dropped.
 */
export function normalizeSettings(raw: unknown): Settings {
  const f = fieldsOf(raw);
  const theme =
    typeof f.theme === 'string' && (f.theme === SYSTEM_THEME.id || themeById(f.theme)) ? f.theme : DEFAULTS.theme;
  return {
    openIn: oneOf(f.openIn, OPEN_IN, DEFAULTS.openIn),
    theme,
    customCss: typeof f.customCss === 'string' ? f.customCss : DEFAULTS.customCss,
    density: oneOf<Density>(f.density, ['comfortable', 'compact'], DEFAULTS.density),
    showUrls: perEditor(f.showUrls, DEFAULTS.showUrls),
    showTitles: perEditor(f.showTitles, DEFAULTS.showTitles),
    bookmarkView: oneOf(f.bookmarkView, VIEWS, DEFAULTS.bookmarkView),
    confirm: oneOf<ConfirmMode>(f.confirm, ['always', 'simple'], DEFAULTS.confirm),
    seenHelp: bool(f.seenHelp, DEFAULTS.seenHelp),
  };
}

/*
 * Settings live in `storage.sync`, so the browser carries them to the user's other devices
 * when its own sync is on (and keeps them on this device when it is off). Each save also
 * keeps a copy in `storage.local`: it is read when sync holds nothing, as after an update
 * from a version that kept settings only there, and while it is marked `unsynced` because
 * sync refused the last save. The custom CSS stays on each device, under its own local key:
 * it can outgrow sync's 8 KB item quota, and it is saved at every pause in typing.
 */

const CSS_KEY = 'customCss';

async function syncedSettings(): Promise<unknown> {
  try {
    return (await chrome.storage.sync.get(KEY))[KEY];
  } catch {
    // Firefox can turn extension sync off; settings then stay on this device.
    return undefined;
  }
}

export async function loadSettings(): Promise<Settings> {
  const local = await chrome.storage.local.get([KEY, CSS_KEY]);
  const mine = fieldsOf(local[KEY]);
  const synced = mine.unsynced === true ? undefined : await syncedSettings();
  const customCss = [local[CSS_KEY], mine.customCss, fieldsOf(synced).customCss].find((v) => typeof v === 'string');
  return {
    ...normalizeSettings(synced !== undefined ? synced : local[KEY]),
    customCss: (customCss as string | undefined) ?? DEFAULTS.customCss,
  };
}

let syncProblem: string | undefined;

/** Why the last save did not reach `storage.sync`, or undefined when it did. */
export function settingsSyncProblem(): string | undefined {
  return syncProblem;
}

let saving: Promise<unknown> = Promise.resolve();

/**
 * Change some settings. Saves run one after another, so two close together cannot read the
 * same old settings and drop each other's change. The local copy is marked `unsynced` until
 * sync takes the save, so this device never reads an older synced copy over its own change.
 */
export function saveSettings(changes: Partial<Settings>): Promise<Settings> {
  const next = saving.then(async () => {
    const settings = { ...(await loadSettings()), ...changes };
    const { customCss, ...rest } = settings;
    if (Object.keys(changes).every((k) => k === CSS_KEY)) {
      await chrome.storage.local.set({ [CSS_KEY]: customCss });
      return settings;
    }
    await chrome.storage.local.set({ [KEY]: { ...rest, unsynced: true }, [CSS_KEY]: customCss });
    try {
      await chrome.storage.sync.set({ [KEY]: rest });
      await chrome.storage.local.set({ [KEY]: rest });
      syncProblem = undefined;
    } catch (e) {
      syncProblem = e instanceof Error ? e.message : String(e);
    }
    return settings;
  });
  saving = next.catch(() => {});
  return next;
}

/**
 * Call `listener` when the settings change, here or in another page. It waits for this page's
 * own saves still running, so a control the user just changed is not reset to the value an
 * earlier save left between its local and its synced write.
 */
export function onSettingsChanged(listener: (settings: Settings) => void) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if ((area === 'sync' || area === 'local') && (KEY in changes || CSS_KEY in changes))
      void saving.then(loadSettings).then(listener);
  });
}

/** What a settings file says it is. */
const FILE_KIND = 'tabspoon-settings';

/** The settings as a JSON file for backup; the first-run help flag stays out. */
export function settingsFile(settings: Settings): string {
  const { seenHelp: _, ...rest } = settings;
  return `${JSON.stringify({ kind: FILE_KIND, version: 1, settings: rest }, null, 2)}\n`;
}

/**
 * Read a file made by `settingsFile`. Fields it has replace the current ones, checked as
 * stored settings are; fields it lacks keep their current value. Returns an error message
 * for a file that is not a Tabspoon settings file.
 */
export function readSettingsFile(text: string, current: Settings): Settings | string {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return 'This file is not JSON';
  }
  const f = fieldsOf(data);
  if (f.kind !== FILE_KIND || typeof f.settings !== 'object' || f.settings === null)
    return 'This file is not a Tabspoon settings file';
  const given = fieldsOf(f.settings);
  const read = normalizeSettings(given);
  const out = { ...current };
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    if (key !== 'seenHelp' && key in given) (out as Record<string, unknown>)[key] = read[key];
  }
  return out;
}

/** Apply the theme and custom CSS to the current page. */
export function applyLook(settings: Settings, doc: Document = document) {
  if (!doc.getElementById('tb-themes')) {
    const themes = doc.createElement('style');
    themes.id = 'tb-themes';
    themes.textContent = themeCss();
    doc.head.prepend(themes);
  }
  doc.documentElement.dataset.theme = settings.theme;
  doc.documentElement.dataset.density = settings.density;
  let style = doc.getElementById('tb-custom-css') as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement('style');
    style.id = 'tb-custom-css';
    doc.head.append(style);
  }
  style.textContent = settings.customCss;
}
