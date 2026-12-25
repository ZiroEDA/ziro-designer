// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type { ZiroPartCatalog } from './catalog.js';
import type { FeedImportResult } from './importer.js';
import { parseCatalogFeed } from './importer.js';
import type {
  CatalogSearchQuery,
  CatalogSearchResult,
  PriceReportRecord,
  ZiroId,
} from './types.js';

export interface ZiroPartBackend {
  search(query: CatalogSearchQuery): Promise<CatalogSearchResult>;
  importFeed(content: string, sourceId?: string): Promise<FeedImportResult>;
  reportWrongPrice(ziroId: ZiroId, reason: string, userId?: string): Promise<PriceReportRecord>;
}

export class LocalZiroPartBackend implements ZiroPartBackend {
  private readonly reports: PriceReportRecord[] = [];

  constructor(readonly catalog: ZiroPartCatalog) {}

  async search(query: CatalogSearchQuery): Promise<CatalogSearchResult> {
    return this.catalog.search(query);
  }

  async importFeed(content: string, sourceId = 'catalog-import'): Promise<FeedImportResult> {
    return parseCatalogFeed(content, { defaultSourceId: sourceId, catalog: this.catalog });
  }

  async reportWrongPrice(
    ziroId: ZiroId,
    reason: string,
    userId = 'local-user',
  ): Promise<PriceReportRecord> {
    this.catalog.markNeedsReview(ziroId);
    const report: PriceReportRecord = {
      reportId: `rpt-${this.reports.length + 1}`,
      ziroId,
      reportedBy: userId,
      reason: reason.trim() || 'User flagged inaccurate price',
      createdAt: new Date().toISOString(),
    };
    this.reports.push(report);
    return report;
  }

  getReports(): readonly PriceReportRecord[] {
    return this.reports;
  }
}
