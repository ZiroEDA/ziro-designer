// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * ZIRO: Choose Symbol with a parts provider is a notebook - KiCad's chooser first, ZIRO Parts
 * second, opening on the tab used last. ZIRO Parts is not built until it is opened (its catalogue is thousands
 * of parts, and the notebook keeps every page mounted: it froze the dialog behind the KiCad tab).
 */
import { forwardRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { settings } from '@ziroeda/designer/src/prefs/settings.js';
import { DataViewCtrl } from '@ziroeda/wx/dataview_ui.js';

vi.mock('@ziroeda/eeschema/widgets/panel_symbol_chooser.js', () => ({
  PanelSymbolChooser: forwardRef(function FakePanel() {
    return <div data-testid="kicad" />;
  }),
}));
vi.mock('@ziroeda/eeschema/widgets/panel_ziro_parts.js', () => ({
  PanelZiroParts: forwardRef(function FakePanel() {
    return <div data-testid="ziro" />;
  }),
}));

const { DialogSymbolChooser } = await import(
  '@ziroeda/designer/src/editors/schematic/dialogs/dialog_symbol_chooser.js'
);

afterEach(() => {
  cleanup();
  // as on a first ever open: the dialog remembers its tab
  settings.setDialogControl('Choose Symbol', 'page', 0);
});

const open = (aProvider: boolean) =>
  render(
    <DialogSymbolChooser
      onOk={() => {}}
      onCancel={() => {}}
      {...(aProvider
        ? { remoteProvider: { choice: { providerId: 'p', metadataUrl: 'http://x/' }, frame: null } }
        : {})}
    />,
  );
const tabs = () =>
  screen.queryAllByRole('tab').map((t) => [t.textContent, t.getAttribute('aria-selected')]);

describe('Choose Symbol with ZIRO Parts', () => {
  it('opens on KiCad, with ZIRO Parts second and not built yet', () => {
    open(true);
    expect(tabs()).toEqual([
      ['KiCad', 'true'],
      ['ZIRO Parts', 'false'],
    ]);
    expect(screen.queryByTestId('kicad')).not.toBeNull();
    expect(screen.queryByTestId('ziro')).toBeNull();
  });

  it('builds ZIRO Parts when its tab is opened, and opens on the tab used last', () => {
    open(true);
    fireEvent.click(screen.getByRole('tab', { name: 'ZIRO Parts' }));
    expect(screen.queryByTestId('ziro')).not.toBeNull();
    cleanup();
    open(true);
    expect(tabs()[1]).toEqual(['ZIRO Parts', 'true']);
    expect(screen.queryByTestId('ziro')).not.toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'KiCad' }));
    cleanup();
    open(true);
    expect(tabs()[0]).toEqual(['KiCad', 'true']);
    expect(screen.queryByTestId('ziro')).toBeNull();
  });

  it('keeps one size and place while the tabs are switched', () => {
    open(true);
    const box = () => screen.getByRole('dialog').getAttribute('style');
    const kicad = box();
    expect(kicad).toContain('1120px');
    fireEvent.click(screen.getByRole('tab', { name: 'ZIRO Parts' }));
    expect(box()).toBe(kicad);
    fireEvent.click(screen.getByRole('tab', { name: 'KiCad' }));
    expect(box()).toBe(kicad);
  });

  it("is KiCad's dialog, with no tabs, without a provider", () => {
    open(false);
    expect(tabs()).toEqual([]);
    expect(screen.queryByTestId('kicad')).not.toBeNull();
  });
});

describe('a long wxDataViewCtrl draws the rows in view', () => {
  const rows = (aCount: number) =>
    render(
      <DataViewCtrl
        columns={['Part']}
        rowCount={aCount}
        cell={(r) => `part ${r}`}
        selection={null}
        onSelect={() => {}}
        ariaLabel="list"
      />,
    ).container.querySelectorAll('tr[data-row]').length;

  it('every row of a short list, a screenful of a long one', () => {
    expect(rows(200)).toBe(200);
    cleanup();
    expect(rows(8437)).toBeLessThan(100);
  });
});
