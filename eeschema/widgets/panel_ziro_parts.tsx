// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * ZIRO: Choose Symbol's ZIRO Parts tab. Not KiCad's - KiCad 10 shows a provider's web page
 * (PANEL_REMOTE_SYMBOL); this draws the provider's catalogue (`ziro_parts.ts`) with the chooser's
 * own widgets: the categories in the paged-dialog tree, the filters as check lists, the parts in a
 * wxDataViewCtrl, the KiCad tab's details pane, and the KiCad tab's right column - so a ZIRO part
 * is previewed by the very widgets a KiCad symbol is, 3D included.
 *
 * Accepting a part (OK) downloads it into the project's remote libraries with KiCad's
 * REMOTE_SYMBOL_IMPORT_JOB, then hands it to the place tool as the KiCad tab hands a pick.
 */
import { EscapeHTML } from '@ziroeda/common/string_utils.js';
import { PagedDialogTree } from '@ziroeda/common/widgets/wx_treebook.js';
import { Sash } from '@ziroeda/common/widgets/wx_splitter_window.js';
import { Combo } from '@ziroeda/wx/combobox.js';
import { Button } from '@ziroeda/wx/controls.js';
import { DataViewCtrl } from '@ziroeda/wx/dataview_ui.js';
import {
  wxALL,
  wxBOTTOM,
  wxEXPAND,
  wxHORIZONTAL,
  wxLEFT,
  wxRIGHT,
  wxTOP,
  wxVERTICAL,
} from '@ziroeda/wx/defs.js';
import { BoxSizer, SizerItem } from '@ziroeda/wx/sizer.js';
import { WxSearchCtrl } from '@ziroeda/wx/wx_search_ctrl.js';
import {
  type ReactNode,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { generateAliasInfo } from '../generate_alias_info.js';
import type { REMOTE_SYMBOL_IMPORT_FRAME } from '../remote_symbol_import_job.js';
import type { LibSymbol } from '../types.js';
import type { FOOTPRINT_SOURCE, PANEL_SYMBOL_CHOOSER_APP } from './panel_symbol_chooser.js';
import { SymbolChooserRightPanel } from './symbol_chooser_right_panel.js';
import {
  PartLink,
  specColumns,
  specValue,
  type REMOTE_PROVIDER_CHOICE,
  type ZIRO_CATALOGUE,
  type ZIRO_PART,
  ZIRO_PARTS_SOURCE,
} from './ziro_parts.js';
import { ZIRO_SEARCH } from './ziro_search.js';
import { _ } from '@ziroeda/wx/translation.js';

export interface PanelZiroPartsHandle {
  /** The selected part, downloaded into the project: what the place tool takes. */
  accept(): Promise<{ nickname: string; name: string } | null>;
  /** The search box, for a dialog that opens on this tab. */
  GetFocusTarget(): HTMLElement | null;
}

/** The columns every list has, around the spec columns its parts bring. */
const LEAD_COLUMNS = ['Part', 'Price', 'Stock'] as const;
const TAIL_COLUMNS = ['Package', 'Manufacturer', 'ZIRO Part#', 'Datasheet'] as const;

/**
 * The columns of a list of \a aParts: the part and what it costs, then the specs its parts have, then the rest.
 * Price and Stock are there only when the catalogue says either about some part of the list.
 */
export function listColumns(aSpecs: readonly string[], aParts: readonly ZIRO_PART[]): string[] {
  const said: Partial<Record<string, boolean>> = {
    Price: aParts.some((p) => p.price != null),
    Stock: aParts.some((p) => p.in_stock !== undefined),
  };
  return [...LEAD_COLUMNS, ...aSpecs, ...TAIL_COLUMNS].filter((c) => said[c] ?? true);
}

/** [data] The spec filters shown beside Package and Manufacturer: the first three a list has.
 *  A description is prose, never a filter. */
const MAX_SPEC_FILTERS = 3;
export function filterTitles(aSpecs: readonly string[]): string[] {
  return [
    'Package',
    'Manufacturer',
    ...aSpecs.filter((l) => l !== 'Description').slice(0, MAX_SPEC_FILTERS),
  ];
}

/** \a aPart's text under filter or column \a aTitle. */
function fieldText(aPart: ZIRO_PART, aTitle: string): string {
  switch (aTitle) {
    case 'Package':
      return aPart.size;
    case 'Manufacturer':
      return aPart.maker;
    case 'ZIRO Part#':
      return aPart.zid;
    default:
      return specValue(aPart, aTitle);
  }
}

/** [data] A part that ships within this many days is on the store's own shelf. */
const SHELF_DAYS = 2;

/** 0 on the store's shelf, 1 ordered in first, 2 the catalogue does not know, 3 out of stock. */
export function stockRank(aPart: ZIRO_PART): number {
  if (aPart.in_stock === undefined) return 2;
  if (!aPart.in_stock) return 3;
  return (aPart.ship_days ?? 0) <= SHELF_DAYS ? 0 : 1;
}

/** A part's stock as the list says it; '' when the catalogue does not know. */
export const stockText = (aPart: ZIRO_PART): string =>
  ['In stock', 'On order', '', 'Out of stock'][stockRank(aPart)]!;

/** The same for the details, with when it ships and the fewest sold. */
export function stockDetails(aPart: ZIRO_PART): string {
  const ships = aPart.in_stock && aPart.ship_days;
  const when = !ships ? '' : ships === 1 ? ', ships in 1 day' : `, ships in up to ${ships} days`;
  const least = aPart.in_stock && aPart.min_qty ? `, minimum ${aPart.min_qty}` : '';
  return stockText(aPart) + when + least;
}

const SI: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, m: 1e-3, k: 1e3, M: 1e6 };

/** "2.7nH", "330µH", "250mA", "4Ω" as a number in base units, so a value sorts by what it is. */
export function quantity(aText: string): number {
  const m = /^\s*[±+]?\s*([\d.]+)\s*([pnuµmkM]?)/.exec(aText);
  return m ? parseFloat(m[1]!) * (SI[m[2]!] ?? 1) : Number.NaN;
}

/** \a aPart's sort key under column \a aTitle: a quantity sorts by what it is, text as text. */
function sortKey(aPart: ZIRO_PART, aTitle: string): string | number {
  switch (aTitle) {
    case 'Price':
      // no price reads as not a number, which sorts last
      return aPart.price ?? Number.NaN;
    case 'Stock':
      // In stock first when ascending.
      return stockRank(aPart);
    case 'Part':
      return aPart.mpn;
    case 'Package':
    case 'Manufacturer':
    case 'ZIRO Part#':
    case 'Description':
      return fieldText(aPart, aTitle);
    default: {
      const text = fieldText(aPart, aTitle);
      const n = quantity(text);
      return Number.isNaN(n) && text ? text : n;
    }
  }
}

/** Where a part request or an error report goes. */
const PARTS_MAIL = 'admin@ziroeda.com';

const rupees = (n: number | null): string => (n == null ? 'Price on request' : `₹${n.toFixed(2)}`);

/**
 * What a piece costs by how many are bought, a row each, on the right of the details; '' when it
 * is one price. `align` is what floats a table in wxHtmlWindow, and here.
 */
export function PriceTable(aPart: ZIRO_PART): string {
  const breaks = aPart.price_breaks ?? [];
  if (breaks.length < 2) return '';
  const rows = breaks.map(
    ([from, unit]) =>
      `<tr><td align="right">${from.toLocaleString('en-IN')}+</td>` +
      `<td align="right">${EscapeHTML(rupees(unit))}</td></tr>`,
  );
  return `<table align="right"><tr><th align="right">Qty</th><th align="right">Price each</th></tr>${rows.join('')}</table>`;
}

/** \a aParts as the list opens: on the shelf, then ordered in, then the rest, else in their order. */
export function InStockFirst(aParts: readonly ZIRO_PART[], aQuery: string): ZIRO_PART[] {
  const asked = aQuery.trim().toLowerCase();
  const rank = (p: ZIRO_PART) => (p.mpn.toLowerCase() === asked ? -1 : stockRank(p));
  return [...aParts].sort((a, b) => rank(a) - rank(b));
}

/**
 * \a aParts in their order, the ones out of stock after the rest. A part whose number is exactly
 * \a aQuery keeps its place: it is the one asked for, and Enter places the first.
 */
export function OutOfStockLast(aParts: readonly ZIRO_PART[], aQuery: string): ZIRO_PART[] {
  const asked = aQuery.trim().toLowerCase();
  const last = (p: ZIRO_PART) => p.in_stock === false && p.mpn.toLowerCase() !== asked;
  return [...aParts.filter((p) => !last(p)), ...aParts.filter(last)];
}

/** Sorted the way a value reads: by its number first. */
function filterValues(aParts: readonly ZIRO_PART[], aTitle: string): string[] {
  return [...new Set(aParts.map((p) => fieldText(p, aTitle)).filter((v) => v))].sort(
    (a, b) => quantity(a) - quantity(b) || a.localeCompare(b, undefined, { numeric: true }),
  );
}

/** The tab's column widths, a viewer convenience kept in this browser only: the ZIRO tab has no
 *  KiCad setting to mirror. */
const TREE_WIDTH_KEY = 'ziro.parts.tree_width';
const PREVIEW_WIDTH_KEY = 'ziro.parts.preview_width';
/** [px] the tree's stylesheet width (`.ze-paged-tree`), until the sash moves it. */
const TREE_WIDTH_DEFAULT = 220;
/** [px] narrow beside the list, which is what the tab is for, until the sash moves it. */
const PREVIEW_WIDTH_DEFAULT = 260;
/** [px] the selected part's details under the list. */
const DETAILS_HEIGHT = 170;
function readWidth(aKey: string, aDefault: number): number {
  try {
    const w = Number(localStorage.getItem(aKey));
    return w > 0 ? w : aDefault;
  } catch {
    return aDefault;
  }
}

export const PanelZiroParts = forwardRef<
  PanelZiroPartsHandle,
  {
    app: PANEL_SYMBOL_CHOOSER_APP;
    provider: REMOTE_PROVIDER_CHOICE;
    frame: REMOTE_SYMBOL_IMPORT_FRAME | null;
    /** The selected part's ZIRO part number, or null: OK is possible with one. */
    onSelectionChanged: (aPart: string | null) => void;
    /** Enter, or a double click on a row: place the selected part, as OK does. */
    onAccept: () => void;
    /** "Search in KiCad": the same words in the KiCad tab. */
    onSearchKiCad: (aQuery: string) => void;
    /** A message for the user: a failed download. */
    onError: (aMessage: string) => void;
  }
>(function PanelZiroParts(
  { app, provider, frame, onSelectionChanged, onAccept, onSearchKiCad, onError },
  ref,
) {
  const source = useMemo(() => new ZIRO_PARTS_SOURCE(provider), [provider]);
  const [catalogue, setCatalogue] = useState<ZIRO_CATALOGUE | null>(null);
  const [status, setStatus] = useState(() => _('Loading...'));

  // The provider's site, for each part's page and datasheet.
  const [site, setSite] = useState('');
  useEffect(() => {
    let cancelled = false;
    void source.SiteUrl().then((u) => {
      if (!cancelled) setSite(u ?? '');
    });
    return () => {
      cancelled = true;
    };
  }, [source]);

  useEffect(() => {
    let cancelled = false;
    void source.Catalogue().then((c) => {
      if (cancelled) return;
      setCatalogue(c);
      setStatus(c ? '' : source.MetadataError() || 'Unable to load the ZIRO parts catalogue.');
    });
    return () => {
      cancelled = true;
    };
  }, [source]);

  // The tree: "All", then each category with its types: 'all', or 'category/type'.
  const [page, setPage] = useState('all');
  // Every category is open until closed: with the few there are, their types are the choice.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [query, setQuery] = useState('');
  // The filters: one choice a title, '' for any.
  const [chosen, setChosen] = useState<Record<string, string>>({});
  // The matches outside the chosen type, asked for.
  const [everywhere, setEverywhere] = useState(false);

  const search = useMemo(() => (catalogue ? new ZIRO_SEARCH(catalogue) : null), [catalogue]);
  const found = useMemo(() => search?.Find(query) ?? [], [search, query]);
  const here = useMemo(
    () => (page === 'all' ? found : found.filter((p) => `${p.category}/${p.sub}` === page)),
    [found, page],
  );
  // The search looks in the chosen type first; with nothing there it shows what is elsewhere.
  const inPage = everywhere || here.length === 0 ? found : here;
  const elsewhere = inPage === found ? 0 : found.length - here.length;

  const sections = useMemo(() => {
    if (!catalogue) return [];
    const count = new Map<string, number>();
    for (const p of found) {
      const type = `${p.category}/${p.sub}`;
      count.set(p.category, (count.get(p.category) ?? 0) + 1);
      count.set(type, (count.get(type) ?? 0) + 1);
    }
    const label = (aName: string, aKey: string) => `${aName} (${count.get(aKey) ?? 0})`;
    // While searching, only where there are matches.
    const listed = (aKey: string) => !query.trim() || (count.get(aKey) ?? 0) > 0;
    return [
      { label: '', pages: [{ id: 'all', label: `All (${found.length})` }] },
      ...catalogue.categories
        .filter((c) => listed(c.slug))
        .map((c) => ({
          label: label(c.name, c.slug),
          slug: c.slug,
          pages: c.subs
            .map((s) => ({
              id: `${c.slug}/${s.slug}`,
              label: label(s.name, `${c.slug}/${s.slug}`),
            }))
            .filter((s) => listed(s.id)),
        })),
    ];
  }, [catalogue, found, query]);
  // The tree names a section by its label, which carries the count: closed ones are kept by slug.
  const collapsedLabels = useMemo(
    () => new Set(sections.filter((s) => 'slug' in s && collapsed.has(s.slug)).map((s) => s.label)),
    [sections, collapsed],
  );

  // The list's columns follow the specs its parts have; the filters are the category's own, shown
  // when every part listed is of one category.
  const specs = useMemo(() => specColumns(inPage), [inPage]);
  const columns = useMemo(() => listColumns(specs, inPage), [specs, inPage]);
  const filters = useMemo(() => {
    const slug = inPage[0]?.category;
    if (!slug || inPage.some((p) => p.category !== slug)) return [];
    return catalogue?.categories.find((c) => c.slug === slug)?.filters ?? filterTitles(specs);
  }, [inPage, catalogue, specs]);
  const sortable = useMemo(() => columns.map((c) => c !== 'Datasheet'), [columns]);
  const active = useMemo(() => filters.filter((f) => chosen[f]), [filters, chosen]);

  const shown = useMemo(
    () => inPage.filter((p) => active.every((f) => fieldText(p, f) === chosen[f])),
    [inPage, active, chosen],
  );

  // wxDataViewCtrl's sorting: a header click sorts by that column, a second one reverses.
  const [sort, setSort] = useState<{ col: string; ascending: boolean } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return InStockFirst(shown, query);
    const dir = sort.ascending ? 1 : -1;
    const sorted = [...shown].sort((a, b) => {
      const x = sortKey(a, sort.col);
      const y = sortKey(b, sort.col);
      // A value that does not read as a number sorts last either way.
      if (typeof x === 'number' && typeof y === 'number') {
        if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) ? 1 : -1;
        return (x - y) * dir;
      }
      return String(x).localeCompare(String(y), undefined, { numeric: true }) * dir;
    });
    // sorting by Stock is asking for its own order
    return sort.col === 'Stock' ? sorted : OutOfStockLast(sorted, query);
  }, [shown, sort, query]);

  const [selected, setSelected] = useState<ZIRO_PART | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // A selection that left the list is no selection; a search selects its best match, so Enter
  // places it.
  useEffect(() => {
    if (selected && rows.includes(selected)) return;
    setSelected(query.trim() ? (rows[0] ?? null) : null);
  }, [rows, selected, query]);

  useEffect(() => {
    onSelectionChanged(selected?.zid ?? null);
  }, [selected, onSelectionChanged]);

  // The selected part's symbol and footprint, from its files.
  const [symbol, setSymbol] = useState<LibSymbol | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!selected) {
      setSymbol(null);
      return;
    }
    void source.Symbol(selected).then((s) => {
      if (!cancelled) setSymbol(s);
    });
    return () => {
      cancelled = true;
    };
  }, [selected, source]);

  const footprintSource = useMemo((): FOOTPRINT_SOURCE | undefined => {
    if (!selected) return undefined;
    return { libId: `ziro:${selected.footprint}`, text: () => source.FootprintText(selected) };
  }, [selected, source]);

  const searchRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      accept: async () => {
        const part = selectedRef.current;
        if (!part) return null;
        const error = { value: '' };
        const imported = await source.Import(frame, part, error);
        if (!imported) onError(error.value || `Unable to download ${part.mpn}.`);
        return imported;
      },
      GetFocusTarget: () => searchRef.current,
    }),
    [source, frame, onError],
  );

  const [sashH, setSashH] = useState(() => readWidth(PREVIEW_WIDTH_KEY, PREVIEW_WIDTH_DEFAULT));
  const [treeW, setTreeW] = useState(() => readWidth(TREE_WIDTH_KEY, TREE_WIDTH_DEFAULT));
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyWidth = () => bodyRef.current?.getBoundingClientRect().width ?? 0;
  const keepWidth = useCallback((aKey: string, aSet: (w: number) => void) => {
    return (w: number) => {
      aSet(w);
      try {
        localStorage.setItem(aKey, String(w));
      } catch {
        // storage blocked: the width lasts for this dialog only
      }
    };
  }, []);

  useEffect(() => searchRef.current?.focus(), []);
  const step = (aBy: number) => {
    const at = selected ? rows.indexOf(selected) : -1;
    setSelected(rows[Math.max(0, Math.min(rows.length - 1, at + aBy))] ?? null);
  };

  // Where a part is bought: the provider's own address for it, whichever store that forwards to.
  const pageOf = (aPart: ZIRO_PART): string =>
    aPart.page ?? `part/${encodeURIComponent(aPart.zid)}`;
  const storeName = catalogue?.store?.name;
  const storeUrl = selected && site ? PartLink(pageOf(selected), site) : null;

  // The KiCad tab's details for the part's symbol, its price and store above and a way to report a
  // mistake in it below.
  const details = selected
    ? PriceTable(selected) +
      [
        selected.price == null && storeName
          ? ''
          : `<b>${EscapeHTML(rupees(selected.price))}</b>${
              selected.price == null
                ? ''
                : ` per piece, ${catalogue?.gst_included === false ? 'excl.' : 'incl.'} GST`
            }`,
        EscapeHTML(stockDetails(selected)),
        storeName && storeUrl
          ? `<a href="${EscapeHTML(storeUrl)}" target="_blank" rel="noopener noreferrer">${EscapeHTML(`View on ${storeName}`)}</a>`
          : '',
      ]
        .filter((s) => s)
        .join(' &middot; ') +
      '<br>' +
      (symbol ? generateAliasInfo(symbol) : EscapeHTML(selected.description)) +
      `<br><a href="${EscapeHTML(
        `mailto:${PARTS_MAIL}?subject=${encodeURIComponent(`Part error: ${selected.zid} ${selected.mpn}`)}`,
      )}" target="_blank" rel="noopener noreferrer">Report error</a>`
    : '';

  // The part opens its page on the provider's site, and the datasheet column its PDF, each in a
  // new tab: what a distributor's parts list links.
  const link = (aHref: string, aText: string): ReactNode => {
    const url = site ? PartLink(aHref, site) : null;
    return url ? (
      <a href={url} target="_blank" rel="noopener noreferrer">
        {aText}
      </a>
    ) : (
      aText
    );
  };
  const cell = (aRow: number, aCol: number): ReactNode => {
    const p = rows[aRow]!;
    const title = columns[aCol] ?? '';
    switch (title) {
      case 'Part':
        return link(pageOf(p), p.mpn);
      case 'Price':
        // a store that lists no price for a part has nothing to be asked for
        return p.price == null && storeName ? '' : rupees(p.price);
      case 'Stock':
        return stockText(p);
      case 'Datasheet':
        return p.datasheet ? link(p.datasheet, _('Datasheet')) : '';
      default:
        return fieldText(p, title);
    }
  };

  const mail = (aSubject: string, aBody: string): string =>
    `mailto:${PARTS_MAIL}?subject=${encodeURIComponent(aSubject)}&body=${encodeURIComponent(aBody)}`;

  const clearFilters = active.length > 0 && (
    <Button label="Clear Filters" onClick={() => setChosen({})} />
  );

  return (
    <div className="ze-chooser-panel column">
      {/* One search over the whole tab: it finds categories, types and parts together. */}
      <BoxSizer orient={wxHORIZONTAL}>
        <SizerItem proportion={1} flag={wxEXPAND | wxALL} border={5}>
          <WxSearchCtrl
            value={query}
            onChange={(q) => {
              setQuery(q);
              setEverywhere(false);
            }}
            onCancel={() => setQuery('')}
            inputRef={searchRef}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') step(1);
              else if (e.key === 'ArrowUp') step(-1);
              else if (e.key === 'Enter' && selected) onAccept();
              else return;
              e.preventDefault();
            }}
            descriptiveText="Search parts and categories: 100nF 0603, tantalum 10uF, GRM188..."
            ariaLabel="Search ZIRO parts"
          />
        </SizerItem>
        {/* A distributor's "request a new part": the part you could not find, by mail. */}
        <SizerItem flag={wxTOP | wxRIGHT | wxBOTTOM} border={5}>
          <Button
            label="Request Part..."
            onClick={() =>
              window.open(
                mail(
                  'Part request',
                  `Part number:\nManufacturer:\nQuantity:\nLink (if any):\n\nSearched for: ${query}`,
                ),
                '_blank',
              )
            }
          />
        </SizerItem>
      </BoxSizer>
      <div className="ze-chooser-panel" ref={bodyRef}>
        <PagedDialogTree
          sections={sections}
          page={inPage === here ? page : 'all'}
          collapsed={collapsedLabels}
          onToggleSection={(label) => {
            const section = sections.find((s) => s.label === label);
            if (!section || !('slug' in section)) return;
            setCollapsed((c) => {
              const next = new Set(c);
              next.has(section.slug) ? next.delete(section.slug) : next.add(section.slug);
              return next;
            });
          }}
          onSelect={(id) => {
            setPage(id);
            setChosen({});
            setEverywhere(false);
          }}
          width={treeW}
        />
        <Sash
          edge="right"
          size={treeW}
          min={120}
          max={bodyWidth() - sashH - 300}
          onResize={keepWidth(TREE_WIDTH_KEY, setTreeW)}
        />
        <div className="ze-chooser-treepane">
          {filters.length > 0 && (
            <BoxSizer orient={wxHORIZONTAL}>
              {filters.map((title) => (
                <SizerItem
                  key={title}
                  proportion={1}
                  flag={wxEXPAND | wxLEFT | wxTOP | wxBOTTOM}
                  border={5}
                >
                  <Combo
                    value={chosen[title] ?? ''}
                    options={[
                      { value: '', label: `${title}: any` },
                      // what the other filters leave, so no choice leads to an empty list
                      ...filterValues(
                        inPage.filter((p) =>
                          active.every((f) => f === title || fieldText(p, f) === chosen[f]),
                        ),
                        title,
                      ).map((v) => ({ value: v, label: v })),
                    ]}
                    onChange={(v) => setChosen((c) => ({ ...c, [title]: v }))}
                    ariaLabel={title}
                  />
                </SizerItem>
              ))}
              {clearFilters && (
                <SizerItem flag={wxLEFT | wxTOP | wxBOTTOM} border={5}>
                  {clearFilters}
                </SizerItem>
              )}
            </BoxSizer>
          )}
          {elsewhere > 0 && query.trim() !== '' && (
            <BoxSizer orient={wxHORIZONTAL}>
              <SizerItem flag={wxLEFT | wxBOTTOM} border={5}>
                <Button
                  label={`${elsewhere} more in other categories`}
                  onClick={() => setEverywhere(true)}
                />
              </SizerItem>
            </BoxSizer>
          )}
          <div className="ze-chooser-panel column">
            {status || rows.length === 0 ? (
              <BoxSizer orient={wxVERTICAL}>
                <SizerItem flag={wxALL} border={5}>
                  <span className="ze-muted">
                    {status ||
                      (query.trim() ? `No parts match "${query.trim()}".` : 'No parts here yet.')}
                  </span>
                </SizerItem>
                {!status && query.trim() !== '' && (
                  <SizerItem flag={wxLEFT} border={5}>
                    <Button label="Search in KiCad" onClick={() => onSearchKiCad(query.trim())} />
                  </SizerItem>
                )}
              </BoxSizer>
            ) : (
              <DataViewCtrl
                columns={columns}
                rowCount={rows.length}
                cell={cell}
                selection={selected ? rows.indexOf(selected) : null}
                onSelect={(row) => setSelected(rows[row] ?? null)}
                // as the KiCad tab's tree: Enter or a double click places the part
                onActivate={onAccept}
                sortable={sortable}
                // by name: a list without that column (another category) shows no sort
                sortColumn={sort && columns.includes(sort.col) ? columns.indexOf(sort.col) : null}
                sortAscending={sort?.ascending ?? true}
                onSort={(col) =>
                  setSort((s) => {
                    const title = columns[col] ?? '';
                    return { col: title, ascending: s?.col === title ? !s.ascending : true };
                  })
                }
                ariaLabel="ZIRO parts"
                libTreeRowHeight
              />
            )}
          </div>
          {selected && (
            <div
              className="ze-libtree-details external"
              style={{ height: DETAILS_HEIGHT, flex: 'none' }}
              // biome-ignore lint/security/noDangerouslySetInnerHtml: generateAliasInfo and EscapeHTML escape all catalogue data
              dangerouslySetInnerHTML={{ __html: details }}
            />
          )}
        </div>
        <Sash
          edge="left"
          size={sashH}
          min={180}
          max={bodyWidth() - treeW - 300}
          onResize={keepWidth(PREVIEW_WIDTH_KEY, setSashH)}
        />
        <SymbolChooserRightPanel
          app={app}
          symbol={symbol}
          unit={0}
          symbolStatus={selected ? '' : _('No symbol selected')}
          footprint={footprintSource?.libId ?? ''}
          footprintStatus={selected ? '' : _('No footprint specified')}
          {...(footprintSource ? { footprintSource } : {})}
          width={sashH}
        />
      </div>
    </div>
  );
});
