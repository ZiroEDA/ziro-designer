// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] The Learn guide: whether its welcome banner has been closed, and which
 * sections of each path are finished, as bits: bit 0 for the first. The paths are named by the guide's page, not here.
 */
export interface LearnSettings {
  bannerClosed: boolean;
  done: Record<string, number>;
}

export const LEARN_DEFAULTS: LearnSettings = { bannerClosed: false, done: {} };

export function normalizeLearn(stored: unknown): LearnSettings {
  const s = (stored ?? {}) as { bannerClosed?: unknown; done?: unknown };
  const done = s.done && typeof s.done === 'object' && !Array.isArray(s.done) ? s.done : {};
  return {
    bannerClosed: s.bannerClosed === true,
    done: Object.fromEntries(
      Object.entries(done).filter(([, n]) => Number.isInteger(n) && (n as number) >= 0),
    ),
  };
}

/** What either copy has finished, path by path: a section once finished stays finished. */
export function finishedInEither(
  a: Record<string, number>,
  b: Record<string, number>,
): Record<string, number> {
  const out = { ...a };
  for (const [k, n] of Object.entries(b)) out[k] = (out[k] ?? 0) | n;
  return out;
}
