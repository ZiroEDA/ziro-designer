// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/** wxEVT_DATAVIEW_ITEM_ACTIVATED on the list control: Enter on the selected row, or a double click. */
import { DataViewCtrl } from '@ziroeda/wx/dataview_ui.js';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(cleanup);

function show(selection: number | null) {
  const onActivate = vi.fn();
  const { container } = render(
    <DataViewCtrl
      columns={['Part', 'Value']}
      rowCount={3}
      cell={(row, col) => (col === 0 ? <a href="#x">{`P${row}`}</a> : `V${row}`)}
      selection={selection}
      onSelect={() => {}}
      onActivate={onActivate}
      ariaLabel="parts"
    />,
  );
  return { onActivate, table: container.querySelector('table')!, container };
}

describe('DataViewCtrl activation', () => {
  it('Enter activates the selected row, and nothing without one', () => {
    const a = show(2);
    fireEvent.keyDown(a.table, { key: 'Enter' });
    expect(a.onActivate.mock.calls).toEqual([[2]]);
    fireEvent.keyDown(a.table, { key: 'a' });
    expect(a.onActivate).toHaveBeenCalledTimes(1);
    cleanup();
    const b = show(null);
    fireEvent.keyDown(b.table, { key: 'Enter' });
    expect(b.onActivate).not.toHaveBeenCalled();
  });

  it('a double click activates the row under it', () => {
    const { onActivate, container } = show(0);
    fireEvent.doubleClick(container.querySelector('tr[data-row="1"] td:nth-child(2)')!);
    expect(onActivate.mock.calls).toEqual([[1]]);
  });

  it('a link in a cell keeps its own Enter and double click', () => {
    const { onActivate, container } = show(0);
    const link = container.querySelector('tr[data-row="1"] a')!;
    fireEvent.keyDown(link, { key: 'Enter' });
    fireEvent.doubleClick(link);
    expect(onActivate).not.toHaveBeenCalled();
  });
});
