// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

/** ZIROPART unique sequential part number formatted as `ZP-000001`. */
export type ZiroPartNumber = `ZP-${string}`;

/** ZIROPART internal part identifier (supports `ZP-000001` and legacy `ZIRO-000001`). */
export type ZiroId = ZiroPartNumber | `ZIRO-${string}`;

export type SourceType = 'feed' | 'import' | 'kicad_library' | 'scrape';

export type MatchSource = 'mpn' | 'feed' | 'import' | 'manual' | 'kicad_library';

export type FreshnessStatus = 'fresh' | 'stale' | 'expired';

export type PublicPriceStatus = 'verified' | 'estimated' | 'stale' | 'unavailable' | 'unmatched';

export interface PriceBreak {
  readonly minQty: number;
  /** Exact decimal string representation (e.g. "0.0145"). */
  readonly unitPrice: string;
}

export interface SourceConfig {
  readonly id: string;
  readonly type: SourceType;
  readonly enabled: boolean;
  readonly tosReviewed: boolean;
  readonly robotsAllowed: boolean;
  readonly cacheAllowed: boolean;
  readonly showAttribution: boolean;
  readonly attributionText?: string;
  readonly maxReqPerMin: number;
  readonly ttlPriceS: number;
  readonly ttlStockS: number;
}

/** Internal supplier offer record (NEVER exposed directly to end-user UI). */
export interface SupplierOfferRecord {
  readonly offerId: string;
  readonly ziroId: ZiroId;
  readonly sourceId: string;
  readonly supplierSku?: string;
  readonly productUrl?: string;
  readonly matchSource: MatchSource;
  readonly currency: string;
  readonly priceBreaks: readonly PriceBreak[];
  readonly stockQty: number | null;
  readonly stockVerified: boolean;
  readonly isEstimated: boolean;
  readonly needsReview: boolean;
  readonly updatedAt: string;
  readonly fetchedAt: string;
  readonly rawRef?: string;
}

export interface CatalogPartRecord {
  readonly ziroId: ZiroId;
  readonly ziropartPartNumber: ZiroPartNumber;
  readonly mpn: string;
  readonly normalizedMpn: string;
  readonly manufacturer: string;
  readonly normalizedManufacturer: string;
  readonly category: string;
  readonly subcategory?: string;
  readonly packageName: string;
  readonly value?: string;
  readonly description: string;
  readonly symbolLibId: string;
  readonly footprintLibId: string;
  readonly datasheetUrl?: string;
  readonly imageUrl?: string;
  readonly specs: Readonly<Record<string, string>>;
  readonly offers: readonly SupplierOfferRecord[];
}

export interface CurrencyConversionRate {
  readonly fromCurrency: string;
  readonly toCurrency: string;
  readonly rate: string;
  readonly updatedAt: string;
}

export interface ExpectedPriceTier {
  readonly minQty: number;
  readonly label: string;
  readonly unitPrice: string;
  readonly currency: string;
}

/** Public-safe part summary for UI search results & inspection. Never contains source URLs/SKUs. */
export interface PublicCatalogPart {
  readonly ziroId: ZiroId;
  readonly ziropartPartNumber: ZiroPartNumber;
  readonly mpn: string;
  readonly manufacturer: string;
  readonly category: string;
  readonly subcategory?: string;
  readonly packageName: string;
  readonly value?: string;
  readonly description: string;
  readonly symbolLibId: string;
  readonly footprintLibId: string;
  readonly datasheetUrl?: string;
  readonly imageUrl?: string;
  readonly specs: Readonly<Record<string, string>>;
  readonly pricingStatus: PublicPriceStatus;
  readonly currency: string | null;
  readonly priceTiers: readonly ExpectedPriceTier[];
  readonly unitPrice1: string | null;
  readonly stockQty: number | null;
  readonly stockVerified: boolean;
  readonly updatedAt: string | null;
  readonly updatedAgeLabel: string | null;
  readonly isEstimated: boolean;
  readonly needsReview: boolean;
  readonly attribution?: string;
}

/** Public-safe BOM line pricing projection. Never contains supplier name, SKU, or source URL. */
export interface PublicLinePrice {
  readonly ziro_id: ZiroId | null;
  readonly ziropart_part_number: ZiroPartNumber | null;
  readonly unit_price: string | null;
  readonly extended_price: string | null;
  readonly currency: string | null;
  readonly quantity_tier_used: number | null;
  readonly status: PublicPriceStatus;
  readonly updated_at: string | null;
  readonly attribution?: string;
}

/** Internal admin-only provenance projection. */
export interface AdminLinePrice extends PublicLinePrice {
  readonly source_id: string | null;
  readonly supplier_sku: string | null;
  readonly product_url: string | null;
  readonly match_source: MatchSource | null;
  readonly raw_ref: string | null;
}

export interface BomLineInput {
  readonly refs: string;
  readonly quantity: number;
  readonly value?: string;
  readonly footprint?: string;
  readonly manufacturer?: string;
  readonly mpn?: string;
  readonly ziroId?: string;
  readonly dnp?: boolean;
  readonly excludeFromBom?: boolean;
}

export interface BomCostLine {
  readonly refs: string;
  readonly quantity: number;
  readonly componentName: string;
  readonly manufacturer: string;
  readonly mpn: string;
  readonly ziroId: ZiroId | null;
  readonly ziropartPartNumber: ZiroPartNumber | null;
  readonly dnp: boolean;
  readonly unitPrice: string | null;
  readonly subtotal: string | null;
  readonly currency: string | null;
  readonly quantityTierUsed: number | null;
  readonly status: PublicPriceStatus;
  readonly updatedAt: string | null;
  readonly updatedAgeLabel: string | null;
  readonly isEstimated: boolean;
}

export interface BomCostSummary {
  readonly targetCurrency: string;
  readonly lines: readonly BomCostLine[];
  readonly totalEstimatedCost: string | null;
  readonly totalQuantity: number;
  readonly pricedLineCount: number;
  readonly verifiedLineCount: number;
  readonly estimatedLineCount: number;
  readonly unavailableLineCount: number;
  readonly unmatchedLineCount: number;
  readonly dnpLineCount: number;
  readonly isPartial: boolean;
  readonly label: 'Estimated';
}

export interface QuarantineRecord {
  readonly reason: string;
  readonly details: string;
  readonly sourceId?: string;
  readonly rawRow?: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface PriceReportRecord {
  readonly reportId: string;
  readonly ziroId: ZiroId;
  readonly reportedBy: string;
  readonly reason: string;
  readonly createdAt: string;
}

export interface CatalogSearchQuery {
  readonly query?: string;
  readonly category?: string;
  readonly manufacturer?: string;
  readonly packageName?: string;
  readonly inStockOnly?: boolean;
  readonly hasPricingOnly?: boolean;
  readonly limit?: number;
  readonly offset?: number;
  readonly targetCurrency?: string;
}

export interface CatalogSearchResult {
  readonly items: readonly PublicCatalogPart[];
  readonly totalCount: number;
  readonly categories: readonly string[];
  readonly manufacturers: readonly string[];
  readonly packages: readonly string[];
}
