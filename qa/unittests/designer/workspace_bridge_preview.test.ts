// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The workspace's project pictures (designer/src/workspace_bridge/preview.ts): which files stand
 * for the project, and that each is drawn by the plotter File > Plot uses. The file choice is
 * pinned case by case; the drawings are checked against what only that file contains.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  boardSvg,
  pickDocuments,
  schematicSvg,
} from '@ziroeda/designer/src/workspace_bridge/preview.js';

const DATA = resolve(__dirname, '../../data');

describe('pickDocuments', () => {
  it('takes the files named after the project, as the project manager opens them', () => {
    expect(
      pickDocuments([
        'aaa.kicad_sch',
        'led.kicad_pro',
        'led.kicad_sch',
        'aaa.kicad_pcb',
        'led.kicad_pcb',
      ]),
    ).toEqual({ schematic: 'led.kicad_sch', board: 'led.kicad_pcb' });
  });

  it('falls back to the first top-level file when none is named after the project', () => {
    expect(pickDocuments(['led.kicad_pro', 'zeta.kicad_pcb', 'beta.kicad_pcb'])).toEqual({
      schematic: null,
      board: 'beta.kicad_pcb',
    });
    expect(pickDocuments(['only.kicad_sch'])).toEqual({ schematic: 'only.kicad_sch', board: null });
  });

  it('never takes a file from a sub-folder', () => {
    expect(
      pickDocuments([
        'led.kicad_pro',
        'led-backups/led.kicad_pcb',
        'libs/part.kicad_sch',
        'sub/led.kicad_sch',
      ]),
    ).toEqual({ schematic: null, board: null });
  });
});

describe('the drawings', () => {
  it('draws the schematic as a full KiCad sheet', () => {
    const text = readFileSync(resolve(DATA, 'eeschema/plot_sheet/sheet.kicad_sch'), 'utf8');
    const svg = schematicSvg(text, 'sheet.kicad_sch');
    expect(svg).toMatch(/^<\?xml/);
    expect(svg).toContain('<svg');
    // The page is filled with the KiCad Default theme's schematic background, rgb(245, 244, 239)
    // (builtin_color_themes.h), so the sheet reads as paper on the workspace's dark page.
    expect(svg).toContain('fill:#F5F4EF;');
  });

  it('draws the board cropped to its outline', () => {
    const text = readFileSync(resolve(DATA, 'pcbnew/plot/gerber_oracle.kicad_pcb'), 'utf8');
    const svg = boardSvg(text, 'gerber_oracle.kicad_pcb');
    expect(svg).toMatch(/^<\?xml/);
    const box = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    expect(box).not.toBeNull();
    // Fit-to-board: far smaller than the A4 page (297 x 210 mm) the board sits on.
    expect(Number(box![3])).toBeLessThan(200);
    expect(svg).toContain('<path');
  });

  it('says why a broken file cannot be drawn instead of drawing nothing', () => {
    expect(() => boardSvg('(kicad_pcb (version 2026', 'broken.kicad_pcb')).toThrow();
  });
});
