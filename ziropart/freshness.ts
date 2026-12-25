// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type { FreshnessStatus } from './types.js';

export const DEFAULT_PRICE_TTL_S = 86_400 * 7; // 7 days for non-API imported/feed prices
export const DEFAULT_EXPIRED_TTL_S = 86_400 * 90; // 90 days expiration boundary

export interface FreshnessResult {
  readonly status: FreshnessStatus;
  readonly ageSeconds: number;
  readonly ageLabel: string;
}

export function formatRelativeAge(ageSeconds: number): string {
  const s = Math.max(0, Math.floor(ageSeconds));
  if (s < 60) return 'Updated just now';
  const mins = Math.floor(s / 60);
  if (mins < 60) return `Updated ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Updated ${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Updated 1d ago';
  return `Updated ${days}d ago`;
}

export function evaluateFreshness(
  updatedAtIso: string,
  nowMs: number = Date.now(),
  staleAfterS: number = DEFAULT_PRICE_TTL_S,
  expireAfterS: number = DEFAULT_EXPIRED_TTL_S,
): FreshnessResult {
  const updatedMs = Date.parse(updatedAtIso);
  if (Number.isNaN(updatedMs)) {
    return {
      status: 'expired',
      ageSeconds: Number.POSITIVE_INFINITY,
      ageLabel: 'Timestamp unavailable',
    };
  }
  const ageSeconds = Math.max(0, Math.floor((nowMs - updatedMs) / 1000));
  const ageLabel = formatRelativeAge(ageSeconds);
  if (ageSeconds > expireAfterS) {
    return { status: 'expired', ageSeconds, ageLabel };
  }
  if (ageSeconds > staleAfterS) {
    return { status: 'stale', ageSeconds, ageLabel };
  }
  return { status: 'fresh', ageSeconds, ageLabel };
}
