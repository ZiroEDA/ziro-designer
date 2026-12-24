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
import { CheckListBox } from '@ziroeda/wx/checklst.js';
import { Button } from '@ziroeda/wx/controls.js';
import { DataViewCtrl } from '@ziroeda/wx/dataview_ui.js';
import { wxEXPAND, wxHORIZONTAL, wxLEFT, wxRIGHT, wxTOP } from '@ziroeda/wx/defs.js';
import { BoxSizer, SizerItem, StaticBoxSizer } from '@ziroeda/wx/sizer.js';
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
  partSpecs,
  specColumns,
  specValue,
  type REMOTE_PROVIDER_CHOICE,
  type ZIRO_CATALOGUE,
  type ZIRO_PART,
  ZIRO_PARTS_SOURCE,
} from './ziro_parts.js';

export interface PanelZiroPartsHandle {
  /** The selected part, downloaded into the project: what the place tool takes. */
  accept(): Promise<{ nickname: string; name: string } | null>;
}

/** The columns every list has, around the spec columns its parts bring. */
const LEAD_COLUMNS = ['Part'] as const;
const TAIL_COLUMNS = [
  'Package',
  'Manufacturer',
  'ZIRO Part#',
  'Price',
  'Stock',
  'Datasheet',
] as const;

/** A list's columns: the part, then the specs its parts have, then the shop's own. */
export function listColumns(aSpecs: readonly string[]): string[] {
  return [...LEAD_COLUMNS, ...aSpecs, ...TAIL_COLUMNS];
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

/** A part's stock as the list and the details say it; '' when the catalogue does not know. */
const stockText = (aPart: ZIRO_PART): string =>
  aPart.in_stock === undefined ? '' : aPart.in_stock ? 'In stock' : 'Out of stock';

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
      return aPart.in_stock === undefined ? 2 : aPart.in_stock ? 0 : 1;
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

/** [data] A filter list's height: five rows of a GTK list (2 + 18 + 2) and its frame. */
const FILTER_SIZE = [-1, 5 * 22 + 2] as const;

/** µ searched as u, spaces ignored: "22uH" finds 22µH. */
const norm = (s: string): string => s.toLowerCase().replace(/µ/g, 'u').replace(/\s+/g, '');

const rupees = (n: number | null): string => (n == null ? 'Price on request' : `₹${n.toFixed(2)}`);

/** Sorted the way a value reads: by its number first. */
function filterValues(aParts: readonly ZIRO_PART[], aTitle: string): string[] {
  return [...new Set(aParts.map((p) => fieldText(p, aTitle)).filter((v) => v))].sort(
    (a, b) => quantity(a) - quantity(b) || a.localeCompare(b, undefined, { numeric: true }),
  );
}

/** The category tree's width, a viewer convenience kept in this browser only: the ZIRO tab has
 *  no KiCad setting to mirror. */
const TREE_WIDTH_KEY = 'ziro.parts.tree_width';
/** [px] the tree's stylesheet width (`.ze-paged-tree`), until the sash moves it. */
const TREE_WIDTH_DEFAULT = 220;
function readTreeWidth(): number {
  try {
    const w = Number(localStorage.getItem(TREE_WIDTH_KEY));
    return w > 0 ? w : TREE_WIDTH_DEFAULT;
  } catch {
    return TREE_WIDTH_DEFAULT;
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
    /** A message for the user: a failed download. */
    onError: (aMessage: string) => void;
  }
>(function PanelZiroParts({ app, provider, frame, onSelectionChanged, onError }, ref) {
  const source = useMemo(() => new ZIRO_PARTS_SOURCE(provider), [provider]);
  const [catalogue, setCatalogue] = useState<ZIRO_CATALOGUE | null>(null);
  const [status, setStatus] = useState('Loading...');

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

  // The tree: "All", then each category with its types. A type is a page; a category toggles.
  const [page, setPage] = useState('all');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const sections = useMemo(() => {
    if (!catalogue) return [];
    const count = (pred: (p: ZIRO_PART) => boolean) => catalogue.parts.filter(pred).length;
    const label = (name: string, n: number) => (n ? `${name} (${n})` : name);
    return [
      { label: '', pages: [{ id: 'all', label: label('All', catalogue.parts.length) }] },
      ...catalogue.categories.map((c) => ({
        label: label(
          c.name,
          count((p) => p.category === c.slug),
        ),
        pages: c.subs.map((s) => ({
          id: `${c.slug}/${s.slug}`,
          label: label(
            s.name,
            count((p) => p.category === c.slug && p.sub === s.slug),
          ),
        })),
      })),
    ];
  }, [catalogue]);

  // Collapsed until opened, as a long tree starts.
  useEffect(() => {
    setCollapsed(new Set(sections.filter((s) => s.label !== '').map((s) => s.label)));
  }, [sections]);

  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Record<string, ReadonlySet<string>>>({});

  const inPage = useMemo(() => {
    const parts = catalogue?.parts ?? [];
    const [cat, sub] = page.split('/');
    const q = norm(query);
    return parts.filter(
      (p) =>
        (page === 'all' || (p.category === cat && p.sub === sub)) &&
        (!q ||
          norm(
            [
              p.mpn,
              p.zid,
              p.maker,
              p.value,
              p.size,
              p.description,
              ...partSpecs(p).map(([, v]) => v),
            ].join(' '),
          ).includes(q)),
    );
  }, [catalogue, page, query]);

  // The list's columns and filters follow what its parts are chosen by: a resistor's
  // resistance and power, an inductor's rated current, an IC's description.
  const specs = useMemo(() => specColumns(inPage), [inPage]);
  const columns = useMemo(() => listColumns(specs), [specs]);
  const filters = useMemo(() => filterTitles(specs), [specs]);
  const sortable = useMemo(() => columns.map((c) => c !== 'Datasheet'), [columns]);

  const shown = useMemo(
    () =>
      inPage.filter((p) =>
        filters.every((t) => !chosen[t]?.size || chosen[t]!.has(fieldText(p, t))),
      ),
    [inPage, chosen, filters],
  );

  // wxDataViewCtrl's sorting: a header click sorts by that column, a second one reverses.
  const [sort, setSort] = useState<{ col: string; ascending: boolean } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return shown;
    const dir = sort.ascending ? 1 : -1;
    return [...shown].sort((a, b) => {
      const x = sortKey(a, sort.col);
      const y = sortKey(b, sort.col);
      // A value that does not read as a number sorts last either way.
      if (typeof x === 'number' && typeof y === 'number') {
        if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) ? 1 : -1;
        return (x - y) * dir;
      }
      return String(x).localeCompare(String(y), undefined, { numeric: true }) * dir;
    });
  }, [shown, sort]);

  const [selected, setSelected] = useState<ZIRO_PART | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // A selection that left the list is no selection.
  useEffect(() => {
    if (selected && !shown.includes(selected)) setSelected(null);
  }, [shown, selected]);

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
    }),
    [source, frame, onError],
  );

  const settings = app.settings;
  const [sashH, setSashH] = useState(settings.eeschema.sym_chooser.sash_pos_h);
  const [sashV, setSashV] = useState(settings.eeschema.sym_chooser.sash_pos_v);
  const [treeW, setTreeW] = useState(readTreeWidth);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyBox = () => bodyRef.current?.getBoundingClientRect();

  const setSashHPos = useCallback(
    (w: number) => {
      setSashH(w);
      settings.updateEeschema((s) => (s.sym_chooser.sash_pos_h = w));
    },
    [settings],
  );
  const setTreeWidth = useCallback((w: number) => {
    setTreeW(w);
    try {
      localStorage.setItem(TREE_WIDTH_KEY, String(w));
    } catch {
      // storage blocked: the width lasts for this dialog only
    }
  }, []);
  const setSashVPos = useCallback(
    (h: number) => {
      setSashV(h);
      settings.updateEeschema((s) => (s.sym_chooser.sash_pos_v = h));
    },
    [settings],
  );

  // The KiCad tab's details for the part's symbol, its price above and a way to report a mistake
  // in it below.
  const details = selected
    ? `<b>${EscapeHTML(rupees(selected.price))}</b>${selected.price == null ? '' : ' per piece, incl. GST'}` +
      (stockText(selected) ? ` &middot; ${EscapeHTML(stockText(selected))}` : '') +
      '<br>' +
      (symbol ? generateAliasInfo(symbol) : EscapeHTML(selected.description)) +
      `<br><a href="${EscapeHTML(
        `mailto:${PARTS_MAIL}?subject=${encodeURIComponent(`Part error: ${selected.zid} ${selected.mpn}`)}`,
      )}" target="_blank" rel="noopener noreferrer">Report error</a>`
    : '';

  // The part opens its page on the provider's site, and the datasheet column its PDF, each in a
  // new tab: what a distributor's parts list links.
  const link = (aHref: string, aText: string): ReactNode =>
    site ? (
      <a href={new URL(aHref, site).href} target="_blank" rel="noopener noreferrer">
        {aText}
      </a>
    ) : (
      aText
    );
  const cell = (aRow: number, aCol: number): ReactNode => {
    const p = rows[aRow]!;
    const title = columns[aCol] ?? '';
    switch (title) {
      case 'Part':
        return link(`part/${encodeURIComponent(p.zid)}`, p.mpn);
      case 'Price':
        return rupees(p.price);
      case 'Stock':
        return stockText(p);
      case 'Datasheet':
        return p.datasheet ? link(p.datasheet, 'Datasheet') : '';
      default:
        return fieldText(p, title);
    }
  };

  const mail = (aSubject: string, aBody: string): string =>
    `mailto:${PARTS_MAIL}?subject=${encodeURIComponent(aSubject)}&body=${encodeURIComponent(aBody)}`;

  return (
    <div className="ze-chooser-panel" ref={bodyRef}>
      <PagedDialogTree
        sections={sections}
        page={page}
        collapsed={collapsed}
        onToggleSection={(label) =>
          setCollapsed((c) => {
            const next = new Set(c);
            next.has(label) ? next.delete(label) : next.add(label);
            return next;
          })
        }
        onSelect={(id) => {
          setPage(id);
          setChosen({});
        }}
        width={treeW}
      />
      <Sash
        edge="right"
        size={treeW}
        min={120}
        max={(bodyBox()?.width ?? 0) - sashH - 300}
        onResize={setTreeWidth}
      />
      <div className="ze-chooser-treepane">
        <BoxSizer orient={wxHORIZONTAL}>
          <SizerItem proportion={1} flag={wxEXPAND | wxLEFT | wxRIGHT | wxTOP} border={5}>
            <WxSearchCtrl
              value={query}
              onChange={setQuery}
              onCancel={() => setQuery('')}
              descriptiveText="Search part number, value, maker or ZIRO part no."
              ariaLabel="Search ZIRO parts"
            />
          </SizerItem>
          {/* A distributor's "request a new part": the part you could not find, by mail. */}
          <SizerItem flag={wxRIGHT | wxTOP} border={5}>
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
        {inPage.length > 0 && (
          <BoxSizer orient={wxHORIZONTAL}>
            {filters.map((title) => {
              const k = title;
              const values = filterValues(inPage, k);
              const on = chosen[k] ?? new Set<string>();
              return (
                <SizerItem key={k} proportion={1} flag={wxEXPAND | wxLEFT | wxTOP} border={5}>
                  <StaticBoxSizer label={title} orient={wxHORIZONTAL}>
                    <SizerItem proportion={1} flag={wxEXPAND}>
                      <CheckListBox
                        items={values}
                        checked={values.map((v) => on.has(v))}
                        onCheck={(i, aOn) =>
                          setChosen((c) => {
                            const next = new Set(c[k]);
                            aOn ? next.add(values[i]!) : next.delete(values[i]!);
                            return { ...c, [k]: next };
                          })
                        }
                        ariaLabel={title}
                        size={FILTER_SIZE}
                      />
                    </SizerItem>
                  </StaticBoxSizer>
                </SizerItem>
              );
            })}
          </BoxSizer>
        )}
        <div className="ze-chooser-panel column">
          {status || shown.length === 0 ? (
            <div className="ze-muted">
              {status ||
                (inPage.length
                  ? 'No parts match these filters.'
                  : 'No parts in this category yet.')}
            </div>
          ) : (
            <DataViewCtrl
              columns={columns}
              rowCount={rows.length}
              cell={cell}
              selection={selected ? rows.indexOf(selected) : null}
              onSelect={(row) => setSelected(rows[row] ?? null)}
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
        <Sash
          edge="top"
          size={sashV}
          min={60}
          max={(bodyBox()?.height ?? 0) - 120}
          onResize={setSashVPos}
        />
        <div
          className="ze-libtree-details external"
          style={{ height: sashV, flex: 'none' }}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: generateAliasInfo and EscapeHTML escape all catalogue data
          dangerouslySetInnerHTML={{ __html: details }}
        />
      </div>
      <Sash
        edge="left"
        size={sashH}
        min={180}
        max={(bodyBox()?.width ?? 0) - 220}
        onResize={setSashHPos}
      />
      <SymbolChooserRightPanel
        app={app}
        symbol={symbol}
        unit={0}
        symbolStatus={selected ? '' : 'No symbol selected'}
        footprint={footprintSource?.libId ?? ''}
        footprintStatus={selected ? '' : 'No footprint specified'}
        {...(footprintSource ? { footprintSource } : {})}
        width={sashH}
      />
    </div>
  );
});
