// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import type { BomRow } from '@ziroeda/eeschema';
import {
  INDIAN_SUPPLIER_POLICIES,
  evaluateBomCost,
  evaluateIndianBomCost,
  extractBomComponent,
  formatCurrencyAmount,
  formatInr,
  type BomLineInput,
  type IndianBomLineInput,
  type PublicPriceStatus,
  type SupportedCountry,
  type ZiroId,
} from '@ziroeda/ziropart';
import {
  ensureZiroPartHydrated,
  flagWrongPrice,
  getIndianSupplierOffers,
  getLastIndiaRefreshStatus,
  getLiveSupplierStatus,
  getProjectCountry,
  getZiroPartCatalog,
  importIndianOffersFromFeed,
  refreshIndianPricesForBom,
  setProjectCountry,
  subscribeZiroPart,
} from './store.js';
import './ziropart.css';

export interface ZiroPartBomModalProps {
  readonly rows: readonly BomRow[];
  readonly onClose: () => void;
  readonly onOpenCatalog?: (searchQuery?: string) => void;
  readonly defaultCountry?: SupportedCountry;
}

const GLOBAL_CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'CNY'] as const;

type ModalTab = 'price_engine' | 'bom' | 'admin_sources';
type SortKey = 'refs' | 'cost' | 'confidence';

function toBomInputs(rows: readonly BomRow[]): BomLineInput[] {
  return rows.map((row) => ({
    refs: row.refs,
    quantity: row.qty,
    value: row.fields.Value ?? row.fields.value ?? '',
    footprint: row.fields.Footprint ?? row.fields.footprint ?? '',
    manufacturer: row.fields.Manufacturer ?? row.fields.mfg ?? row.fields.Mfr ?? '',
    mpn: row.fields.MPN ?? row.fields.mpn ?? '',
    ziroId: row.fields.ZiroPart ?? row.fields.ziro_id ?? '',
    dnp: row.dnp,
  }));
}

function toIndianBomInputs(rows: readonly BomRow[]): IndianBomLineInput[] {
  return rows.map((row) => {
    const ext = extractBomComponent(row);
    return {
      refs: ext.refs,
      quantity: ext.qty,
      value: ext.value,
      footprint: ext.footprint,
      packageName: ext.packageName || ext.footprint,
      manufacturer: ext.manufacturer,
      mpn: ext.mpn,
      category: ext.componentType,
      voltageRating: ext.specs.voltageRating,
      supplierSku: ext.supplierSku || undefined,
      completeness: ext.completeness,
      ziroPartNumber: ext.ziropartPartNumber || null,
      dnp: ext.dnp,
    };
  });
}

function statusText(status: PublicPriceStatus, dnp: boolean): string {
  if (dnp) return 'DNP';
  switch (status) {
    case 'verified':
      return 'Verified';
    case 'estimated':
      return 'Estimated';
    case 'stale':
      return 'May be outdated';
    case 'unmatched':
      return 'Unmatched';
    default:
      return 'Unavailable';
  }
}

function formatUtcToLocal(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString();
}

export function ZiroPartBomModal({
  rows,
  onClose,
  onOpenCatalog,
  defaultCountry,
}: ZiroPartBomModalProps): JSX.Element {
  const [country, setCountryState] = useState<SupportedCountry>(
    () => defaultCountry ?? getProjectCountry(),
  );
  const [tab, setTab] = useState<ModalTab>('price_engine');
  const [currency, setCurrency] = useState(
    (defaultCountry ?? getProjectCountry()) === 'IN' ? 'INR' : 'USD',
  );
  const [searchText, setSearchText] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('refs');
  const [refreshing, setRefreshing] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importSupplier, setImportSupplier] = useState('electronicscomp');
  const [rev, setRev] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void ensureZiroPartHydrated().then(() => {
      if (country === 'IN' && rows.length > 0) {
        void refreshIndianPricesForBom();
      }
    });
    return subscribeZiroPart(() => setRev((r) => r + 1));
  }, [country, rows.length]);

  const handleCountryChange = useCallback((next: SupportedCountry) => {
    setCountryState(next);
    setProjectCountry(next);
    setCurrency(next === 'IN' ? 'INR' : 'USD');
    setSupplierFilter('ALL');
  }, []);

  const handleRefreshIndia = useCallback(async () => {
    setRefreshing(true);
    try {
      const msg = await refreshIndianPricesForBom();
      setNotice(msg);
    } finally {
      setRefreshing(false);
    }
  }, []);

  const handleImportIndianFeed = useCallback(async () => {
    if (!importText.trim()) {
      setNotice('Paste an authorized INR CSV, TSV, or JSON supplier feed first.');
      return;
    }
    const res = await importIndianOffersFromFeed(importText, importSupplier);
    if (res.offers.length > 0) {
      setNotice(
        `Imported ${res.offers.length} validated INR offer(s)${res.rejectedCount > 0 ? ` (${res.rejectedCount} rejected)` : ''}.`,
      );
      setImportText('');
      setImportOpen(false);
    } else {
      setNotice(res.errors[0] ?? 'No valid INR offers found in the pasted feed.');
    }
  }, [importText, importSupplier]);

  const extractedBomRows = useMemo(() => rows.map((row) => extractBomComponent(row)), [rows]);

  const indiaSummary = useMemo(() => {
    void rev;
    return evaluateIndianBomCost({
      rows: toIndianBomInputs(rows),
      offers: getIndianSupplierOffers(),
      country: 'IN',
    });
  }, [rows, rev]);

  const globalSummary = useMemo(() => {
    void rev;
    return evaluateBomCost({
      rows: toBomInputs(rows),
      catalog: getZiroPartCatalog(),
      targetCurrency: currency,
    });
  }, [rows, currency, rev]);

  const filteredIndiaLines = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = indiaSummary.lines.filter((line) => {
      if (supplierFilter !== 'ALL' && line.supplierId !== supplierFilter) return false;
      if (!q) return true;
      return [
        line.refs,
        line.componentName,
        line.value,
        line.mpn,
        line.manufacturer,
        line.footprint,
        line.ziropartPartNumber ?? '',
        line.supplierName ?? '',
        line.supplierSku ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortKey === 'cost') {
        const av = a.procurementCost ? Number.parseFloat(a.procurementCost) : -1;
        const bv = b.procurementCost ? Number.parseFloat(b.procurementCost) : -1;
        return bv - av;
      }
      if (sortKey === 'confidence') {
        return a.matchConfidence.localeCompare(b.matchConfidence);
      }
      return a.refs.localeCompare(b.refs);
    });
    return sorted;
  }, [indiaSummary.lines, searchText, supplierFilter, sortKey]);

  const handleReport = useCallback(async (ziroId: ZiroId) => {
    await flagWrongPrice(ziroId, 'Flagged in BOM cost view');
    setNotice(`Marked ${ziroId} for price review.`);
  }, []);

  const handleExportCsv = useCallback(() => {
    const escapeCsv = (v: string) => `"${v.replace(/"/g, '""')}"`;
    let csv: string;
    if (country === 'IN') {
      const header = [
        'Refs',
        'ZIROEDA Part Number',
        'Component',
        'Value',
        'MPN',
        'Footprint',
        'Required Qty',
        'Supplier',
        'Supplier SKU',
        'Unit Price (INR)',
        'Pack Price (INR)',
        'Pack Qty',
        'Purchase Qty',
        'Procurement Cost (INR)',
        'Availability',
        'Match Confidence',
        'Last Checked (UTC)',
        'Product URL',
      ];
      const body = indiaSummary.lines.map((line) =>
        [
          line.refs,
          line.ziropartPartNumber ?? '',
          line.componentName,
          line.value,
          line.mpn,
          line.footprint,
          String(line.requiredQty),
          line.supplierName ?? '',
          line.supplierSku ?? '',
          line.unitPrice ?? '',
          line.packPrice ?? '',
          String(line.packQty),
          String(line.purchaseQty),
          line.procurementCost ?? '',
          line.stockStatus,
          line.matchConfidence,
          line.lastCheckedUtc ?? '',
          line.productUrl ?? '',
        ]
          .map(escapeCsv)
          .join(','),
      );
      csv = [header.join(','), ...body].join('\n');
    } else {
      const header = [
        'Refs',
        'ZIROPART #',
        'Component',
        'Manufacturer',
        'MPN',
        'Quantity',
        'Tier',
        'UnitPrice',
        'Subtotal',
        'Currency',
        'Status',
      ];
      const body = globalSummary.lines.map((line) =>
        [
          line.refs,
          line.ziropartPartNumber ?? '',
          line.componentName,
          line.manufacturer,
          line.mpn,
          String(line.quantity),
          line.quantityTierUsed ? `${line.quantityTierUsed}+` : '',
          line.unitPrice ?? '',
          line.subtotal ?? '',
          line.currency ?? globalSummary.targetCurrency,
          statusText(line.status, line.dnp),
        ]
          .map(escapeCsv)
          .join(','),
      );
      csv = [header.join(','), ...body].join('\n');
    }
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = country === 'IN' ? 'ziroeda-india-bom-inr.csv' : 'ziropart-bom-cost.csv';
    a.click();
    URL.revokeObjectURL(url);
  }, [country, indiaSummary, globalSummary]);

  const lastRefreshMsg = getLastIndiaRefreshStatus();

  return (
    <DialogShim
      title={
        country === 'IN'
          ? 'ZIROPART — Automatic BOM & India Price Engine (INR)'
          : 'ZIROPART — Estimated BOM Cost'
      }
      onClose={onClose}
      style={{ width: 1120, height: 690 }}
    >
      <div className="zp-shell" data-testid="ziropart-bom">
        <div className="zp-toolbar" style={{ flexWrap: 'wrap', gap: 6 }}>
          <div className="zp-brand">
            <span>ZIROPART</span>
            <span className="zp-brand-tag">
              {country === 'IN' ? 'India BOM Price Engine' : 'Estimated BOM Cost'}
            </span>
          </div>

          <span className="zp-muted">Country:</span>
          <select
            className="zp-select"
            aria-label="Pricing country"
            value={country}
            onChange={(e) => handleCountryChange(e.target.value as SupportedCountry)}
          >
            <option value="IN">India (INR — Indian Suppliers)</option>
            <option value="GLOBAL">Global (Imported Feeds)</option>
          </select>

          {country === 'GLOBAL' && (
            <>
              <span className="zp-muted">Currency:</span>
              <select
                className="zp-select"
                aria-label="BOM currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
              >
                {GLOBAL_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </>
          )}

          <button
            type="button"
            className="zp-btn"
            style={tab === 'price_engine' ? { fontWeight: 700, borderColor: '#5ea1ff' } : undefined}
            onClick={() => setTab('price_engine')}
          >
            Price Engine
          </button>
          <button
            type="button"
            className="zp-btn"
            style={tab === 'bom' ? { fontWeight: 700, borderColor: '#5ea1ff' } : undefined}
            onClick={() => setTab('bom')}
          >
            BOM ({rows.length})
          </button>
          <button
            type="button"
            className="zp-btn"
            style={
              tab === 'admin_sources' ? { fontWeight: 700, borderColor: '#5ea1ff' } : undefined
            }
            onClick={() => setTab('admin_sources')}
          >
            Sources ({INDIAN_SUPPLIER_POLICIES.length})
          </button>

          <span style={{ flex: 1 }} />

          {country === 'IN' && (
            <>
              <button type="button" className="zp-btn" onClick={() => setImportOpen((v) => !v)}>
                Import INR Feed
              </button>
              <button
                type="button"
                className="zp-btn"
                disabled={refreshing}
                onClick={() => void handleRefreshIndia()}
              >
                {refreshing ? 'Refreshing...' : 'Refresh Prices'}
              </button>
            </>
          )}
          {onOpenCatalog && (
            <button type="button" className="zp-btn" onClick={() => onOpenCatalog()}>
              Open Catalog
            </button>
          )}
          <button type="button" className="zp-btn" onClick={handleExportCsv}>
            Export BOM CSV
          </button>
          <button type="button" className="zp-btn" onClick={onClose}>
            Close
          </button>
        </div>

        {country === 'IN' ? (
          <div className="zp-bom-cards">
            <div className="zp-bom-card">
              <div className="zp-bom-card-label">Estimated Component Cost (INR)</div>
              <div className="zp-bom-card-value zp-mono">
                {indiaSummary.totalComponentCost !== null
                  ? formatInr(indiaSummary.totalComponentCost)
                  : 'Unavailable'}
              </div>
            </div>
            <div className="zp-bom-card">
              <div className="zp-bom-card-label">Required Components</div>
              <div className="zp-bom-card-value">{indiaSummary.totalRequiredQty}</div>
            </div>
            <div className="zp-bom-card">
              <div className="zp-bom-card-label">Priced / Unavailable</div>
              <div className="zp-bom-card-value">
                {indiaSummary.pricedLineCount} / {indiaSummary.unavailableLineCount}
              </div>
            </div>
            <div className="zp-bom-card">
              <div className="zp-bom-card-label">Region / Freshness</div>
              <div className="zp-bom-card-value" style={{ fontSize: 12 }}>
                India (INR) · {indiaSummary.staleLineCount} stale
              </div>
            </div>
          </div>
        ) : (
          <div className="zp-bom-cards">
            <div className="zp-bom-card">
              <div className="zp-bom-card-label">Estimated Total Cost</div>
              <div className="zp-bom-card-value zp-mono">
                {globalSummary.totalEstimatedCost !== null
                  ? `${formatCurrencyAmount(globalSummary.totalEstimatedCost, 2, 4)} ${globalSummary.targetCurrency}`
                  : 'Unavailable'}
              </div>
            </div>
            <div className="zp-bom-card">
              <div className="zp-bom-card-label">Active Components</div>
              <div className="zp-bom-card-value">{globalSummary.totalQuantity}</div>
            </div>
            <div className="zp-bom-card">
              <div className="zp-bom-card-label">Priced Lines</div>
              <div className="zp-bom-card-value">
                {globalSummary.pricedLineCount} /{' '}
                {globalSummary.lines.length - globalSummary.dnpLineCount}
              </div>
            </div>
            <div className="zp-bom-card">
              <div className="zp-bom-card-label">Completeness</div>
              <div className="zp-bom-card-value" style={{ fontSize: 13 }}>
                {globalSummary.isPartial
                  ? `Partial (${globalSummary.unavailableLineCount + globalSummary.unmatchedLineCount} unpriced)`
                  : globalSummary.lines.length === 0
                    ? 'Empty BOM'
                    : 'Complete'}
              </div>
            </div>
          </div>
        )}

        {country === 'IN' && indiaSummary.supplierBreakdown.length > 0 && (
          <div
            style={{
              padding: '6px 10px',
              background: '#262626',
              borderBottom: '1px solid #1e1e1e',
              display: 'flex',
              gap: 12,
              flexWrap: 'wrap',
              fontSize: 12,
            }}
          >
            <span className="zp-muted">Supplier Breakdown:</span>
            {indiaSummary.supplierBreakdown.map((s) => (
              <span key={s.supplierId} className="zp-mono">
                {s.supplierName}: {formatInr(s.totalCost)} ({s.lineCount})
              </span>
            ))}
          </div>
        )}

        {country === 'IN' && importOpen && (
          <div
            style={{
              padding: '8px 10px',
              background: '#242424',
              borderBottom: '1px solid #1e1e1e',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span className="zp-muted" style={{ fontSize: 12 }}>
                Import authorized Indian supplier CSV/TSV/JSON (INR only):
              </span>
              <select
                className="zp-select"
                aria-label="Default Indian supplier"
                value={importSupplier}
                onChange={(e) => setImportSupplier(e.target.value)}
              >
                <option value="element14">element14 India</option>
                <option value="lioncircuits">LionCircuits</option>
                <option value="electronicscomp">ElectronicsComp</option>
                <option value="ktron">KTRON</option>
                <option value="robu">Robu.in</option>
                <option value="quartzcomponents">Quartz Components</option>
                <option value="robopro">Robopro.in</option>
                <option value="sparerobo">SpareRobo.com</option>
              </select>
            </div>
            <textarea
              className="zp-input"
              rows={4}
              aria-label="INR supplier feed content"
              placeholder="mpn,value,package,pack_price,pack_qty,currency,stock_status,supplier_sku"
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              style={{ width: '100%', fontFamily: 'monospace', fontSize: 11 }}
            />
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="zp-btn"
                onClick={() => void handleImportIndianFeed()}
              >
                Validate &amp; Import INR Offers
              </button>
              <label className="zp-btn" style={{ cursor: 'pointer' }}>
                Upload CSV/JSON
                <input
                  type="file"
                  accept=".csv,.tsv,.json,text/csv,application/json"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    void file.text().then((txt) => {
                      setImportText(txt);
                      setNotice(`Loaded "${file.name}". Click "Validate & Import INR Offers".`);
                    });
                    e.target.value = '';
                  }}
                />
              </label>
              <button type="button" className="zp-btn" onClick={() => setImportOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {(notice || (country === 'IN' && lastRefreshMsg)) && (
          <div
            style={{
              padding: '5px 10px',
              background: '#2f2f2f',
              borderBottom: '1px solid #1e1e1e',
              fontSize: 12,
            }}
          >
            {notice ?? lastRefreshMsg}
          </div>
        )}

        {country === 'IN' && tab === 'price_engine' && (
          <div
            style={{
              padding: '6px 10px',
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              borderBottom: '1px solid #1e1e1e',
            }}
          >
            <input
              type="search"
              className="zp-input"
              placeholder="Search ref, component, MPN, footprint, supplier..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              style={{ width: 280 }}
            />
            <select
              className="zp-select"
              aria-label="Filter supplier"
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
            >
              <option value="ALL">All Indian Suppliers</option>
              <option value="element14">element14 India</option>
              <option value="lioncircuits">LionCircuits</option>
              <option value="electronicscomp">ElectronicsComp</option>
              <option value="ktron">KTRON</option>
              <option value="robu">Robu.in</option>
              <option value="quartzcomponents">Quartz Components</option>
              <option value="robopro">Robopro.in</option>
              <option value="sparerobo">SpareRobo.com</option>
            </select>
            <select
              className="zp-select"
              aria-label="Sort BOM lines"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
            >
              <option value="refs">Sort: Reference</option>
              <option value="cost">Sort: Highest Cost</option>
              <option value="confidence">Sort: Match Confidence</option>
            </select>
            <span className="zp-muted" style={{ fontSize: 11, marginLeft: 'auto' }}>
              {indiaSummary.gstNote} {indiaSummary.shippingNote}
            </span>
          </div>
        )}

        <div className="zp-table-wrap" style={{ flex: 1 }}>
          {tab === 'admin_sources' ? (
            <table className="zp-table">
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Permission Status</th>
                  <th>Review Date</th>
                  <th>Rate Limit</th>
                  <th>Permitted Methods</th>
                  <th>Storage / Display</th>
                  <th>Cached Offers</th>
                  <th>Policy Notes</th>
                </tr>
              </thead>
              <tbody>
                {INDIAN_SUPPLIER_POLICIES.map((pol) => {
                  const live = getLiveSupplierStatus(pol.supplierId);
                  const isApproved =
                    Boolean(live?.enabled && live?.tosReviewed) ||
                    (pol.tosReviewed && pol.robotsReviewed);
                  const cachedCount = getIndianSupplierOffers().filter(
                    (o) => o.supplierId === pol.supplierId,
                  ).length;
                  return (
                    <tr key={pol.supplierId}>
                      <td>{pol.supplierName}</td>
                      <td>
                        <span className="zp-badge">
                          {live?.httpAccess === 'official_api_enabled'
                            ? 'Official API Active'
                            : isApproved
                              ? 'Approved'
                              : pol.robotsReviewed
                                ? 'Pending ToS Review'
                                : 'Unreviewed'}
                        </span>
                      </td>
                      <td className="zp-mono">{pol.permissionReviewDate}</td>
                      <td className="zp-mono">
                        {pol.rateLimitReqPerMin}/min ({pol.crawlDelaySeconds}s)
                      </td>
                      <td className="zp-mono" style={{ fontSize: 11 }}>
                        {pol.permittedMethods.join(', ')}
                      </td>
                      <td style={{ fontSize: 11 }}>
                        {pol.storageAllowed ? 'Store: Yes' : 'Store: No'} /{' '}
                        {pol.publicPriceDisplayAllowed ? 'Display: Yes' : 'Display: No'}
                      </td>
                      <td className="zp-mono">{cachedCount}</td>
                      <td className="zp-muted" style={{ fontSize: 11 }}>
                        {live?.note ?? pol.notes}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : tab === 'bom' ? (
            <table className="zp-table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Component</th>
                  <th>Value</th>
                  <th>Manufacturer</th>
                  <th>MPN</th>
                  <th>Footprint</th>
                  <th>ZIROPART #</th>
                  <th>Qty</th>
                  <th>Completeness</th>
                  <th>Missing Specs</th>
                  <th>Datasheet</th>
                </tr>
              </thead>
              <tbody>
                {extractedBomRows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="zp-muted" style={{ padding: 16 }}>
                      No components placed yet. Place components in the schematic editor to generate
                      the BOM automatically.
                    </td>
                  </tr>
                ) : (
                  extractedBomRows.map((ext) => (
                    <tr key={`${ext.refs}-${ext.mpn}-${ext.value}-${ext.footprint}`}>
                      <td className="zp-mono">{ext.refs}</td>
                      <td>{ext.componentName}</td>
                      <td className="zp-mono">{ext.value || '—'}</td>
                      <td>{ext.manufacturer || '—'}</td>
                      <td className="zp-mono">{ext.mpn || '—'}</td>
                      <td className="zp-mono">{ext.footprint || ext.packageName || '—'}</td>
                      <td className="zp-mono">{ext.ziropartPartNumber || '—'}</td>
                      <td className="zp-mono">{ext.qty}</td>
                      <td>
                        <span className="zp-badge">{ext.completeness}</span>
                      </td>
                      <td className="zp-muted" style={{ fontSize: 11 }}>
                        {ext.missingFields.length > 0 ? ext.missingFields.join(', ') : 'None'}
                      </td>
                      <td style={{ fontSize: 11 }}>
                        {ext.datasheetUrl ? (
                          <a href={ext.datasheetUrl} target="_blank" rel="noreferrer">
                            Datasheet
                          </a>
                        ) : (
                          <span className="zp-muted">Datasheet Unavailable</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : country === 'IN' ? (
            <table className="zp-table">
              <thead>
                <tr>
                  <th>Component</th>
                  <th>ZIROEDA #</th>
                  <th>Supplier</th>
                  <th>SKU</th>
                  <th>Unit Price</th>
                  <th>Pack Price</th>
                  <th>Req / Buy Qty</th>
                  <th>Procurement Cost</th>
                  <th>Availability</th>
                  <th>Match Confidence</th>
                  <th>Last Checked</th>
                </tr>
              </thead>
              <tbody>
                {filteredIndiaLines.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="zp-muted" style={{ padding: 16 }}>
                      {rows.length === 0
                        ? 'No components placed on the schematic yet. Place components to generate the BOM and calculate Indian supplier pricing in INR.'
                        : 'No BOM components match the current search or supplier filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredIndiaLines.map((line) => (
                    <tr key={`${line.refs}-${line.mpn}-${line.componentName}`}>
                      <td>
                        <div className="zp-mono" style={{ fontSize: 11 }}>
                          {line.refs}
                        </div>
                        <div>{line.componentName}</div>
                        {line.unavailableMessage && (
                          <div className="zp-muted" style={{ fontSize: 10 }}>
                            {line.unavailableMessage}
                          </div>
                        )}
                      </td>
                      <td className="zp-mono">{line.ziropartPartNumber || '—'}</td>
                      <td>{line.supplierName || '—'}</td>
                      <td className="zp-mono">{line.supplierSku || '—'}</td>
                      <td className="zp-mono">{formatInr(line.unitPrice)}</td>
                      <td className="zp-mono">
                        {line.packPrice ? `${formatInr(line.packPrice)} / ${line.packQty}` : '—'}
                      </td>
                      <td className="zp-mono">
                        {line.requiredQty}
                        {line.purchaseQty > 0 ? ` / ${line.purchaseQty}` : ''}
                      </td>
                      <td className="zp-mono">{formatInr(line.procurementCost)}</td>
                      <td>
                        <span className="zp-badge">{line.stockStatus.replace(/_/g, ' ')}</span>
                        {line.isStale && (
                          <div className="zp-muted" style={{ fontSize: 10 }}>
                            Stale
                          </div>
                        )}
                      </td>
                      <td>
                        <span className="zp-badge">{line.matchConfidence}</span>
                        <div className="zp-muted" style={{ fontSize: 10 }}>
                          {line.retrievalStatus}
                        </div>
                        {line.needsUserConfirmation && line.matchConfidence !== 'No Match' && (
                          <div className="zp-muted" style={{ fontSize: 10 }}>
                            Confirm match
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: 11 }}>{formatUtcToLocal(line.lastCheckedUtc)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="zp-table">
              <thead>
                <tr>
                  <th>Refs</th>
                  <th>ZIROPART #</th>
                  <th>Component</th>
                  <th>Manufacturer</th>
                  <th>MPN</th>
                  <th>Qty</th>
                  <th>Tier</th>
                  <th>Unit Price</th>
                  <th>Subtotal</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {globalSummary.lines.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="zp-muted" style={{ padding: 16 }}>
                      No components on this schematic yet. Place components from the ZIROPART
                      Catalog to calculate BOM cost.
                    </td>
                  </tr>
                ) : (
                  globalSummary.lines.map((line) => (
                    <tr key={`${line.refs}-${line.mpn}-${line.componentName}`}>
                      <td className="zp-mono">{line.refs}</td>
                      <td className="zp-mono">{line.ziropartPartNumber || '—'}</td>
                      <td>{line.componentName}</td>
                      <td>{line.manufacturer || '—'}</td>
                      <td className="zp-mono">{line.mpn || '—'}</td>
                      <td className="zp-mono">{line.quantity}</td>
                      <td className="zp-mono">
                        {line.quantityTierUsed ? `${line.quantityTierUsed}+` : '—'}
                      </td>
                      <td className="zp-mono">
                        {line.unitPrice && line.currency
                          ? `${formatCurrencyAmount(line.unitPrice, 2, 4)} ${line.currency}`
                          : '—'}
                      </td>
                      <td className="zp-mono">
                        {line.subtotal && line.currency
                          ? `${formatCurrencyAmount(line.subtotal, 2, 4)} ${line.currency}`
                          : '—'}
                      </td>
                      <td>
                        <span className={`zp-badge zp-badge-${line.status}`}>
                          {statusText(line.status, line.dnp)}
                        </span>
                        {line.updatedAgeLabel && (
                          <div className="zp-muted" style={{ fontSize: 10 }}>
                            {line.updatedAgeLabel}
                          </div>
                        )}
                      </td>
                      <td>
                        {line.ziroId && line.unitPrice ? (
                          <button
                            type="button"
                            className="zp-btn"
                            onClick={() => void handleReport(line.ziroId!)}
                          >
                            Report
                          </button>
                        ) : onOpenCatalog ? (
                          <button
                            type="button"
                            className="zp-btn"
                            onClick={() => onOpenCatalog(line.mpn || line.componentName)}
                          >
                            Find Part
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </DialogShim>
  );
}
