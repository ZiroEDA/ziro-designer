// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { formatCurrencyAmount, multiplyDecimals } from './decimal.js';
import type { CurrencyConversionRate, ExpectedPriceTier, PriceBreak } from './types.js';

export interface SelectedPriceBreak {
  readonly minQty: number;
  readonly unitPrice: string;
}

/**
 * Selects the best applicable quantity break for `quantity`: the tier with
 * the largest `minQty <= quantity`. Returns null if `breaks` is empty or
 * every tier requires strictly more than `quantity`.
 */
export function selectPriceBreak(
  breaks: readonly PriceBreak[],
  quantity: number,
): SelectedPriceBreak | null {
  if (!Number.isFinite(quantity) || quantity < 1 || breaks.length === 0) {
    return null;
  }
  let chosen: PriceBreak | null = null;
  for (const br of breaks) {
    if (br.minQty <= quantity) {
      if (!chosen || br.minQty > chosen.minQty) {
        chosen = br;
      }
    }
  }
  if (!chosen) return null;
  return {
    minQty: chosen.minQty,
    unitPrice: chosen.unitPrice,
  };
}

export function convertCurrencyAmount(
  amount: string,
  fromCurrency: string,
  toCurrency: string,
  fxRates: readonly CurrencyConversionRate[],
): { amount: string; currency: string; converted: boolean } | null {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) {
    return { amount, currency: to, converted: false };
  }
  const direct = fxRates.find(
    (r) => r.fromCurrency.toUpperCase() === from && r.toCurrency.toUpperCase() === to,
  );
  if (direct) {
    return {
      amount: formatCurrencyAmount(multiplyDecimals(amount, direct.rate), 2, 6),
      currency: to,
      converted: true,
    };
  }
  return null;
}

export function computeExtendedPrice(unitPrice: string, quantity: number): string {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new Error(`Invalid line quantity: ${quantity}`);
  }
  return formatCurrencyAmount(multiplyDecimals(unitPrice, quantity), 2, 4);
}

/**
 * Maps validated offer breaks into display-ready tier rows (e.g. "1+", "10+", "30+", "100+").
 * Only returns tiers actually backed by valid data in `breaks`; never fabricates missing tiers.
 */
export function buildSupportedPriceTiers(
  breaks: readonly PriceBreak[],
  sourceCurrency: string,
  targetCurrency: string,
  fxRates: readonly CurrencyConversionRate[] = [],
): { tiers: ExpectedPriceTier[]; currency: string; fxConverted: boolean } {
  const sorted = [...breaks].sort((a, b) => a.minQty - b.minQty);
  if (sorted.length === 0) {
    return { tiers: [], currency: targetCurrency.toUpperCase(), fxConverted: false };
  }

  let outCurrency = sourceCurrency.toUpperCase();
  let fxConverted = false;
  const target = targetCurrency.toUpperCase();
  if (outCurrency !== target) {
    const sample = convertCurrencyAmount(sorted[0]!.unitPrice, outCurrency, target, fxRates);
    if (sample) {
      outCurrency = target;
      fxConverted = true;
    }
  }

  const tiers: ExpectedPriceTier[] = sorted.map((br) => {
    const unit = fxConverted
      ? convertCurrencyAmount(br.unitPrice, sourceCurrency, outCurrency, fxRates)!.amount
      : formatCurrencyAmount(br.unitPrice, 2, 5);
    return {
      minQty: br.minQty,
      label: `${br.minQty}+`,
      unitPrice: unit,
      currency: outCurrency,
    };
  });

  return { tiers, currency: outCurrency, fxConverted };
}
