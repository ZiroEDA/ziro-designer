// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

export type LionCircuitsRetrievalStatus =
  | 'VERIFIED_PRICE'
  | 'ESTIMATED_PRICE'
  | 'NO_MATCH'
  | 'PRICE_UNAVAILABLE'
  | 'INCOMPLETE_BOM_DATA'
  | 'SOURCE_UNAVAILABLE'
  | 'STALE_PRICE';

export interface LionCircuitsSpecEntry {
  readonly id?: string;
  readonly name?: string;
  readonly value?: string;
  readonly group?: string;
}

export interface LionCircuitsNextDataComponent {
  readonly mpn?: string;
  readonly manufacturer?: string;
  readonly short_description?: string;
  readonly datasheet?: { readonly url?: string };
  readonly specs?: string | readonly LionCircuitsSpecEntry[];
}

export interface LionCircuitsParsedProduct {
  readonly mpn: string;
  readonly manufacturer: string;
  readonly description: string;
  readonly productUrl: string;
  readonly datasheetUrl?: string;
  readonly packageName?: string;
  readonly voltageRating?: string;
  readonly capacitance?: string;
  readonly resistance?: string;
  readonly currency: string;
  readonly unitPrice: string | null;
  readonly productUnavailable: boolean;
  readonly inStock: boolean;
  readonly lastVerifiedUtc: string;
  readonly rawSpecs: Readonly<Record<string, string>>;
}

export interface LionCircuitsValidationResult {
  readonly ok: boolean;
  readonly status: LionCircuitsRetrievalStatus;
  readonly reasons: readonly string[];
}
