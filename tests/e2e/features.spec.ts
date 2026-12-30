import type { Page, Worker } from '@playwright/test';
import type { Settings } from '../../src/settings';
import { expect, group, keys, layout, openEditorTab, setSettings, tabs, test } from './fixtures';

/** Buffer lines as typed text, without decorations such as URLs and badges. */
const lines = (page: Page) =>
  page.locator('.cm-line').evaluateAll((els) =>
    els.map((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy
        .querySelectorAll(
          '.tb-url, .tb-url-text, .tb-sep, .tb-dup, .tb-plus, .tb-icon, .tb-dot, .tb-error-note, .tb-warn-note, .tb-sign, .tb-ghost-title',
        )
        .forEach((w) => w.remove());
      return (copy.textContent ?? '').trim();
    }),
  );

async function storedSettings(sw: Worker): Promise<Settings> {
  return sw.evaluate(async () => (await chrome.storage.sync.get('settings')).settings as Settings);
}

async function storedCss(sw: Worker): Promise<unknown> {
  return sw.evaluate(async () => (await chrome.storage.local.get('customCss')).customCss);
}

async function activate(sw: Worker, title: string) {
  await sw.evaluate(
    (t) => chrome.tabs.query({ title: t }).then(([tab]) => chrome.tabs.update(tab!.id!, { active: true })),
    title,
  );
}

async function write(page: Page) {
  await keys(page, ':w<CR>');
  await expect(page.locator('#confirm')).toBeVisible();
  await page.keyboard.press('y');
  await expect(page.locator('#message')).toContainText('Applied');
}

test.describe('tab mode', () => {
  test('the shortcut opens one editor tab, starting on the current tab', async ({ context, sw, openTab }) => {
    await openTab('Alpha');
    await openTab('Beta');
    await activate(sw, 'Alpha');
    const page = await openEditorTab(context, sw, 'Alpha');
    expect((await lines(page)).join('|')).not.toContain('Tabspoon');
    // The cursor starts on the tab the shortcut was pressed in.
    await keys(page, 'dd');
    expect((await lines(page)).join('|')).not.toContain('Alpha');
    await keys(page, 'u');

    const all = await tabs(sw);
    expect(all.at(-1)!.url).toContain('manager.html');
    // Pressed again from another tab: the same editor comes to the front.
    await page.evaluate(() =>
      chrome.tabs.query({ title: 'Beta' }).then(([t]) => chrome.tabs.update(t!.id!, { active: true })),
    );
    await sw.evaluate(async () => {
      const [t] = await chrome.tabs.query({ title: 'Beta' });
      await globalThis.openManager(t!.windowId);
    });
    expect((await tabs(sw)).filter((t) => t.url.includes('manager.html'))).toHaveLength(1);
  });

  test('q closes the editor and returns to the tab it came from', async ({ context, sw, openTab }) => {
    await openTab('Alpha');
    await openTab('Beta');
    await activate(sw, 'Alpha');
    const page = await openEditorTab(context, sw, 'Alpha');
    const closed = page.waitForEvent('close');
    await page.keyboard.press('q').catch(() => undefined);
    await closed;
    await expect
      .poll(async () => (await sw.evaluate(() => chrome.tabs.query({ active: true })))[0]?.title)
      .toBe('Alpha');
  });

  test('the shortcut in the editor closes it when nothing changed', async ({ context, sw, openTab }) => {
    await openTab('Alpha');
    const page = await openEditorTab(context, sw);
    const closed = page.waitForEvent('close');
    await sw.evaluate(async () => {
      const [t] = await chrome.tabs.query({ active: true });
      await globalThis.openManager(t!.windowId);
    });
    await closed;
  });
});

test.describe('commands', () => {
  test(':sort sorts by title, :sort! reverses, a visual range sorts only those lines', async ({
    openTab,
    openManager,
  }) => {
    for (const t of ['delta', 'Bravo', 'alpha', 'Charlie']) await openTab(t);
    const page = await openManager();
    await keys(page, ':sort<CR>');
    expect(await lines(page)).toEqual(['about:blank', 'alpha', 'Bravo', 'Charlie', 'delta']);
    await keys(page, ':sort!<CR>');
    expect(await lines(page)).toEqual(['delta', 'Charlie', 'Bravo', 'alpha', 'about:blank']);
    await keys(page, 'ggVj:sort<CR>');
    expect((await lines(page)).slice(0, 2)).toEqual(['Charlie', 'delta']);
    await keys(page, 'u');
    expect((await lines(page))[0]).toBe('delta');
  });

  test(':sort is applied with :w', async ({ sw, openTab, openManager }) => {
    for (const t of ['delta', 'Bravo', 'alpha']) await openTab(t);
    const page = await openManager();
    await keys(page, ':sort<CR>');
    await write(page);
    expect(await layout(sw)).toEqual(['alpha', 'Bravo', 'delta']);
  });

  test(':groupby domain groups tabs that share a domain', async ({ sw, context, site, openTab, openManager }) => {
    await openTab('One');
    const other = await context.newPage();
    await other.goto(site.replace('127.0.0.1', 'localhost') + '/Elsewhere');
    await openTab('Two');
    const page = await openManager();
    await keys(page, ':groupby domain<CR>');
    expect(await lines(page)).toContain('## 127.0.0.1');
    await write(page);
    expect(await layout(sw)).toEqual(['[127.0.0.1] One', '[127.0.0.1] Two', 'Elsewhere']);
  });

  test('duplicates are marked and :dedup removes them', async ({ sw, openTab, openManager }) => {
    await openTab('Same');
    await openTab('Other');
    await openTab('Same');
    const page = await openManager();
    await expect(page.locator('.cm-line .tb-dup')).toHaveCount(2);
    await expect(page.locator('.cm-line .tb-dup').first()).toHaveText('dup ×2');
    await keys(page, ':dedup<CR>');
    await expect(page.locator('.cm-line .tb-dup')).toHaveCount(0);
    await expect(page.locator('#message')).toContainText('Removed 1 duplicate');
    await write(page);
    expect(await layout(sw)).toEqual(['Same', 'Other']);
  });

  test(':sort recent puts the most recently used tabs first', async ({ sw, openTab, openManager }) => {
    for (const t of ['Alpha', 'Beta', 'Gamma', 'Delta']) await openTab(t);
    for (const t of ['Alpha', 'Gamma', 'Beta']) {
      await activate(sw, t);
      // lastAccessed counts in milliseconds; keep the activations apart.
      await new Promise((r) => setTimeout(r, 20));
    }
    const page = await openManager();
    await keys(page, ':sort recent<CR>');
    await expect(page.locator('#message')).toContainText('Sorted by recent use');
    expect((await lines(page)).slice(0, 3)).toEqual(['Beta', 'Gamma', 'Alpha']);
    await write(page);
    expect((await layout(sw)).slice(0, 3)).toEqual(['Beta', 'Gamma', 'Alpha']);
  });

  test(':sort recent uses the tabs visited after the editor opened', async ({ sw, openTab, openManager }) => {
    for (const t of ['Alpha', 'Beta', 'Gamma']) await openTab(t);
    const page = await openManager();
    for (const t of ['Beta', 'Alpha']) {
      await activate(sw, t);
      await new Promise((r) => setTimeout(r, 20));
    }
    // Back to the same editor tab, as the shortcut does in tab mode.
    await page.bringToFront();
    await keys(page, ':sort recent<CR>');
    await expect(page.locator('#message')).toContainText('Sorted by recent use');
    expect((await lines(page)).slice(0, 3)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  test(':closeleft, :closeright and :closeothers close tabs around the cursor, keeping pinned tabs', async ({
    sw,
    openTab,
    openManager,
  }) => {
    for (const t of ['Pin', 'Alpha', 'Beta', 'Gamma', 'Delta']) await openTab(t);
    await sw.evaluate(() =>
      chrome.tabs.query({ title: 'Pin' }).then(([t]) => chrome.tabs.update(t!.id!, { pinned: true })),
    );
    const page = await openManager();
    await keys(page, 'gg/Beta<CR>:closeleft<CR>');
    // about:blank and Alpha; Pin stays.
    await expect(page.locator('#message')).toContainText('2 tabs to close');
    expect(await lines(page)).toEqual(['Pin', 'Beta', 'Gamma', 'Delta']);
    await keys(page, ':closeright<CR>');
    expect(await lines(page)).toEqual(['Pin', 'Beta']);
    await keys(page, 'uu/Gamma<CR>:closeothers<CR>');
    expect(await lines(page)).toEqual(['Pin', 'Gamma']);
    await write(page);
    expect(await layout(sw)).toEqual(['Pin', 'Gamma']);
  });

  test('sorting keeps groups and pinned tabs in place', async ({ sw, openTab, openManager }) => {
    for (const t of ['zulu', 'yankee', 'b', 'a']) await openTab(t);
    await group(sw, ['b', 'a'], 'G');
    const page = await openManager();
    await keys(page, ':sort<CR>');
    expect(await lines(page)).toEqual(['about:blank', 'yankee', 'zulu', '## G (blue)', 'a', 'b']);
  });
});

test.describe('look', () => {
  test('theme and custom CSS apply live', async ({ sw, openManager }) => {
    const page = await openManager();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
    await setSettings(sw, { theme: 'nord', customCss: ':root { --tb-line-height: 3; }' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'nord');
    await expect
      .poll(() =>
        page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tb-line-height').trim()),
      )
      .toBe('3');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(46, 52, 64)');
    // A plain :root rule in custom CSS beats the theme.
    await setSettings(sw, { customCss: ':root { --tb-bg: rgb(1, 2, 3); }' });
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(1, 2, 3)');
  });

  test(':colorscheme switches and lists themes', async ({ sw, openManager }) => {
    const page = await openManager();
    await keys(page, ':colo tokyonight<CR>');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'tokyonight');
    expect((await storedSettings(sw)).theme).toBe('tokyonight');
    await keys(page, ':colo nope<CR>');
    await expect(page.locator('#message')).toContainText('E185');
    await keys(page, ':colo<CR>');
    await expect(page.locator('#message')).toContainText('tokyonight. Available: system, light, dark');
  });

  test('the options page saves theme, mode and CSS', async ({ context, sw, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.getByText('Gruvbox dark').click();
    await page.getByLabel('A floating popup window').check();
    await page.getByLabel('Compact').check();
    await page.getByLabel(/Only when tabs close/).check();
    await page.locator('input[name=viewTab][value=urls]').check();
    await page.locator('#css').fill(':root { --tb-max-width: 700px; }');
    await expect.poll(() => storedCss(sw)).toBe(':root { --tb-max-width: 700px; }');
    const stored = await sw.evaluate(async () => (await chrome.storage.sync.get('settings')).settings);
    expect(stored).not.toHaveProperty('customCss');
    expect(stored).toMatchObject({
      theme: 'gruvbox',
      openIn: 'popup',
      density: 'compact',
      confirm: 'simple',
      showUrls: { tab: true, popup: false },
      showTitles: { tab: false, popup: true },
    });
  });

  test('settings kept in local storage by an older version still apply', async ({ sw, openManager }) => {
    await sw.evaluate(async () => {
      await chrome.storage.sync.remove('settings');
      await chrome.storage.local.set({ settings: { seenHelp: true, theme: 'nord' } });
    });
    const page = await openManager();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'nord');
    // The next save moves them to sync storage.
    await keys(page, ':colo dracula<CR>');
    await expect.poll(async () => (await storedSettings(sw))?.theme).toBe('dracula');
  });

  test('the options page exports the settings to a file and imports them back', async ({
    context,
    sw,
    extensionId,
  }) => {
    await setSettings(sw, { theme: 'nord', density: 'compact' });
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export settings' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^tabspoon-settings-\d{4}-\d{2}-\d{2}\.json$/);
    const saved = JSON.parse(await (await file.createReadStream()).toArray().then((c) => Buffer.concat(c).toString()));
    expect(saved).toMatchObject({ kind: 'tabspoon-settings', settings: { theme: 'nord', density: 'compact' } });

    saved.settings.theme = 'dracula';
    saved.settings.customCss = ':root { --tb-max-width: 640px; }';
    await page.locator('#import-file').setInputFiles({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(saved)),
    });
    await expect(page.locator('#status')).toHaveText('Imported backup.json');
    await expect(page.locator('input[name=theme][value=dracula]')).toBeChecked();
    await expect(page.locator('#css')).toHaveValue(':root { --tb-max-width: 640px; }');
    expect(await storedSettings(sw)).toMatchObject({ theme: 'dracula', density: 'compact', seenHelp: true });
    expect(await storedCss(sw)).toBe(':root { --tb-max-width: 640px; }');

    await page.locator('#import-file').setInputFiles({
      name: 'other.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"theme":"nord"}'),
    });
    await expect(page.locator('#status')).toContainText('Not imported');
    expect((await storedSettings(sw)).theme).toBe('dracula');
  });

  // #59: "Saved" showed only in the Custom CSS row, and the controls missed changes made in the editor.
  test('the options page follows changes made in the editor and reports saves in view', async ({
    context,
    sw,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(page.locator('input[name=viewTab][value=both]')).toBeChecked();
    // As gD (URLs only) and :colorscheme in an open editor save them.
    await setSettings(sw, { showTitles: { tab: false, popup: true }, theme: 'nord' });
    await expect(page.locator('input[name=viewTab][value=urls]')).toBeChecked();
    await expect(page.locator('input[name=theme][value=nord]')).toBeChecked();
    await page.getByLabel('Compact').check();
    const status = page.locator('#status');
    await expect(status).toHaveText('Saved');
    await expect(status).toBeInViewport();
  });
});

test.describe('URLs', () => {
  const buffer = (page: Page) =>
    page.locator('.cm-line').evaluateAll((els) =>
      els.map((el) => {
        const copy = el.cloneNode(true) as HTMLElement;
        copy.querySelectorAll('.tb-sep').forEach((w) => w.replaceWith('|'));
        copy
          .querySelectorAll('.tb-dup, .tb-icon, .tb-dot, .tb-warn-note, .tb-sign, .tb-plus, .tb-url, .tb-ghost-title')
          .forEach((w) => w.remove());
        return (copy.textContent ?? '').trim();
      }),
    );

  test('editing a URL loads it in the same tab', async ({ sw, site, openTab, openManager }) => {
    await openTab('Alpha');
    await openTab('Beta');
    const page = await openManager();
    expect(await buffer(page)).toContain(`Alpha|${site}/Alpha`);
    await keys(page, 'gg/Alpha<CR>$ciW' + site + '/Gamma<Esc>');
    await expect(page.locator('.tb-sign')).toHaveCount(1);
    await expect(page.locator('.tb-status')).toContainText('~1');
    await keys(page, ':w<CR>');
    await expect(page.locator('#confirm-body')).toContainText('Load a new URL (1)');
    await expect(page.locator('#confirm-body')).toContainText(`${site}/Alpha → ${site}/Gamma`);
    await page.keyboard.press('y');
    await expect(page.locator('#message')).toContainText('Applied: loaded 1');
    await expect.poll(() => layout(sw)).toEqual(['Gamma', 'Beta']);
  });

  test('gd hides and shows URLs as one undoable edit, keeping edited ones', async ({
    sw,
    site,
    openTab,
    openManager,
  }) => {
    await openTab('Alpha');
    await openTab('Beta');
    const page = await openManager();
    await keys(page, 'gg/Beta<CR>$ciW' + site + '/Delta<Esc>gd');
    const hidden = await buffer(page);
    expect(hidden).toContain('Alpha');
    expect(hidden).toContain(`Beta|${site}/Delta`);
    await expect(page.locator('#message')).toContainText('Titles only');
    expect((await storedSettings(sw)).showUrls.tab).toBe(false);
    await keys(page, 'gd');
    expect(await buffer(page)).toContain(`Alpha|${site}/Alpha`);
    await keys(page, 'u');
    expect(await buffer(page)).toContain('Alpha');
    await keys(page, ':set urls<CR>');
    expect(await buffer(page)).toContain(`Alpha|${site}/Alpha`);
    await keys(page, 'u');
    expect(await buffer(page)).toContain('Alpha');
    expect(await buffer(page)).toContain(`Beta|${site}/Delta`);
  });

  test('gD shows only URLs: a substitution changes only URLs and :w loads them', async ({
    sw,
    site,
    openTab,
    openManager,
  }) => {
    await openTab('Alpha');
    await openTab('Beta');
    const page = await openManager();
    await keys(page, 'gD');
    expect(await buffer(page)).toEqual(expect.arrayContaining([`${site}/Alpha`, `${site}/Beta`]));
    await expect(page.locator('.tb-ghost-title').first()).toBeVisible();
    await expect(page.locator('.tb-view')).toHaveText('urls');
    expect((await storedSettings(sw)).showTitles.tab).toBe(false);
    await keys(page, ':%s/Alpha/Gamma/<CR>');
    expect(await buffer(page)).toContain(`${site}/Gamma`);
    await write(page);
    await expect.poll(() => layout(sw)).toEqual(['Gamma', 'Beta']);
    await expect(page.locator('.tb-view')).toHaveText('urls');
    await keys(page, 'gD');
    expect(await buffer(page)).toContain(`Beta|${site}/Beta`);
  });

  test('the cursor moves inside a URL like in any text', async ({ site, openTab, openManager }) => {
    await openTab('Alpha');
    const page = await openManager();
    await keys(page, 'gg/Alpha<CR>$x');
    expect(await buffer(page)).toContain(`Alpha|${site}/Alph`);
    await keys(page, 'u0f/;;lD');
    expect(await buffer(page)).toContain(`Alpha|${site}/`);
  });

  test('ciW at the end of a line replaces the URL, not the start of the next line', async ({
    sw,
    site,
    openTab,
    openManager,
  }) => {
    await openTab('Alpha');
    await openTab('Beta');
    await openTab('Gamma');
    await group(sw, ['Alpha', 'Beta'], 'G');
    const page = await openManager();
    // URLs ending in a symbol, as many real ones do.
    await keys(page, ':%s#Alpha$#Alpha/#<CR>:%s#Beta$#Beta_(x)#<CR>');
    for (const title of ['Alpha', 'Beta']) {
      await keys(page, `gg/${title}<CR>$ciWexample.org<Esc>`);
      const lines = await buffer(page);
      expect(lines).toContain(`${title}|example.org`);
      expect(lines).toContain(`Gamma|${site}/Gamma`);
      await keys(page, 'u');
      // One u undoes the whole change, as in Vim.
      expect(await buffer(page)).toContain(`${title}|${site}/${title === 'Alpha' ? 'Alpha/' : 'Beta_(x)'}`);
    }
    // aW on the last WORD takes the whitespace before it, here the separator, and stops at the line end.
    await keys(page, 'gg/Beta<CR>$daW');
    const after = await buffer(page);
    expect(after).toContain('Beta');
    expect(after).toContain(`Gamma|${site}/Gamma`);
  });

  test(':cleanurls removes tracking parameters', async ({ context, sw, site, openManager }) => {
    const tab = await context.newPage();
    await tab.goto(`${site}/Alpha?utm_source=x&id=1`);
    const page = await openManager();
    await keys(page, ':cleanurls<CR>');
    await expect(page.locator('#message')).toContainText('Removed tracking parameters from 1 URL');
    await keys(page, ':w<CR>y');
    await expect.poll(() => tabs(sw).then((t) => t.map((x) => x.url))).toContain(`${site}/Alpha?id=1`);
  });

  test('Tab in insert mode types a tab character, so a new line can have a title', async ({ openTab, openManager }) => {
    await openTab('Alpha');
    const page = await openManager();
    await keys(page, 'GoSomething');
    await page.keyboard.press('Tab');
    await keys(page, 'example.org<Esc>');
    expect(await buffer(page)).toContain('Something|example.org');
    await expect(page.locator('.cm-content')).toBeFocused();
  });
});

test.describe('command line', () => {
  const input = (page: Page) => page.locator('.cm-vim-panel input');

  test('Tab, Ctrl-N and Ctrl-P complete commands and arguments', async ({ openManager }) => {
    const page = await openManager();
    await keys(page, ':ded<Tab>');
    await expect(input(page)).toHaveValue('dedup');
    await keys(page, '<Esc><Esc>:set no<Tab>');
    await expect(input(page)).toHaveValue('set nourls');
    await expect(page.locator('.tb-complete [role=option]')).toHaveCount(4);
    await keys(page, '<C-n>');
    await expect(input(page)).toHaveValue('set notitles');
    await keys(page, '<C-p><S-Tab>');
    await expect(input(page)).toHaveValue('set no');
    await keys(page, '<C-p>');
    await expect(input(page)).toHaveValue('set norelativenumber');
    await keys(page, '<Esc>');
    await expect(input(page)).toHaveValue('set no');
    await expect(page.locator('.tb-complete')).toBeHidden();
    await keys(page, '<Esc>:colo nor<Tab><CR>');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'nord');
  });

  test(':m0 moves a line to the top and :t. duplicates it', async ({ sw, openTab, openManager }) => {
    await openTab('Alpha');
    await openTab('Beta');
    const page = await openManager();
    await keys(page, 'gg/Beta<CR>:m0<CR>');
    expect((await lines(page))[0]).toBe('Beta');
    await keys(page, ':t.<CR>');
    expect((await lines(page)).slice(0, 2)).toEqual(['Beta', 'Beta']);
    await write(page);
    await expect.poll(() => layout(sw)).toEqual(['Beta', 'Beta', 'Alpha']);
  });
});

test.describe('protection', () => {
  test('edits that change a hidden id are refused', async ({ openTab, openManager }) => {
    await openTab('Alpha');
    await openTab('Beta');
    const page = await openManager();
    const before = await page.locator('.cm-content').textContent();
    await keys(page, ':%s/^/X/<CR>');
    await expect(page.locator('#message')).toContainText('Refused');
    await keys(page, ':%s/\\d/9/<CR>');
    expect(await page.locator('.cm-content').textContent()).toBe(before);
    await expect(page.locator('.tb-name')).toHaveText('tabspoon');
  });

  test('b moves to the previous line from the start of a title', async ({ openTab, openManager }) => {
    await openTab('Alpha one');
    await openTab('Beta');
    const page = await openManager();
    await keys(page, 'gg/Beta<CR>0');
    await expect(page.locator('.tb-status-right')).toContainText('3/3');
    await keys(page, 'b');
    await expect(page.locator('.tb-status-right')).toContainText('2/3');
  });

  test('an invalid substitute pattern leaves the buffer alone', async ({ openTab, openManager, consoleErrors }) => {
    await openTab('Alpha');
    const page = await openManager();
    const lines = await page.locator('.cm-line').count();
    await keys(page, ':%s/?utm_[^\\t]*//<CR>');
    expect(await page.locator('.cm-line').count()).toBe(lines);
    await expect(page.locator('.tb-name')).toHaveText('tabspoon');
    await expect(page.locator('#message')).toContainText('Invalid regular expression');
    // Vim logs the bad pattern too.
    expect(consoleErrors.splice(0)).toEqual([expect.stringContaining('Invalid regular expression')]);
  });

  test('a held Enter does not confirm the dialog', async ({ sw, openTab, openManager }) => {
    await openTab('Alpha');
    await openTab('Beta');
    const page = await openManager();
    await keys(page, 'gg/Beta<CR>dd:w');
    await page.keyboard.down('Enter');
    await expect(page.locator('#confirm')).toBeVisible();
    await page
      .locator('#confirm')
      .evaluate(() =>
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true })),
      );
    await page.keyboard.up('Enter');
    await expect(page.locator('#confirm')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#confirm')).toBeHidden();
    expect(await layout(sw)).toEqual(['Alpha', 'Beta']);
  });

  test('keyboard focus stays in confirmation and activates the chosen button', async ({ sw, openTab, openManager }) => {
    await openTab('Alpha');
    await openTab('Beta');
    const page = await openManager();
    await keys(page, 'gg/Beta<CR>dd:w<CR>');
    const cancel = page.getByRole('button', { name: 'Cancel' });
    const apply = page.getByRole('button', { name: 'Apply' });
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(apply).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#confirm')).toBeHidden();
    expect(await layout(sw)).toEqual(['Alpha', 'Beta']);

    await keys(page, ':w<CR>');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(apply).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('#confirm')).toBeHidden();
    await expect.poll(() => layout(sw)).toEqual(['Alpha']);
  });

  test('Help can close from its button or Escape', async ({ openManager }) => {
    const page = await openManager();
    await keys(page, ':h<CR>');
    await page.keyboard.press('Tab');
    const close = page.getByRole('button', { name: 'Close', exact: true });
    await expect(close).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('#help')).toBeHidden();
    await keys(page, ':h<CR>');
    await page.keyboard.press('Escape');
    await expect(page.locator('#help')).toBeHidden();
  });

  test('simple edits skip the dialog when set to, closing never does', async ({ sw, openTab, openManager }) => {
    await setSettings(sw, { confirm: 'simple' });
    await openTab('Alpha');
    await openTab('Beta');
    const page = await openManager();
    await keys(page, 'gg/Beta<CR>ddggP:w<CR>');
    await expect(page.locator('#message')).toContainText('Applied: moved 1');
    expect(await layout(sw)).toEqual(['Beta', 'Alpha']);
    await keys(page, 'gg/Alpha<CR>dd:w<CR>');
    await expect(page.locator('#confirm')).toBeVisible();
  });

  test('help scrolls with j and closes only on its keys', async ({ openManager }) => {
    const page = await openManager();
    await page.setViewportSize({ width: 900, height: 500 });
    await keys(page, ':h<CR>');
    await expect(page.locator('#help')).toBeVisible();
    await page.keyboard.press('x');
    await expect(page.locator('#help')).toBeVisible();
    await page.keyboard.press('Control+d');
    await expect.poll(() => page.locator('#help .dialog').evaluate((d) => d.scrollTop)).toBeGreaterThan(0);
    await keys(page, 'g?');
    await expect(page.locator('#help')).toBeHidden();
  });

  test(':set nu and :set rnu show line numbers', async ({ openTab, openManager }) => {
    await openTab('Alpha');
    await openTab('Beta');
    const page = await openManager();
    await keys(page, ':set nu<CR>');
    await expect(page.locator('.cm-lineNumbers .cm-gutterElement').filter({ hasText: /^3$/ })).toHaveCount(1);
    await keys(page, ':set rnu<CR>gg');
    await expect(page.locator('.cm-lineNumbers .cm-gutterElement').filter({ hasText: /^2$/ })).toHaveCount(1);
  });
});

test.describe('all windows', () => {
  /** The window id of each test page, by title. */
  const windowsOf = (sw: Worker) =>
    sw.evaluate(async () =>
      Object.fromEntries((await chrome.tabs.query({ url: 'http://127.0.0.1/*' })).map((t) => [t.title, t.windowId])),
    );

  test(':e windows moves a tab to another window and opens a new window', async ({ context, sw, openTab, site }) => {
    await openTab('Alpha');
    await openTab('Beta');
    await sw.evaluate((url) => chrome.windows.create({ url, focused: false }), `${site}/Gamma`);
    await expect.poll(async () => Object.keys(await windowsOf(sw)).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
    const before = await windowsOf(sw);
    expect(before.Gamma).not.toBe(before.Alpha);

    const page = await openEditorTab(context, sw, 'Alpha');
    await keys(page, ':e windows<CR>');
    await expect(page.locator('.tb-window')).toHaveCount(2);
    // Search finds a tab in the other window; the line moves under that window's header.
    await keys(page, '/Beta<CR>dd/Gamma<CR>p');
    await write(page);
    await expect.poll(async () => (await windowsOf(sw)).Beta).toBe(before.Gamma);

    // A new # header with a line under it opens a window with that tab.
    await keys(page, '/Alpha<CR>ddGo# Later<Esc>p');
    await expect(page.locator('.tb-window')).toHaveCount(3);
    await write(page);
    await expect
      .poll(async () => {
        const now = await windowsOf(sw);
        return now.Alpha !== before.Alpha && now.Alpha !== before.Gamma;
      })
      .toBe(true);
    await expect(page.locator('.tb-window')).toHaveCount(3);
  });

  test(':sort recent in :e windows uses the last-used time of tabs in every window', async ({
    context,
    sw,
    openTab,
    site,
  }) => {
    await openTab('Alpha');
    await sw.evaluate((url) => chrome.windows.create({ url, focused: false }), `${site}/Gamma`);
    await sw.evaluate((url) => chrome.windows.create({ url: [url, `${url}2`], focused: false }), `${site}/Beta`);
    await expect.poll(async () => Object.keys(await windowsOf(sw)).length).toBe(4);
    const page = await openEditorTab(context, sw, 'Alpha');
    await keys(page, ':e windows<CR>');
    await expect(page.locator('.tb-window')).toHaveCount(3);
    // Beta opened active in its window; Beta2, used after it, must move above it.
    await new Promise((r) => setTimeout(r, 20));
    await activate(sw, 'Beta2');
    await page.bringToFront();
    await keys(page, ':sort recent<CR>');
    await expect(page.locator('#message')).toContainText('Sorted by recent use');
    const after = await lines(page);
    expect(after.indexOf('Beta2')).toBeGreaterThan(-1);
    expect(after.indexOf('Beta2')).toBeLessThan(after.indexOf('Beta'));
  });
});
