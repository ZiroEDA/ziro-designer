// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * ZIRO: the parts catalogue behind Choose Symbol's ZIRO Parts tab. Not KiCad's - KiCad 10 shows a
 * provider's own web page (PANEL_REMOTE_SYMBOL); this tab draws the provider's catalogue with the
 * chooser's own widgets instead, so its previews are the KiCad tab's previews.
 *
 * What it takes from the provider is KiCad's remote-provider data: the metadata
 * (`REMOTE_PROVIDER_CLIENT::DiscoverProvider`), each part's manifest
 * (`REMOTE_PROVIDER_PART_MANIFEST::FromJson`), and the files the manifest lists. Placing a part is
 * `REMOTE_SYMBOL_IMPORT_JOB`, exactly as PANEL_REMOTE_SYMBOL runs it. The one thing added is the
 * catalogue itself (`catalogue.json`): the categories and the parts' public fields.
 */
import { REMOTE_PROVIDER_CLIENT } from '@ziroeda/common/remote_provider_client.js';
import type { REMOTE_PROVIDER_METADATA } from '@ziroeda/common/remote_provider_metadata.js';
import {
  REMOTE_PROVIDER_ERROR,
  REMOTE_PROVIDER_PART_MANIFEST,
} from '@ziroeda/common/remote_provider_models.js';
import { readLibraryText } from '../libraries/symbol_library_adapter.js';
import {
  type REMOTE_SYMBOL_IMPORT_FRAME,
  REMOTE_SYMBOL_IMPORT_JOB,
} from '../remote_symbol_import_job.js';
import type { LibSymbol } from '../types.js';
import { _ } from '@ziroeda/wx/translation.js';

/** `REMOTE_PROVIDER_ENTRY` as the tab uses it: which provider, and where its metadata is. */
export interface REMOTE_PROVIDER_CHOICE {
  /** `REMOTE_PROVIDER_ENTRY::provider_id`. */
  providerId: string;
  /** `REMOTE_PROVIDER_ENTRY::metadata_url`: where `DiscoverProvider` starts. */
  metadataUrl: string;
}

export interface ZIRO_SUBCATEGORY {
  slug: string;
  name: string;
  /** Other words people call it by, space separated: "mlcc cer". */
  keywords?: string;
}

export interface ZIRO_CATEGORY {
  slug: string;
  name: string;
  keywords?: string;
  /** What its parts are narrowed by, in order: spec labels, "Package" or "Manufacturer". */
  filters?: string[];
  subs: ZIRO_SUBCATEGORY[];
}

/** One part's public fields, as the catalogue lists it. */
export interface ZIRO_PART {
  zid: string;
  mpn: string;
  maker: string;
  value: string;
  current: string;
  dcr: string;
  tol: string;
  size: string;
  /** Rupees per piece for one; null when the supplier lists no price. */
  price: number | null;
  /** Cheaper from a quantity up: [from, rupees per piece], the first from the least sold. */
  price_breaks?: [number, number][];
  /** Whether it can be ordered now; absent when the catalogue does not say. */
  in_stock?: boolean;
  /** Days until it ships: 1 is on the store's shelf, more is ordered in first. */
  ship_days?: number;
  /** The fewest the store sells, when that is more than one. */
  min_qty?: number;
  category: string;
  sub: string;
  /** The footprint's name, without a library. */
  footprint: string;
  description: string;
  /** Site-relative: the provider serves the PDF; '' when there is none yet. */
  datasheet: string;
  /**
   * Where the part is bought: the provider's own address, which forwards to the store of the day.
   * Absent in an older catalogue, where a part opens its page on the provider's site.
   */
  page?: string;
  /**
   * The symbol's name in its file, when the part number is not a usable one (a '/' or ','
   * in it); the part number otherwise.
   */
  symbol_name?: string;
  /**
   * What this kind of part is chosen by, in the order a list shows it: [label, value] pairs such
   * as ["Resistance", "4.7kΩ"] or ["Description", "Quad comparator"]. Absent in an older
   * catalogue, where value/current/dcr/tol stand for an inductor's.
   */
  specs?: [string, string][];
}

/** \a aPart's specs, or the inductor fields an older catalogue carried instead. */
export function partSpecs(aPart: ZIRO_PART): readonly (readonly [string, string])[] {
  if (aPart.specs) return aPart.specs;
  const legacy: [string, string][] = [
    ['Value', aPart.value],
    ['Rated current', aPart.current],
    ['DCR', aPart.dcr],
    ['Tolerance', aPart.tol],
  ];
  return legacy.filter(([, v]) => v);
}

/** The spec labels \a aParts have between them, each where it first appears. */
export function specColumns(aParts: readonly ZIRO_PART[]): string[] {
  const seen = new Set<string>();
  for (const p of aParts) for (const [label] of partSpecs(p)) seen.add(label);
  return [...seen];
}

/** \a aPart's value for spec \a aLabel; '' when it has none. */
export function specValue(aPart: ZIRO_PART, aLabel: string): string {
  return partSpecs(aPart).find(([l]) => l === aLabel)?.[1] ?? '';
}

/**
 * \a aHref on the provider's site \a aSite, or null when it is not a web address: the catalogue is
 * downloaded, and a `javascript:` link in it must never become one.
 */
export function PartLink(aHref: string, aSite: string): string | null {
  try {
    const url = new URL(aHref, aSite);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** `prices.json`: what the store said last, apart from the catalogue because it changes daily. */
export interface ZIRO_PRICES {
  gst_included: boolean;
  parts: Record<
    string,
    {
      price: number | null;
      breaks: [number, number][];
      /** null when the store does not say. */
      in_stock: boolean | null;
      days?: number | null;
      min_qty?: number | null;
      /** When the store was asked, ISO 8601. */
      checked: string;
    }
  >;
}

/** [data] A price this old is not shown: it is no longer what the store asks. */
const PRICE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** \a aCatalogue with the prices and stock of \a aPrices that are still fresh at \a aNow. */
export function WithPrices(
  aCatalogue: ZIRO_CATALOGUE,
  aPrices: ZIRO_PRICES,
  aNow: number,
): ZIRO_CATALOGUE {
  return {
    ...aCatalogue,
    gst_included: aPrices.gst_included,
    parts: aCatalogue.parts.map((part) => {
      const p = aPrices.parts[part.zid];
      if (!p || !(aNow - Date.parse(p.checked) <= PRICE_MAX_AGE_MS)) return part;
      return {
        ...part,
        price: p.price,
        price_breaks: p.breaks,
        ...(p.in_stock === null ? {} : { in_stock: p.in_stock }),
        ...(p.days ? { ship_days: p.days } : {}),
        ...(p.min_qty && p.min_qty > 1 ? { min_qty: p.min_qty } : {}),
      };
    }),
  };
}

export interface ZIRO_CATALOGUE {
  /** The store the parts' `page` links open, for saying so. */
  store?: { name: string };
  /** Whether the prices have GST in them; our own catalogue's always did. */
  gst_included?: boolean;
  categories: ZIRO_CATEGORY[];
  parts: ZIRO_PART[];
}

/** The nickname a downloaded part's libraries get: `remote_` + the manifest's target library. */
const LIBRARY = 'ziro';

export class ZIRO_PARTS_SOURCE {
  private readonly m_client: REMOTE_PROVIDER_CLIENT;
  private m_metadata: Promise<REMOTE_PROVIDER_METADATA | null> | null = null;
  private m_metadataError = '';
  private readonly m_manifests = new Map<string, Promise<REMOTE_PROVIDER_PART_MANIFEST | null>>();
  private readonly m_files = new Map<string, Promise<string | null>>();

  constructor(
    private readonly m_choice: REMOTE_PROVIDER_CHOICE,
    aClient: REMOTE_PROVIDER_CLIENT = new REMOTE_PROVIDER_CLIENT(),
  ) {
    this.m_client = aClient;
  }

  /** `DiscoverProvider( metadata_url )`, once. */
  Metadata(): Promise<REMOTE_PROVIDER_METADATA | null> {
    if (!this.m_metadata) {
      const error = new REMOTE_PROVIDER_ERROR();
      this.m_metadata = this.m_client
        .DiscoverProvider(this.m_choice.metadataUrl, error)
        .then((m) => {
          if (!m)
            this.m_metadataError = error.message || _('Unable to load remote provider metadata.');
          return m;
        });
    }
    return this.m_metadata;
  }

  /** Why `Metadata()` came back empty. */
  MetadataError(): string {
    return this.m_metadataError;
  }

  /** An address on the provider, made absolute against its `api_base_url`. */
  private async url(aPath: string): Promise<string | null> {
    const metadata = await this.Metadata();
    return metadata ? new URL(aPath, `${metadata.api_base_url}/`).href : null;
  }

  /** The categories and parts; null when the provider cannot be reached. */
  async Catalogue(): Promise<ZIRO_CATALOGUE | null> {
    const url = await this.url('catalogue.json');
    if (!url) return null;
    try {
      const response = await fetch(url);
      if (!response.ok) return null;
      const catalogue = (await response.json()) as ZIRO_CATALOGUE;
      const prices = await this.prices();
      return prices ? WithPrices(catalogue, prices, Date.now()) : catalogue;
    } catch {
      return null;
    }
  }

  /** The store's prices, or null: a catalogue without them is still a catalogue. */
  private async prices(): Promise<ZIRO_PRICES | null> {
    const url = await this.url('prices.json');
    if (!url) return null;
    try {
      const response = await fetch(url);
      const prices = response.ok ? ((await response.json()) as ZIRO_PRICES) : null;
      return prices?.parts ? prices : null;
    } catch {
      return null;
    }
  }

  /** The datasheet's address, for opening in a new tab. */
  DatasheetUrl(aPart: ZIRO_PART): Promise<string | null> {
    return this.url(aPart.datasheet);
  }

  /** Where the provider's site is: a part's page is under it, at `part/<ZIRO part no.>`. */
  async SiteUrl(): Promise<string | null> {
    return this.url('');
  }

  /**
   * The part's manifest (`parts.endpoint_template` filled in), read by `FromJson`, with every
   * download URL made absolute: KiCad requires them to be.
   */
  Manifest(aPart: ZIRO_PART): Promise<REMOTE_PROVIDER_PART_MANIFEST | null> {
    let p = this.m_manifests.get(aPart.zid);
    if (!p) {
      p = (async () => {
        const metadata = await this.Metadata();
        if (!metadata) return null;
        const url = await this.url(
          (metadata.parts_endpoint_template || '/parts/{part_id}.json').replace(
            '{part_id}',
            aPart.zid,
          ),
        );
        if (!url) return null;
        try {
          const json = (await (await fetch(url)).json()) as {
            assets?: { download_url?: string }[];
          };
          for (const a of json.assets ?? [])
            if (a.download_url) a.download_url = new URL(a.download_url, url).href;
          return REMOTE_PROVIDER_PART_MANIFEST.FromJson(json, metadata.allow_insecure_localhost, {
            value: '',
          });
        } catch {
          return null;
        }
      })();
      this.m_manifests.set(aPart.zid, p);
    }
    return p;
  }

  /** The text of the manifest's asset of \a aType, for the previews. */
  private async assetText(aPart: ZIRO_PART, aType: string): Promise<string | null> {
    const key = `${aPart.zid}/${aType}`;
    let p = this.m_files.get(key);
    if (!p) {
      p = (async () => {
        const asset = (await this.Manifest(aPart))?.assets.find((a) => a.asset_type === aType);
        if (!asset) return null;
        try {
          const response = await fetch(asset.download_url);
          return response.ok ? await response.text() : null;
        } catch {
          return null;
        }
      })();
      this.m_files.set(key, p);
    }
    return p;
  }

  /** The part's symbol, read from its downloaded file, for the symbol preview. */
  async Symbol(aPart: ZIRO_PART): Promise<LibSymbol | null> {
    const text = await this.assetText(aPart, 'symbol');
    if (!text) return null;
    const name = aPart.symbol_name ?? aPart.mpn;
    const symbol = readLibraryText(LIBRARY, text).find((s) => s.libId === name);
    return symbol ? { ...symbol, libId: `${LIBRARY}:${symbol.libId}` } : null;
  }

  /** The part's `.kicad_mod`, for the footprint and 3D previews. */
  FootprintText(aPart: ZIRO_PART): Promise<string | null> {
    return this.assetText(aPart, 'footprint');
  }

  /**
   * Download the part into the project's remote libraries, as PANEL_REMOTE_SYMBOL's
   * `receiveComponentManifest` does, and say what was saved. Placing it is the caller's: the
   * chooser hands it to the place tool like any other pick.
   */
  async Import(
    aFrame: REMOTE_SYMBOL_IMPORT_FRAME | null,
    aPart: ZIRO_PART,
    aError: { value: string },
  ): Promise<{ nickname: string; name: string } | null> {
    const metadata = await this.Metadata();
    if (!metadata) {
      aError.value = this.m_metadataError;
      return null;
    }
    const manifest = await this.Manifest(aPart);
    if (!manifest) {
      aError.value = `Unable to read the manifest for ${aPart.zid}.`;
      return null;
    }
    const symbol = manifest.assets.find((a) => a.asset_type === 'symbol');
    const job = new REMOTE_SYMBOL_IMPORT_JOB(aFrame);
    const context = {
      symbol_name: symbol?.target_name ?? '',
      library_name: symbol?.target_library ?? '',
    };

    if (!(await job.Import(metadata, context, manifest, false, aError))) return null;

    return job.ImportedSymbol();
  }
}
