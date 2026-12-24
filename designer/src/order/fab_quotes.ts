// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The manufacturers' own prices for a board, asked of the service at VITE_FAB_QUOTE_URL. Which
 * manufacturers, what they charge and where their order page is all come from that service; the
 * designer holds none of it. Only the size, layer count and quantity are sent, never the design.
 */

export const FAB_QUOTE_URL: string | undefined = import.meta.env.VITE_FAB_QUOTE_URL || undefined;

export interface FAB_BOARD {
  widthMm: number;
  heightMm: number;
  layers: number;
  qty: number;
}

export interface FAB_DELIVERY {
  id: string;
  /** The courier service as the manufacturer names it. */
  label: string;
  /** INR for this order; 0 is free. */
  price: number;
  /** Working days after the boards are made; null when not stated. */
  days: [number, number] | null;
}

export interface FAB_OFFER {
  id: string;
  /** The manufacturer's own name for the service ("Rush"). */
  label: string;
  /** Working days to make the boards. */
  days: [number, number];
  /** Boards the price is for: a manufacturer may round the quantity up. */
  units: number;
  /** INR before tax, and the tax; the delivery picked is added to them. */
  price: number;
  gst: number;
  /** The manufacturer's usual one first. */
  delivery: FAB_DELIVERY[];
}

export interface FAB_ROW {
  id: string;
  name: string;
  orderUrl: string;
  status: 'ok' | 'manual' | 'unreachable';
  offers: FAB_OFFER[];
}

/** An https address, so that nothing the service sends can open as a script. */
const isPage = (aUrl: unknown): boolean => {
  try {
    return typeof aUrl === 'string' && new URL(aUrl).protocol === 'https:';
  } catch {
    return false;
  }
};

export async function fetchFabQuotes(
  aBoard: FAB_BOARD,
  aSignal: AbortSignal,
  aUrl = FAB_QUOTE_URL,
): Promise<FAB_ROW[]> {
  if (!aUrl) throw new Error('No quote service');

  const r = await fetch(aUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(aBoard),
    signal: aSignal,
  });

  if (!r.ok) throw new Error(`Quote service: HTTP ${r.status}`);

  const { fabs } = (await r.json()) as { fabs?: FAB_ROW[] };

  if (!Array.isArray(fabs)) throw new Error('Quote service: unreadable answer');

  return fabs.filter((f) => isPage(f.orderUrl) && Array.isArray(f.offers));
}
