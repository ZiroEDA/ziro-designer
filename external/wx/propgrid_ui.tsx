// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from wxWidgets (wxWindows Library Licence).
/**
 * `wxPropertyGridManager`, drawn: the header over the columns and the rows, one of them with its
 * editor. The rows are the `.ze-pgrid` set in common/widgets/properties_panel.css, which is the same
 * widget; what several columns add is beside it there.
 */
import { type JSX, type KeyboardEvent, useEffect, useLayoutEffect, useRef } from 'react';
import { Choice, GetTextExtent } from './controls.js';
import { useControl } from './controls_ui.js';
import type { wxPGProperty, wxPropertyGridManager } from './propgrid.js';

const VALUE = 1;

/** `wxPG_XBEFORETEXT` and the same after it: what a column holds beside its text. [data] */
const TEXT_MARGINS = 10;

/** `GetColumnWidth( aColumn )` after `FitColumns()`: the widest text of the column. */
export function PropertyGridFitWidth(aGrid: wxPropertyGridManager, aColumn: number): number {
  return aGrid
    .Properties()
    .filter((property) => !property.IsCategory())
    .reduce(
      (width, property) =>
        Math.max(width, GetTextExtent(property.GetCellText(aColumn)) + TEXT_MARGINS),
      0,
    );
}

function TextEditor({
  grid,
  label,
  onKeyDown,
}: {
  grid: wxPropertyGridManager;
  label: string;
  onKeyDown: (aEvent: KeyboardEvent<HTMLInputElement>) => void;
}): JSX.Element {
  const ref = useRef<HTMLInputElement>(null);

  // `wxPGTextCtrlEditor::OnFocus`: the text is selected
  useLayoutEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  return (
    <input
      ref={ref}
      className="ze-pgrid-editor"
      type="text"
      aria-label={label}
      value={grid.GetEditorText() ?? ''}
      onChange={(e) => grid.SetEditorText(e.target.value)}
      onBlur={() => grid.CommitChangesFromEditor()}
      onKeyDown={onKeyDown}
    />
  );
}

function ValueCell({
  grid,
  property,
  onKeyDown,
}: {
  grid: wxPropertyGridManager;
  property: wxPGProperty;
  onKeyDown: (aEvent: KeyboardEvent<HTMLElement>) => void;
}): JSX.Element {
  const selected = grid.GetSelection() === property;

  if (property.GetEditor() === 'checkbox') {
    const checked = property.GetValueAsString() === 'True';

    return (
      <input
        type="checkbox"
        className="ze-pgrid-check"
        aria-label={property.GetLabel()}
        checked={checked}
        onChange={() => {
          property.SetValueFromString(checked ? '0' : '1');
          grid.Refresh();
        }}
      />
    );
  }

  if (selected && property.GetEditor() === 'choice') {
    const choices = property.GetChoices();

    return (
      <Choice
        choices={choices}
        ariaLabel={property.GetLabel()}
        choice={{
          value: choices.indexOf(property.GetValueAsString()),
          onChange: (n) => {
            (property as wxPGProperty & { IntToValue(aNumber: number): void }).IntToValue(n);
            grid.Refresh();
          },
        }}
      />
    );
  }

  if (selected && grid.GetEditorText() !== null)
    return <TextEditor grid={grid} label={property.GetLabel()} onKeyDown={onKeyDown} />;

  return <span className="ze-pgrid-text">{property.GetCellText(VALUE)}</span>;
}

export function PropertyGridView({
  grid,
  proportions,
  ariaLabel,
}: {
  grid: wxPropertyGridManager;
  /** `SetColumnProportion( n, … )` and `ResetColumnSizes()`. */
  proportions: readonly number[];
  ariaLabel: string;
}): JSX.Element {
  useControl(grid);

  const bodyRef = useRef<HTMLDivElement>(null);
  const columns = Array.from({ length: grid.GetColumnCount() }, (_x, n) => n);
  const selection = grid.GetSelection();

  // The row with the editor is scrolled to, and with no text to edit the grid keeps the keys
  useEffect(() => {
    if (!selection) return;

    const row = bodyRef.current?.querySelector('[aria-selected="true"]');

    row?.scrollIntoView({ block: 'nearest' });

    if (selection.GetEditor() !== 'text') bodyRef.current?.focus({ preventScroll: true });
  }, [selection]);

  const onKeyDown = (aEvent: KeyboardEvent<HTMLElement>): void => {
    const move = (aDelta: 1 | -1): void => {
      grid.Navigate(aDelta);
      aEvent.preventDefault();
      aEvent.stopPropagation();
    };

    switch (aEvent.key) {
      case 'Enter':
      case 'ArrowDown':
        move(1);
        break;
      case 'ArrowUp':
        move(-1);
        break;
      case 'Tab':
        // Tab walks the values; from any other property it leaves the grid
        if (selection?.GetEditor() === 'text') move(aEvent.shiftKey ? -1 : 1);
        break;
      case 'Escape':
        if (!selection) break;
        grid.CancelEdit();
        aEvent.preventDefault();
        aEvent.stopPropagation();
        break;
    }
  };

  return (
    <div
      className="ze-pgrid-mgr"
      style={
        {
          '--pgrid-columns': proportions.map((p) => `minmax(0, ${p}fr)`).join(' '),
        } as React.CSSProperties
      }
    >
      <div className="ze-pgrid-header" aria-hidden="true">
        {columns.map((n) => (
          <span key={n}>{grid.GetColumnTitle(n)}</span>
        ))}
      </div>
      <div
        ref={bodyRef}
        className="ze-pgrid"
        role="grid"
        aria-label={ariaLabel}
        tabIndex={0}
        // SetFocus on the grid opens the first property's editor
        onFocus={(e) => {
          if (e.target === e.currentTarget && !selection) grid.Navigate(1);
        }}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget) onKeyDown(e);
        }}
      >
        {grid.VisibleRows().map((property) =>
          property.IsCategory() ? (
            <div
              key={`category ${property.GetName()}`}
              className="ze-pgrid-cat"
              onClick={() =>
                property.m_expanded ? grid.Collapse(property) : grid.Expand(property)
              }
            >
              <span className={property.m_expanded ? 'ze-pgrid-twisty open' : 'ze-pgrid-twisty'} />
              <span className="ze-pgrid-cat-label">{property.GetLabel()}</span>
            </div>
          ) : (
            <div
              key={property.GetName()}
              className="ze-pgrid-row"
              role="row"
              aria-selected={property === selection}
              onMouseDown={(e) => {
                // The press selects; the editor it opens takes the focus, not the grid
                if (property !== selection && !(e.target instanceof HTMLInputElement)) {
                  e.preventDefault();
                  grid.SelectProperty(property);
                }
              }}
            >
              <span className="ze-pgrid-margin" />
              <span className="ze-pgrid-cells">
                {columns.map((n) => (
                  <span key={n} className={n === 0 ? 'ze-pgrid-name' : 'ze-pgrid-value'}>
                    {n === VALUE ? (
                      <ValueCell grid={grid} property={property} onKeyDown={onKeyDown} />
                    ) : (
                      <span className="ze-pgrid-text" title={property.GetCellText(n)}>
                        {property.GetCellText(n)}
                      </span>
                    )}
                  </span>
                ))}
              </span>
            </div>
          ),
        )}
      </div>
    </div>
  );
}
