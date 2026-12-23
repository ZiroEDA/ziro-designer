// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Whether there is a Learn guide, and which of its two paths is open. The lessons are a page served
 * from its own origin, LEARN_URL: a separate program, not part of this one. A build without
 * VITE_LEARN_URL has no guide at all.
 *
 * `?learn=tour` and `?learn=project` on the app's URL open a path (the workspace links here),
 * `?learn=1` opens the guide on its own first page, and `?learn=0` leaves it out for the tab's
 * session.
 */
import { useSyncExternalStore } from 'react';
import { setLearnOpener } from '@ziroeda/common/eda_base_frame_help_menu.js';

export const LEARN_URL: string =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_LEARN_URL ?? '';

export type LearnPath = 'tour' | 'project';

export interface LearnState {
  open: boolean;
  /** null: the guide's own first page, which offers both. */
  path: LearnPath | null;
}

const KEY = 'ziroeda.learn';
const isPath = (v: string | null): v is LearnPath => v === 'tour' || v === 'project';

/** What a URL's flag, or what this tab last had, asks for; 'off' for no guide. */
export function readLearn(flag: string | null, kept: string | null): LearnState | 'off' {
  const v = flag ?? kept;
  if (v === '0') return 'off';
  return { open: isPath(v) || v === '1', path: isPath(v) ? v : null };
}

function kept(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function keep(v: string | null): void {
  try {
    if (v === null) window.sessionStorage.removeItem(KEY);
    else window.sessionStorage.setItem(KEY, v);
  } catch {
    // private window: a reload just opens without it
  }
}

/** The URL's flag, taken off the address so a reload goes by what the student did since. */
function takeFlag(): string | null {
  const url = new URL(window.location.href);
  const flag = url.searchParams.get('learn');
  if (flag === null) return null;
  url.searchParams.delete('learn');
  window.history.replaceState(window.history.state, '', url);
  keep(flag);
  return flag;
}

let state: LearnState | 'off' =
  typeof window === 'undefined' || !LEARN_URL ? 'off' : readLearn(takeFlag(), kept());
const listeners = new Set<() => void>();

export const learnEnabled = (): boolean => state !== 'off';

export function setLearn(next: LearnState): void {
  if (state === 'off') return;
  state = next;
  keep(next.open ? (next.path ?? '1') : null);
  for (const l of listeners) l();
}

// At load, not from an effect: the frames build their menus while they first render.
if (learnEnabled()) setLearnOpener(() => setLearn({ open: true, path: null }));

const CLOSED: LearnState = { open: false, path: null };

export function useLearn(): LearnState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (state === 'off' ? CLOSED : state),
  );
}
