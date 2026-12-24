// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `PANEL_SYMBOL_CHOOSER::constructRightPanel` (panel_symbol_chooser.cpp:369-397): the symbol
 * preview, the footprint selector and the footprint preview, one above the other.
 *
 * ZIRO: the ZIRO Parts tab's copy of that column - the same preview widgets, and a third pane, the
 * footprint chooser's 3D preview of the footprint shown above it. KiCad's own tab keeps its two
 * previews (panel_symbol_chooser.tsx). The sizer's proportions are 11 for the symbol and 10 for the
 * footprint; the 3D pane takes another 10.
 */
import type { JSX } from 'react';
import type { LibSymbol } from '../types.js';
import type { FOOTPRINT_SOURCE, PANEL_SYMBOL_CHOOSER_APP } from './panel_symbol_chooser.js';

export function SymbolChooserRightPanel({
  app,
  symbol,
  unit,
  symbolStatus,
  footprint,
  footprintStatus,
  footprintSource,
  width,
}: {
  app: PANEL_SYMBOL_CHOOSER_APP;
  symbol: LibSymbol | null;
  unit: number;
  symbolStatus: string;
  /** What the footprint and 3D previews draw; '' for none. */
  footprint: string;
  footprintStatus: string;
  /** Where \a footprint is read from when it is not in the libraries. */
  footprintSource?: FOOTPRINT_SOURCE;
  /** The splitter's sash position. */
  width: number;
}): JSX.Element {
  return (
    <div className="ze-chooser-right" style={{ width, flex: 'none' }}>
      <div className="ze-chooser-preview">
        <app.SymbolPreviewWidget symbol={symbol} unit={unit} statusText={symbolStatus} />
      </div>
      <div className="ze-chooser-fppreview">
        <app.FootprintPreviewWidget
          footprint={footprint}
          statusText={footprintStatus}
          {...(footprintSource ? { source: footprintSource } : {})}
        />
      </div>
      <div className="ze-chooser-fppreview">
        <app.FootprintPreview3DWidget
          footprint={footprint}
          {...(footprintSource ? { source: footprintSource } : {})}
        />
      </div>
    </div>
  );
}
