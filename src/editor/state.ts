import type { EditorView } from '@codemirror/view';
import { DEFAULTS, type Settings } from '../settings';
import type { BookmarkBuffer } from './bookmarks/buffer';
import { createBookmarkBuffer } from './bookmarkFactory';
import { TabBuffer } from './tabs/tabBuffer';

export type Numbers = 'off' | 'absolute' | 'relative';

/**
 * Everything the editor page changes while it runs. One instance is created at startup and
 * passed to every function that reads or changes it.
 */
export class EditorApp {
  readonly isPopup: boolean;
  /** Popup mode: the window named in the page's URL. */
  readonly requestedWindowId: number | undefined;
  readonly dom: {
    message: HTMLElement;
    confirm: HTMLElement;
    confirmBody: HTMLElement;
    confirmTitle: HTMLElement;
    help: HTMLElement;
    editor: HTMLElement;
  };

  /** The window whose tabs are edited. Set during startup. */
  windowId!: number;
  /** Tab mode: the editor's own tab, which is not part of the buffer. */
  selfTabId: number | undefined;
  /** Popup mode: the popup window. */
  popupWindowId: number | undefined;
  /** Tab mode: the tab to return to when the editor closes. */
  fromTabId: number | undefined;

  /** Created by the first reload. */
  view!: EditorView;
  settings: Settings = DEFAULTS;
  numbers: Numbers = 'off';
  mode = 'normal';
  pendingKeys = '';
  statusDom: HTMLElement | undefined;
  closing = false;
  /** Called once Vim is next idle; see whenVimIdle. */
  idleWaiters = new Set<() => void>();

  /** Which buffer is on screen. */
  active: 'tabs' | 'bookmarks' = 'tabs';
  readonly buffers: { tabs: TabBuffer; bookmarks: BookmarkBuffer };
  get bookmarks() {
    return this.buffers.bookmarks;
  }
  set bookmarks(buffer: BookmarkBuffer) {
    this.buffers.bookmarks = buffer;
  }

  constructor(search: string, doc: Document) {
    this.buffers = { tabs: new TabBuffer(this), bookmarks: createBookmarkBuffer(this) };
    const params = new URLSearchParams(search);
    this.isPopup = params.has('window');
    this.requestedWindowId = Number(params.get('window')) || undefined;
    this.fromTabId = Number(params.get('from')) || undefined;
    const $ = (id: string) => doc.getElementById(id) as HTMLElement;
    this.dom = {
      message: $('message'),
      confirm: $('confirm'),
      confirmBody: $('confirm-body'),
      confirmTitle: $('confirm-title'),
      help: $('help'),
      editor: $('editor'),
    };
  }
}
