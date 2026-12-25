// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type { LibSymbol, SchField, SchScriptApi } from '@ziroeda/eeschema';
import type { SymbolChooserResult } from '@ziroeda/eeschema/picksymbol.js';
import {
  buildBom,
  buildPropertyNode,
  makeSymbol,
  placeSymbolInstance,
  readSymbolLib,
  type BomRow,
} from '@ziroeda/eeschema';
import { parse } from '@ziroeda/sexpr';
import {
  LocalZiroPartBackend,
  SupplierAdapterRegistry,
  ZiroPartCatalog,
  extractBomComponent,
  extractInrOffersFromCatalog,
  normalizeManufacturer,
  normalizeMpn,
  normalizePackageName,
  parseIndianSupplierFeed,
  type CurrencyConversionRate,
  type FeedImportResult,
  type IndianFeedParseResult,
  type PublicCatalogPart,
  type SupplierProductCandidate,
  type SupportedCountry,
  type ZiroId,
} from '@ziroeda/ziropart';
import { loadIndex, loadSymbol } from '../editors/schematic/symbols/index.js';
import type { KiCadSymbolIndexLike } from '@ziroeda/ziropart/catalog.js';

const IDB_NAME = 'ziroeda-ziropart-v1';
const IDB_VERSION = 2;
const IDB_STORE = 'feeds';
const IDB_INDIA_STORE = 'indian_offers';
const FEEDS_KEY = 'imported_feeds';
const INDIA_OFFERS_KEY = 'cached_inr_offers';

interface PersistedFeedEntry {
  readonly id: string;
  readonly sourceId: string;
  readonly content: string;
  readonly importedAt: string;
}

const DEFAULT_FX_RATES: readonly CurrencyConversionRate[] = [
  { fromCurrency: 'USD', toCurrency: 'EUR', rate: '0.92', updatedAt: '2026-12-01T00:00:00Z' },
  { fromCurrency: 'EUR', toCurrency: 'USD', rate: '1.087', updatedAt: '2026-12-01T00:00:00Z' },
  { fromCurrency: 'USD', toCurrency: 'GBP', rate: '0.79', updatedAt: '2026-12-01T00:00:00Z' },
  { fromCurrency: 'GBP', toCurrency: 'USD', rate: '1.266', updatedAt: '2026-12-01T00:00:00Z' },
  { fromCurrency: 'USD', toCurrency: 'INR', rate: '84.50', updatedAt: '2026-12-01T00:00:00Z' },
  { fromCurrency: 'INR', toCurrency: 'USD', rate: '0.01183', updatedAt: '2026-12-01T00:00:00Z' },
  { fromCurrency: 'USD', toCurrency: 'CNY', rate: '7.25', updatedAt: '2026-12-01T00:00:00Z' },
  { fromCurrency: 'CNY', toCurrency: 'USD', rate: '0.1379', updatedAt: '2026-12-01T00:00:00Z' },
];

const catalog = new ZiroPartCatalog();
catalog.setFxRates(DEFAULT_FX_RATES);
catalog.registerSource({
  id: 'catalog-import',
  type: 'import',
  enabled: true,
  tosReviewed: true,
  robotsAllowed: true,
  cacheAllowed: true,
  showAttribution: false,
  maxReqPerMin: 0,
  ttlPriceS: 86_400 * 7,
  ttlStockS: 3600,
});

const backend = new LocalZiroPartBackend(catalog);
const indianSupplierRegistry = new SupplierAdapterRegistry();
const listeners = new Set<() => void>();
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
let activeSchApi: SchScriptApi | null = null;
let projectCountry: SupportedCountry = 'IN';
let indianOffers: SupplierProductCandidate[] = [];
let lastIndiaRefreshStatus: string | null = null;
const liveSupplierStatuses = new Map<
  string,
  { enabled: boolean; tosReviewed: boolean; httpAccess: string; note: string }
>();

export function getLiveSupplierStatus(supplierId: string) {
  return liveSupplierStatuses.get(supplierId);
}

function registerCachedOffersInCatalog(offers: readonly SupplierProductCandidate[]): void {
  for (const o of offers) {
    const mpn = o.mpn?.trim();
    if (!mpn || o.currency.toUpperCase() !== 'INR' || !o.unitPrice) continue;
    const pkg = normalizePackageName(o.packageName ?? o.footprint ?? '') || (o.packageName ?? '');
    const titleLower = o.title.toLowerCase();
    const category = titleLower.includes('resistor')
      ? 'Resistors'
      : titleLower.includes('capacitor')
        ? 'Capacitors'
        : titleLower.includes('connector') || titleLower.includes('header')
          ? 'Connectors'
          : titleLower.includes('diode') || titleLower.includes('tvs') || titleLower.includes('esd')
            ? 'Protection & Diodes'
            : 'Integrated Circuits';
    const symbolLibId =
      category === 'Resistors'
        ? 'Device:R'
        : category === 'Capacitors'
          ? 'Device:C'
          : category === 'Connectors'
            ? 'Connector:Conn_01x02_Pin'
            : 'Device:R';

    catalog.registerComponent({
      mpn,
      normalizedMpn: normalizeMpn(mpn),
      manufacturer: o.manufacturer || 'Unassigned',
      normalizedManufacturer: normalizeManufacturer(o.manufacturer || 'Unassigned'),
      category,
      packageName: pkg,
      value: o.value || mpn,
      description: o.title,
      symbolLibId,
      footprintLibId: o.footprint || '',
      datasheetUrl: o.datasheetUrl,
      specs: o.voltageRating ? { Voltage: o.voltageRating } : {},
      offers: [
        {
          offerId: `${o.supplierId}:${o.supplierSku || mpn}`,
          ziroId: 'ZP-000001',
          sourceId: o.supplierId,
          supplierSku: o.supplierSku,
          productUrl: o.productUrl,
          matchSource: 'mpn',
          currency: 'INR',
          priceBreaks:
            o.priceBreaks && o.priceBreaks.length > 0
              ? o.priceBreaks
              : [{ minQty: o.moq || 1, unitPrice: o.unitPrice }],
          stockQty: o.stockQty,
          stockVerified: o.stockStatus === 'in_stock' || o.stockStatus === 'out_of_stock',
          isEstimated: false,
          needsReview: false,
          updatedAt: o.lastCheckedUtc,
          fetchedAt: o.lastCheckedUtc,
        },
      ],
    });
  }
}

export function getProjectCountry(): SupportedCountry {
  return projectCountry;
}

export function setProjectCountry(next: SupportedCountry): void {
  projectCountry = next;
  notify();
}

export function getIndianSupplierOffers(): readonly SupplierProductCandidate[] {
  const catalogInr = extractInrOffersFromCatalog(catalog);
  if (catalogInr.length === 0) return indianOffers;
  const byKey = new Map<string, SupplierProductCandidate>();
  for (const offer of catalogInr) {
    byKey.set(`${offer.supplierId}:${offer.supplierSku || offer.mpn || offer.title}`, offer);
  }
  for (const offer of indianOffers) {
    byKey.set(
      `${offer.supplierId}:${offer.supplierSku || offer.productUrl || offer.mpn || offer.title}`,
      offer,
    );
  }
  return [...byKey.values()];
}

export function getIndianSupplierHealth(): readonly {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly tosReviewed: boolean;
  readonly robotsAllowed: boolean;
  readonly maxReqPerMin: number;
}[] {
  return indianSupplierRegistry.getAdapters('IN').map((a) => ({
    id: a.id,
    name: a.name,
    enabled: a.enabled,
    tosReviewed: a.tosReviewed,
    robotsAllowed: a.robotsAllowed,
    maxReqPerMin: a.maxReqPerMin,
  }));
}

export function getIndianSupplierRegistry(): SupplierAdapterRegistry {
  return indianSupplierRegistry;
}

export function getLastIndiaRefreshStatus(): string | null {
  return lastIndiaRefreshStatus;
}

export function upsertIndianSupplierOffers(offers: readonly SupplierProductCandidate[]): void {
  const byKey = new Map<string, SupplierProductCandidate>();
  for (const existing of indianOffers) {
    byKey.set(
      `${existing.supplierId}:${existing.supplierSku || existing.productUrl || existing.mpn || existing.title}`,
      existing,
    );
  }
  for (const offer of offers) {
    if (offer.country.toUpperCase() === 'IN' && offer.currency.toUpperCase() === 'INR') {
      byKey.set(
        `${offer.supplierId}:${offer.supplierSku || offer.productUrl || offer.mpn || offer.title}`,
        offer,
      );
    }
  }
  indianOffers = [...byKey.values()];
  void writeStoredIndianOffers(indianOffers);
  if (typeof fetch === 'function' && !(typeof process !== 'undefined' && process.env?.VITEST)) {
    void fetch('/api/ziropart/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offers: indianOffers }),
    }).catch(() => {
      // Offline / static build: IndexedDB persistence already succeeded.
    });
  }
  notify();
}

export async function importIndianOffersFromFeed(
  content: string,
  defaultSupplierId = 'manual-in-feed',
): Promise<IndianFeedParseResult> {
  const parsed = parseIndianSupplierFeed(content, { defaultSupplierId });
  if (parsed.offers.length > 0) {
    upsertIndianSupplierOffers(parsed.offers);
    lastIndiaRefreshStatus =
      `Imported ${parsed.offers.length} validated INR offer(s)` +
      (parsed.rejectedCount > 0 ? ` (${parsed.rejectedCount} rejected).` : '.');
    notify();
  }
  return parsed;
}

export async function refreshIndianPricesForBom(): Promise<string> {
  const isTestEnv = typeof process !== 'undefined' && Boolean(process.env?.VITEST);
  if (!isTestEnv && typeof fetch === 'function') {
    try {
      const items = getActiveSchBomRows().map((row) => {
        const ext = extractBomComponent(row);
        return {
          mpn: ext.mpn,
          manufacturer: ext.manufacturer,
          value: ext.value,
          packageName: ext.packageName,
          footprint: ext.footprint,
          completeness: ext.completeness,
        };
      });
      const res = await fetch('/api/ziropart/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      if (res.ok) {
        const body = (await res.json()) as {
          ok?: boolean;
          offers?: SupplierProductCandidate[];
          suppliers?: {
            id: string;
            enabled: boolean;
            tosReviewed: boolean;
            httpAccess: string;
            note: string;
          }[];
          message?: string;
        };
        if (Array.isArray(body.suppliers)) {
          for (const s of body.suppliers) {
            liveSupplierStatuses.set(s.id, s);
          }
        }
        if (Array.isArray(body.offers) && body.offers.length > 0) {
          const byKey = new Map<string, SupplierProductCandidate>();
          for (const existing of indianOffers) {
            byKey.set(
              `${existing.supplierId}:${existing.supplierSku || existing.productUrl || existing.mpn || existing.title}`,
              existing,
            );
          }
          for (const offer of body.offers) {
            if (offer.country.toUpperCase() === 'IN' && offer.currency.toUpperCase() === 'INR') {
              byKey.set(
                `${offer.supplierId}:${offer.supplierSku || offer.productUrl || offer.mpn || offer.title}`,
                offer,
              );
            }
          }
          indianOffers = [...byKey.values()];
          registerCachedOffersInCatalog(indianOffers);
          void writeStoredIndianOffers(indianOffers);
        }
        lastIndiaRefreshStatus =
          body.message ?? 'Checked server cache; no enabled live supplier adapters.';
        notify();
        return lastIndiaRefreshStatus;
      }
    } catch {
      // Fall through to local offline status when backend API is absent.
    }
  }

  lastIndiaRefreshStatus =
    'Server refresh API is unavailable in offline/static mode. Robu.in and element14 India returned HTTP 403; other Indian suppliers require explicit ToS review. Import an authorized INR CSV/JSON feed to calculate BOM cost.';
  notify();
  return lastIndiaRefreshStatus;
}

function notify(): void {
  for (const fn of listeners) fn();
}

export function subscribeZiroPart(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getZiroPartCatalog(): ZiroPartCatalog {
  return catalog;
}

export function getZiroPartBackend(): LocalZiroPartBackend {
  return backend;
}

function openFeedsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_INDIA_STORE)) {
          db.createObjectStore(IDB_INDIA_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readStoredFeeds(): Promise<PersistedFeedEntry[]> {
  const db = await openFeedsDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(FEEDS_KEY);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function writeStoredFeeds(entries: readonly PersistedFeedEntry[]): Promise<void> {
  const db = await openFeedsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put([...entries], FEEDS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function readStoredIndianOffers(): Promise<SupplierProductCandidate[]> {
  const db = await openFeedsDb();
  if (!db || !db.objectStoreNames.contains(IDB_INDIA_STORE)) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_INDIA_STORE, 'readonly');
      const req = tx.objectStore(IDB_INDIA_STORE).get(INDIA_OFFERS_KEY);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function writeStoredIndianOffers(
  entries: readonly SupplierProductCandidate[],
): Promise<void> {
  const db = await openFeedsDb();
  if (!db || !db.objectStoreNames.contains(IDB_INDIA_STORE)) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_INDIA_STORE, 'readwrite');
      tx.objectStore(IDB_INDIA_STORE).put([...entries], INDIA_OFFERS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Hydrates structural component entries from ZIROEDA's real KiCad symbol index
 * and restores any previously imported permitted feeds from IndexedDB.
 * Never fabricates pricing or calls external supplier APIs.
 */
export async function ensureZiroPartHydrated(
  indexLoader?: () => Promise<readonly KiCadSymbolIndexLike[]>,
): Promise<void> {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;
  const isTestEnv = typeof process !== 'undefined' && Boolean(process.env?.VITEST);
  const loader = indexLoader ?? (isTestEnv ? async () => [] : loadIndex);
  hydratePromise = (async () => {
    try {
      const stored = await readStoredFeeds();
      for (const feed of stored) {
        await backend.importFeed(feed.content, feed.sourceId);
      }
      const storedIndian = await readStoredIndianOffers();
      if (storedIndian.length > 0) {
        indianOffers = storedIndian;
        registerCachedOffersInCatalog(indianOffers);
      }
      if (!isTestEnv && typeof fetch === 'function') {
        try {
          const statusRes = await fetch('/api/ziropart/status');
          if (statusRes.ok) {
            const st = (await statusRes.json()) as {
              suppliers?: {
                id: string;
                enabled: boolean;
                tosReviewed: boolean;
                httpAccess: string;
                note: string;
              }[];
            };
            if (Array.isArray(st.suppliers)) {
              for (const s of st.suppliers) liveSupplierStatuses.set(s.id, s);
            }
          }
          const res = await fetch('/api/ziropart/cache');
          if (res.ok) {
            const body = (await res.json()) as { offers?: SupplierProductCandidate[] };
            if (Array.isArray(body.offers) && body.offers.length > 0) {
              const byKey = new Map<string, SupplierProductCandidate>();
              for (const o of indianOffers) {
                byKey.set(`${o.supplierId}:${o.supplierSku || o.mpn || o.title}`, o);
              }
              for (const o of body.offers) {
                if (o.country?.toUpperCase() === 'IN' && o.currency?.toUpperCase() === 'INR') {
                  byKey.set(`${o.supplierId}:${o.supplierSku || o.mpn || o.title}`, o);
                }
              }
              indianOffers = [...byKey.values()];
              registerCachedOffersInCatalog(indianOffers);
            }
          }
        } catch {
          // Offline / static build: keep IndexedDB offers only.
        }
      }
    } catch {
      // Safe fallback when IndexedDB is unavailable.
    }

    try {
      let entries = await loader();
      if (entries.length === 0 && !isTestEnv && typeof fetch === 'function') {
        const res = await fetch('/symbols/index.json');
        if (res.ok) {
          entries = (await res.json()) as readonly KiCadSymbolIndexLike[];
        }
      }
      if (entries.length > 0) {
        catalog.indexKiCadSymbolLibraries(entries, 60);
      }
    } catch {
      if (!isTestEnv && typeof fetch === 'function') {
        try {
          const res = await fetch('/symbols/index.json');
          if (res.ok) {
            const entries = (await res.json()) as readonly KiCadSymbolIndexLike[];
            catalog.indexKiCadSymbolLibraries(entries, 60);
          }
        } catch {
          // Offline/test environments may not expose symbol index; safe no-op.
        }
      }
    }
    hydrated = true;
    notify();
  })();
  return hydratePromise;
}

export async function importCatalogFeedAndPersist(
  content: string,
  sourceId = 'catalog-import',
): Promise<FeedImportResult> {
  const res = await backend.importFeed(content, sourceId);
  if (res.importedCount > 0) {
    const existing = await readStoredFeeds();
    await writeStoredFeeds([
      ...existing,
      {
        id: `${sourceId}-${Date.now()}`,
        sourceId,
        content,
        importedAt: new Date().toISOString(),
      },
    ]);
    notify();
  }
  return res;
}

const enrichedSymbolKeys = new Set<string>();

/**
 * Lazily enriches an indexed KiCad symbol component with its real Description,
 * Footprint, and Datasheet URL from the `.kicad_sym` file when inspected in UI.
 */
export async function enrichPartFromKiCadLibrary(part: PublicCatalogPart): Promise<void> {
  if (!part.symbolLibId.includes(':') || enrichedSymbolKeys.has(part.ziropartPartNumber)) return;
  enrichedSymbolKeys.add(part.ziropartPartNumber);
  const [lib, name] = part.symbolLibId.split(':');
  if (!lib || !name) return;
  try {
    const sym = await loadSymbol(lib, name);
    if (!sym) return;
    const prop = (key: string) => sym.properties.find((p) => p.key === key)?.value?.trim() || '';
    const desc = prop('Description') || prop('ki_description');
    const fp = prop('Footprint');
    const ds = prop('Datasheet');
    const datasheetUrl = ds && ds !== '~' && /^https?:\/\//i.test(ds) ? ds : undefined;
    const keywords = prop('ki_keywords');
    catalog.enrichPartMetadata(part.ziropartPartNumber, {
      ...(desc ? { description: desc } : {}),
      ...(fp ? { footprintLibId: fp } : {}),
      ...(datasheetUrl ? { datasheetUrl } : {}),
      ...(keywords ? { specs: { Keywords: keywords } } : {}),
    });
    notify();
  } catch {
    // Safe no-op if library file is unavailable offline.
  }
}

export async function flagWrongPrice(ziroId: ZiroId, reason: string): Promise<void> {
  await backend.reportWrongPrice(ziroId, reason);
  notify();
}

export function registerZiroPartSchApi(api: SchScriptApi): () => void {
  activeSchApi = api;
  notify();
  return () => {
    if (activeSchApi === api) {
      activeSchApi = null;
      notify();
    }
  };
}

export function getActiveSchBomRows(): BomRow[] {
  if (!activeSchApi) return [];
  const allDocs = activeSchApi.docs ? [...activeSchApi.docs().values()] : [];
  if (allDocs.length === 0) {
    const cur = activeSchApi.doc();
    if (cur) allDocs.push(cur);
  }
  return allDocs.length > 0
    ? buildBom(allDocs, {
        groupBy: ['Value', 'Footprint', 'MPN', 'Manufacturer', 'ZiroPart', 'Package'],
        includeDNP: true,
      })
    : [];
}

export function hasActiveSchematic(): boolean {
  return Boolean(activeSchApi?.doc());
}

function quoteSexpr(val: string): string {
  return `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Builds a clean lossless two-pin KiCad LibSymbol via KiCad's parser when offline/unfetched. */
export function buildFallbackLibSymbol(part: PublicCatalogPart): LibSymbol {
  const libId = part.symbolLibId.includes(':') ? part.symbolLibId : `Device:${part.mpn || 'Part'}`;
  const prefix = libId.startsWith('Device:R')
    ? 'R'
    : libId.startsWith('Device:C')
      ? 'C'
      : libId.startsWith('Device:L')
        ? 'L'
        : libId.startsWith('Device:D') || libId.startsWith('Device:LED')
          ? 'D'
          : libId.startsWith('Connector')
            ? 'J'
            : 'U';

  const sexp = `(kicad_symbol_lib (version 20231120) (generator "ziroeda")
  (symbol ${quoteSexpr(libId)}
    (property "Reference" ${quoteSexpr(prefix)} (at 0 2.54 0) (effects (font (size 1.27 1.27))))
    (property "Value" ${quoteSexpr(part.value || part.mpn)} (at 0 -2.54 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" ${quoteSexpr(part.footprintLibId || '')} (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "Datasheet" ${quoteSexpr(part.datasheetUrl || '~')} (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "Description" ${quoteSexpr(part.description || '')} (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "Manufacturer" ${quoteSexpr(part.manufacturer)} (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "MPN" ${quoteSexpr(part.mpn)} (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "ZiroPart" ${quoteSexpr(part.ziropartPartNumber)} (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "${libId.split(':')[1] || 'Part'}_1_1"
      (rectangle (start -2.54 2.54) (end 2.54 -2.54) (stroke (width 0.254) (type default)) (fill (type background)))
      (pin passive line (at -5.08 0 0) (length 2.54) (name "1" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 5.08 0 180) (length 2.54) (name "2" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
    )
  )
)`;
  const lib = readSymbolLib(parse(sexp));
  return lib[0]!;
}

export async function resolveLibSymbolForPart(
  part: PublicCatalogPart,
  symbolLoader: (lib: string, name: string) => Promise<LibSymbol | undefined> = loadSymbol,
): Promise<LibSymbol> {
  const parts = part.symbolLibId.split(':');
  if (parts.length === 2 && parts[0] && parts[1]) {
    try {
      const loaded = await symbolLoader(parts[0], parts[1]);
      if (loaded) return loaded;
    } catch {
      // Fall back to synthesized KiCad LibSymbol if remote library is unreachable offline.
    }
  }
  return buildFallbackLibSymbol(part);
}

export function buildChooserResultFromPart(
  part: PublicCatalogPart,
  libSym: LibSymbol,
  keepSymbol = false,
  placeAllUnits = true,
): SymbolChooserResult {
  const fields: [string, string][] = [
    ['Value', part.value || part.mpn],
    ...(part.footprintLibId ? [['Footprint', part.footprintLibId] as [string, string]] : []),
    ...(part.datasheetUrl ? [['Datasheet', part.datasheetUrl] as [string, string]] : []),
    ...(part.description ? [['Description', part.description] as [string, string]] : []),
  ];

  const userFields: [string, string][] = [
    ['Manufacturer', part.manufacturer],
    ['MPN', part.mpn],
    ['ZiroPart', part.ziropartPartNumber],
  ];

  return {
    symbol: libSym,
    unit: 1,
    fields,
    userFields,
    keepSymbol,
    placeAllUnits,
  };
}

function withLibPropertyOverrides(libSym: LibSymbol, part: PublicCatalogPart): LibSymbol {
  const overrides = new Map<string, { value: string; hidden: boolean }>([
    ['Value', { value: part.value || part.mpn, hidden: false }],
    ...(part.footprintLibId
      ? [['Footprint', { value: part.footprintLibId, hidden: true }] as const]
      : []),
    ...(part.datasheetUrl
      ? [['Datasheet', { value: part.datasheetUrl, hidden: true }] as const]
      : []),
    ...(part.description
      ? [['Description', { value: part.description, hidden: true }] as const]
      : []),
    ['Manufacturer', { value: part.manufacturer, hidden: true }],
    ['MPN', { value: part.mpn, hidden: true }],
    ['ZiroPart', { value: part.ziropartPartNumber, hidden: true }],
  ]);

  const props: SchField[] = libSym.properties.map((p) => {
    const next = overrides.get(p.key);
    if (!next) return p;
    overrides.delete(p.key);
    const updated: Omit<SchField, 'source'> = {
      ...p,
      value: next.value,
      effects: { ...(p.effects ?? { fontSize: [12700, 12700] }), hidden: next.hidden },
    };
    return { ...updated, source: buildPropertyNode(updated) };
  });

  for (const [key, next] of overrides) {
    const created: Omit<SchField, 'source'> = {
      key,
      value: next.value,
      at: { x: 0, y: 0 },
      angle: 0,
      effects: { hidden: next.hidden, fontSize: [12700, 12700] },
    };
    props.push({ ...created, source: buildPropertyNode(created) });
  }

  return { ...libSym, properties: props };
}

/**
 * Places a ZIROPART component directly onto the active schematic sheet via
 * SchScriptApi when invoked from outside the modal PlaceSymbol picker.
 */
export async function placeZiroPartInActiveSchematic(
  part: PublicCatalogPart,
): Promise<{ ok: boolean; reference?: string; message: string }> {
  if (!activeSchApi) {
    return {
      ok: false,
      message: 'Open a schematic editor or press A (Place Symbols) to place this component.',
    };
  }
  const doc = activeSchApi.doc();
  if (!doc) {
    return { ok: false, message: 'No active schematic sheet loaded.' };
  }

  const rawLibSym = await resolveLibSymbolForPart(part, (lib, sym) =>
    activeSchApi!.loadSymbol(lib, sym),
  );
  const libSym = withLibPropertyOverrides(rawLibSym, part);

  // Choose non-overlapping grid-aligned coordinates near center of canvas
  const GRID = 12700;
  const existingCount = doc.symbols.length;
  const col = existingCount % 6;
  const row = Math.floor(existingCount / 6);
  const at = {
    x: Math.round((500000 + col * 254000) / GRID) * GRID,
    y: Math.round((500000 + row * 203200) / GRID) * GRID,
  };

  const baseSym = makeSymbol(libSym, at, { angle: 0 }, 1);
  const annotated = activeSchApi.annotatePlacement(baseSym, libSym);
  activeSchApi.runCommand(placeSymbolInstance(libSym, annotated));
  const ref = annotated.fields.find((f) => f.key === 'Reference')?.value ?? 'placed';
  return {
    ok: true,
    reference: ref,
    message: `Placed ${part.mpn} (${ref}) on schematic.`,
  };
}
