// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type {
  AdapterFetchResult,
  AdapterSearchOptions,
  ComponentMatchSpec,
  SupplierAdapter,
  SupplierProductCandidate,
} from '../india_types.js';
import { LionCircuitsConnector } from '../connectors/lioncircuits/lioncircuits.connector.js';
import {
  ElectronicsCompSupplierAdapter,
  Element14IndiaSupplierAdapter,
  KtronSupplierAdapter,
  QuartzComponentsSupplierAdapter,
  RoboproSupplierAdapter,
  RobuSupplierAdapter,
  SpareRoboSupplierAdapter,
} from './indian_adapters.js';

export interface RegistrySearchResult {
  readonly products: readonly SupplierProductCandidate[];
  readonly results: readonly AdapterFetchResult<readonly SupplierProductCandidate[]>[];
}

/**
 * Coordinates multiple country-scoped supplier adapters with failure isolation.
 * One adapter throwing, timing out, or being disabled never crashes the Price Engine.
 */
export class SupplierAdapterRegistry {
  private readonly adapters: SupplierAdapter[];

  constructor(adapters?: readonly SupplierAdapter[]) {
    this.adapters = adapters
      ? [...adapters]
      : [
          new RobuSupplierAdapter(),
          new RoboproSupplierAdapter(),
          new SpareRoboSupplierAdapter(),
          new ElectronicsCompSupplierAdapter(),
          new KtronSupplierAdapter(),
          new QuartzComponentsSupplierAdapter(),
          new Element14IndiaSupplierAdapter(),
          new LionCircuitsConnector(),
        ];
  }

  getAdapters(country?: string): readonly SupplierAdapter[] {
    if (!country) return this.adapters;
    const upper = country.toUpperCase();
    return this.adapters.filter((a) => a.country.toUpperCase() === upper);
  }

  async searchAll(
    spec: ComponentMatchSpec,
    country = 'IN',
    options?: AdapterSearchOptions,
  ): Promise<RegistrySearchResult> {
    const targets = this.getAdapters(country);
    const settled = await Promise.all(
      targets.map(
        async (adapter): Promise<AdapterFetchResult<readonly SupplierProductCandidate[]>> => {
          const start = Date.now();
          try {
            return await adapter.searchProducts(spec, options);
          } catch (err) {
            return {
              ok: false,
              supplierId: adapter.id,
              data: [],
              error: err instanceof Error ? err.message : String(err),
              durationMs: Date.now() - start,
            };
          }
        },
      ),
    );

    const products: SupplierProductCandidate[] = [];
    for (const res of settled) {
      if (res.ok && res.data.length > 0) {
        products.push(...res.data);
      }
    }
    return { products, results: settled };
  }
}
