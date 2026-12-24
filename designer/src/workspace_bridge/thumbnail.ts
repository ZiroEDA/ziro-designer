// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * A project's picture, for a page that lists projects: its board as the 3D viewer draws it,
 * tilted the way a board is held up to look at it, drawn off screen on this page and handed back
 * as a jpeg. The viewer is the editor's own (3d-viewer/pcb3d.ts) with the board's stackup colours
 * and its 3D models, so the picture is the board the 3D view shows; only the background is the
 * asking page's - the colour it sits on, which that page names - and the navigator is left out.
 *
 * This page shares its thread with the page that embeds it (the two are one site, so the browser
 * keeps them in one process), so every stage here hands the thread back before the next, behind
 * whatever that page has to do: a picture drawn in one go froze the Workspace for half a second,
 * every click and scroll with it.
 */
import { EMBEDDED_FILES } from '@ziroeda/common/embedded_files.js';
import { parseColor4d } from '@ziroeda/common/gal/color4d.js';
import type { Viewer3D } from '@ziroeda/3d-viewer/viewer3d_types.js';
import type { BOARD } from '@ziroeda/pcbnew/board.js';
import { yieldToBackground } from '@ziroeda/common/yield_to_event_loop.js';
import { ParseBoardAsync } from '@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js';
import { listProjectFiles, readProjectFile } from '../home/projectStore.js';
import { MODELS3D_HOST } from '../libraryHosts.js';
import { pickDocuments } from './preview.js';

/** The model files a project may carry beside its board, read as text as the 3D frame reads them. */
const MODEL_FILE = /\.(wrl|step|stp)$/i;
/** How long the models may take: a slow fetch gives a picture without them, not none. */
const MODELS_WAIT_MS = 25_000;
/**
 * The tilt: the camera turned down about the board's X axis, and around a little about Z, so
 * the board shows its face, its thickness and its parts' heights at once.
 */
const TILT_X_DEG = 38;
const TURN_Z_DEG = 18;

/** One picture at a time: each holds a WebGL context and a board's meshes. */
let queue: Promise<unknown> = Promise.resolve();

export function projectThumbnail(
  id: string,
  width: number,
  height: number,
  /** The asking page's colour, `#rrggbb`, behind the board top and bottom alike. */
  background?: string,
): Promise<string | null> {
  const run = queue.then(() => draw(id, width, height, background));
  queue = run.catch(() => undefined);
  return run;
}

async function draw(
  id: string,
  width: number,
  height: number,
  background: string | undefined,
): Promise<string | null> {
  const files = (await listProjectFiles(id)) ?? [];
  const { board: name } = pickDocuments(files.map((f) => f.name));
  if (!name) return null;
  const bytes = await readProjectFile(id, name);
  if (!bytes) return null;
  // A board with a model inside it is read with the zstd codec (see preview.ts).
  await EMBEDDED_FILES.InitCodec().catch(() => undefined);
  // Read between the board's items, in slices: a board's text alone was the longest stall.
  const board = await ParseBoardAsync(new TextDecoder().decode(bytes), yieldToBackground);
  if (!board) return null;
  // A board with nothing on it - a new project's, until something is placed - draws as the page's
  // colour alone. That is no picture, so the page shows its default board, as for no board at all.
  if (isBare(board)) return null;
  const decoder = new TextDecoder();
  const models = (
    await Promise.all(
      files
        .filter((f) => MODEL_FILE.test(f.name))
        .map(async (f) => {
          const b = await readProjectFile(id, f.name);
          return b ? { name: f.name, text: decoder.decode(b) } : null;
        }),
    )
  ).filter((f): f is { name: string; text: string } => f !== null);

  const [{ mount3DViewer }, { stackupColors }] = await Promise.all([
    import('@ziroeda/3d-viewer/pcb3d.js'),
    import('@ziroeda/3d-viewer/board_adapter_colors.js'),
  ]);
  await yieldToBackground();
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;pointer-events:none;`;
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  let viewer: Viewer3D | null = null;
  try {
    viewer = mount3DViewer(
      host,
      board,
      models,
      stackupColors(board.GetDesignSettings().GetStackupDescriptor()),
      {
        showNavigator: false,
        ...(background
          ? {
              layerColors: new Map([
                ['LAYER_3D_BACKGROUND_TOP', parseColor4d(background)],
                ['LAYER_3D_BACKGROUND_BOTTOM', parseColor4d(background)],
              ]) as never,
            }
          : {}),
      },
      MODELS3D_HOST,
    );
    if (!viewer) return null;
    const v = viewer;
    let timer = 0;
    await Promise.race([
      v.ready(),
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, MODELS_WAIT_MS);
      }),
    ]);
    window.clearTimeout(timer);
    v.setCamera({ animationEnabled: false, rotationIncrement: TILT_X_DEG });
    v.rotate('x', true);
    v.setCamera({ rotationIncrement: TURN_Z_DEG });
    v.rotate('z', false);
    // The 3D frame's own first framing: one step in (1.26x) cuts a tilted board's corners off.
    await yieldToBackground();
    const png = await v.snapshot();
    return png ? await toJpeg(png, width, height) : null;
  } finally {
    viewer?.dispose();
    host.remove();
  }
}

/** No footprint, track, zone or drawing on any layer: nothing the 3D view would draw. */
function isBare(board: BOARD): boolean {
  return (
    board.Footprints().length === 0 &&
    board.Tracks().length === 0 &&
    board.Zones().length === 0 &&
    board.Drawings().length === 0
  );
}

/** The snapshot, at the device's pixel ratio, scaled to the size asked for as a jpeg. */
async function toJpeg(png: Blob, width: number, height: number): Promise<string | null> {
  const img = await createImageBitmap(png);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d');
  if (!g) return null;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, width, height);
  img.close();
  return c.toDataURL('image/jpeg', 0.85);
}
