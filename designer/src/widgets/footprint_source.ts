// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The footprint lookup a preview uses (`FOOTPRINT_PREVIEW_PANEL_BASE::resolve`), with a
 * `FOOTPRINT_SOURCE` in front of it: the source's footprint is parsed from its file, every other
 * one comes from the footprint libraries as usual. One lookup per source, so a preview's effect
 * that depends on it does not rerun on every render.
 */
import { EMBEDDED_FILES } from '@ziroeda/common/embedded_files.js';
import type { FOOTPRINT } from '@ziroeda/pcbnew/footprint.js';
import type { FOOTPRINT_SOURCE } from '@ziroeda/eeschema/widgets/panel_symbol_chooser.js';
import { PCB_FOOTPRINT_PREVIEW_PANEL } from '../editors/pcb/footprint_preview_panel.js';

export type FOOTPRINT_LOOKUP = (aLibId: string) => Promise<FOOTPRINT | null>;

const s_lookups = new WeakMap<FOOTPRINT_SOURCE, FOOTPRINT_LOOKUP>();

/** A fresh copy each call, as the libraries' lookup gives: a holder board takes ownership. */
async function parseSource(aSource: FOOTPRINT_SOURCE): Promise<FOOTPRINT | null> {
  const text = await aSource.text();
  if (!text) return null;
  const { ParseFootprintFile } = await import(
    '@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js'
  );
  // a footprint that carries its 3D model has it compressed
  await EMBEDDED_FILES.InitCodecFor(text);
  try {
    return ParseFootprintFile(text, aSource.libId);
  } catch {
    return null;
  }
}

export function footprintLookup(aSource?: FOOTPRINT_SOURCE): FOOTPRINT_LOOKUP {
  if (!aSource) return PCB_FOOTPRINT_PREVIEW_PANEL.resolve;
  let lookup = s_lookups.get(aSource);
  if (!lookup) {
    lookup = (aLibId) =>
      aLibId === aSource.libId ? parseSource(aSource) : PCB_FOOTPRINT_PREVIEW_PANEL.resolve(aLibId);
    s_lookups.set(aSource, lookup);
  }
  return lookup;
}
