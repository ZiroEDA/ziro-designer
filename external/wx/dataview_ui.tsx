// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from wxWidgets (wxWindows Library Licence).
/**
 * `wxDataViewListCtrl` (wx/dataview.h) in the shape KiCad builds it: `AppendToggleColumn` then
 * `AppendIconTextColumn`, as ZONE_SETTINGS::SetupLayersList does for every zone dialog's layer
 * list. GTK draws it as a treeview, the same face as wxCheckListBox (`.ze-gridlist`). The icon is
 * a COLOR_SWATCH bitmap, so a row's icon is its colour.
 */
import {
  type JSX,
  type ReactNode,
  type Ref,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { CheckBox } from './controls.js';

export interface DATAVIEW_TOGGLE_ROW {
  /** The toggle column's value. */
  toggle: boolean;
  /** The icon-text column: its text and the swatch colour of its icon. */
  text: string;
  iconColour: string;
}

export function DataViewListCtrl({
  rows,
  onToggle,
  ariaLabel,
}: {
  rows: readonly DATAVIEW_TOGGLE_ROW[];
  /** wxEVT_DATAVIEW_ITEM_VALUE_CHANGED on the toggle column. */
  onToggle: (aRow: number, aOn: boolean) => void;
  ariaLabel?: string;
}): JSX.Element {
  return (
    <div className="ze-gridlist ze-dataview-list" role="listbox" aria-label={ariaLabel}>
      {rows.map((r, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a row IS its index here
        <div key={i} role="option" aria-selected={false} className="ze-gridlist-row">
          <CheckBox
            label={
              <>
                <span className="ze-layer-swatch" style={{ background: r.iconColour }} />
                {r.text}
              </>
            }
            checked={r.toggle}
            onChange={(on) => onToggle(i, on)}
          />
        </div>
      ))}
    </div>
  );
}

/**
 * `wxDataViewIconText` under wxDataViewIconTextRenderer: the icon, then the text. \a italic is the
 * row's `wxDataViewItemAttr::SetItalic( true )`, which a model's GetAttr gives.
 */
export function DataViewIconText({
  icon,
  text,
  italic = false,
}: {
  icon: ReactNode;
  text: string;
  italic?: boolean;
}): JSX.Element {
  return (
    <span className={italic ? 'ze-dataview-italic' : undefined}>
      <span className="ze-dataview-icon">{icon}</span>
      {text}
    </span>
  );
}

/** [data] Up to this many rows are simply drawn; a longer list draws the ones in view. */
const DRAW_ALL_ROWS = 200;
/** [data] Rows drawn beyond each edge of the view, so a scroll does not show a gap. */
const SPARE_ROWS = 20;

/**
 * The rows to draw, [first, last): wxDataViewCtrl paints only what its window shows, so a model of
 * thousands of rows costs no more than one of forty.
 */
function useVisibleRows(
  aWindow: RefObject<HTMLDivElement>,
  aRowCount: number,
): { first: number; last: number; rowHeight: number } {
  const [view, setView] = useState({ top: 0, height: 0, rowHeight: 0 });
  const long = aRowCount > DRAW_ALL_ROWS;

  useLayoutEffect(() => {
    const el = aWindow.current;
    if (!el || !long) return;
    const read = () => {
      const rowHeight = el.querySelector<HTMLElement>('tr[data-row]')?.offsetHeight ?? 0;
      setView((v) =>
        v.top === el.scrollTop && v.height === el.clientHeight && v.rowHeight === rowHeight
          ? v
          : { top: el.scrollTop, height: el.clientHeight, rowHeight },
      );
    };
    read();
    el.addEventListener('scroll', read, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(el);
    return () => {
      el.removeEventListener('scroll', read);
      observer?.disconnect();
    };
  }, [aWindow, long]);

  if (!long) return { first: 0, last: aRowCount, rowHeight: 0 };
  // Not measured yet: enough rows to measure one.
  if (!view.rowHeight) return { first: 0, last: 2 * SPARE_ROWS, rowHeight: 0 };
  const shown = Math.ceil(view.height / view.rowHeight) + 2 * SPARE_ROWS;
  const first = Math.max(
    0,
    Math.min(Math.floor(view.top / view.rowHeight) - SPARE_ROWS, aRowCount - shown),
  );
  return { first, last: Math.min(aRowCount, first + shown), rowHeight: view.rowHeight };
}

/**
 * `wxDataViewCtrl` over a list model (`wxDataViewIndexListModel`): a header row of the appended
 * columns, one row per item, single selection (wxDV_SINGLE), with wxDV_HORIZ_RULES and
 * wxDV_VERT_RULES drawn as the grid's rules.
 */
export function DataViewCtrl({
  columns,
  rowCount,
  cell,
  selection,
  onSelect,
  onActivate,
  tableRef,
  ariaLabel,
  libTreeRowHeight = false,
  sortable,
  sortColumn = null,
  sortAscending = true,
  onSort,
}: {
  /** Which columns are `wxDATAVIEW_COL_SORTABLE`: a click on such a header sorts by it. */
  sortable?: readonly boolean[];
  /** The column the model is sorted by (`GetSortingColumn`), or null for the model's order. */
  sortColumn?: number | null;
  /** `IsSortOrderAscending`. */
  sortAscending?: boolean;
  /** wxEVT_DATAVIEW_COLUMN_SORTED: the owner re-sorts; a second click on the column reverses. */
  onSort?: (aCol: number) => void;
  /**
   * `SetRowHeight( FromDIP( 6 ) + GetTextExtent( "pdI" ).y )`: the row height LIB_TREE gives its
   * wxDataViewCtrl, for a list that sits beside one.
   */
  libTreeRowHeight?: boolean;
  /** `AppendTextColumn` / `AppendIconTextColumn`: each column's title. */
  columns: readonly string[];
  /** The model's `GetCount()`. */
  rowCount: number;
  /** The model's `GetValueByRow( row, col )`, rendered. */
  cell: (aRow: number, aCol: number) => ReactNode;
  /** `GetSelection()`: the selected row, or null. */
  selection: number | null;
  /** wxEVT_DATAVIEW_SELECTION_CHANGED. */
  onSelect: (aRow: number) => void;
  /**
   * wxEVT_DATAVIEW_ITEM_ACTIVATED: a row double-clicked, or Enter on the selected one. A link in a
   * cell keeps both for itself.
   */
  onActivate?: (aRow: number) => void;
  /** For `SetFocus()` and `EnsureVisible()`. */
  tableRef?: Ref<HTMLTableElement>;
  ariaLabel: string;
}): JSX.Element {
  const windowRef = useRef<HTMLDivElement>(null);
  const { first, last, rowHeight } = useVisibleRows(windowRef, rowCount);

  // Only some rows are drawn, so a column would change width as others scroll in: it only grows.
  useLayoutEffect(() => {
    if (rowCount <= DRAW_ALL_ROWS) return;
    for (const th of windowRef.current?.querySelectorAll('th') ?? []) {
      if (th.offsetWidth > (Number.parseFloat(th.style.minWidth) || 0) + 2)
        th.style.minWidth = `${th.offsetWidth}px`;
    }
  });

  return (
    // The window scrolls its rows, as a wxDataViewCtrl does.
    <div className="ze-dataview-window" ref={windowRef}>
      <table
        className={`ze-grid ze-dataview${libTreeRowHeight ? ' ze-dataview-libtree-rows' : ''}`}
        ref={tableRef}
        tabIndex={0}
        aria-label={ariaLabel}
        onKeyDown={
          onActivate &&
          ((e) => {
            if (e.key !== 'Enter' || e.target !== e.currentTarget || selection === null) return;
            e.preventDefault();
            onActivate(selection);
          })
        }
      >
        <thead>
          <tr>
            {columns.map((c, col) => {
              const canSort = !!sortable?.[col] && !!onSort;
              return (
                <th
                  key={c}
                  onClick={canSort ? () => onSort(col) : undefined}
                  aria-sort={
                    sortColumn === col ? (sortAscending ? 'ascending' : 'descending') : undefined
                  }
                >
                  {c}
                  {/* GTK's sort indicator on the sorted column's header: the app's chevron,
                      pointing up while ascending and down while descending. */}
                  {sortColumn === col && (
                    <span className={`twisty expandable ${sortAscending ? 'up' : 'open'}`} />
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {first > 0 && <tr aria-hidden style={{ height: first * rowHeight }} />}
          {Array.from({ length: last - first }, (_, i) => first + i).map((row) => (
            <tr
              key={row}
              data-row={row}
              aria-selected={selection === row}
              className={selection === row ? 'selected' : ''}
              onClick={() => onSelect(row)}
              onDoubleClick={
                onActivate &&
                ((e) => {
                  if (!(e.target as Element).closest('a')) onActivate(row);
                })
              }
            >
              {columns.map((c, col) => (
                <td key={c}>{cell(row, col)}</td>
              ))}
            </tr>
          ))}
          {last < rowCount && <tr aria-hidden style={{ height: (rowCount - last) * rowHeight }} />}
        </tbody>
      </table>
    </div>
  );
}
