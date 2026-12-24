// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * `PANEL_SYMBOL_CHOOSER_APP`'s one answer: what the symbol chooser panel
 * (`eeschema/widgets/panel_symbol_chooser.tsx`) reaches in the app. Both of
 * its hosts — the Place Symbol dialog and `SYMBOL_CHOOSER_FRAME` — pass this.
 */
import { lazy, Suspense } from 'react';
import type { PANEL_SYMBOL_CHOOSER_APP } from '@ziroeda/eeschema/widgets/panel_symbol_chooser.js';
import { settings } from '../../prefs/settings.js';
import { FootprintPreviewWidget } from '@ziroeda/common/widgets/footprint_preview_widget.js';
import { filterFootprints } from '@ziroeda/pcbnew/pcbnew.js';
import { loadFootprintIndex } from '../../widgets/footprint_list.js';
import { PCB_FOOTPRINT_PREVIEW_PANEL } from '../pcb/footprint_preview_panel.js';
import {
  libraryLoaded,
  loadedLibraryItems,
  loadIndex,
  loadSymbol,
  powerSymbolTest,
  preloadLibraryItems,
} from './symbols/index.js';
import { SymbolPreviewWidget } from './widgets/symbol_preview_widget.js';
import { footprintLookup, type FOOTPRINT_LOOKUP } from '../../widgets/footprint_source.js';

/**
 * The footprint chooser's 3D preview, loaded the first time a chooser shows it: it brings the
 * board model and the 3D viewer, which a schematic that never opens the chooser does not pay for.
 */
const FootprintPreview3DLazy = lazy(async () => {
  const { FootprintPreview3D, useFootprintHolderBoard } = await import(
    '../../widgets/footprint_preview_3d.js'
  );
  return {
    default: ({ footprint, lookup }: { footprint: string; lookup: FOOTPRINT_LOOKUP }) => (
      <FootprintPreview3D board={useFootprintHolderBoard(footprint, lookup)} />
    ),
  };
});

export const SYMBOL_CHOOSER_APP: PANEL_SYMBOL_CHOOSER_APP = {
  settings,
  loadIndex,
  preloadLibraryItems,
  loadSymbol,
  libraryLoaded,
  loadedLibraryItems,
  powerSymbolTest,
  filterFootprints: (request) =>
    loadFootprintIndex().then((index) => filterFootprints(index, request)),
  FootprintPreviewWidget: ({ source, ...props }) => (
    <FootprintPreviewWidget
      panel={PCB_FOOTPRINT_PREVIEW_PANEL}
      {...props}
      {...(source ? { resolve: footprintLookup(source) } : {})}
    />
  ),
  FootprintPreview3DWidget: ({ footprint, source }) => (
    <Suspense fallback={null}>
      <FootprintPreview3DLazy footprint={footprint} lookup={footprintLookup(source)} />
    </Suspense>
  ),
  SymbolPreviewWidget: (props) => <SymbolPreviewWidget {...props} />,
};
