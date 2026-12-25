// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * ZIRO: Choose Symbol's ZIRO Parts tab. Not KiCad's - KiCad 10 shows a provider's web page
 * (PANEL_REMOTE_SYMBOL); this draws the provider's parts (`ziro_parts.ts`) with the chooser's
 * own widgets: the categories in the paged-dialog tree, the filters as list boxes, the parts in a
 * wxDataViewCtrl, the KiCad tab's details pane, and the KiCad tab's right column - so a ZIRO part
 * is previewed by the very widgets a KiCad symbol is, 3D included.
 *
 * As a distributor's own chooser does it: nothing is listed until a type is chosen or something is
 * searched for, every part of every type is listed by the same few columns, and what only its type
 * has (a capacitance, a gate charge) is a filter above the list and a line of the details.
 *
 * Accepting a part (OK) downloads it into the project's remote libraries with KiCad's
 * REMOTE_SYMBOL_IMPORT_JOB, then hands it to the place tool as the KiCad tab hands a pick.
 */
import { EscapeHTML } from '@ziroeda/common/string_utils.js';
import { PagedDialogTree } from '@ziroeda/common/widgets/wx_treebook.js';
import { WxListBox, wxNOT_FOUND } from '@ziroeda/common/widgets/wx_listbox.js';
import { Sash } from '@ziroeda/common/widgets/wx_splitter_window.js';
import { Button, StaticText } from '@ziroeda/wx/controls.js';
import { DataViewCtrl } from '@ziroeda/wx/dataview_ui.js';
import {
  wxALIGN_CENTER_VERTICAL,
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
import { ScrolledWindow } from '@ziroeda/wx/scrolwin.js';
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
  partType,
  specLabels,
  specValue,
  type REMOTE_PROVIDER_CHOICE,
  type ZIRO_INDEX,
  type ZIRO_PART,
  type ZIRO_ROW,
  type ZIRO_TYPE_LIST,
  ZIRO_PARTS_SOURCE,
} from './ziro_parts.js';
import type { ZIRO_SEARCH } from './ziro_search.js';
import { _ } from '@ziroeda/wx/translation.js';

export interface PanelZiroPartsHandle {
  /** The selected part, downloaded into the project: what the place tool takes. */
  accept(): Promise<{ nickname: string; name: string } | null>;
  /** The search box, for a dialog that opens on this tab. */
  GetFocusTarget(): HTMLElement | null;
}

/** The list's columns, the same for every type of part. */
const COLUMNS = ['Part', 'Price', 'Stock', 'Description', 'Package', 'Manufacturer'] as const;
const SORTABLE = COLUMNS.map(() => true);

/**
 * What \a aParts, all of one type, are narrowed by: what their category names first (\a aFirst),
 * then the maker, then their other specs. Only what tells some of them apart.
 */
export function filterTitles(aParts: readonly ZIRO_ROW[], aFirst: readonly string[]): string[] {
  const titles = new Set([...aFirst, 'Package', 'Manufacturer', ...specLabels(aParts)]);
  return [...titles].filter(
    (t) => new Set(aParts.map((p) => fieldText(p, t)).filter((v) => v)).size > 1,
  );
}

/**
 * The parts of \a aParts with one of the values chosen under each title; \a aExcept is a title
 * whose own choice is left out, for listing what else it could be.
 */
export function chosenParts<T extends ZIRO_ROW>(
  aParts: readonly T[],
  aChosen: Readonly<Record<string, readonly string[]>>,
  aExcept?: string,
): T[] {
  const asked = Object.entries(aChosen).filter(([t, v]) => v.length > 0 && t !== aExcept);
  return aParts.filter((p) => asked.every(([t, v]) => v.includes(fieldText(p, t))));
}

/** \a aPart's text under filter or column \a aTitle. */
function fieldText(aPart: ZIRO_ROW, aTitle: string): string {
  switch (aTitle) {
    case 'Package':
      return aPart.size;
    case 'Manufacturer':
      return aPart.maker;
    default:
      return specValue(aPart, aTitle);
  }
}

/** [data] A part that ships within this many days is on the store's own shelf. */
const SHELF_DAYS = 2;

/** 0 on the store's shelf, 1 ordered in first, 2 the catalogue does not know, 3 out of stock. */
export function stockRank(aPart: ZIRO_ROW): number {
  if (aPart.in_stock === undefined) return 2;
  if (!aPart.in_stock) return 3;
  return (aPart.ship_days ?? 0) <= SHELF_DAYS ? 0 : 1;
}

/** A part's stock as the list says it; '' when the catalogue does not know. */
export const stockText = (aPart: ZIRO_ROW): string =>
  ['In stock', 'On order', '', 'Out of stock'][stockRank(aPart)]!;

/** The same for the details, with when it ships and the fewest sold. */
export function stockDetails(aPart: ZIRO_ROW): string {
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

/** \a aPart's sort key under column \a aTitle. */
function sortKey(aPart: ZIRO_ROW, aTitle: string): string | number {
  switch (aTitle) {
    case 'Price':
      // no price reads as not a number, which sorts last
      return aPart.price ?? Number.NaN;
    case 'Stock':
      // In stock first when ascending.
      return stockRank(aPart);
    case 'Part':
      return aPart.mpn;
    case 'Description':
      return aPart.description;
    default:
      return fieldText(aPart, aTitle);
  }
}

/** \a aPart's description without the package at its end, which has a column of its own. */
export const shortDescription = (aPart: ZIRO_ROW): string =>
  aPart.description.endsWith(`, ${aPart.size}`)
    ? aPart.description.slice(0, -aPart.size.length - 2)
    : aPart.description;

/** Where a part request or an error report goes. */
const PARTS_MAIL = 'admin@ziroeda.com';

const rupees = (n: number | null): string => (n == null ? 'Price on request' : `₹${n.toFixed(2)}`);

/**
 * What a piece costs by how many are bought, a row each, on the right of the details; '' when it
 * is one price. `align` is what floats a table in wxHtmlWindow, and here.
 */
export function PriceTable(aPart: ZIRO_ROW): string {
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
export function InStockFirst(aParts: readonly ZIRO_ROW[], aQuery: string): ZIRO_ROW[] {
  const asked = aQuery.trim().toLowerCase();
  const rank = (p: ZIRO_ROW) => (p.mpn.toLowerCase() === asked ? -1 : stockRank(p));
  return [...aParts].sort((a, b) => rank(a) - rank(b));
}

/**
 * \a aParts in their order, the ones out of stock after the rest. A part whose number is exactly
 * \a aQuery keeps its place: it is the one asked for, and Enter places the first.
 */
export function OutOfStockLast(aParts: readonly ZIRO_ROW[], aQuery: string): ZIRO_ROW[] {
  const asked = aQuery.trim().toLowerCase();
  const last = (p: ZIRO_ROW) => p.in_stock === false && p.mpn.toLowerCase() !== asked;
  return [...aParts.filter((p) => !last(p)), ...aParts.filter(last)];
}

/** Sorted the way a value reads: by its number first. */
function filterValues(aParts: readonly ZIRO_ROW[], aTitle: string): string[] {
  return [...new Set(aParts.map((p) => fieldText(p, aTitle)).filter((v) => v))].sort(
    (a, b) => quantity(a) - quantity(b) || a.localeCompare(b, undefined, { numeric: true }),
  );
}

// [data] ours, no KiCad window has them: four filters across the dialog, four rows each.
const FILTER_WIDTH = 150;
const FILTER_LIST_HEIGHT = 86;

/** One filter: a type's values under one title, with a box to find one among many. */
function PartFilter({
  title,
  values,
  chosen,
  onChange,
}: {
  title: string;
  values: readonly string[];
  chosen: readonly string[];
  onChange: (aValues: string[]) => void;
}) {
  const [find, setFind] = useState('');
  const asked = find.trim().toLowerCase();
  const listed = values.filter((v) => v.toLowerCase().includes(asked) || chosen.includes(v));
  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem flag={wxEXPAND} minSize={[FILTER_WIDTH, -1]} maxSize={[FILTER_WIDTH, -1]}>
        <StaticText label={title} />
      </SizerItem>
      <SizerItem
        flag={wxEXPAND | wxTOP}
        border={5}
        minSize={[FILTER_WIDTH, -1]}
        maxSize={[FILTER_WIDTH, -1]}
      >
        <WxSearchCtrl
          value={find}
          onChange={setFind}
          onCancel={() => setFind('')}
          descriptiveText={_('Filter')}
          ariaLabel={`Find ${title}`}
        />
      </SizerItem>
      <SizerItem
        flag={wxEXPAND | wxTOP}
        border={5}
        minSize={[FILTER_WIDTH, FILTER_LIST_HEIGHT]}
        maxSize={[FILTER_WIDTH, FILTER_LIST_HEIGHT]}
      >
        <WxListBox
          items={listed}
          selection={wxNOT_FOUND}
          selections={chosen.map((v) => listed.indexOf(v))}
          // Ctrl and Shift choose several; a click on the only one chosen lets it go
          onSelectRows={(rows) => {
            const next = rows.map((r) => listed[r]!);
            onChange(next.length === 1 && chosen.length === 1 && next[0] === chosen[0] ? [] : next);
          }}
          ariaLabel={title}
        />
      </SizerItem>
    </BoxSizer>
  );
}

/** The type looked at last, a viewer convenience kept in this browser only. */
const TYPE_KEY = 'ziro.parts.type';
function readType(): string {
  try {
    return localStorage.getItem(TYPE_KEY) ?? '';
  } catch {
    return '';
  }
}

/** The tab's column widths, a viewer convenience kept in this browser only: the ZIRO tab has no
 *  KiCad setting to mirror. */
const TREE_WIDTH_KEY = 'ziro.parts.tree_width';
const PREVIEW_WIDTH_KEY = 'ziro.parts.preview_width';
/** [px] wide enough for the longest type with its count, until the sash moves it. */
const TREE_WIDTH_DEFAULT = 265;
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
  const [index, setIndex] = useState<ZIRO_INDEX | null>(null);
  const [indexError, setIndexError] = useState('');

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
    void source.Index().then((i) => {
      if (cancelled) return;
      setIndex(i);
      setIndexError(i ? '' : source.MetadataError() || 'Unable to load the ZIRO parts.');
    });
    return () => {
      cancelled = true;
    };
  }, [source]);

  // The type chosen in the tree, "capacitors/ceramic"; '' until one is.
  const [lastType, setLastType] = useState(readType);
  const type = index?.categories.some((c) => c.subs.some((s) => `${c.slug}/${s.slug}` === lastType))
    ? lastType
    : '';
  // Its parts: only a type that is looked at is loaded.
  const [loaded, setLoaded] = useState<{ type: string; list: ZIRO_TYPE_LIST | null } | null>(null);
  useEffect(() => {
    if (!type) return;
    let cancelled = false;
    void source.List(type).then((list) => {
      if (!cancelled) setLoaded({ type, list });
    });
    return () => {
      cancelled = true;
    };
  }, [source, type]);
  const list = loaded?.type === type ? loaded.list : null;

  // The search reads every part, and is loaded when something is typed.
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const [search, setSearch] = useState<ZIRO_SEARCH | null>(null);
  const [searchError, setSearchError] = useState('');
  useEffect(() => {
    if (!searching || search) return;
    let cancelled = false;
    setSearchError('');
    void source.Search().then((s) => {
      if (cancelled) return;
      setSearch(s);
      if (!s) setSearchError('The search could not be loaded. Clear it and try again.');
    });
    return () => {
      cancelled = true;
    };
  }, [source, searching, search]);
  const found = useMemo(
    () => (searching && search ? search.Find(query) : []),
    [searching, search, query],
  );
  const count = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of found) n.set(partType(p), (n.get(partType(p)) ?? 0) + 1);
    return n;
  }, [found]);

  // A search looks in the chosen type first; with nothing there, or when asked, it lists them all.
  const [everywhere, setEverywhere] = useState(false);
  const everyType = searching && (everywhere || !type || (!!search && !count.get(type)));
  const inType = useMemo((): readonly ZIRO_PART[] => {
    const parts = list?.parts ?? [];
    if (!searching) return parts;
    const order = new Map(found.map((p, i) => [p.zid, i]));
    return parts
      .filter((p) => order.has(p.zid))
      .sort((a, b) => order.get(a.zid)! - order.get(b.zid)!);
  }, [list, searching, found]);

  const status =
    indexError ||
    (!index
      ? _('Loading...')
      : searching && !search
        ? searchError || 'Searching...'
        : everyType
          ? ''
          : !type
            ? 'Choose a category on the left, or search for a part above.'
            : loaded?.type !== type
              ? _('Loading...')
              : !list
                ? 'Unable to load these parts. Choose the category again to retry.'
                : '');

  // The tree: the categories closed but for the one in use, so that it stays short; a search opens
  // the ones it found something in.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([readType().split('/')[0]!]));
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const counted = searching && !!search;
  const sections = useMemo(() => {
    const categories = (index?.categories ?? []).map((c) => {
      const pages = c.subs
        .map((s) => {
          const id = `${c.slug}/${s.slug}`;
          return { id, name: s.name, count: counted ? (count.get(id) ?? 0) : s.count };
        })
        .filter((s) => s.count > 0);
      const sum = pages.reduce((n, s) => n + s.count, 0);
      return {
        slug: c.slug,
        label: `${c.name} (${sum})`,
        pages: pages.map((s) => ({ id: s.id, label: `${s.name} (${s.count})` })),
      };
    });
    return [
      ...(counted
        ? [
            {
              slug: '',
              label: '',
              pages: [{ id: 'all', label: `Search results (${found.length})` }],
            },
          ]
        : []),
      ...categories.filter((c) => c.pages.length > 0),
    ];
  }, [index, counted, count, found]);
  // The tree names a section by its label, which carries the count: kept here by slug.
  const collapsed = useMemo(
    () =>
      new Set(
        sections
          .filter((s) => (counted ? closed.has(s.slug) : !open.has(s.slug)))
          .map((s) => s.label),
      ),
    [sections, counted, closed, open],
  );

  // The filters are the type's own, so a list of several types has none.
  const [chosen, setChosen] = useState<Record<string, readonly string[]>>({});
  const filters = useMemo(() => {
    if (everyType || !list) return [];
    const [slug] = type.split('/');
    const first = index?.categories.find((c) => c.slug === slug)?.filters ?? [];
    return filterTitles(list.parts, first);
  }, [everyType, list, type, index]);
  const filtered = !everyType && Object.values(chosen).some((v) => v.length > 0);
  const shown = useMemo(
    (): readonly ZIRO_ROW[] => (everyType ? found : chosenParts(inType, chosen)),
    [everyType, found, inType, chosen],
  );

  // wxDataViewCtrl's sorting: a header click sorts by that column, a second one reverses.
  const [sort, setSort] = useState<{ col: string; ascending: boolean } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return InStockFirst(shown, query);
    const dir = sort.ascending ? 1 : -1;
    const sorted = [...shown].sort((a, b) => {
      const x = sortKey(a, sort.col);
      const y = sortKey(b, sort.col);
      // A part without a price sorts last either way.
      if (typeof x === 'number' && typeof y === 'number') {
        if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) ? 1 : -1;
        return (x - y) * dir;
      }
      return String(x).localeCompare(String(y), undefined, { numeric: true }) * dir;
    });
    // sorting by Stock is asking for its own order
    return sort.col === 'Stock' ? sorted : OutOfStockLast(sorted, query);
  }, [shown, sort, query]);

  const [selected, setSelected] = useState<ZIRO_ROW | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // A selection that left the list is no selection; a search selects its best match, so Enter
  // places it.
  useEffect(() => {
    if (selected && rows.some((r) => r.zid === selected.zid)) return;
    setSelected(query.trim() ? (rows[0] ?? null) : null);
  }, [rows, selected, query]);

  useEffect(() => {
    onSelectionChanged(selected?.zid ?? null);
  }, [selected, onSelectionChanged]);

  // The selected part, whole: a search result carries only what the list shows.
  const [part, setPart] = useState<ZIRO_PART | null>(null);
  const [symbol, setSymbol] = useState<LibSymbol | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!selected) {
      setPart(null);
      setSymbol(null);
      return;
    }
    void source.Part(selected).then(async (p) => {
      if (cancelled) return;
      setPart(p);
      const s = p && (await source.Symbol(p));
      if (!cancelled) setSymbol(s);
    });
    return () => {
      cancelled = true;
    };
  }, [selected, source]);

  const footprintSource = useMemo((): FOOTPRINT_SOURCE | undefined => {
    if (!part) return undefined;
    return { libId: `ziro:${part.footprint}`, text: () => source.FootprintText(part) };
  }, [part, source]);

  const searchRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      accept: async () => {
        const row = selectedRef.current;
        if (!row) return null;
        const error = { value: '' };
        const whole = await source.Part(row);
        const imported = whole && (await source.Import(frame, whole, error));
        if (!imported) onError(error.value || `Unable to download ${row.mpn}.`);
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
    const at = rows.findIndex((r) => r.zid === selected?.zid);
    setSelected(rows[Math.max(0, Math.min(rows.length - 1, at + aBy))] ?? null);
  };

  const storeName = index?.store?.name;
  const storeUrl = selected && site ? PartLink(selected.page, site) : null;
  // The whole part once it is there, the list's row until then.
  const about = part && part.zid === selected?.zid ? part : null;
  const datasheet = about?.datasheet && site ? PartLink(about.datasheet, site) : null;
  const gst = list?.gst_included ? 'incl.' : 'excl.';
  const newTab = (aUrl: string, aText: string): string =>
    `<a href="${EscapeHTML(aUrl)}" target="_blank" rel="noopener noreferrer">${EscapeHTML(aText)}</a>`;

  // The KiCad tab's details for the part's symbol, with its price and store above, all its values
  // after, and a way to report a mistake in it below.
  const details = selected
    ? PriceTable(about ?? selected) +
      [
        selected.price == null && storeName
          ? ''
          : `<b>${EscapeHTML(rupees(selected.price))}</b>${
              selected.price == null ? '' : ` per piece, ${gst} GST`
            }`,
        EscapeHTML(stockDetails(about ?? selected)),
        storeName && storeUrl ? newTab(storeUrl, `View on ${storeName}`) : '',
        datasheet ? newTab(datasheet, _('Datasheet')) : '',
      ]
        .filter((s) => s)
        .join(' &middot; ') +
      '<br>' +
      (about?.specs ?? [])
        .map(([label, value]) => `${EscapeHTML(label)}: <b>${EscapeHTML(value)}</b>`)
        .join(' &middot; ') +
      '<br>' +
      (symbol ? generateAliasInfo(symbol) : EscapeHTML(selected.description)) +
      `<br>${EscapeHTML(selected.zid)} &middot; ` +
      newTab(
        `mailto:${PARTS_MAIL}?subject=${encodeURIComponent(`Part error: ${selected.zid} ${selected.mpn}`)}`,
        'Report error',
      )
    : '';

  const cell = (aRow: number, aCol: number): ReactNode => {
    const p = rows[aRow]!;
    switch (COLUMNS[aCol]) {
      case 'Part': {
        // the part opens where it is bought, in a new tab, as a distributor's parts list does
        const url = site ? PartLink(p.page, site) : null;
        return url ? (
          <a href={url} target="_blank" rel="noopener noreferrer">
            {p.mpn}
          </a>
        ) : (
          p.mpn
        );
      }
      case 'Description':
        return shortDescription(p);
      case 'Price':
        // a store that lists no price for a part has nothing to be asked for
        return p.price == null && storeName ? '' : rupees(p.price);
      case 'Stock':
        return stockText(p);
      default:
        return fieldText(p, COLUMNS[aCol] ?? '');
    }
  };

  const mail = (aSubject: string, aBody: string): string =>
    `mailto:${PARTS_MAIL}?subject=${encodeURIComponent(aSubject)}&body=${encodeURIComponent(aBody)}`;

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
          page={everyType ? 'all' : type}
          collapsed={collapsed}
          onToggleSection={(label) => {
            const section = sections.find((s) => s.label === label);
            if (!section) return;
            const set = counted ? setClosed : setOpen;
            set((was) => {
              const next = new Set(was);
              next.has(section.slug) ? next.delete(section.slug) : next.add(section.slug);
              return next;
            });
          }}
          onSelect={(id) => {
            setChosen({});
            setEverywhere(id === 'all');
            if (id === 'all') return;
            // chosen again after it could not be loaded: try again
            if (id === type && !list) setLoaded(null);
            setLastType(id);
            setOpen((was) => new Set(was).add(id.split('/')[0]!));
            try {
              localStorage.setItem(TYPE_KEY, id);
            } catch {
              // storage blocked: the type lasts for this dialog only
            }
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
            <ScrolledWindow vscroll={false}>
              <BoxSizer orient={wxHORIZONTAL}>
                {filters.map((title) => (
                  <SizerItem
                    key={`${type} ${title}`}
                    flag={wxEXPAND | wxLEFT | wxBOTTOM}
                    border={5}
                  >
                    <PartFilter
                      title={title}
                      // what the other filters leave, so no choice leads to an empty list
                      values={filterValues(chosenParts(inType, chosen, title), title)}
                      chosen={chosen[title] ?? []}
                      onChange={(v) => setChosen((c) => ({ ...c, [title]: v }))}
                    />
                  </SizerItem>
                ))}
              </BoxSizer>
            </ScrolledWindow>
          )}
          {!status && (
            <BoxSizer orient={wxHORIZONTAL}>
              <SizerItem flag={wxLEFT | wxBOTTOM | wxALIGN_CENTER_VERTICAL} border={5}>
                <StaticText label={`${rows.length} ${rows.length === 1 ? 'part' : 'parts'}`} />
              </SizerItem>
              {filtered && (
                <SizerItem flag={wxLEFT | wxBOTTOM} border={5}>
                  <Button label="Clear Filters" onClick={() => setChosen({})} />
                </SizerItem>
              )}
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
                columns={COLUMNS}
                rowCount={rows.length}
                cell={cell}
                selection={selected ? rows.findIndex((r) => r.zid === selected.zid) : null}
                onSelect={(row) => setSelected(rows[row] ?? null)}
                // as the KiCad tab's tree: Enter or a double click places the part
                onActivate={onAccept}
                sortable={SORTABLE}
                sortColumn={sort ? COLUMNS.findIndex((c) => c === sort.col) : null}
                sortAscending={sort?.ascending ?? true}
                onSort={(col) =>
                  setSort((s) => {
                    const title = COLUMNS[col] ?? '';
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
