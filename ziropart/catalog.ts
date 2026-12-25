// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { normalizeManufacturer, normalizeMpn, normalizePackageName } from './normalize.js';
import { toPublicCatalogPart } from './public_projection.js';
import type {
  CatalogPartRecord,
  CatalogSearchQuery,
  CatalogSearchResult,
  CurrencyConversionRate,
  PublicCatalogPart,
  SourceConfig,
  SupplierOfferRecord,
  ZiroId,
  ZiroPartNumber,
} from './types.js';
import { ZiroPartSequenceAllocator, isValidZiroPartNumber } from './ziro_id.js';

export interface KiCadSymbolIndexLike {
  readonly name: string;
  readonly symbols?: readonly string[];
  readonly names?: readonly string[];
  readonly power?: readonly string[];
}

export type NewComponentInput = Omit<CatalogPartRecord, 'ziroId' | 'ziropartPartNumber'> & {
  readonly ziroId?: ZiroId;
  readonly ziropartPartNumber?: ZiroPartNumber;
};

export type LegacyPartInput = Omit<CatalogPartRecord, 'ziroId' | 'ziropartPartNumber'> & {
  readonly ziroId?: ZiroId;
  readonly ziropartPartNumber?: string | null;
};

const GENERIC_MPN_SET = new Set([
  '',
  'NA',
  'N/A',
  'NONE',
  'GENERIC',
  'UNKNOWN',
  'TBD',
  'UNASSIGNED',
]);

const CRITICAL_SPEC_KEYS = [
  'resistance',
  'capacitance',
  'inductance',
  'voltage',
  'tolerance',
  'power',
  'current',
];

const LIBRARY_CATEGORY_MAP: Readonly<Record<string, string>> = {
  Device: 'Passives & Discrete',
  '74xGxx': 'Logic ICs',
  '74xx': 'Logic ICs',
  Logic_LevelTranslator: 'Logic ICs',
  Connector: 'Connectors',
  Connector_Generic: 'Connectors',
  Analog_ADC: 'Data Converters (ADC)',
  Analog_DAC: 'Data Converters (DAC)',
  Analog_Switch: 'Analog Switches',
  Battery_Management: 'Battery Management',
  Comparator: 'Comparators',
  Regulator_Linear: 'Power Management',
  Regulator_Switching: 'Power Management',
  Reference_Voltage: 'Voltage References',
  MCU_ST_STM32F0: 'Microcontrollers',
  MCU_ST_STM32F1: 'Microcontrollers',
  MCU_ST_STM32F4: 'Microcontrollers',
  MCU_Microchip_ATmega: 'Microcontrollers',
  MCU_Microchip_ATtiny: 'Microcontrollers',
  MCU_Module: 'Microcontrollers',
  MCU_RaspberryPi_RP2040: 'Microcontrollers',
  Memory_EEPROM: 'Memory',
  Memory_Flash: 'Memory',
  Oscillator: 'Oscillators & Timing',
  Timer: 'Oscillators & Timing',
  RF_Module: 'RF & Wireless',
  Interface_UART: 'Interface ICs',
  Interface_USB: 'Interface ICs',
  Isolator: 'Isolators',
  Amplifier_Audio: 'Amplifiers',
  Amplifier_Instrumentation: 'Amplifiers',
  Amplifier_Operational: 'Amplifiers',
  Sensor: 'Sensors',
  Sensor_Current: 'Sensors',
  Sensor_Motion: 'Sensors',
  Sensor_Temperature: 'Sensors',
  Transistor_Array: 'Transistors',
  Transistor_BJT: 'Transistors',
  Transistor_FET: 'Transistors',
  Transistor_IGBT: 'Transistors',
  Triac_Thyristor: 'Thyristors & Triacs',
  Diode: 'Diodes',
  Diode_Bridge: 'Diodes',
  LED: 'Optoelectronics',
  Display_Character: 'Optoelectronics',
  Driver_FET: 'Drivers & Controllers',
  Driver_LED: 'Drivers & Controllers',
  Driver_Motor: 'Drivers & Controllers',
  Motor: 'Motors & Actuators',
  Relay: 'Relays & Switches',
  Switch: 'Relays & Switches',
};

function inferCategoryFromLibrary(libName: string, symbolName: string): string {
  if (libName === 'Device' && /^(R|R_Small|R_US)$/i.test(symbolName)) return 'Resistors';
  if (libName === 'Device' && /^(C|C_Small|C_Polarized)$/i.test(symbolName)) return 'Capacitors';
  if (libName === 'Device' && /^(L|L_Small)$/i.test(symbolName)) return 'Inductors';
  if (LIBRARY_CATEGORY_MAP[libName]) return LIBRARY_CATEGORY_MAP[libName]!;
  if (libName.startsWith('Connector')) return 'Connectors';
  if (libName.startsWith('MCU_')) return 'Microcontrollers';
  if (libName.startsWith('Memory_')) return 'Memory';
  if (libName.startsWith('Regulator_')) return 'Power Management';
  if (libName.startsWith('Amplifier_')) return 'Amplifiers';
  if (libName.startsWith('Driver_')) return 'Drivers & Controllers';
  if (libName.startsWith('Sensor_')) return 'Sensors';
  if (libName.startsWith('Transistor_')) return 'Transistors';
  if (libName.startsWith('Diode')) return 'Diodes';
  if (libName.startsWith('Interface_')) return 'Interface ICs';
  return libName.replace(/_/g, ' ');
}

function inferFootprintFromSymbol(libName: string, symbolName: string): string {
  if (libName === 'Device' && (symbolName === 'R' || symbolName === 'R_Small')) {
    return 'Resistor_SMD:R_0603_1608Metric';
  }
  if (libName === 'Device' && (symbolName === 'C' || symbolName === 'C_Small')) {
    return 'Capacitor_SMD:C_0603_1608Metric';
  }
  if (libName === 'Device' && symbolName === 'LED') {
    return 'LED_SMD:LED_0603_1608Metric';
  }
  if (libName === 'Device' && symbolName === 'D') {
    return 'Diode_SMD:D_SOD-123';
  }
  return '';
}

function inferPackageFromSymbol(libName: string, symbolName: string): string {
  if (libName === 'Device' && /^(R|R_Small|C|C_Small|LED)$/.test(symbolName)) return '0603';
  if (libName === 'Device' && symbolName === 'D') return 'SOD-123';
  const pkgMatch =
    /(SOIC|SSOP|TSSOP|QFP|LQFP|QFN|SOT-?23|TO-?220|TO-?252|DIP-?\d+|0402|0603|0805|1206)/i.exec(
      symbolName,
    );
  return pkgMatch ? pkgMatch[1]!.toUpperCase() : '';
}

export function isGenericOrMissingMpn(mpn: string | null | undefined): boolean {
  if (!mpn) return true;
  const trimmed = mpn.trim().toUpperCase();
  return GENERIC_MPN_SET.has(trimmed);
}

function arePackagesCompatible(pkgA: string, pkgB: string): boolean {
  const na = normalizePackageName(pkgA);
  const nb = normalizePackageName(pkgB);
  if (!na || !nb) return true;
  return na === nb;
}

function areSpecsCompatible(
  specsA: Readonly<Record<string, string>>,
  specsB: Readonly<Record<string, string>>,
): boolean {
  const lowerA = new Map<string, string>();
  for (const [k, v] of Object.entries(specsA)) {
    if (v.trim()) lowerA.set(k.trim().toLowerCase(), v.trim().toLowerCase());
  }
  for (const [k, v] of Object.entries(specsB)) {
    const key = k.trim().toLowerCase();
    const valB = v.trim().toLowerCase();
    if (!valB || !CRITICAL_SPEC_KEYS.includes(key)) continue;
    const valA = lowerA.get(key);
    if (valA && valA !== valB) return false;
  }
  return true;
}

function computeDedupKey(input: {
  normalizedManufacturer: string;
  normalizedMpn: string;
  packageName: string;
  symbolLibId: string;
  mpn: string;
}): string {
  if (isGenericOrMissingMpn(input.mpn)) {
    return `generic::${input.symbolLibId}::${normalizePackageName(input.packageName)}::${input.mpn.trim().toUpperCase()}`;
  }
  return `mpn::${input.normalizedManufacturer}::${input.normalizedMpn}::${normalizePackageName(input.packageName)}`;
}

export class ZiroPartCatalog {
  private readonly partsByPartNumber = new Map<ZiroPartNumber, CatalogPartRecord>();
  private readonly partsByZiroId = new Map<ZiroId, CatalogPartRecord>();
  private readonly ziroIdByMpn = new Map<string, ZiroPartNumber[]>();
  private readonly kicadSymbolIndexMap = new Map<string, ZiroPartNumber>();
  private readonly pendingRegistrations = new Map<string, Promise<CatalogPartRecord>>();
  private readonly sources = new Map<string, SourceConfig>();
  private fxRates: CurrencyConversionRate[] = [];
  readonly sequence: ZiroPartSequenceAllocator;

  constructor(allocator: ZiroPartSequenceAllocator = new ZiroPartSequenceAllocator(1n)) {
    this.sequence = allocator;
  }

  registerSource(source: SourceConfig): void {
    this.sources.set(source.id, source);
  }

  getSources(): ReadonlyMap<string, SourceConfig> {
    return this.sources;
  }

  setFxRates(rates: readonly CurrencyConversionRate[]): void {
    this.fxRates = [...rates];
  }

  getFxRates(): readonly CurrencyConversionRate[] {
    return this.fxRates;
  }

  /**
   * Deduplicates against existing catalog components using normalized Manufacturer
   * + exact normalized MPN, plus package and critical specification checks.
   * Never merges generic/missing MPNs or conflicting packages/specs.
   */
  findDuplicateComponent(candidate: {
    mpn: string;
    normalizedMpn: string;
    normalizedManufacturer: string;
    packageName: string;
    specs: Readonly<Record<string, string>>;
    symbolLibId?: string;
  }): CatalogPartRecord | null {
    if (isGenericOrMissingMpn(candidate.mpn)) {
      return null;
    }
    const existingIds = this.ziroIdByMpn.get(candidate.normalizedMpn) ?? [];
    for (const partNum of existingIds) {
      const existing = this.partsByPartNumber.get(partNum);
      if (!existing) continue;
      if (existing.normalizedManufacturer !== candidate.normalizedManufacturer) continue;
      if (!arePackagesCompatible(existing.packageName, candidate.packageName)) continue;
      if (!areSpecsCompatible(existing.specs, candidate.specs)) continue;
      return existing;
    }
    return null;
  }

  /**
   * Registers a component or merges into an existing duplicate component.
   * Allocates a new `ZP-XXXXXX` part number from the sequence ONLY when the
   * component is genuinely new; existing assigned part numbers are immutable.
   */
  getAllParts(): readonly CatalogPartRecord[] {
    return [...this.partsByPartNumber.values()];
  }

  registerComponent(input: NewComponentInput): CatalogPartRecord {
    const duplicate = this.findDuplicateComponent(input);
    if (duplicate) {
      const merged: CatalogPartRecord = {
        ...duplicate,
        // Preserve existing immutable ZIROPART part number & canonical identity
        ziroId: duplicate.ziroId,
        ziropartPartNumber: duplicate.ziropartPartNumber,
        description: duplicate.description || input.description,
        datasheetUrl: duplicate.datasheetUrl || input.datasheetUrl,
        imageUrl: duplicate.imageUrl || input.imageUrl,
        footprintLibId: duplicate.footprintLibId || input.footprintLibId,
        packageName: duplicate.packageName || input.packageName,
        specs: { ...input.specs, ...duplicate.specs },
        offers: mergeOffers(duplicate.offers, input.offers),
      };
      this.storeRecord(merged);
      return merged;
    }

    const partNum: ZiroPartNumber = isValidZiroPartNumber(input.ziropartPartNumber)
      ? input.ziropartPartNumber
      : this.sequence.allocateNext();

    this.sequence.advancePast([partNum]);
    const record: CatalogPartRecord = {
      ...input,
      ziropartPartNumber: partNum,
      ziroId: partNum,
      offers: input.offers.map((o) => ({
        ...o,
        ziroId: partNum,
      })),
    };
    this.storeRecord(record);
    return record;
  }

  /**
   * Concurrency-safe async component registration: coalesces concurrent calls
   * for the same component identity so duplicate `ZP-XXXXXX` numbers are never
   * generated under parallel imports.
   */
  async registerComponentAsync(input: NewComponentInput): Promise<CatalogPartRecord> {
    const key = computeDedupKey(input);
    const inflight = this.pendingRegistrations.get(key);
    if (inflight) {
      await inflight;
      return this.registerComponent(input);
    }

    const promise = (async () => {
      await Promise.resolve();
      return this.registerComponent(input);
    })();
    this.pendingRegistrations.set(key, promise);
    try {
      return await promise;
    } finally {
      this.pendingRegistrations.delete(key);
    }
  }

  upsertParts(records: readonly NewComponentInput[]): CatalogPartRecord[] {
    return records.map((part) => this.registerComponent(part));
  }

  /**
   * Backfills legacy catalog records that may lack a `ZP-XXXXXX` part number
   * (or carry legacy `ZIRO-` IDs), preserving existing `ZP-` numbers and all
   * unrelated component data without deleting any records.
   */
  backfillLegacyRecords(records: readonly LegacyPartInput[]): CatalogPartRecord[] {
    this.sequence.advancePast(records.map((r) => r.ziropartPartNumber));
    const out: CatalogPartRecord[] = [];
    for (const r of records) {
      const assigned = isValidZiroPartNumber(r.ziropartPartNumber)
        ? r.ziropartPartNumber
        : this.sequence.allocateNext();
      const record: CatalogPartRecord = {
        ...r,
        ziropartPartNumber: assigned,
        ziroId: assigned,
        offers: r.offers.map((o) => ({ ...o, ziroId: assigned })),
      };
      this.storeRecord(record);
      out.push(record);
    }
    return out;
  }

  /**
   * Updates pricing/stock offers for an existing component without ever
   * altering its assigned `ziropartPartNumber`.
   */
  refreshOffer(ziroIdOrPartNum: ZiroId, offer: SupplierOfferRecord): CatalogPartRecord | null {
    const existing = this.getByZiroId(ziroIdOrPartNum);
    if (!existing) return null;
    const updated: CatalogPartRecord = {
      ...existing,
      offers: mergeOffers(existing.offers, [{ ...offer, ziroId: existing.ziropartPartNumber }]),
    };
    this.storeRecord(updated);
    return updated;
  }

  private storeRecord(record: CatalogPartRecord): void {
    this.partsByPartNumber.set(record.ziropartPartNumber, record);
    this.partsByZiroId.set(record.ziroId, record);
    this.partsByZiroId.set(record.ziropartPartNumber, record);

    const list = this.ziroIdByMpn.get(record.normalizedMpn) ?? [];
    if (!list.includes(record.ziropartPartNumber)) {
      list.push(record.ziropartPartNumber);
      this.ziroIdByMpn.set(record.normalizedMpn, list);
    }
  }

  /**
   * Populates unpriced structural component records directly from ZIROEDA's
   * existing KiCad symbol index (`designer/public/symbols/index.json`).
   * Assigns each symbol a stable sequential `ZP-XXXXXX` once and reuses it on
   * subsequent calls. Never fabricates prices or stock.
   */
  indexKiCadSymbolLibraries(
    libraries: readonly KiCadSymbolIndexLike[],
    maxPerLibrary = 80,
  ): number {
    let addedCount = 0;
    for (const lib of libraries) {
      if (lib.name === 'power') continue;
      const powerSet = new Set(lib.power ?? []);
      const names = lib.symbols ?? lib.names ?? [];
      let addedFromLib = 0;
      for (const symName of names) {
        if (addedFromLib >= maxPerLibrary) break;
        if (powerSet.has(symName)) continue;
        const symbolLibId = `${lib.name}:${symName}`;
        if (this.kicadSymbolIndexMap.has(symbolLibId)) {
          addedFromLib++;
          continue;
        }
        const partNumber = this.sequence.allocateNext();
        const normMpn = normalizeMpn(symName);
        const record: CatalogPartRecord = {
          ziroId: partNumber,
          ziropartPartNumber: partNumber,
          mpn: symName,
          normalizedMpn: normMpn,
          manufacturer: 'Standard Library',
          normalizedManufacturer: normalizeManufacturer('Standard Library'),
          category: inferCategoryFromLibrary(lib.name, symName),
          subcategory: lib.name,
          packageName: inferPackageFromSymbol(lib.name, symName),
          value: symName,
          description: `${lib.name} symbol (${symbolLibId})`,
          symbolLibId,
          footprintLibId: inferFootprintFromSymbol(lib.name, symName),
          specs: {
            Library: lib.name,
            Symbol: symName,
          },
          offers: [],
        };
        this.kicadSymbolIndexMap.set(symbolLibId, partNumber);
        this.storeRecord(record);
        addedFromLib++;
        addedCount++;
      }
    }
    return addedCount;
  }

  getByPartNumber(partNumber: ZiroPartNumber): CatalogPartRecord | null {
    return this.partsByPartNumber.get(partNumber) ?? null;
  }

  getByZiroId(ziroId: ZiroId): CatalogPartRecord | null {
    return (
      this.partsByZiroId.get(ziroId) ?? this.partsByPartNumber.get(ziroId as ZiroPartNumber) ?? null
    );
  }

  findBestMatch(criteria: {
    ziroId?: string;
    ziropartPartNumber?: string;
    mpn?: string;
    manufacturer?: string;
    packageName?: string;
    value?: string;
  }): CatalogPartRecord | null {
    const idCandidate = (criteria.ziropartPartNumber ?? criteria.ziroId)?.trim();
    if (idCandidate) {
      const byId = this.getByZiroId(idCandidate as ZiroId);
      if (byId) return byId;
    }
    const candidateMpn = criteria.mpn?.trim() || criteria.value?.trim() || '';
    if (!candidateMpn || isGenericOrMissingMpn(candidateMpn)) return null;

    const normMpn = normalizeMpn(candidateMpn);
    const matches = this.ziroIdByMpn.get(normMpn) ?? [];
    if (matches.length === 0) return null;

    if (criteria.manufacturer?.trim()) {
      const normMfr = normalizeManufacturer(criteria.manufacturer);
      for (const id of matches) {
        const part = this.partsByPartNumber.get(id);
        if (
          part &&
          part.normalizedManufacturer === normMfr &&
          (!criteria.packageName || arePackagesCompatible(part.packageName, criteria.packageName))
        ) {
          return part;
        }
      }
    }

    let fallback: CatalogPartRecord | null = null;
    for (const id of matches) {
      const part = this.partsByPartNumber.get(id);
      if (!part) continue;
      if (criteria.packageName && !arePackagesCompatible(part.packageName, criteria.packageName)) {
        continue;
      }
      if (part.offers.some((o) => !o.needsReview && o.priceBreaks.length > 0)) {
        return part;
      }
      if (!fallback) fallback = part;
    }
    return fallback;
  }

  markNeedsReview(ziroId: ZiroId): boolean {
    const existing = this.getByZiroId(ziroId);
    if (!existing) return false;
    this.storeRecord({
      ...existing,
      offers: existing.offers.map((o) => ({ ...o, needsReview: true })),
    });
    return true;
  }

  /**
   * Enriches component metadata (e.g. description, footprint, datasheet) from
   * parsed KiCad library symbols without altering `ziropartPartNumber`.
   */
  enrichPartMetadata(
    ziroIdOrPartNum: ZiroId,
    meta: {
      description?: string;
      footprintLibId?: string;
      datasheetUrl?: string;
      specs?: Readonly<Record<string, string>>;
    },
  ): CatalogPartRecord | null {
    const existing = this.getByZiroId(ziroIdOrPartNum);
    if (!existing) return null;
    const updated: CatalogPartRecord = {
      ...existing,
      description: meta.description || existing.description,
      footprintLibId: meta.footprintLibId || existing.footprintLibId,
      datasheetUrl: meta.datasheetUrl || existing.datasheetUrl,
      specs: meta.specs ? { ...existing.specs, ...meta.specs } : existing.specs,
    };
    this.storeRecord(updated);
    return updated;
  }

  count(): number {
    return this.partsByPartNumber.size;
  }

  search(query: CatalogSearchQuery = {}, nowMs: number = Date.now()): CatalogSearchResult {
    const q = (query.query ?? '').trim().toLowerCase();
    const normQ = q ? normalizeMpn(q) : '';
    const pkgFilter = query.packageName ? normalizePackageName(query.packageName) : '';
    const targetCurrency = (query.targetCurrency ?? 'USD').toUpperCase();

    const categorySet = new Set<string>();
    const manufacturerSet = new Set<string>();
    const packageSet = new Set<string>();

    const scored: { part: CatalogPartRecord; pub: PublicCatalogPart; score: number }[] = [];

    for (const part of this.partsByPartNumber.values()) {
      if (part.category) categorySet.add(part.category);
      if (part.manufacturer) manufacturerSet.add(part.manufacturer);
      if (part.packageName) packageSet.add(part.packageName);

      if (query.category && part.category !== query.category) continue;
      if (query.manufacturer && part.manufacturer !== query.manufacturer) continue;
      if (pkgFilter && normalizePackageName(part.packageName) !== pkgFilter) continue;

      let score = 0;
      if (q) {
        const mpnLower = part.mpn.toLowerCase();
        const mfrLower = part.manufacturer.toLowerCase();
        const descLower = part.description.toLowerCase();
        const valLower = (part.value ?? '').toLowerCase();
        const libLower = part.symbolLibId.toLowerCase();
        const partNumLower = part.ziropartPartNumber.toLowerCase();
        const idLower = part.ziroId.toLowerCase();
        const specsText = Object.values(part.specs).join(' ').toLowerCase();

        if (part.normalizedMpn === normQ || mpnLower === q || partNumLower === q || idLower === q) {
          score += 100;
        } else if (
          mpnLower.startsWith(q) ||
          part.normalizedMpn.startsWith(normQ) ||
          partNumLower.startsWith(q)
        ) {
          score += 75;
        } else if (
          mpnLower.includes(q) ||
          valLower.includes(q) ||
          mfrLower.includes(q) ||
          descLower.includes(q) ||
          libLower.includes(q) ||
          specsText.includes(q)
        ) {
          score += 40;
        } else {
          continue;
        }
      }

      const pub = toPublicCatalogPart(part, {
        targetCurrency,
        fxRates: this.fxRates,
        sources: this.sources,
        nowMs,
      });

      if (query.inStockOnly && (!pub.stockVerified || (pub.stockQty ?? 0) <= 0)) continue;
      if (query.hasPricingOnly && pub.pricingStatus === 'unavailable') continue;

      if (pub.pricingStatus === 'verified') score += 20;
      else if (pub.pricingStatus === 'estimated' || pub.pricingStatus === 'stale') score += 10;
      if (pub.stockVerified && (pub.stockQty ?? 0) > 0) score += 5;

      scored.push({ part, pub, score });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.part.ziropartPartNumber.localeCompare(b.part.ziropartPartNumber);
    });

    const offset = Math.max(0, query.offset ?? 0);
    const limit = Math.max(1, query.limit ?? 100);
    const page = scored.slice(offset, offset + limit).map((s) => s.pub);

    return {
      items: page,
      totalCount: scored.length,
      categories: [...categorySet].sort((a, b) => a.localeCompare(b)),
      manufacturers: [...manufacturerSet].sort((a, b) => a.localeCompare(b)),
      packages: [...packageSet].sort((a, b) => a.localeCompare(b)),
    };
  }
}

function mergeOffers(
  existing: readonly CatalogPartRecord['offers'][number][],
  incoming: readonly CatalogPartRecord['offers'][number][],
): CatalogPartRecord['offers'][number][] {
  const byId = new Map<string, CatalogPartRecord['offers'][number]>();
  for (const o of existing) byId.set(o.offerId, o);
  for (const o of incoming) byId.set(o.offerId, o);
  return [...byId.values()];
}
