import type { Panel } from '@codemirror/view';
import type { View } from '../core/render';
import type { EditorApp } from './state';

const VIEW_NAMES: Record<View, string> = { both: 'titles+urls', titles: 'titles', urls: 'urls' };

function span(text: string, cls: string) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}

/** Redraw the status line for the buffer on screen. */
export function updateBar(app: EditorApp) {
  if (!app.statusDom || !app.view) return;
  const buffer = app.buffers[app.active];
  const { view, mode } = app;
  const modified = buffer.isModified();
  const line = view.state.doc.lineAt(view.state.selection.main.head).number;
  const left = span('', 'tb-status-left');
  left.append(span(mode.toUpperCase(), `tb-mode tb-mode-${mode.split(' ')[0]}`));
  left.append(span(buffer.label + (modified ? ' [+]' : ''), 'tb-name'));
  if (buffer.stale) {
    const how = modified ? ':e! reloads, dropping your edits' : 'Ctrl-L reloads';
    left.append(span(`${buffer.changedLabel} changed · ${how}`, 'tb-stale'));
  }
  left.append(span(VIEW_NAMES[buffer.bufferView()], 'tb-view'));
  left.append(hints(...buffer.hints));
  const parts = buffer.stats().parts;
  parts.push(`${line}/${view.state.doc.lines}`);
  const right = span(parts.join(' · '), 'tb-status-right');
  if (app.pendingKeys) right.prepend(span(app.pendingKeys, 'tb-pending'));
  app.statusDom.replaceChildren(left, right);
}

/** The status line, as a CodeMirror panel under the buffer. */
export function statusPanel(app: EditorApp): () => Panel {
  return () => {
    const dom = document.createElement('div');
    dom.className = 'tb-status';
    dom.setAttribute('role', 'status');
    app.statusDom = dom;
    queueMicrotask(() => updateBar(app));
    return {
      dom,
      update: (u) => {
        if (u.docChanged || u.selectionSet) updateBar(app);
      },
    };
  };
}

/**
 * Key hints such as `:w apply · q close`, each key in a <kbd>. Narrow windows, such as the
 * popup, show only the essential ones; the first hint must be essential, since each later
 * one draws its own separator.
 */
function hints(...pairs: [key: string, what: string, essential?: boolean][]): HTMLElement {
  const el = span('', 'tb-hints');
  for (const [key, what, essential] of pairs) {
    const hint = span('', essential ? 'tb-hint' : 'tb-hint tb-hint-more');
    const kbd = document.createElement('kbd');
    kbd.textContent = key;
    hint.append(kbd, ` ${what}`);
    el.append(hint);
  }
  return el;
}
