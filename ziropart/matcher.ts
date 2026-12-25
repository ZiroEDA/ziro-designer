// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type {
  ComponentMatchSpec,
  MatchedSupplierOffer,
  ProductMatchResult,
  SupplierProductCandidate,
} from './india_types.js';
import { normalizeManufacturer, normalizeMpn } from './normalize.js';

const SMD_PACKAGE_RE = /(?:^|[^0-9])(0201|0402|0603|0805|1206|1210|2010|2512)(?:$|[^0-9])/i;
const THROUGH_HOLE_RE =
  /(?:^|[^a-z])(tht|through[- ]?hole|axial|radial|dip[- ]?\d+|to[- ]?92|to[- ]?220|5mm|3mm)(?:$|[^a-z])/i;
const VOLTAGE_RE = /(\d+(?:\.\d+)?)\s*v(?:dc|ac)?\b/i;
const OHM_RE = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s*(k|m|meg|r|ω|ohm|ohms)(?:(\d+))?(?:$|[^a-z0-9])/i;
const FARAD_RE = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s*(p|n|u|µ|μ|m)f?(?:(\d+))?(?:$|[^a-z0-9])/i;

function extractSmdPackage(text: string): string | null {
  const m = SMD_PACKAGE_RE.exec(text);
  return m ? m[1]!.toUpperCase() : null;
}

function isThroughHole(text: string): boolean {
  return THROUGH_HOLE_RE.test(text);
}

function extractVoltageV(text: string): number | null {
  const m = VOLTAGE_RE.exec(text);
  if (!m) return null;
  const v = Number.parseFloat(m[1]!);
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function normalizeOhms(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase().replace(/,/g, '');
  const m = OHM_RE.exec(cleaned);
  if (!m) return null;
  const intPart = m[1]!;
  const unit = (m[2] ?? '').toLowerCase();
  const fracPart = m[3] ?? '';
  const combined = fracPart && !intPart.includes('.') ? `${intPart}.${fracPart}` : intPart;
  const base = Number.parseFloat(combined);
  if (!Number.isFinite(base)) return null;
  if (unit === 'k') return base * 1_000;
  if (unit === 'm' || unit === 'meg') return base * 1_000_000;
  return base;
}

export function normalizeFarads(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase().replace(/,/g, '');
  const m = FARAD_RE.exec(cleaned);
  if (!m) return null;
  const intPart = m[1]!;
  const prefix = (m[2] ?? '').toLowerCase();
  const fracPart = m[3] ?? '';
  const combined = fracPart && !intPart.includes('.') ? `${intPart}.${fracPart}` : intPart;
  const base = Number.parseFloat(combined);
  if (!Number.isFinite(base)) return null;
  if (prefix === 'p') return base * 1e-12;
  if (prefix === 'n') return base * 1e-9;
  if (prefix === 'u' || prefix === 'µ' || prefix === 'μ') return base * 1e-6;
  if (prefix === 'm') return base * 1e-3;
  return base;
}

function valuesMatch(specVal: string, candidateText: string): boolean {
  const sv = specVal.trim();
  const ct = candidateText.trim();
  if (!sv || !ct) return false;
  if (sv.toLowerCase() === ct.toLowerCase()) return true;

  const sOhm = normalizeOhms(sv);
  const cOhm = normalizeOhms(ct);
  if (sOhm !== null && cOhm !== null) {
    return Math.abs(sOhm - cOhm) <= Math.max(1e-9, sOhm * 0.001);
  }

  const sFarad = normalizeFarads(sv);
  const cFarad = normalizeFarads(ct);
  if (sFarad !== null && cFarad !== null) {
    return Math.abs(sFarad - cFarad) <= Math.max(1e-18, sFarad * 0.001);
  }

  const escaped = sv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s|[^a-z0-9])${escaped}(?:$|\\s|[^a-z0-9])`, 'i').test(ct);
}

/**
 * Matches a BOM component specification against a supplier product candidate
 * using strict priority order:
 *   1. Exact MPN
 *   2. Exact Supplier SKU
 *   3. Manufacturer + MPN
 *   4. Component value
 *   5. Package / footprint
 *   6. Electrical specifications (voltage rating)
 *   7. Component category
 *
 * Never matches by component name alone and rejects incompatible footprints
 * (e.g., 0603 SMD vs through-hole) or insufficient voltage ratings.
 */
export function matchComponentToProduct(
  spec: ComponentMatchSpec,
  candidate: SupplierProductCandidate,
): ProductMatchResult {
  const reasons: string[] = [];
  const rejectedReasons: string[] = [];
  let score = 0;

  const specMpn = spec.mpn ? normalizeMpn(spec.mpn) : '';
  const candMpn = candidate.mpn ? normalizeMpn(candidate.mpn) : '';
  const specMfr = spec.manufacturer ? normalizeManufacturer(spec.manufacturer) : '';
  const candMfr = candidate.manufacturer ? normalizeManufacturer(candidate.manufacturer) : '';
  const specSku = spec.supplierSku?.trim().toUpperCase() ?? '';
  const candSku = candidate.supplierSku.trim().toUpperCase();

  const specPkgText = [spec.packageName, spec.footprint].filter(Boolean).join(' ');
  const candPkgText = [candidate.packageName, candidate.footprint, candidate.title]
    .filter(Boolean)
    .join(' ');

  // Safety check 1: SMD vs Through-hole footprint incompatibility
  const specSmd = extractSmdPackage(specPkgText);
  const candSmd = extractSmdPackage(candPkgText);
  const specTht = isThroughHole(specPkgText);
  const candTht = isThroughHole(candPkgText);

  if (specSmd && candTht && !candSmd) {
    rejectedReasons.push(
      `Incompatible mounting: required SMD ${specSmd}, supplier is through-hole.`,
    );
    return {
      confidence: 'No Match',
      score: 0,
      reasons,
      rejectedReasons,
      needsUserConfirmation: true,
    };
  }
  if (specTht && !specSmd && candSmd) {
    rejectedReasons.push(
      `Incompatible mounting: required through-hole, supplier is SMD ${candSmd}.`,
    );
    return {
      confidence: 'No Match',
      score: 0,
      reasons,
      rejectedReasons,
      needsUserConfirmation: true,
    };
  }
  if (specSmd && candSmd && specSmd !== candSmd) {
    rejectedReasons.push(`Incompatible SMD package: required ${specSmd}, supplier is ${candSmd}.`);
    return {
      confidence: 'No Match',
      score: 0,
      reasons,
      rejectedReasons,
      needsUserConfirmation: true,
    };
  }

  // Safety check 2: Capacitor/component voltage rating check
  const specVoltage = extractVoltageV(
    [spec.voltageRating, spec.value, spec.name].filter(Boolean).join(' '),
  );
  const candVoltage = extractVoltageV(
    [candidate.voltageRating, candidate.value, candidate.title].filter(Boolean).join(' '),
  );
  if (specVoltage !== null && candVoltage !== null && candVoltage < specVoltage) {
    rejectedReasons.push(
      `Insufficient voltage rating: required ${specVoltage}V, supplier is ${candVoltage}V.`,
    );
    return {
      confidence: 'No Match',
      score: 0,
      reasons,
      rejectedReasons,
      needsUserConfirmation: true,
    };
  }

  // Priority 1 & 3: Manufacturer + Exact MPN / Exact MPN
  if (specMpn && candMpn && specMpn === candMpn) {
    if (specMfr && candMfr && specMfr === candMfr) {
      score += 100;
      reasons.push(`Exact Manufacturer + MPN match (${candidate.manufacturer} ${candidate.mpn})`);
    } else {
      score += specMpn.length >= 5 ? 95 : 85;
      reasons.push(`Exact MPN match (${candidate.mpn})`);
    }
  }

  // Priority 2: Exact Supplier SKU
  if (specSku && candSku && specSku === candSku) {
    score += 95;
    reasons.push(`Exact Supplier SKU match (${candidate.supplierSku})`);
  }

  // Priority 4: Component value match
  const valueMatched =
    spec.value &&
    valuesMatch(spec.value, [candidate.value, candidate.title].filter(Boolean).join(' '));
  if (valueMatched) {
    score += 35;
    reasons.push(`Value match (${spec.value})`);
  }

  // Priority 5: Package / footprint match
  if (specSmd && candSmd && specSmd === candSmd) {
    score += 30;
    reasons.push(`Package match (${specSmd})`);
  } else if (specTht && candTht) {
    score += 25;
    reasons.push('Through-hole mounting match');
  }

  // Priority 6: Voltage rating match
  if (specVoltage !== null && candVoltage !== null && candVoltage >= specVoltage) {
    score += 15;
    reasons.push(`Voltage rating compatible (${candVoltage}V >= ${specVoltage}V)`);
  }

  // Priority 7: Component category match
  const specCat = spec.category?.trim().toLowerCase() ?? '';
  const candCat = candidate.category?.trim().toLowerCase() ?? '';
  if (
    specCat &&
    candCat &&
    (specCat === candCat || candCat.includes(specCat) || specCat.includes(candCat))
  ) {
    score += 10;
    reasons.push(`Category match (${candidate.category})`);
  }

  // Determine confidence band
  if (score >= 95) {
    return {
      confidence: 'Exact Match',
      score,
      reasons,
      rejectedReasons,
      needsUserConfirmation: false,
    };
  }
  if (score >= 65) {
    return {
      confidence: 'High Confidence',
      score,
      reasons,
      rejectedReasons,
      needsUserConfirmation: false,
    };
  }
  if (score >= 35 && (valueMatched || (specSmd !== null && candSmd === specSmd))) {
    return {
      confidence: 'Possible Match',
      score,
      reasons,
      rejectedReasons,
      needsUserConfirmation: true,
    };
  }

  return {
    confidence: 'No Match',
    score,
    reasons,
    rejectedReasons,
    needsUserConfirmation: true,
  };
}

const CONFIDENCE_RANK: Readonly<Record<string, number>> = {
  'Exact Match': 4,
  'High Confidence': 3,
  'Possible Match': 2,
  'No Match': 1,
};

export function rankMatchedOffers(
  spec: ComponentMatchSpec,
  candidates: readonly SupplierProductCandidate[],
): MatchedSupplierOffer[] {
  const matched: MatchedSupplierOffer[] = [];
  for (const product of candidates) {
    const match = matchComponentToProduct(spec, product);
    if (match.confidence !== 'No Match') {
      matched.push({ product, match });
    }
  }
  matched.sort((a, b) => {
    const confDiff =
      (CONFIDENCE_RANK[b.match.confidence] ?? 0) - (CONFIDENCE_RANK[a.match.confidence] ?? 0);
    if (confDiff !== 0) return confDiff;
    if (a.match.score !== b.match.score) return b.match.score - a.match.score;
    const aStock = a.product.stockStatus === 'in_stock' ? 1 : 0;
    const bStock = b.product.stockStatus === 'in_stock' ? 1 : 0;
    return bStock - aStock;
  });
  return matched;
}
