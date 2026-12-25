// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type { PriceBreak } from './types.js';
import type { LionCircuitsRetrievalStatus } from './connectors/lioncircuits/lioncircuits.types.js';

export type SupportedCountry = 'IN' | 'GLOBAL';

export type IndianSupplierId = 'robu' | 'robopro' | 'sparerobo';

export type MatchConfidence = 'Exact Match' | 'High Confidence' | 'Possible Match' | 'No Match';

export type StockStatus = 'in_stock' | 'out_of_stock' | 'low_stock' | 'unknown';

export type GstStatus = 'included' | 'excluded' | 'unknown';

export type ShippingStatus = 'included' | 'excluded' | 'unknown';

export interface CountryPricingConfig {
  readonly country: SupportedCountry;
  readonly currency: string;
  readonly supplierRegion: string;
  readonly pricingSourceLabel: string;
}

export const INDIA_PRICING_CONFIG: CountryPricingConfig = {
  country: 'IN',
  currency: 'INR',
  supplierRegion: 'India',
  pricingSourceLabel: 'Indian Suppliers',
};

export const GLOBAL_PRICING_CONFIG: CountryPricingConfig = {
  country: 'GLOBAL',
  currency: 'USD',
  supplierRegion: 'Global',
  pricingSourceLabel: 'Imported Catalog Feeds',
};

export const INDIA_UNAVAILABLE_MESSAGE =
  'Indian supplier pricing is currently unavailable for this component.';

/**
 * Structured specification extracted from a placed schematic component / BOM row.
 * Missing fields remain undefined; specifications are never invented.
 */
export interface ComponentMatchSpec {
  readonly ziroPartNumber?: string;
  readonly reference?: string;
  readonly name?: string;
  readonly category?: string;
  readonly manufacturer?: string;
  readonly mpn?: string;
  readonly supplierSku?: string;
  readonly value?: string;
  readonly footprint?: string;
  readonly packageName?: string;
  readonly voltageRating?: string;
  readonly tolerance?: string;
  readonly powerRating?: string;
  readonly datasheetUrl?: string;
  readonly libraryRef?: string;
}

export interface SupplierProductCandidate {
  readonly supplierId: string;
  readonly supplierName: string;
  readonly country: string;
  readonly supplierSku: string;
  readonly productUrl: string;
  readonly title: string;
  readonly category?: string;
  readonly manufacturer?: string;
  readonly mpn?: string;
  readonly value?: string;
  readonly packageName?: string;
  readonly footprint?: string;
  readonly voltageRating?: string;
  readonly datasheetUrl?: string;
  readonly currency: string;
  /** Price per pack (or per unit when packQty === 1), exact decimal string. */
  readonly packPrice: string | null;
  /** Number of individual components included in one purchasable pack (>= 1). */
  readonly packQty: number;
  /** Computed unit price = packPrice / packQty, exact decimal string. */
  readonly unitPrice: string | null;
  readonly moq: number;
  readonly priceBreaks?: readonly PriceBreak[];
  readonly stockStatus: StockStatus;
  readonly stockQty: number | null;
  readonly gstStatus: GstStatus;
  readonly shippingStatus: ShippingStatus;
  readonly lastCheckedUtc: string;
  readonly sourceNotes?: string;
}

export interface ProductMatchResult {
  readonly confidence: MatchConfidence;
  readonly score: number;
  readonly reasons: readonly string[];
  readonly rejectedReasons: readonly string[];
  readonly needsUserConfirmation: boolean;
}

export interface MatchedSupplierOffer {
  readonly product: SupplierProductCandidate;
  readonly match: ProductMatchResult;
}

export interface AdapterSearchOptions {
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly limit?: number;
  readonly nowMs?: number;
}

export interface AdapterFetchResult<T> {
  readonly ok: boolean;
  readonly supplierId: string;
  readonly data: T;
  readonly error?: string;
  readonly blocked?: boolean;
  readonly durationMs: number;
}

/**
 * Uniform contract for Indian electronics supplier adapters.
 * Every adapter must respect robots.txt, ToS flags, rate limits, and timeouts.
 */
export interface SupplierAdapter {
  readonly id: string;
  readonly name: string;
  readonly country: string;
  readonly baseUrl: string;
  readonly allowedHosts: readonly string[];
  readonly enabled: boolean;
  readonly tosReviewed: boolean;
  readonly robotsAllowed: boolean;
  readonly maxReqPerMin: number;
  searchProducts(
    spec: ComponentMatchSpec,
    options?: AdapterSearchOptions,
  ): Promise<AdapterFetchResult<readonly SupplierProductCandidate[]>>;
  extractProductDetails(
    rawHtmlOrJson: string,
    productUrl: string,
    nowMs?: number,
  ): SupplierProductCandidate | null;
  extractPrice(rawHtmlOrJson: string): {
    currency: string;
    packPrice: string | null;
    packQty: number;
    gstStatus: GstStatus;
  };
  extractStockStatus(rawHtmlOrJson: string): {
    stockStatus: StockStatus;
    stockQty: number | null;
  };
  extractPackQuantity(text: string): number;
  normalizeProductData(raw: Partial<SupplierProductCandidate>): SupplierProductCandidate | null;
  validateProductMatch(
    spec: ComponentMatchSpec,
    candidate: SupplierProductCandidate,
  ): ProductMatchResult;
}

export interface ProcurementCostBreakdown {
  readonly requiredQty: number;
  readonly packQty: number;
  readonly purchasePacks: number;
  readonly purchaseQty: number;
  readonly unitPrice: string | null;
  readonly packPrice: string | null;
  readonly procurementCost: string | null;
  readonly currency: string;
}

export interface IndianBomProcurementLine {
  readonly refs: string;
  readonly componentName: string;
  readonly value: string;
  readonly manufacturer: string;
  readonly mpn: string;
  readonly footprint: string;
  readonly category: string;
  readonly ziropartPartNumber: string | null;
  readonly requiredQty: number;
  readonly dnp: boolean;
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  readonly supplierSku: string | null;
  readonly productUrl: string | null;
  readonly currency: string;
  readonly unitPrice: string | null;
  readonly packPrice: string | null;
  readonly packQty: number;
  readonly purchasePacks: number;
  readonly purchaseQty: number;
  readonly procurementCost: string | null;
  readonly stockStatus: StockStatus;
  readonly gstStatus: GstStatus;
  readonly shippingStatus: ShippingStatus;
  readonly matchConfidence: MatchConfidence;
  readonly retrievalStatus: LionCircuitsRetrievalStatus;
  readonly matchReasons: readonly string[];
  readonly needsUserConfirmation: boolean;
  readonly lastCheckedUtc: string | null;
  readonly isStale: boolean;
  readonly unavailableMessage: string | null;
  readonly alternatives: readonly MatchedSupplierOffer[];
}

export interface SupplierCostSummary {
  readonly supplierId: string;
  readonly supplierName: string;
  readonly lineCount: number;
  readonly totalCost: string;
  readonly currency: string;
}

export interface IndianBomSummary {
  readonly country: SupportedCountry;
  readonly currency: string;
  readonly lines: readonly IndianBomProcurementLine[];
  readonly totalComponentCost: string | null;
  readonly totalRequiredQty: number;
  readonly pricedLineCount: number;
  readonly unavailableLineCount: number;
  readonly dnpLineCount: number;
  readonly staleLineCount: number;
  readonly needsConfirmationCount: number;
  readonly supplierBreakdown: readonly SupplierCostSummary[];
  readonly isPartial: boolean;
  readonly gstNote: string;
  readonly shippingNote: string;
}
