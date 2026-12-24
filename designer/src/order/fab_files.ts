// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * What a manufacturer is sent, made in one step: the Gerbers and Excellon drill files the Plot and
 * Drill dialogs write, with the settings fabs ask KiCad users for - Protel extensions, 4.6 mm,
 * plated and non-plated holes in their own files - whatever the board's own plot settings are,
 * and without changing them.
 */
import { zipSync } from 'fflate';
import { pcbIUScale } from '@ziroeda/common/eda_units.js';
import { PCB_LAYER_ID } from '@ziroeda/common/layer_id.js';
import { LSET } from '@ziroeda/common/lset.js';
import { PLOT_FORMAT } from '@ziroeda/common/plotters/plotter.js';
import { SHAPE_POLY_SET } from '@ziroeda/kimath/src/geometry/shape_poly_set.js';
import type { BOARD } from '@ziroeda/pcbnew/board.js';
import { EXCELLON_WRITER } from '@ziroeda/pcbnew/exporters/gendrill_excellon_writer.js';
import { ZEROS_FMT } from '@ziroeda/pcbnew/exporters/gendrill_writer_base.js';
import { DRILL_MARKS, PCB_PLOT_PARAMS } from '@ziroeda/pcbnew/pcb_plot_params.js';
import { PCB_PLOTTER } from '@ziroeda/pcbnew/pcb_plotter.js';

/** The board as a manufacturer prices it. */
export interface BOARD_FACTS {
  widthMm: number;
  heightMm: number;
  layers: number;
}

/**
 * The size of the board's outline and its copper layers; null when Edge.Cuts is not a closed
 * outline. The outline, not GetBoardEdgesBoundingBox: that box includes the width of the drawn
 * line and answers 100 x 100 mm for a board that has none.
 */
export function boardFacts(aBoard: BOARD): BOARD_FACTS | null {
  const outline = new SHAPE_POLY_SET();

  if (!aBoard.GetBoardPolygonOutlines(outline, false) || outline.OutlineCount() === 0) return null;

  const box = outline.BBox();
  const mm = (aIu: number): number => Math.round(pcbIUScale.iuToMM(aIu) * 100) / 100;

  return {
    widthMm: mm(box.GetWidth()),
    heightMm: mm(box.GetHeight()),
    layers: aBoard.GetCopperLayerCount(),
  };
}

const TECH_LAYERS = [
  PCB_LAYER_ID.F_Mask,
  PCB_LAYER_ID.B_Mask,
  PCB_LAYER_ID.F_SilkS,
  PCB_LAYER_ID.B_SilkS,
  PCB_LAYER_ID.F_Paste,
  PCB_LAYER_ID.B_Paste,
  PCB_LAYER_ID.Edge_Cuts,
];

/** `<name>.kicad_pcb` as the files are named after it. */
export const boardBaseName = (aFileName: string): string =>
  (aFileName.split(/[\\/]/).pop() ?? '').replace(/\.kicad_pcb$/i, '') || 'board';

/** The files, by name; throws when one could not be made, so a short set never leaves. */
export function fabFiles(aBoard: BOARD, aFileName: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const params = new PCB_PLOT_PARAMS();

  params.SetFormat(PLOT_FORMAT.GERBER);
  params.SetUseGerberProtelExtensions(true);
  params.SetUseGerberX2format(true);
  params.SetIncludeGerberNetlistInfo(false);
  params.SetGerberPrecision(6);
  params.SetCreateGerberJobFile(false);
  params.SetUseAuxOrigin(false);
  params.SetPlotFrameRef(false);
  params.SetDrillMarksType(DRILL_MARKS.NO_DRILL_SHAPE);

  const layers = LSET.AllCuMask().or(new LSET(TECH_LAYERS)).and(aBoard.GetEnabledLayers());
  const add = (aPath: string, aBytes: Uint8Array): void => {
    files.set(aPath.split('/').pop()!, aBytes);
  };

  // The files are named after BOARD::GetFileName.
  const oldName = aBoard.GetFileName();

  try {
    aBoard.SetFileName(`${boardBaseName(aFileName)}.kicad_pcb`);

    const { success } = new PCB_PLOTTER(aBoard, null, params).Plot(
      '',
      layers.UIOrder(),
      [],
      true,
      add,
    );

    if (!success) throw new Error('A Gerber file could not be made');

    const drill = new EXCELLON_WRITER(aBoard);
    drill.SetFormat(true, ZEROS_FMT.DECIMAL_FORMAT, 3, 3);
    drill.SetOptions(false, false, { x: 0, y: 0 }, false);
    drill.SetRouteModeForOvalHoles(true);
    drill.SetPageInfo(aBoard.GetPageSettings());
    drill.SetFileSink(add);

    if (!drill.CreateDrillandMapFilesSet('', true, false))
      throw new Error('A drill file could not be made');
  } finally {
    aBoard.SetFileName(oldName);
  }

  return files;
}

/** The one file to upload. */
export function fabZip(aBoard: BOARD, aFileName: string): { name: string; bytes: Uint8Array } {
  return {
    name: `${boardBaseName(aFileName)}-gerbers.zip`,
    bytes: zipSync(Object.fromEntries(fabFiles(aBoard, aFileName))),
  };
}
