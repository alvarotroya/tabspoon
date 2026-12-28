export const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'] as const;

export type GroupColor = (typeof GROUP_COLORS)[number];

export const NO_GROUP = -1;

export interface TabState {
  id: number;
  title: string;
  url: string;
  pinned: boolean;
  active: boolean;
  /** NO_GROUP when the tab is not in a group. */
  groupId: number;
  /** When the tab was last active, in milliseconds since the epoch, if the browser says. */
  lastAccessed?: number;
  /** The favicon the browser reports; Firefox shows only this one. */
  favIconUrl?: string;
  /** The window the tab is in, in a buffer of all windows; else the state's window. */
  windowId?: number;
}

export interface GroupState {
  id: number;
  title: string;
  color: GroupColor;
  collapsed: boolean;
}

export interface WindowInfo {
  id: number;
  /** A private window: tabs cannot move between private and normal windows. */
  incognito: boolean;
}

/**
 * The tabs of one window, in tab-strip order. A buffer of all windows has `windows` too: the
 * windows in order, each tab's `windowId` naming its window, and `windowId` the window the
 * editor was opened for.
 */
export interface WindowState {
  windowId: number;
  tabs: TabState[];
  groups: GroupState[];
  windows?: WindowInfo[];
}

/** The windows of a state: all of them, or the one window of a single-window buffer. */
export function windowsOf(state: WindowState): WindowInfo[] {
  return state.windows ?? [{ id: state.windowId, incognito: false }];
}

/** The window a tab of `state` is in. */
export function windowOfTab(tab: TabState, state: WindowState): number {
  return tab.windowId ?? state.windowId;
}

export interface LineError {
  /** 0-based line number in the buffer. */
  line: number;
  message: string;
}
