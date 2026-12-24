// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * A footprint that carries its 3D model inside it, read by a preview before any board was opened:
 * the zstd codec is not loaded yet, and the preview said "Footprint not found.".
 * Its own file, so that nothing before it in the run has loaded the codec.
 */
import { EMBEDDED_FILES } from '@ziroeda/common/embedded_files.js';
import { mountComponents } from '@ziroeda/3d-viewer/component3d.js';
import { BOARD } from '@ziroeda/pcbnew/board.js';
import { footprintLookup } from '@ziroeda/designer/src/widgets/footprint_source.js';
import { expect, it } from 'vitest';

// a VRML box, zstd-compressed and base64-encoded as KiCad's writer does, with its SHA-256
const DATA = 'KLUv/SA2sQEAI1ZSTUwgVjIuMCB1dGY4ClNoYXBlIHsgZ2VvbWV0cnkgQm94IHsgc2l6ZSAxIDEgMSB9IH0K';
const SUM = 'b06eb69af003e2a1cc0e70e8833473a5dff8f0a4487d65fb96a5e79cc6e1b179';
const FP = `(footprint "F" (version 20241229) (generator "t") (layer "F.Cu")
  (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))
  (embedded_files (file (name "m.wrl") (type model) (data |${DATA}|) (checksum "${SUM}")))
  (model "kicad-embed://m.wrl" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0))))`;

const FRAME = { scale: 1e-6, zTopFront: 0, zTopBack: 0, modelUnitToWorld: 1 };

it('is read, and the 3D view draws the model inside it', async () => {
  expect(EMBEDDED_FILES.CodecReady()).toBe(false);
  const fp = await footprintLookup({ libId: 'ziro:F', text: async () => FP })('ziro:F');
  expect(fp?.Pads()).toHaveLength(1);

  const board = new BOARD();
  board.Add(fp!);
  const children: { visible: boolean }[] = [];
  const scene = { add: (o: { visible: boolean }) => children.push(o), remove: () => undefined };
  const mounted = mountComponents(scene as never, board, FRAME, '');
  await mounted.ready;
  expect(children).toHaveLength(1);
  mounted.dispose();
}, 60000);
