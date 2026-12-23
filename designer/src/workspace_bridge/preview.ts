// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Pictures of a project for the account workspace: its root schematic and its board, drawn by
 * the same plotters File > Plot uses, so a preview is what `kicad-cli sch export svg` and
 * `kicad-cli pcb export svg` would print for that file - never a second renderer.
 *
 * Loaded only when the workspace asks for a preview (handlers.ts imports it on demand), so the
 * bridge page itself stays small.
 */
import { EMBEDDED_FILES } from '@ziroeda/common/embedded_files.js';
import { LSET } from '@ziroeda/common/lset.js';
import type { PCB_LAYER_ID } from '@ziroeda/common/layer_id.js';
import { PLOT_FORMAT } from '@ziroeda/common/plotters/plotter.js';
import { readSchematic } from '@ziroeda/eeschema';
import { sheetToSvg } from '@ziroeda/eeschema/sch_plotter.js';
import { KICAD_DEFAULT } from '@ziroeda/eeschema/sch_render_settings.js';
import type { BOARD } from '@ziroeda/pcbnew/board.js';
import { ParseBoard } from '@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js';
import { DRILL_MARKS, PCB_PLOT_PARAMS } from '@ziroeda/pcbnew/pcb_plot_params.js';
import { PCB_PLOTTER } from '@ziroeda/pcbnew/pcb_plotter.js';
import { parse } from '@ziroeda/sexpr';
import { listProjectFiles, readProjectFile } from '../home/projectStore.js';
import type { BridgeDocument, BridgePreview } from './protocol.js';

/**
 * Which schematic and which board stand for the project.
 *
 * KiCad's project manager opens `<project>.kicad_sch` and `<project>.kicad_pcb`, the files named
 * after the `.kicad_pro`. A project whose board was renamed, or that has no `.kicad_pro`, still
 * has a board worth showing, so the fallback is the first one at the top of the folder, by name.
 * Files in sub-folders are a library's or a backup's, never the project's own.
 */
export function pickDocuments(names: readonly string[]): {
  schematic: string | null;
  board: string | null;
} {
  const top = names.filter((n) => !n.includes('/')).sort();
  const pro = top.find((n) => n.endsWith('.kicad_pro'));
  const base = pro?.slice(0, -'.kicad_pro'.length);
  const pick = (ext: string): string | null => {
    const named = base !== undefined ? `${base}${ext}` : undefined;
    if (named !== undefined && top.includes(named)) return named;
    return top.find((n) => n.endsWith(ext)) ?? null;
  };
  return { schematic: pick('.kicad_sch'), board: pick('.kicad_pcb') };
}

/**
 * The root sheet as `kicad-cli sch export svg` draws it: KiCad's default (light) colour theme,
 * with its drawing sheet and its page background, so it reads as a sheet of paper on any page.
 * 1524 IU is the plot dialog's default "Minimum line width", the schematic's 6 mils.
 */
export function schematicSvg(text: string, fileName: string): string {
  const sch = { ...readSchematic(parse(text)), fileName };
  return sheetToSvg(
    sch,
    KICAD_DEFAULT,
    { color: true, drawingSheet: true, background: true, defaultPenIU: 1524, pageNumber: '1' },
    { fileName: fileName.replace(/\.kicad_sch$/, '.svg') },
  );
}

/**
 * The layers a board preview is drawn from, back to front: what you would see looking down on
 * the bare board - both copper layers, the top silkscreen, and the outline.
 */
export const PREVIEW_LAYERS = ['B.Cu', 'F.Cu', 'F.SilkS', 'Edge.Cuts'] as const;

/**
 * The board as `kicad-cli pcb export svg --mode-single --fit-page-to-board` draws it, in the
 * default colour theme. The CLI's own defaults (job_export_pcb_svg.cpp): scale 1, full drill
 * shapes, precision 4, no drawing sheet, references and values on.
 */
export function boardSvg(text: string, fileName: string): string {
  return plotBoardSvg(ParseBoard(text), fileName);
}

/**
 * A board already read, plotted as {@link boardSvg} plots one, on `layerNames` - the footprint
 * pictures (parts.ts) plot a board made for one footprint, as `fp export svg` does.
 */
export function plotBoardSvg(
  board: BOARD,
  fileName: string,
  layerNames: readonly string[] = PREVIEW_LAYERS,
): string {
  board.SetFileName(`/${fileName}`);

  const layers = layerNames.map((l) => LSET.NameToLayer(l) as PCB_LAYER_ID);
  const o = new PCB_PLOT_PARAMS();
  o.SetFormat(PLOT_FORMAT.SVG);
  o.SetScale(1);
  o.SetAutoScale(false);
  o.SetDrillMarksType(DRILL_MARKS.FULL_DRILL_SHAPE);
  o.SetSvgPrecision(4);
  o.SetSvgFitPageToBoard(true);
  o.SetUseAuxOrigin(false);
  o.SetPlotFrameRef(false);
  o.SetPlotReference(true);
  o.SetPlotValue(true);
  o.SetBlackAndWhite(false);
  o.SetMirror(false);
  o.SetNegative(false);
  o.SetLayerSelection(new LSET(layers));
  o.SetPlotOnAllLayersSequence([]);

  const out = new Map<string, Uint8Array>();
  const plotter = new PCB_PLOTTER(board, null, o);
  const { success } = plotter.Plot(
    `preview/${fileName.replace(/\.kicad_(pcb|mod)$/, '.svg')}`,
    layers,
    [],
    false,
    (path, bytes) => out.set(path, bytes),
    new Date(),
    { aOutputPathIsSingle: true },
  );
  const bytes = [...out.values()][0];
  if (!success || !bytes) throw new Error('The board could not be plotted.');
  return new TextDecoder().decode(bytes);
}

/** One document drawn, or the reason it could not be - one broken file never hides the other. */
function draw(file: string, text: string, plot: (t: string, f: string) => string): BridgeDocument {
  try {
    return { file, svg: plot(text, file) };
  } catch (e) {
    return { file, svg: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The last few previews, by project and by the files' own stamps: a project page opened twice
 * draws once, and any save changes a stamp, so a stale picture is never served.
 */
const cache = new Map<string, BridgePreview>();
const CACHE_SIZE = 6;

/** The preview of a project already on this device. */
export async function previewProject(id: string): Promise<BridgePreview> {
  const files = (await listProjectFiles(id)) ?? [];
  const picked = pickDocuments(files.map((f) => f.name));
  const stamp = (name: string | null): string => {
    const f = name ? files.find((x) => x.name === name) : undefined;
    return f ? `${f.name}:${f.size}:${f.modified}` : '-';
  };
  const key = `${id}|${stamp(picked.schematic)}|${stamp(picked.board)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const read = async (name: string): Promise<string | null> => {
    const bytes = await readProjectFile(id, name);
    return bytes ? new TextDecoder().decode(bytes) : null;
  };
  const doc = async (
    name: string | null,
    plot: (t: string, f: string) => string,
  ): Promise<BridgeDocument | null> => {
    if (!name) return null;
    const text = await read(name);
    return text === null ? null : draw(name, text, plot);
  };

  // A board or a schematic may carry embedded files (KiCad 9 on: 3D models, fonts, datasheets),
  // and reading one decompresses them with the zstd codec - a wasm module instantiated
  // asynchronously, which every other reader awaits first (pcbnew/files.ts, the render and DRC
  // workers). Not awaited here, a board with a model inside it was "could not be drawn:
  // EMBEDDED_FILES: InitCodec() has not completed". A codec that will not load is left to the
  // drawing that needs it to report; a file with nothing embedded draws without it.
  await EMBEDDED_FILES.InitCodec().catch(() => undefined);

  const preview: BridgePreview = {
    schematic: await doc(picked.schematic, schematicSvg),
    board: await doc(picked.board, boardSvg),
  };
  // Only a clean answer is kept: a failure may not last (a codec that did not load), and a kept
  // one would be served until the project next changes.
  if (!preview.schematic?.error && !preview.board?.error) cache.set(key, preview);
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return preview;
}
