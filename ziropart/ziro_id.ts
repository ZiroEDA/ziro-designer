// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type { ZiroId, ZiroPartNumber } from './types.js';

const ZP_NUMBER_RE = /^ZP-\d{6,}$/;
const LEGACY_ZIRO_ID_RE = /^ZIRO-\d{6,}$/;

export function formatZiroPartNumber(seq: number | bigint): ZiroPartNumber {
  const n = typeof seq === 'bigint' ? seq : BigInt(Math.trunc(seq));
  if (n <= 0n) {
    throw new Error(`ZIROPART part number sequence must be positive, got ${String(seq)}`);
  }
  return `ZP-${n.toString().padStart(6, '0')}`;
}

export function isValidZiroPartNumber(value: string | null | undefined): value is ZiroPartNumber {
  return typeof value === 'string' && ZP_NUMBER_RE.test(value.trim());
}

export function parseZiroPartNumber(value: string): bigint {
  const trimmed = value.trim();
  if (!isValidZiroPartNumber(trimmed)) {
    throw new Error(`Invalid ZIROPART part number: ${value}`);
  }
  return BigInt(trimmed.slice(3));
}

export function formatZiroId(seq: number | bigint): ZiroId {
  return formatZiroPartNumber(seq);
}

export function isValidZiroId(value: string | null | undefined): value is ZiroId {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return ZP_NUMBER_RE.test(trimmed) || LEGACY_ZIRO_ID_RE.test(trimmed);
}

export function parseZiroId(value: string): bigint {
  const trimmed = value.trim();
  if (ZP_NUMBER_RE.test(trimmed)) return BigInt(trimmed.slice(3));
  if (LEGACY_ZIRO_ID_RE.test(trimmed)) return BigInt(trimmed.slice(5));
  throw new Error(`Invalid ZIROPART identifier: ${value}`);
}

/**
 * Concurrency-safe monotonic sequence allocator for `ZP-XXXXXX` part numbers.
 * Never derives numbers by counting existing catalog rows; always advances
 * monotonically so deletions or concurrent registrations cannot collide.
 */
export class ZiroPartSequenceAllocator {
  private nextSeq: bigint;

  constructor(initialNextSeq: number | bigint = 1n) {
    const start =
      typeof initialNextSeq === 'bigint' ? initialNextSeq : BigInt(Math.trunc(initialNextSeq));
    this.nextSeq = start > 0n ? start : 1n;
  }

  peekNext(): bigint {
    return this.nextSeq;
  }

  allocateNext(): ZiroPartNumber {
    const seq = this.nextSeq;
    this.nextSeq = seq + 1n;
    return formatZiroPartNumber(seq);
  }

  advancePast(existingPartNumbers: Iterable<string | null | undefined>): void {
    for (const num of existingPartNumbers) {
      if (!num || !isValidZiroPartNumber(num)) continue;
      const parsed = parseZiroPartNumber(num);
      if (parsed >= this.nextSeq) {
        this.nextSeq = parsed + 1n;
      }
    }
  }

  restore(nextSeq: number | bigint | string): void {
    const parsed = typeof nextSeq === 'bigint' ? nextSeq : BigInt(nextSeq);
    if (parsed > this.nextSeq) {
      this.nextSeq = parsed;
    }
  }
}
