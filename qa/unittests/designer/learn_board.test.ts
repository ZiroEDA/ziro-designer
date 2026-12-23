// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * What the Learn guide tells a course page: the summary of a board (learn_board.ts) and the
 * controls it finds by what they say (learn_targets.ts).
 */
import { PCB_IU_PER_MM } from '@ziroeda/common/eda_units.js';
import { NETCLASS } from '@ziroeda/common/netclass.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { summariseBoard } from '@ziroeda/designer/src/learn/learn_board.js';
import { longestRun, summariseSchematic } from '@ziroeda/designer/src/learn/learn_host.js';
import { parse } from '@ziroeda/sexpr';
import { readSchematic } from '@ziroeda/eeschema';
import { findTarget, readTargets } from '@ziroeda/designer/src/learn/learn_targets.js';
import { ParseBoard as parseBoard } from '@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js';

/** Two parts of two pads, 10 mm apart, joined pad 2 to pad 1; in a 40 x 20 board with a hole. */
const part = (ref: string, x: number, a: string, b: string, turn = 0) => `
  (footprint "T:P" (layer "F.Cu") (uuid "00000000-0000-4000-8000-0000000000${ref === 'R1' ? '01' : '02'}") (at ${x} 110 ${turn})
    (property "Reference" "${ref}" (at 0 0) (layer "F.SilkS"))
    (fp_rect (start -2 -1) (end 2 1) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))
    (pad "1" smd rect (at -1 0) (size 0.8 0.8) (layers "F.Cu") (net "${a}"))
    (pad "2" smd rect (at 1 0) (size 0.8 0.8) (layers "F.Cu") (net "${b}")))`;
const EDGE = `
  (gr_rect (start 100 100) (end 140 120) (stroke (width 0.05) (type solid)) (fill no) (layer "Edge.Cuts"))
  (gr_circle (center 104 104) (end 106 104) (stroke (width 0.05) (type solid)) (fill no) (layer "Edge.Cuts"))`;
const ParseBoard = (text: string) => {
  const b = parseBoard(text);
  b.BuildConnectivity();
  return b;
};
const board = (body: string) =>
  ParseBoard(`(kicad_pcb (version 20251028) (generator "pcbnew") (general (thickness 1.6)) (paper "A4")
  (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (5 "F.SilkS" user "F.Silkscreen") (25 "Edge.Cuts" user) (31 "F.CrtYd" user))
  ${body})`);
const TRACK = `(segment (start 111 110) (end 119 110) (width 0.2) (layer "F.Cu") (net "B"))`;

describe('summariseBoard', () => {
  it('gives places in mm, the closed edge, its hole and what is inside it', () => {
    const s = summariseBoard(
      board(part('R1', 110, 'A', 'B') + part('R2', 160, 'B', 'C', 180) + EDGE),
      false,
    );
    expect(s.outline).toEqual({ x: 100, y: 100, w: 40, h: 20 });
    expect(s.holes).toEqual([{ x: 104, y: 104, r: 2 }]);
    expect(s.edges).toBe(2);
    const [r1, r2] = ['R1', 'R2'].map((r) => s.parts.find((p) => p.ref === r)!);
    expect(r1).toMatchObject({ x: 110, y: 110, angle: 0, inside: true });
    // The courtyard, which takes in half the width of its line at each end.
    expect(r1!.box.w).toBeCloseTo(4, 0);
    expect(r1!.box.h).toBeCloseTo(2, 0);
    expect(r2).toMatchObject({ x: 160, angle: 180, inside: false });
  });

  it('gives the rules set for the board, before any part is on it', () => {
    const b = board('');
    const bds = b.GetDesignSettings();
    bds.m_MinClearance = 0.2 * PCB_IU_PER_MM;
    bds.m_TrackWidthList = [0.3 * PCB_IU_PER_MM];
    const power = new NETCLASS('Power', false);
    power.SetTrackWidth(0.5 * PCB_IU_PER_MM);
    bds.m_NetSettings.SetNetclass('Power', power);
    bds.m_NetSettings.SetNetclass('Bare', new NETCLASS('Bare', false));
    bds.m_NetSettings.SetNetclassPatternAssignment('/VBAT', 'Power');
    expect(summariseBoard(b, false).rules).toEqual({
      clearance: 0.2,
      widths: [0.3],
      classes: [
        { name: 'Power', track: 0.5 },
        { name: 'Bare', track: null },
      ],
      assigned: [{ net: '/VBAT', to: 'Power' }],
    });
  });

  it('has no outline, and nothing inside, while the edge is open', () => {
    const s = summariseBoard(
      board(
        `${part('R1', 110, 'A', 'B')}(gr_line (start 100 100) (end 140 100) (stroke (width 0.05) (type solid)) (layer "Edge.Cuts"))`,
      ),
      false,
    );
    expect(s.outline).toBeNull();
    expect(s.edges).toBe(1);
    expect(s.parts[0]!.inside).toBe(false);
  });

  it('does not count a part that hangs over the edge as inside', () => {
    const s = summariseBoard(board(part('R1', 139, 'A', 'B') + EDGE), false);
    expect(s.parts[0]!.inside).toBe(false);
  });

  it('has no outline when the edges make two boards', () => {
    const two = `(gr_rect (start 150 100) (end 160 120) (stroke (width 0.05) (type solid)) (fill no) (layer "Edge.Cuts"))`;
    expect(summariseBoard(board(EDGE + two), false).outline).toBeNull();
  });

  it('joins two pads only once copper does', () => {
    const parts = part('R1', 110, 'A', 'B') + part('R2', 120, 'B', 'C');
    const before = summariseBoard(board(parts), false);
    expect(before.joined.some((g) => g.length > 1)).toBe(false);
    expect(before.unrouted).toBe(1);
    const after = summariseBoard(board(parts + TRACK), false);
    expect(after.joined.find((g) => g.includes('R1.2'))?.sort()).toEqual(['R1.2', 'R2.1']);
    expect(after.unrouted).toBe(0);
    expect(after.tracks).toBe(1);
  });

  it('reports text with its layer', () => {
    const s = summariseBoard(
      board(
        `(gr_text "ME" (at 105 118) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.1))))`,
      ),
      false,
    );
    expect(s.texts).toEqual([{ text: 'ME', layer: 'F.Silkscreen', x: 105, y: 118 }]);
  });
});

describe('the nets of a board', () => {
  it('gives each net the track width of its own class', () => {
    const b = board(part('R1', 110, 'A', 'B'));
    const power = new NETCLASS('Power', false);
    power.SetTrackWidth(0.5 * PCB_IU_PER_MM);
    [...b.GetNetInfo()].find((n) => n.GetNetname() === 'B')!.SetNetClass(power);
    const track = (name: string) =>
      summariseBoard(b, false).nets.find((n) => n.name === name)?.track;
    expect(track('B')).toBeCloseTo(0.5);
    expect(track('A')).toBeCloseTo(0.2);
    expect(summariseBoard(b, false).nets).toHaveLength(2);
  });
});

describe('summariseSchematic', () => {
  it('reports drawn boxes from any corner, free text and the title block, in mm', () => {
    const doc = readSchematic(
      parse(`(kicad_sch (version 20250114) (generator "eeschema") (paper "A4")
      (title_block (title "LED keychain") (date "2026-12-23") (rev "1") (company "Me"))
      (lib_symbols)
      (rectangle (start 50 60) (end 20 10) (stroke (width 0) (type default)) (fill (type none)))
      (text "Power" (at 25 15 0) (effects (font (size 1.27 1.27))))
      (label "GND" (at 30 30 0) (effects (font (size 1.27 1.27)))))`),
    );
    const s = summariseSchematic(doc, 'a.kicad_sch');
    expect(s.boxes).toEqual([{ x: 20, y: 10, w: 30, h: 50 }]);
    expect(s.texts).toEqual([{ text: 'Power', x: 25, y: 15 }]);
    expect(s.labels).toEqual(['GND']);
    expect(s.title).toEqual({ title: 'LED keychain', date: '2026-12-23', rev: '1', company: 'Me' });
  });
});

describe('longestRun', () => {
  type P = { x: number; y: number };
  const w = (a: number, b: number, c: number, d: number): [P, P] => [
    { x: a, y: b },
    { x: c, y: d },
  ];
  it('follows the wire from the pin and picks its longest level piece', () => {
    const wires = [w(0, 0, 0, 50), w(20, 50, 0, 50), w(20, 50, 25, 50), w(0, 90, 99, 90)];
    expect(longestRun(wires, { x: 0, y: 0 })).toEqual(wires[1]);
  });
  it('takes an upright one when nothing is level, and none where no wire starts', () => {
    expect(longestRun([w(0, 0, 0, 5)], { x: 0, y: 0 })).toEqual(w(0, 0, 0, 5));
    expect(longestRun([w(0, 0, 0, 5)], { x: 3, y: 3 })).toBeNull();
  });
});

describe('controls named by what they say', () => {
  beforeEach(() => {
    HTMLElement.prototype.checkVisibility = function (this: HTMLElement) {
      return !this.closest('[hidden]');
    };
    document.body.innerHTML = `<div id="root">
      <div class="ze-layer-row active">F.Cu</div><div class="ze-layer-row">Edge.Cuts</div></div>
      <div role="dialog" aria-label="Old" hidden><button>Plot</button></div>
      <div role="dialog" aria-label="Plot"><p style="display: none">log</p><button role="tab">Export</button><button id="b">Export</button>
      <button id="off" disabled>Plot</button><label id="l"><input type="checkbox" checked id="c">Keep tabs</label></div>
      <div role="dialog" aria-label="Setup"><div class="ze-tree-item">Sizes</div>
      <div class="ze-tree-item active">Net Classes</div><button aria-label="Add netclass" id="add"></button>
      <table aria-label="Netclasses"><thead><tr><th>Name</th><th>Clearance</th><th>Track Width</th></tr></thead>
      <tbody><tr><td>Power</td><td></td><td id="w">0.5</td></tr><tr><td>Default</td><td>0.2</td><td>0.3</td></tr></tbody></table></div>`;
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('finds a dialog, its button rather than its tab, a box by its label and a layer row', () => {
    expect(findTarget('dialog:Plot')).toHaveLength(1);
    expect(findTarget('dialog:Old')).toHaveLength(0);
    expect(findTarget('button:Plot|Export').map((e) => e.id)).toEqual(['b']);
    expect(findTarget('button:Old|Plot')).toHaveLength(0);
    expect(findTarget('field:Plot|Keep tabs').map((e) => e.id)).toEqual(['c']);
    expect(findTarget('layer:Edge.Cuts')).toHaveLength(1);
  });

  it('finds a settings page, a picture button, and a grid cell by its row and column', () => {
    expect(findTarget('page:Setup|Net Classes')).toHaveLength(1);
    expect(findTarget('button:Setup|Add netclass').map((e) => e.id)).toEqual(['add']);
    expect(findTarget('cell:Setup|Netclasses|Power|Track Width').map((e) => e.id)).toEqual(['w']);
    expect(findTarget('cell:Setup|Netclasses|Nope|Track Width')).toHaveLength(0);
    expect(findTarget('cell:Setup|Netclasses|Power|Nope')).toHaveLength(0);
    const read = readTargets([
      'page:Setup|Net Classes',
      'page:Setup|Sizes',
      'grid:Setup|Netclasses',
    ]);
    expect(read['page:Setup|Net Classes']?.on).toBe(true);
    expect(read['page:Setup|Sizes']?.on).toBe(false);
    expect(read['grid:Setup|Netclasses']?.value).toBe('Power\t\t0.5\nDefault\t0.2\t0.3');
  });

  it('reads what is watched, and nothing named that is not', () => {
    expect(readTargets()).toEqual({});
    const watch = ['button:Plot|Plot', 'field:Plot|Keep tabs', 'layer:F.Cu', 'dialog:Old'];
    expect(readTargets(watch)).toMatchObject({
      'button:Plot|Plot': { on: false, disabled: true, value: 'Plot' },
      'field:Plot|Keep tabs': { on: true },
      'layer:F.Cu': { on: true, value: 'F.Cu' },
    });
    expect(readTargets(watch)['dialog:Old']).toBeUndefined();
    const shown = readTargets(['dialog:Plot'])['dialog:Plot']?.value;
    expect(shown).toContain('Keep tabs');
    expect(shown).not.toContain('log');
  });

  it('reads the chosen line of a list box, not the choices it keeps hidden for their width', () => {
    document.body.innerHTML =
      '<span data-guide="track-width"><button class="ze-combo"><span class="ze-combo-shown">Track: use netclass width</span><span class="ze-combo-ghost">Track: 0.300 mm</span></button></span>';
    vi.spyOn(HTMLElement.prototype, 'checkVisibility').mockReturnValue(true);
    expect(readTargets(['pcb.trackWidth'])['pcb.trackWidth']?.value).toBe(
      'Track: use netclass width',
    );
  });
});
