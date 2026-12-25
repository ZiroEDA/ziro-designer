// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

interface CachedPriceBreak {
  minQty: number;
  unitPrice: string;
}

interface CachedOffer {
  supplierId: string;
  supplierName: string;
  country: string;
  supplierSku: string;
  productUrl: string;
  title: string;
  category?: string;
  manufacturer?: string;
  mpn?: string;
  value?: string;
  packageName?: string;
  footprint?: string;
  voltageRating?: string;
  datasheetUrl?: string;
  currency: string;
  packPrice: string | null;
  packQty: number;
  unitPrice: string | null;
  moq: number;
  priceBreaks?: CachedPriceBreak[];
  stockStatus: string;
  stockQty: number | null;
  gstStatus: string;
  shippingStatus: string;
  lastCheckedUtc: string;
  sourceNotes?: string;
}

interface PriceHistoryEntry {
  supplierId: string;
  supplierSku: string;
  mpn?: string;
  currency: string;
  unitPrice: string;
  stockQty: number | null;
  observedAtUtc: string;
}

interface SyncState {
  refreshIntervalHours: number;
  lastRunUtc: string | null;
  nextScheduledRefreshUtc: string | null;
  lastFetchedCount: number;
  lastApiCallsMade: number;
}

interface RefreshItemInput {
  mpn?: string;
  manufacturer?: string;
  value?: string;
  packageName?: string;
  footprint?: string;
  completeness?: string;
}

interface Element14Price {
  from?: number;
  to?: number;
  cost?: number;
}

interface Element14Product {
  sku?: string;
  displayName?: string;
  vendorName?: string;
  translatedManufacturerPartNumber?: string;
  productURL?: string;
  inv?: number;
  packSize?: number;
  translatedMinimumOrderQuality?: number;
  prices?: Element14Price[];
  stock?: { level?: number; status?: number };
  datasheets?: { url?: string } | { url?: string }[];
  attributes?: { attributeLabel?: string; attributeValue?: string }[];
}

const DEFAULT_REFRESH_INTERVAL_HOURS = 48; // 2 days
const SCHEDULER_CHECK_MS = 15 * 60 * 1000; // check every 15 minutes

function readEnvFromLocalFile(rootDir: string, keyName: string): string {
  const fromEnv = process.env[keyName]?.trim();
  if (fromEnv) return fromEnv;
  try {
    const envPath = path.join(rootDir, '.env.local');
    if (!fs.existsSync(envPath)) return '';
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      if (trimmed.slice(0, eq).trim() === keyName) {
        return trimmed.slice(eq + 1).trim();
      }
    }
  } catch {
    // Safe fallback
  }
  return '';
}

function getRefreshIntervalHours(rootDir: string): number {
  const raw = readEnvFromLocalFile(rootDir, 'ZIROPART_REFRESH_INTERVAL_HOURS');
  const parsed = Number.parseInt(raw, 10);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 720) return parsed;
  return DEFAULT_REFRESH_INTERVAL_HOURS;
}

function buildSupplierMatrix(element14Enabled: boolean, lionCircuitsEnabled: boolean) {
  return [
    {
      id: 'element14',
      name: 'element14 India',
      httpAccess: element14Enabled ? 'official_api_enabled' : '403_blocked',
      robotsAllowed: false,
      tosReviewed: element14Enabled,
      enabled: element14Enabled,
      note: element14Enabled
        ? 'Connected via official element14 India Product Search API (server-side, key stored in .env.local).'
        : 'Search page returned HTTP 403 Forbidden. Set ELEMENT14_API_KEY in designer/.env.local to enable official API.',
    },
    {
      id: 'lioncircuits',
      name: 'LionCircuits',
      httpAccess: lionCircuitsEnabled ? '200_live_enabled' : '200_tos_review_required',
      robotsAllowed: true,
      tosReviewed: lionCircuitsEnabled,
      enabled: lionCircuitsEnabled,
      note: lionCircuitsEnabled
        ? 'Live SSR /parts/<MPN> lookup enabled via LIONCIRCUITS_LIVE_ENABLED=true.'
        : 'robots.txt allows /. Public ToS URLs returned 404; set LIONCIRCUITS_LIVE_ENABLED=true after commercial approval.',
    },
    {
      id: 'robu',
      name: 'Robu.in',
      httpAccess: '403_blocked',
      robotsAllowed: true,
      tosReviewed: false,
      enabled: false,
      note: 'Homepage returned HTTP 403 Forbidden to automated requests. Use authorized CSV/JSON feed.',
    },
    {
      id: 'quartzcomponents',
      name: 'Quartz Components',
      httpAccess: '200_tos_review_required',
      robotsAllowed: true,
      tosReviewed: false,
      enabled: false,
      note: 'Terms of Service page references scraping/automation. Disabled pending explicit ToS review.',
    },
    {
      id: 'electronicscomp',
      name: 'ElectronicsComp',
      httpAccess: '200_accessible',
      robotsAllowed: true,
      tosReviewed: false,
      enabled: false,
      note: 'robots.txt disallows product/search. Disabled pending explicit ToS review.',
    },
    {
      id: 'ktron',
      name: 'KTRON',
      httpAccess: '200_accessible',
      robotsAllowed: true,
      tosReviewed: false,
      enabled: false,
      note: 'robots.txt sets Crawl-delay: 5. Disabled pending explicit ToS review.',
    },
    {
      id: 'robopro',
      name: 'Robopro.in',
      httpAccess: '200_accessible',
      robotsAllowed: true,
      tosReviewed: false,
      enabled: false,
      note: 'Standard WooCommerce robots.txt. Disabled pending explicit ToS review.',
    },
    {
      id: 'sparerobo',
      name: 'SpareRobo.com',
      httpAccess: '200_accessible',
      robotsAllowed: true,
      tosReviewed: false,
      enabled: false,
      note: 'Standard WooCommerce robots.txt. Disabled pending explicit ToS review.',
    },
  ];
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5_000_000) {
        reject(new Error('Request payload too large (max 5 MB).'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function loadJsonArray<T>(filePath: string): T[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function loadSyncState(filePath: string, intervalHours: number): SyncState {
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<SyncState>;
      return {
        refreshIntervalHours: intervalHours,
        lastRunUtc: parsed.lastRunUtc ?? null,
        nextScheduledRefreshUtc: parsed.nextScheduledRefreshUtc ?? null,
        lastFetchedCount: parsed.lastFetchedCount ?? 0,
        lastApiCallsMade: parsed.lastApiCallsMade ?? 0,
      };
    }
  } catch {
    // Fallback below
  }
  return {
    refreshIntervalHours: intervalHours,
    lastRunUtc: null,
    nextScheduledRefreshUtc: null,
    lastFetchedCount: 0,
    lastApiCallsMade: 0,
  };
}

function saveJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function normalizeElement14Product(prod: Element14Product, nowIso: string): CachedOffer | null {
  const sku = prod.sku?.trim();
  const title = prod.displayName?.trim();
  if (!sku || !title) return null;

  const rawPrices = Array.isArray(prod.prices) ? prod.prices : [];
  const priceBreaks: CachedPriceBreak[] = rawPrices
    .filter((p) => typeof p.from === 'number' && typeof p.cost === 'number' && p.cost > 0)
    .map((p) => ({
      minQty: Math.max(1, Math.floor(p.from!)),
      unitPrice: String(p.cost!),
    }))
    .sort((a, b) => a.minQty - b.minQty);

  const firstBreak = priceBreaks[0];
  const packQty =
    typeof prod.packSize === 'number' && Number.isFinite(prod.packSize) && prod.packSize >= 1
      ? Math.floor(prod.packSize)
      : 1;
  const moq =
    typeof prod.translatedMinimumOrderQuality === 'number' &&
    prod.translatedMinimumOrderQuality >= 1
      ? Math.floor(prod.translatedMinimumOrderQuality)
      : 1;

  const stockQty =
    typeof prod.stock?.level === 'number'
      ? prod.stock.level
      : typeof prod.inv === 'number'
        ? prod.inv
        : null;
  const stockStatus = stockQty === null ? 'unknown' : stockQty > 0 ? 'in_stock' : 'out_of_stock';

  let datasheetUrl: string | undefined;
  const ds = Array.isArray(prod.datasheets) ? prod.datasheets[0] : prod.datasheets;
  if (ds?.url && /^https?:\/\//i.test(ds.url)) {
    datasheetUrl = ds.url;
  }

  let packageName: string | undefined;
  let voltageRating: string | undefined;
  if (Array.isArray(prod.attributes)) {
    for (const attr of prod.attributes) {
      const label = (attr.attributeLabel ?? '').toLowerCase();
      const val = attr.attributeValue?.trim();
      if (!val) continue;
      if (!packageName && (label.includes('case') || label.includes('package'))) {
        packageName = val;
      }
      if (!voltageRating && label.includes('voltage rating')) {
        voltageRating = val;
      }
    }
  }

  const mpn = prod.translatedManufacturerPartNumber?.trim();
  const unitPrice = firstBreak?.unitPrice ?? null;

  return {
    supplierId: 'element14',
    supplierName: 'element14 India',
    country: 'IN',
    supplierSku: sku,
    productUrl: prod.productURL
      ? `https://in.element14.com/${prod.productURL.replace(/^\/+/, '')}`
      : 'https://in.element14.com/',
    title,
    manufacturer: prod.vendorName?.trim(),
    mpn,
    packageName,
    voltageRating,
    datasheetUrl,
    currency: 'INR',
    packPrice: unitPrice,
    packQty,
    unitPrice,
    moq,
    priceBreaks,
    stockStatus,
    stockQty,
    gstStatus: 'unknown',
    shippingStatus: 'unknown',
    lastCheckedUtc: nowIso,
    sourceNotes: 'Official element14 India Product Search API',
  };
}

function buildSearchTerm(item: RefreshItemInput): string | null {
  const mpn = item.mpn?.trim();
  if (mpn && mpn.length >= 3) return `manuPartNum:${mpn}`;
  const value = item.value?.trim();
  const pkg = (item.packageName ?? '').trim();
  if (value && value.length >= 2 && pkg) return `any:${value} ${pkg}`;
  if (value && value.length >= 3) return `any:${value}`;
  return null;
}

async function fetchElement14Offers(
  apiKey: string,
  storeId: string,
  term: string,
): Promise<CachedOffer[]> {
  const url = new URL('https://api.element14.com/catalog/products');
  url.searchParams.set('term', term);
  url.searchParams.set('storeInfo.id', storeId);
  url.searchParams.set('resultsSettings.offset', '0');
  url.searchParams.set('resultsSettings.numberOfResults', '3');
  url.searchParams.set('resultsSettings.responseGroup', 'large');
  url.searchParams.set('callInfo.omitXmlSchema', 'false');
  url.searchParams.set('callInfo.responseDataFormat', 'JSON');
  url.searchParams.set('callInfo.apiKey', apiKey);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(url.toString(), { signal: controller.signal });
    if (!res.ok) throw new Error(`element14 API returned HTTP ${res.status}`);
    const json = (await res.json()) as {
      manufacturerPartNumberSearchReturn?: { products?: Element14Product[] };
      keywordSearchReturn?: { products?: Element14Product[] };
    };
    const products =
      json.manufacturerPartNumberSearchReturn?.products ?? json.keywordSearchReturn?.products ?? [];
    const nowIso = new Date().toISOString();
    const out: CachedOffer[] = [];
    for (const p of products) {
      const normalized = normalizeElement14Product(p, nowIso);
      if (normalized) out.push(normalized);
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Local dev-only server-side API for ZIROPART database-first INR price caching,
 * price history tracking, and 1-2 day (24h-48h) scheduled background refresh.
 */
export function ziroPartDevApiPlugin(rootDir: string): Plugin {
  const cacheDir = path.join(rootDir, '.ziropart-cache');
  const cacheFile = path.join(cacheDir, 'indian_offers.json');
  const historyFile = path.join(cacheDir, 'price_history.json');
  const syncStateFile = path.join(cacheDir, 'sync_state.json');
  let schedulerStarted = false;

  async function executeRefresh(options: { items: RefreshItemInput[]; forceRefresh?: boolean }) {
    const apiKey = readEnvFromLocalFile(rootDir, 'ELEMENT14_API_KEY');
    const storeId = readEnvFromLocalFile(rootDir, 'ELEMENT14_STORE_ID') || 'in.element14.com';
    const intervalHours = getRefreshIntervalHours(rootDir);
    const cacheTtlMs = intervalHours * 60 * 60 * 1000;

    const existing = loadJsonArray<CachedOffer>(cacheFile);
    const history = loadJsonArray<PriceHistoryEntry>(historyFile);
    const byKey = new Map<string, CachedOffer>();
    for (const o of existing) {
      byKey.set(`${o.supplierId}:${o.supplierSku || o.mpn || o.title}`, o);
    }

    // When scheduled/stale refresh runs without explicit BOM items, refresh stale cached MPNs
    const candidateItems: RefreshItemInput[] =
      options.items.length > 0
        ? options.items
        : [...new Set(existing.map((o) => o.mpn).filter((m): m is string => Boolean(m)))].map(
            (mpn) => ({ mpn, completeness: 'Complete' }),
          );

    let fetchedOfferCount = 0;
    let apiCallsMade = 0;
    const errors: string[] = [];
    const nowMs = Date.now();

    if (apiKey && candidateItems.length > 0) {
      const seenTerms = new Set<string>();
      for (const item of candidateItems.slice(0, 25)) {
        if (item.completeness === 'Insufficient Specifications') continue;
        const term = buildSearchTerm(item);
        if (!term || seenTerms.has(term.toLowerCase())) continue;
        seenTerms.add(term.toLowerCase());

        const normMpn = (item.mpn ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();
        if (!options.forceRefresh && normMpn) {
          const freshHit = [...byKey.values()].find((o) => {
            const oMpn = (o.mpn ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();
            const checked = Date.parse(o.lastCheckedUtc);
            return (
              o.supplierId === 'element14' &&
              oMpn.includes(normMpn) &&
              !Number.isNaN(checked) &&
              nowMs - checked < cacheTtlMs
            );
          });
          if (freshHit) continue;
        }

        try {
          if (apiCallsMade > 0) await new Promise((r) => setTimeout(r, 200));
          apiCallsMade++;
          const fetched = await fetchElement14Offers(apiKey, storeId, term);
          for (const o of fetched) {
            byKey.set(`${o.supplierId}:${o.supplierSku}`, o);
            fetchedOfferCount++;
            if (o.unitPrice) {
              history.push({
                supplierId: o.supplierId,
                supplierSku: o.supplierSku,
                mpn: o.mpn,
                currency: o.currency,
                unitPrice: o.unitPrice,
                stockQty: o.stockQty,
                observedAtUtc: o.lastCheckedUtc,
              });
            }
          }
        } catch (err) {
          errors.push(`${term}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    const offers = [...byKey.values()];
    if (fetchedOfferCount > 0) {
      saveJsonAtomic(cacheFile, offers);
      saveJsonAtomic(historyFile, history.slice(-5000));
    }

    const nowIso = new Date().toISOString();
    const nextIso = new Date(Date.now() + cacheTtlMs).toISOString();
    const prevState = loadSyncState(syncStateFile, intervalHours);
    const nextState: SyncState = {
      refreshIntervalHours: intervalHours,
      lastRunUtc: apiCallsMade > 0 || !prevState.lastRunUtc ? nowIso : prevState.lastRunUtc,
      nextScheduledRefreshUtc: nextIso,
      lastFetchedCount: apiCallsMade > 0 ? fetchedOfferCount : prevState.lastFetchedCount,
      lastApiCallsMade: apiCallsMade,
    };
    saveJsonAtomic(syncStateFile, nextState);

    return {
      offers,
      historyCount: history.length,
      syncState: nextState,
      fetchedOfferCount,
      apiCallsMade,
      errors,
    };
  }

  return {
    name: 'ziropart-dev-api',
    apply: 'serve',
    configureServer(server) {
      if (!schedulerStarted) {
        schedulerStarted = true;
        const timer = setInterval(() => {
          void executeRefresh({ items: [], forceRefresh: false }).catch(() => {
            // Scheduled background refresh errors are non-fatal
          });
        }, SCHEDULER_CHECK_MS);
        timer.unref();
      }

      server.middlewares.use(async (req, res, next) => {
        const url = (req.url ?? '').split('?')[0] ?? '';
        if (!url.startsWith('/api/ziropart/')) {
          next();
          return;
        }

        const apiKey = readEnvFromLocalFile(rootDir, 'ELEMENT14_API_KEY');
        const lionLive =
          readEnvFromLocalFile(rootDir, 'LIONCIRCUITS_LIVE_ENABLED').toLowerCase() === 'true';
        const intervalHours = getRefreshIntervalHours(rootDir);
        const suppliers = buildSupplierMatrix(Boolean(apiKey), lionLive);

        try {
          if (url === '/api/ziropart/status' && req.method === 'GET') {
            const offers = loadJsonArray<CachedOffer>(cacheFile);
            const history = loadJsonArray<PriceHistoryEntry>(historyFile);
            const syncState = loadSyncState(syncStateFile, intervalHours);
            sendJson(res, 200, {
              ok: true,
              mode: apiKey ? 'element14-api+cache' : 'local-cache',
              element14ApiConfigured: Boolean(apiKey),
              cachedOfferCount: offers.length,
              historyCount: history.length,
              syncState,
              suppliers,
            });
            return;
          }

          if (url === '/api/ziropart/cache' && req.method === 'GET') {
            const offers = loadJsonArray<CachedOffer>(cacheFile);
            sendJson(res, 200, { ok: true, offers, count: offers.length });
            return;
          }

          if (url === '/api/ziropart/history' && req.method === 'GET') {
            const history = loadJsonArray<PriceHistoryEntry>(historyFile);
            sendJson(res, 200, { ok: true, history, count: history.length });
            return;
          }

          if (url === '/api/ziropart/cache' && req.method === 'POST') {
            const payload = (await readJsonBody(req)) as { offers?: unknown };
            if (!Array.isArray(payload?.offers)) {
              sendJson(res, 400, { ok: false, error: 'Body must contain an "offers" array.' });
              return;
            }
            const existing = loadJsonArray<CachedOffer>(cacheFile);
            const byKey = new Map<string, CachedOffer>();
            for (const o of existing) {
              byKey.set(`${o.supplierId}:${o.supplierSku || o.mpn || o.title}`, o);
            }
            let accepted = 0;
            let rejected = 0;
            for (const item of payload.offers) {
              if (!item || typeof item !== 'object') {
                rejected++;
                continue;
              }
              const o = item as Partial<CachedOffer>;
              if (
                String(o.country ?? '').toUpperCase() !== 'IN' ||
                String(o.currency ?? '').toUpperCase() !== 'INR' ||
                !o.title ||
                !o.packPrice
              ) {
                rejected++;
                continue;
              }
              const priceNum = Number.parseFloat(String(o.packPrice));
              if (!Number.isFinite(priceNum) || priceNum <= 0) {
                rejected++;
                continue;
              }
              const key = `${o.supplierId ?? 'manual'}:${o.supplierSku || o.mpn || o.title}`;
              byKey.set(key, o as CachedOffer);
              accepted++;
            }
            const merged = [...byKey.values()];
            saveJsonAtomic(cacheFile, merged);
            sendJson(res, 200, {
              ok: true,
              accepted,
              rejected,
              totalCached: merged.length,
            });
            return;
          }

          if (url === '/api/ziropart/refresh' && req.method === 'POST') {
            const payload = (await readJsonBody(req)) as {
              items?: RefreshItemInput[];
              forceRefresh?: boolean;
            };
            const items = Array.isArray(payload?.items) ? payload.items : [];
            const result = await executeRefresh({
              items,
              forceRefresh: Boolean(payload?.forceRefresh),
            });

            const message = apiKey
              ? result.apiCallsMade > 0
                ? `Fetched ${result.fetchedOfferCount} live INR offer(s) from element14 India (${result.apiCallsMade} API call(s)). Total cached: ${result.offers.length}. Next auto-refresh in ${intervalHours}h.`
                : `Database cache is fresh (${result.offers.length} cached INR offer(s), refresh interval ${intervalHours}h).`
              : `No ELEMENT14_API_KEY configured in designer/.env.local. Total cached: ${result.offers.length}.`;

            sendJson(res, 200, {
              ok: true,
              refreshedAtUtc: new Date().toISOString(),
              offers: result.offers,
              cachedOfferCount: result.offers.length,
              historyCount: result.historyCount,
              syncState: result.syncState,
              fetchedOfferCount: result.fetchedOfferCount,
              apiCallsMade: result.apiCallsMade,
              liveEnabledSuppliers: (apiKey ? 1 : 0) + (lionLive ? 1 : 0),
              errors: result.errors,
              suppliers,
              message,
            });
            return;
          }

          sendJson(res, 404, { ok: false, error: 'Unknown ZIROPART endpoint.' });
        } catch (err) {
          sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    },
  };
}
