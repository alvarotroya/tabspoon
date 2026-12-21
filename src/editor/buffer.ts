import type { View } from '../core/render';
import type { SortKey } from '../core/transforms';

/** Operations shared by the tab and bookmark buffers. */
export interface Buffer {
  stale: boolean;
  busy: boolean;
  readonly label: string;
  readonly changedLabel: string;
  readonly hints: [string, string, boolean?][];
  stats(): { parts: string[] };
  isFolderLine(text: string): boolean;
  isModified(): boolean;
  bufferView(): View;
  write(force?: boolean): Promise<boolean>;
  reload(fresh?: boolean): Promise<void>;
  sort(from: number, to: number | undefined, key: SortKey, reverse: boolean): void;
  dedup(from: number, to: number | undefined): void;
  cleanUrls(from: number, to: number | undefined): void;
  setField(field: 'urls' | 'titles', on: boolean): void;
  enter(toggleFold: () => void): void;
}

/** Debounce browser events and reload a clean, idle buffer or mark it stale. */
export function watchChanges(
  buffer: Buffer,
  env: { active(): boolean; updateBar(): void; vimIdle(): boolean; whenVimIdle(fn: () => void): void },
) {
  let timer: number | undefined;
  const markStale = () => {
    buffer.stale = true;
    env.updateBar();
  };
  const settle = () => {
    if (buffer.busy || !env.active() || buffer.isModified()) return markStale();
    if (env.vimIdle()) return void buffer.reload();
    markStale();
    env.whenVimIdle(schedule);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = window.setTimeout(settle, 150);
  };
  return () => {
    if (buffer.busy) markStale();
    else schedule();
  };
}
