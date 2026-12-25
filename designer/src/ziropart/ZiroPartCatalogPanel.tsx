// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  formatCurrencyAmount,
  type FeedImportResult,
  type PublicCatalogPart,
} from '@ziroeda/ziropart';
import {
  enrichPartFromKiCadLibrary,
  ensureZiroPartHydrated,
  flagWrongPrice,
  getZiroPartCatalog,
  importCatalogFeedAndPersist,
  subscribeZiroPart,
} from './store.js';
import './ziropart.css';

export interface ZiroPartCatalogPanelProps {
  readonly initialQuery?: string;
  readonly onPlacePart: (part: PublicCatalogPart) => void | Promise<void>;
  readonly placingLabel?: string;
}

const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'CNY'] as const;

function statusBadgeClass(status: PublicCatalogPart['pricingStatus']): string {
  switch (status) {
    case 'verified':
      return 'zp-badge zp-badge-verified';
    case 'estimated':
      return 'zp-badge zp-badge-estimated';
    case 'stale':
      return 'zp-badge zp-badge-stale';
    default:
      return 'zp-badge zp-badge-unavailable';
  }
}

function statusLabel(part: PublicCatalogPart): string {
  if (part.pricingStatus === 'verified') return 'Verified';
  if (part.pricingStatus === 'estimated') return 'Estimated';
  if (part.pricingStatus === 'stale') return 'May be outdated';
  return 'Price unavailable';
}

export function ZiroPartCatalogPanel({
  initialQuery = '',
  onPlacePart,
  placingLabel = 'Place',
}: ZiroPartCatalogPanelProps): JSX.Element {
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [packageName, setPackageName] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [hasPricingOnly, setHasPricingOnly] = useState(false);
  const [currency, setCurrency] = useState<string>('USD');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showImporter, setShowImporter] = useState(false);
  const [feedText, setFeedText] = useState('');
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [rev, setRev] = useState(0);

  useEffect(() => {
    void ensureZiroPartHydrated();
    return subscribeZiroPart(() => setRev((r) => r + 1));
  }, []);

  const searchResult = useMemo(() => {
    void rev;
    return getZiroPartCatalog().search({
      query,
      category: category || undefined,
      manufacturer: manufacturer || undefined,
      packageName: packageName || undefined,
      inStockOnly,
      hasPricingOnly,
      targetCurrency: currency,
      limit: 150,
    });
  }, [query, category, manufacturer, packageName, inStockOnly, hasPricingOnly, currency, rev]);

  const selected = useMemo(() => {
    if (searchResult.items.length === 0) return null;
    if (selectedId) {
      const match = searchResult.items.find((p) => p.ziroId === selectedId);
      if (match) return match;
    }
    return searchResult.items[0]!;
  }, [searchResult.items, selectedId]);

  useEffect(() => {
    if (selected && !selected.datasheetUrl && selected.symbolLibId.includes(':')) {
      void enrichPartFromKiCadLibrary(selected);
    }
  }, [selected]);

  const handleImport = useCallback(async () => {
    if (!feedText.trim()) return;
    try {
      const res: FeedImportResult = await importCatalogFeedAndPersist(feedText, 'catalog-import');
      setImportStatus(
        `Imported ${res.importedCount} component(s); quarantined ${res.quarantinedCount} invalid row(s).`,
      );
      if (res.importedCount > 0) setShowImporter(false);
    } catch (err) {
      setImportStatus(err instanceof Error ? err.message : String(err));
    }
  }, [feedText]);

  const handleFileUpload = useCallback(async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setFeedText(text);
  }, []);

  const handleReportWrongPrice = useCallback(async (part: PublicCatalogPart) => {
    await flagWrongPrice(part.ziroId, 'Flagged by designer in catalog UI');
    setActionStatus(`Flagged ${part.mpn} for price review.`);
  }, []);

  return (
    <div className="zp-shell" data-testid="ziropart-catalog">
      <div className="zp-toolbar">
        <div className="zp-brand">
          <span>ZIROPART</span>
          <span className="zp-brand-tag">Catalog &amp; Price Engine</span>
        </div>
        <input
          className="zp-search"
          type="search"
          aria-label="Search ZIROPART catalog"
          placeholder="Search ZP-000001, MPN, manufacturer, value, specs..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="zp-select"
          aria-label="Filter by manufacturer"
          value={manufacturer}
          onChange={(e) => setManufacturer(e.target.value)}
        >
          <option value="">All Manufacturers</option>
          {searchResult.manufacturers.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          className="zp-select"
          aria-label="Filter by package"
          value={packageName}
          onChange={(e) => setPackageName(e.target.value)}
        >
          <option value="">All Packages</option>
          {searchResult.packages.map((pkg) => (
            <option key={pkg} value={pkg}>
              {pkg}
            </option>
          ))}
        </select>
        <select
          className="zp-select"
          aria-label="Display currency"
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
        >
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <label className="zp-check">
          <input
            type="checkbox"
            checked={inStockOnly}
            onChange={(e) => setInStockOnly(e.target.checked)}
          />
          In stock
        </label>
        <label className="zp-check">
          <input
            type="checkbox"
            checked={hasPricingOnly}
            onChange={(e) => setHasPricingOnly(e.target.checked)}
          />
          Priced only
        </label>
        <button type="button" className="zp-btn" onClick={() => setShowImporter((v) => !v)}>
          {showImporter ? 'Close Importer' : 'Import Feed'}
        </button>
      </div>

      {showImporter && (
        <div className="zp-importer">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>Import Permitted Catalog Feed (CSV / TSV / JSON)</strong>
            <input
              type="file"
              accept=".csv,.tsv,.json,.txt"
              aria-label="Upload catalog feed file"
              onChange={(e) => void handleFileUpload(e.target.files?.[0])}
            />
          </div>
          <textarea
            aria-label="Catalog feed content"
            placeholder="Paste CSV (mpn,manufacturer,category,package,symbol,footprint,currency,1+,10+,30+,100+,stock,stock_verified,updated_at) or JSON..."
            value={feedText}
            onChange={(e) => setFeedText(e.target.value)}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="zp-btn zp-btn-primary"
              onClick={() => void handleImport()}
            >
              Import into Catalog
            </button>
            {importStatus && <span className="zp-muted">{importStatus}</span>}
          </div>
        </div>
      )}

      {actionStatus && (
        <div
          style={{ padding: '4px 10px', background: '#2f2f2f', borderBottom: '1px solid #1e1e1e' }}
        >
          <span>{actionStatus}</span>
        </div>
      )}

      <div className="zp-body">
        <aside className="zp-sidebar" aria-label="Component categories">
          <div className="zp-cat-header">Categories ({searchResult.totalCount})</div>
          <button
            type="button"
            className={`zp-cat-item${category === '' ? ' active' : ''}`}
            onClick={() => setCategory('')}
          >
            All Categories
          </button>
          {searchResult.categories.map((cat) => (
            <button
              type="button"
              key={cat}
              className={`zp-cat-item${category === cat ? ' active' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </aside>

        <div className="zp-table-wrap">
          <table className="zp-table">
            <thead>
              <tr>
                <th>ZIROPART #</th>
                <th>Component / MPN</th>
                <th>Manufacturer</th>
                <th>Package</th>
                <th>1+ Price</th>
                <th>Stock</th>
              </tr>
            </thead>
            <tbody>
              {searchResult.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="zp-muted" style={{ padding: 16 }}>
                    No matching components. Adjust filters or import a permitted catalog feed.
                  </td>
                </tr>
              ) : (
                searchResult.items.map((item) => (
                  <tr
                    key={item.ziropartPartNumber}
                    className={
                      selected?.ziropartPartNumber === item.ziropartPartNumber
                        ? 'selected'
                        : undefined
                    }
                    onClick={() => setSelectedId(item.ziropartPartNumber)}
                  >
                    <td className="zp-mono">{item.ziropartPartNumber}</td>
                    <td>
                      <div>
                        <strong>{item.mpn}</strong>
                      </div>
                      <div className="zp-muted" style={{ fontSize: 11 }}>
                        {item.description || item.symbolLibId}
                      </div>
                    </td>
                    <td>{item.manufacturer}</td>
                    <td>{item.packageName || '—'}</td>
                    <td className="zp-mono">
                      {item.unitPrice1 !== null && item.currency ? (
                        <>
                          {formatCurrencyAmount(item.unitPrice1, 2, 4)} {item.currency}
                          <div style={{ marginTop: 2 }}>
                            <span className={statusBadgeClass(item.pricingStatus)}>
                              {statusLabel(item)}
                            </span>
                          </div>
                        </>
                      ) : (
                        <span className="zp-muted">Unavailable</span>
                      )}
                    </td>
                    <td>
                      {item.stockVerified && item.stockQty !== null ? (
                        <span>{item.stockQty.toLocaleString()} in stock</span>
                      ) : (
                        <span className="zp-muted">Not verified</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <aside className="zp-inspector" aria-label="Component details">
          {selected ? (
            <>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 8,
                }}
              >
                <div>
                  <div className="zp-mono zp-muted" style={{ fontSize: 11 }}>
                    {selected.ziropartPartNumber}
                  </div>
                  <div className="zp-insp-title">{selected.mpn}</div>
                  <div className="zp-muted">{selected.manufacturer}</div>
                </div>
                {selected.imageUrl && (
                  <img
                    src={selected.imageUrl}
                    alt={selected.mpn}
                    style={{
                      width: 48,
                      height: 48,
                      objectFit: 'contain',
                      background: '#1e1e1e',
                      borderRadius: 3,
                    }}
                  />
                )}
              </div>

              <div className="zp-actions-row">
                <button
                  type="button"
                  className="zp-btn zp-btn-primary"
                  onClick={() => void onPlacePart(selected)}
                >
                  {placingLabel}
                </button>
                {selected.datasheetUrl && (
                  <a
                    className="zp-btn"
                    href={selected.datasheetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ textDecoration: 'none' }}
                  >
                    Datasheet
                  </a>
                )}
                {selected.priceTiers.length > 0 && (
                  <button
                    type="button"
                    className="zp-btn"
                    onClick={() => void handleReportWrongPrice(selected)}
                  >
                    Report wrong price
                  </button>
                )}
              </div>

              <div className="zp-kv">
                <span className="zp-kv-k">Category</span>
                <span>{selected.category}</span>
                <span className="zp-kv-k">Package</span>
                <span>{selected.packageName || '—'}</span>
                <span className="zp-kv-k">Symbol</span>
                <span className="zp-mono">{selected.symbolLibId || '—'}</span>
                <span className="zp-kv-k">Footprint</span>
                <span className="zp-mono">{selected.footprintLibId || '—'}</span>
                <span className="zp-kv-k">Stock</span>
                <span>
                  {selected.stockVerified && selected.stockQty !== null
                    ? `${selected.stockQty.toLocaleString()} (Verified)`
                    : 'Not verified'}
                </span>
                <span className="zp-kv-k">Pricing</span>
                <span>
                  <span className={statusBadgeClass(selected.pricingStatus)}>
                    {statusLabel(selected)}
                  </span>
                  {selected.updatedAgeLabel ? ` · ${selected.updatedAgeLabel}` : ''}
                </span>
              </div>

              <div>
                <div className="zp-muted" style={{ marginBottom: 4, fontWeight: 600 }}>
                  Expected Prices ({selected.currency ?? currency})
                </div>
                {selected.priceTiers.length > 0 ? (
                  <table className="zp-tiers">
                    <thead>
                      <tr>
                        <th>Quantity</th>
                        <th>Expected Price</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selected.priceTiers.map((tier) => (
                        <tr key={tier.minQty}>
                          <td className="zp-mono">{tier.label}</td>
                          <td className="zp-mono">
                            {formatCurrencyAmount(tier.unitPrice, 2, 4)} {tier.currency}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="zp-muted">
                    Price unavailable — import a permitted pricing feed to display verified or
                    estimated tiers.
                  </div>
                )}
              </div>

              {Object.keys(selected.specs).length > 0 && (
                <div>
                  <div className="zp-muted" style={{ marginBottom: 4, fontWeight: 600 }}>
                    Specifications
                  </div>
                  <div className="zp-kv">
                    {Object.entries(selected.specs).map(([k, v]) => (
                      <div key={k} style={{ display: 'contents' }}>
                        <span className="zp-kv-k">{k}</span>
                        <span>{v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selected.attribution && (
                <div className="zp-muted" style={{ fontSize: 10 }}>
                  {selected.attribution}
                </div>
              )}
            </>
          ) : (
            <div className="zp-muted">
              Select a component to inspect pricing and specifications.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
