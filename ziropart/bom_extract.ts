// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { normalizeFarads, normalizeOhms } from './matcher.js';

export type ComponentKind =
  | 'Resistor'
  | 'Capacitor'
  | 'Inductor'
  | 'Diode'
  | 'LED'
  | 'Transistor'
  | 'IC'
  | 'Connector'
  | 'Other';

export type DataCompleteness = 'Complete' | 'Partially Complete' | 'Insufficient Specifications';

export interface RawBomRowFields {
  readonly refs: string;
  readonly qty: number;
  readonly dnp: boolean;
  readonly fields: Readonly<Record<string, string>>;
}

export interface ExtractedBomComponent {
  readonly refs: string;
  readonly qty: number;
  readonly dnp: boolean;
  readonly componentType: ComponentKind;
  readonly componentName: string;
  readonly value: string;
  readonly manufacturer: string;
  readonly mpn: string;
  readonly ziropartPartNumber: string;
  readonly footprint: string;
  readonly packageName: string;
  readonly supplierSku: string;
  readonly datasheetUrl: string | null;
  readonly specs: {
    readonly resistance?: string;
    readonly capacitance?: string;
    readonly inductance?: string;
    readonly voltageRating?: string;
    readonly currentRating?: string;
    readonly powerRating?: string;
    readonly tolerance?: string;
    readonly dielectric?: string;
    readonly pinCount?: string;
    readonly pitch?: string;
    readonly orientation?: string;
    readonly temperatureRange?: string;
    readonly technology?: string;
  };
  readonly completeness: DataCompleteness;
  readonly missingFields: readonly string[];
  readonly isGenericValue: boolean;
}

const GENERIC_VALUES = new Set([
  'R',
  'R_SMALL',
  'R_US',
  'RESISTOR',
  'C',
  'C_SMALL',
  'C_POLARIZED',
  'CAP',
  'CAPACITOR',
  'L',
  'L_SMALL',
  'INDUCTOR',
  'D',
  'D_SMALL',
  'DIODE',
  'LED',
  'LED_SMALL',
  'Q',
  'NMOS',
  'PMOS',
  'NPN',
  'PNP',
  'TRANSISTOR',
  'U',
  'IC',
  'CONN',
  'CONNECTOR',
  'J',
  'SW',
  'SWITCH',
  '~',
  '',
]);

const SMD_PKG_RE = /(?:^|[^0-9])(0201|0402|0603|0805|1206|1210|2010|2512)(?:$|[^0-9])/i;
const GENERIC_PKG_RE =
  /(?:^|[^a-z0-9])(SOT-?\d+|SOD-?\d+|SOIC-?\d+|SSOP-?\d+|TSSOP-?\d+|LQFP-?\d+|QFP-?\d+|QFN-?\d+|DIP-?\d+|TO-?\d+|SC-?\d+|BGA-?\d+|SMA|SMB|SMC)(?:$|[^a-z0-9])/i;

function pickField(fields: Readonly<Record<string, string>>, aliases: readonly string[]): string {
  for (const alias of aliases) {
    const exact = fields[alias];
    if (exact !== undefined && exact.trim() !== '' && exact.trim() !== '~') {
      return exact.trim();
    }
  }
  const lower = new Map<string, string>();
  for (const [k, v] of Object.entries(fields)) {
    if (v.trim() !== '' && v.trim() !== '~') {
      lower.set(k.trim().toLowerCase(), v.trim());
    }
  }
  for (const alias of aliases) {
    const hit = lower.get(alias.toLowerCase());
    if (hit) return hit;
  }
  return '';
}

function classifyComponent(refs: string, description: string, value: string): ComponentKind {
  const firstRef =
    refs
      .split(/[,\s]+/)[0]
      ?.trim()
      .toUpperCase() ?? '';
  const text = `${description} ${value}`.toLowerCase();

  if (firstRef.startsWith('LED') || /\bled\b/.test(text)) return 'LED';
  if (firstRef.startsWith('R') || /\bresistor\b/.test(text)) return 'Resistor';
  if (firstRef.startsWith('C') || /\bcapacitor|mlcc\b/.test(text)) return 'Capacitor';
  if (firstRef.startsWith('L') || /\binductor|choke|ferrite\b/.test(text)) return 'Inductor';
  if (firstRef.startsWith('D') || /\bdiode|tvs|schottky|zener|rclamp\b/.test(text)) return 'Diode';
  if (firstRef.startsWith('Q') || /\bmosfet|transistor|bjt|igbt\b/.test(text)) return 'Transistor';
  if (
    firstRef.startsWith('J') ||
    firstRef.startsWith('P') ||
    /\bconnector|header|usb|jst\b/.test(text)
  ) {
    return 'Connector';
  }
  if (
    firstRef.startsWith('U') ||
    /\bic\b|mcu|regulator|opamp|driver|timer|microcontroller/.test(text)
  ) {
    return 'IC';
  }
  return 'Other';
}

function extractPackageFromFootprint(footprint: string, explicitPkg: string): string {
  if (explicitPkg) return explicitPkg;
  if (!footprint) return '';
  const smd = SMD_PKG_RE.exec(footprint);
  if (smd) return smd[1]!.toUpperCase();
  const gen = GENERIC_PKG_RE.exec(footprint);
  if (gen) return gen[1]!.toUpperCase();
  return '';
}

function normalizeDatasheetUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '~') return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

/**
 * Extracts complete structured component properties and data-completeness
 * diagnostics from a schematic `BomRow` without inventing missing fields.
 */
export function extractBomComponent(row: RawBomRowFields): ExtractedBomComponent {
  const f = row.fields;
  const value = pickField(f, ['Value', 'value']);
  const description = pickField(f, ['Description', 'description', 'ki_description']);
  const manufacturer = pickField(f, ['Manufacturer', 'Mfr', 'Mfg', 'Brand', 'mfr', 'mfg']);
  const mpn = pickField(f, [
    'MPN',
    'mpn',
    'Manufacturer_Part_Number',
    'Manufacturer Part Number',
    'PartNumber',
  ]);
  const ziropartPartNumber = pickField(f, [
    'ZiroPart',
    'ziro_id',
    'ZiroPartNumber',
    'ziropart_part_number',
  ]);
  const footprint = pickField(f, ['Footprint', 'footprint']);
  const explicitPkg = pickField(f, ['Package', 'package', 'Case', 'case']);
  const packageName = extractPackageFromFootprint(footprint, explicitPkg);
  const supplierSku = pickField(f, ['SKU', 'SupplierSKU', 'Supplier_SKU', 'DistPN', 'LCSC']);
  const datasheetUrl = normalizeDatasheetUrl(
    pickField(f, ['Datasheet', 'datasheet', 'DatasheetURL']),
  );

  const componentType = classifyComponent(row.refs, description, value);
  const isGenericValue = GENERIC_VALUES.has(value.trim().toUpperCase());

  const resistance =
    pickField(f, ['Resistance', 'resistance']) ||
    (componentType === 'Resistor' && !isGenericValue && normalizeOhms(value) !== null ? value : '');
  const capacitance =
    pickField(f, ['Capacitance', 'capacitance']) ||
    (componentType === 'Capacitor' && !isGenericValue && normalizeFarads(value) !== null
      ? value
      : '');
  const inductance = pickField(f, ['Inductance', 'inductance']);
  const voltageRating = pickField(f, ['Voltage', 'VoltageRating', 'Voltage_Rating', 'Vmax']);
  const currentRating = pickField(f, ['Current', 'CurrentRating', 'Current_Rating', 'Imax']);
  const powerRating = pickField(f, ['Power', 'PowerRating', 'Power_Rating', 'Wattage']);
  const tolerance = pickField(f, ['Tolerance', 'tolerance']);
  const dielectric = pickField(f, ['Dielectric', 'dielectric']);
  const pinCount = pickField(f, ['PinCount', 'Pin_Count', 'Pins']);
  const pitch = pickField(f, ['Pitch', 'pitch']);
  const orientation = pickField(f, ['Orientation', 'orientation']);
  const temperatureRange = pickField(f, ['Temperature', 'TempRange', 'Temperature_Range']);
  const technology = pickField(f, ['Technology', 'technology']);

  const missing: string[] = [];

  if (componentType === 'Resistor') {
    if (!resistance) missing.push('Resistance');
    if (!tolerance) missing.push('Tolerance');
    if (!powerRating) missing.push('Power rating');
    if (!packageName && !footprint) missing.push('Package');
    if (!mpn) missing.push('MPN');
  } else if (componentType === 'Capacitor') {
    if (!capacitance) missing.push('Capacitance');
    if (!voltageRating) missing.push('Voltage rating');
    if (!tolerance) missing.push('Tolerance');
    if (!packageName && !footprint) missing.push('Package');
    if (!mpn) missing.push('MPN');
  } else if (componentType === 'Diode' || componentType === 'LED') {
    if (isGenericValue) missing.push('Part/Value');
    if (!packageName && !footprint) missing.push('Package');
    if (!mpn) missing.push('MPN');
  } else if (componentType === 'IC') {
    if (!manufacturer) missing.push('Manufacturer');
    if (!mpn) missing.push('MPN');
    if (!packageName && !footprint) missing.push('Package');
  } else if (componentType === 'Connector') {
    if (!mpn) missing.push('MPN');
    if (!pitch) missing.push('Pitch');
    if (!pinCount) missing.push('Pin count');
    if (!packageName && !footprint) missing.push('Package');
  } else {
    if (isGenericValue) missing.push('Value');
    if (!packageName && !footprint) missing.push('Package');
    if (!mpn) missing.push('MPN');
  }

  let completeness: DataCompleteness;
  if (mpn && (packageName || footprint)) {
    completeness = missing.length === 0 ? 'Complete' : 'Partially Complete';
  } else if (isGenericValue && !mpn && !resistance && !capacitance) {
    completeness = 'Insufficient Specifications';
  } else if (!mpn && !packageName && !footprint) {
    completeness = 'Insufficient Specifications';
  } else {
    completeness = 'Partially Complete';
  }

  const componentName =
    description ||
    (!isGenericValue && value
      ? `${componentType} ${value}`
      : componentType !== 'Other'
        ? componentType
        : value || row.refs);

  return {
    refs: row.refs,
    qty: row.qty,
    dnp: row.dnp,
    componentType,
    componentName,
    value,
    manufacturer,
    mpn,
    ziropartPartNumber,
    footprint,
    packageName,
    supplierSku,
    datasheetUrl,
    specs: {
      ...(resistance ? { resistance } : {}),
      ...(capacitance ? { capacitance } : {}),
      ...(inductance ? { inductance } : {}),
      ...(voltageRating ? { voltageRating } : {}),
      ...(currentRating ? { currentRating } : {}),
      ...(powerRating ? { powerRating } : {}),
      ...(tolerance ? { tolerance } : {}),
      ...(dielectric ? { dielectric } : {}),
      ...(pinCount ? { pinCount } : {}),
      ...(pitch ? { pitch } : {}),
      ...(orientation ? { orientation } : {}),
      ...(temperatureRange ? { temperatureRange } : {}),
      ...(technology ? { technology } : {}),
    },
    completeness,
    missingFields: missing,
    isGenericValue,
  };
}
