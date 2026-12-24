// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The length tuning tools on live boards: GENERATOR_TOOL regenerating the
 * patterns KiCad saved, DRAWING_TOOL::PlaceTuningPattern drawing new ones, and
 * PCB_TUNING_PATTERN's edits. The boards are KiCad's own (qa/data/pcbnew), so
 * the copper and lengths expected here are the ones KiCad wrote.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PCB_LAYER_ID } from '@ziroeda/common/layer_id.js';
import { ACTIONS } from '@ziroeda/common/tool/actions.js';
import { EDIT_POINTS } from '@ziroeda/common/tool/edit_points.js';
import { RESET_REASON } from '@ziroeda/common/tool/tool_base.js';
import type { TOOL_ACTION } from '@ziroeda/common/tool/tool_action.js';
import { BUT_LEFT, TA_MOUSE_CLICK, TA_MOUSE_MOTION } from '@ziroeda/common/tool/tool_event.js';
import type { Vec2 } from '@ziroeda/kimath/src/math/vector2.js';
import type { BOARD } from '@ziroeda/pcbnew/board.js';
import { BOARD_COMMIT } from '@ziroeda/pcbnew/board_commit.js';
import {
  LENGTH_TUNING_MODE,
  PCB_TUNING_PATTERN,
} from '@ziroeda/pcbnew/generators/pcb_tuning_pattern.js';
import type { PCB_TRACK } from '@ziroeda/pcbnew/pcb_track.js';
import type { MeanderSettings } from '@ziroeda/pcbnew/router/pns_meander.js';
import type { PnsRouter } from '@ziroeda/pcbnew/router/pns_router.js';
import { DRAWING_TOOL } from '@ziroeda/pcbnew/tools/drawing_tool.js';
import { EDIT_TOOL } from '@ziroeda/pcbnew/tools/edit_tool.js';
import { GENERATOR_TOOL } from '@ziroeda/pcbnew/tools/generator_tool.js';
import { PCB_ACTIONS } from '@ziroeda/pcbnew/tools/pcb_actions.js';
import { mm, mouse, type TOOL_HARNESS, toolHarness } from '../support/pcb_tool_harness.js';
import { TEST_PCB_FRAME } from '../support/test_pcb_frame.js';

const DATA = new URL('../../../data/pcbnew/', import.meta.url);

class TUNING_FRAME extends TEST_PCB_FRAME {
  /** What OK on the properties dialog changes, or null for Cancel. */
  answer: Partial<MeanderSettings> | null = null;
  asked: MeanderSettings[] = [];
  warnings: string[] = [];

  override ShowTuningPatternPropertiesDialog(
    aSettings: MeanderSettings,
  ): Promise<MeanderSettings | null> {
    this.asked.push(aSettings);
    return Promise.resolve(this.answer && { ...aSettings, ...this.answer });
  }

  override ShowInfoBarWarning(aMsg: string): void {
    this.warnings.push(aMsg);
  }
}

type H = TOOL_HARNESS<TUNING_FRAME> & { gen: GENERATOR_TOOL };

function open(aName: string): H {
  let gen!: GENERATOR_TOOL;
  const h = toolHarness(
    readFileSync(new URL(`${aName}.kicad_pcb`, DATA), 'utf8'),
    (b) => new TUNING_FRAME(b),
    () => {
      gen = new GENERATOR_TOOL();
      return [new EDIT_TOOL(), new DRAWING_TOOL(), gen];
    },
  );
  h.mgr.ResetTools(RESET_REASON.MODEL_RELOAD);
  return Object.assign(h, { gen });
}

const patterns = (b: BOARD): PCB_TUNING_PATTERN[] =>
  b.Generators().filter((g) => g instanceof PCB_TUNING_PATTERN);
const pattern = (b: BOARD, aId = ''): PCB_TUNING_PATTERN =>
  patterns(b).find((g) => g.m_Uuid.startsWith(aId))!;
const members = (g: PCB_TUNING_PATTERN): PCB_TRACK[] => [
  ...(g.GetBoardItems() as unknown as Set<PCB_TRACK>),
];

/** Each member as "ends:width", order and direction aside. */
const copper = (g: PCB_TUNING_PATTERN): string[] =>
  members(g)
    .map((t) => {
      const ends = [t.GetStart(), t.GetEnd()].map((p) => `${p.x},${p.y}`).sort();
      return `${ends.join(' ')}:${t.GetWidth()}`;
    })
    .sort();
const length = (g: PCB_TUNING_PATTERN): number =>
  Math.round(members(g).reduce((s, t) => s + t.GetLength(), 0));

/** The value a pattern's status reads, in mm: "42.7173 mm (tuned)". */
const status = (g: PCB_TUNING_PATTERN): string =>
  (g as unknown as { m_tuningInfo: string }).m_tuningInfo;

const move = (h: H, p: Vec2): void => mouse(h, TA_MOUSE_MOTION, p);
const click = (h: H, p: Vec2): void => {
  move(h, p);
  mouse(h, TA_MOUSE_CLICK, p, BUT_LEFT);
};
const start = (h: H, a: TOOL_ACTION): void => {
  const evt = a.MakeEvent();
  evt.SetHasPosition(false);
  h.mgr.ProcessEvent(evt);
};
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('GENERATOR_TOOL::RegenerateAllOfType on the patterns KiCad saved', () => {
  it('a differential pair pattern comes back track for track', () => {
    const h = open('diff_pair_uncoupled_tuning_drc');
    const before = copper(pattern(h.board));

    expect(before).toHaveLength(40);
    h.mgr.RunAction(PCB_ACTIONS.regenerateAllTuning);

    expect(copper(pattern(h.board))).toEqual(before);
    // (last_tuning "42.7173 mm (tuned)")
    expect(status(pattern(h.board))).toBe('42.7173 mm (tuned)');
  });

  it('a single track pattern keeps its copper length and its verdict', () => {
    const h = open('tuning_generators_load_save');
    const before = length(pattern(h.board));

    h.mgr.RunAction(PCB_ACTIONS.regenerateAllTuning);

    expect(length(pattern(h.board))).toBe(before);
    // (last_tuning "75.9800 mm (too short)"), written by 7.99
    expect(status(pattern(h.board))).toMatch(/^75\.979\d mm \(too short\)$/);
  });

  it('every net of a matched group lands on its 76.2 mm target', () => {
    const h = open('issue22536');
    h.mgr.RunAction(PCB_ACTIONS.regenerateAllTuning);

    expect(patterns(h.board)).toHaveLength(4);
    for (const g of patterns(h.board)) expect(status(g)).toMatch(/^76\.(199|200)\d mm \(tuned\)$/);
  }, 30_000);

  it('a skew pattern brings the pair back level', () => {
    const h = open('test_proj');
    h.mgr.RunAction(PCB_ACTIONS.regenerateAllTuning);

    // (target_skew 0), within the micrometre the pattern allows either way
    expect(status(pattern(h.board, '0dd2756f'))).toMatch(/^-?\d\.\d+(e-\d+)? mm \(tuned\)$/);
    // Its neighbour's lane is already the longer one: taking copper out is not in a tuner's power.
    expect(status(pattern(h.board, 'a715d456'))).toMatch(/\(too long\)$/);
  });

  it('is one undo step, and redo hands the pattern its tracks back', () => {
    const h = open('diff_pair_uncoupled_tuning_drc');
    const g = pattern(h.board);

    h.sel.AddItemToSel(g, true);
    h.mgr.RunAction(ACTIONS.doDelete);
    expect(patterns(h.board)).toHaveLength(0);

    h.frame.RestoreCopyFromUndoList();
    expect(copper(pattern(h.board))).toHaveLength(40);
    for (const t of members(pattern(h.board)))
      expect(t.GetParentGroup()).toBe(pattern(h.board) as unknown);

    h.frame.RestoreCopyFromRedoList();
    expect(patterns(h.board)).toHaveLength(0);
  });
});

/** The board with KiCad's own pattern on J1-Pin_1 deleted: a straight track at y = 87.46. */
function straight(): H {
  const h = open('issue22536');
  h.sel.AddItemToSel(pattern(h.board, '9f7edeb4'), true);
  h.mgr.RunAction(ACTIONS.doDelete);
  h.mgr.RunAction(ACTIONS.selectionClear);
  return h;
}

const onNet = (b: BOARD, aNet: string): PCB_TRACK[] =>
  b.Tracks().filter((t) => t.GetNetname() === aNet);
const drawn = (h: H): PCB_TUNING_PATTERN =>
  patterns(h.board).find((g) => members(g)[0]?.GetNetname() === 'Net-(J1-Pin_1)')!;

describe('PCB_TUNING_PATTERN::Remove', () => {
  it('leaves the straight baseline where the meanders were', () => {
    const h = straight();
    const tracks = onNet(h.board, 'Net-(J1-Pin_1)');

    expect(patterns(h.board)).toHaveLength(3);
    // The two pads are 31 mm apart, and only the straight line between them is left.
    expect(tracks.every((t) => t.GetStart().y === 87_460_000 && t.GetEnd().y === 87_460_000)).toBe(
      true,
    );
    expect(tracks.reduce((s, t) => s + t.GetLength(), 0)).toBe(31_000_000);
  }, 30_000);
});

describe('DRAWING_TOOL::PlaceTuningPattern', () => {
  it('two clicks tune a track; undo and redo carry the members', () => {
    const h = straight();
    const before = h.board.Tracks().length;

    start(h, PCB_ACTIONS.tuneSingleTrack);
    click(h, mm(145, 87.46));
    move(h, mm(150, 87));
    expect(h.board.Tracks()).toHaveLength(before); // a preview until the second click
    click(h, mm(160.5, 87));

    const g = drawn(h);
    expect(g.GetTuningMode()).toBe(LENGTH_TUNING_MODE.SINGLE);
    expect(g.GetPosition()).toEqual(mm(145, 87.46));
    expect(members(g).length).toBeGreaterThan(50);

    const placed = copper(g);
    h.frame.RestoreCopyFromUndoList();
    expect(h.board.Tracks()).toHaveLength(before);
    h.frame.RestoreCopyFromRedoList();
    expect(copper(drawn(h))).toEqual(placed);
  }, 30_000);

  it('the pair and skew tools each make their own kind, both lanes tuned as one', () => {
    for (const [action, mode] of [
      [PCB_ACTIONS.tuneDiffPair, LENGTH_TUNING_MODE.DIFF_PAIR],
      [PCB_ACTIONS.tuneSkew, LENGTH_TUNING_MODE.DIFF_PAIR_SKEW],
    ] as const) {
      const h = open('diff_pair_uncoupled_tuning_drc');
      h.sel.AddItemToSel(pattern(h.board), true);
      h.mgr.RunAction(ACTIONS.doDelete);
      h.mgr.RunAction(ACTIONS.selectionClear);

      const [lane] = onNet(h.board, '/DIFF_P').sort((a, b) => b.GetLength() - a.GetLength());
      const [a, b] = [lane!.GetStart(), lane!.GetEnd()];
      const along = (t: number): Vec2 => ({
        x: Math.round(a.x + (b.x - a.x) * t),
        y: Math.round(a.y + (b.y - a.y) * t),
      });

      start(h, action);
      click(h, along(0.1));
      move(h, along(0.5));
      click(h, along(0.9));

      const [g] = patterns(h.board);
      expect(g!.GetTuningMode()).toBe(mode);
      const nets = new Set(members(g!).map((t) => t.GetNetname()));
      expect([...nets].sort()).toEqual(
        mode === LENGTH_TUNING_MODE.DIFF_PAIR ? ['/DIFF_N', '/DIFF_P'] : ['/DIFF_P'],
      );
    }
  }, 30_000);

  it('escape after the first click puts everything back and stays in the tool', () => {
    const h = straight();
    const before = h.board.Tracks().length;

    start(h, PCB_ACTIONS.tuneSingleTrack);
    click(h, mm(145, 87.46));
    move(h, mm(155, 87));
    h.mgr.RunAction(ACTIONS.cancelInteractive);

    expect(h.board.Tracks()).toHaveLength(before);
    expect(patterns(h.board)).toHaveLength(3);
    expect(h.frame.IsCurrentTool(PCB_ACTIONS.tuneSingleTrack)).toBe(true);
    h.mgr.RunAction(ACTIONS.cancelInteractive);
    expect(h.frame.IsCurrentTool(PCB_ACTIONS.tuneSingleTrack)).toBe(false);
  }, 30_000);

  it('a preview dragged about reads the same as one drawn straight there', () => {
    // Each preview rewinds the world the first one synced; the direct one has only its own sync.
    const lengths = (aAction: TOOL_ACTION, aVia: number[]): number[] => {
      const h = open('diff_pair_uncoupled_tuning_drc');
      h.sel.AddItemToSel(pattern(h.board), true);
      h.mgr.RunAction(ACTIONS.doDelete);
      h.mgr.RunAction(ACTIONS.selectionClear);
      const [lane] = onNet(h.board, '/DIFF_P').sort((a, b) => b.GetLength() - a.GetLength());
      const [a, b] = [lane!.GetStart(), lane!.GetEnd()];
      const at = (t: number): Vec2 => ({
        x: Math.round(a.x + (b.x - a.x) * t),
        y: Math.round(a.y + (b.y - a.y) * t),
      });
      const items = (): number => [...(h.gen.Router() as PnsRouter).world().index()].length;
      const signature = (): string[] =>
        [...(h.gen.Router() as PnsRouter).world().index()]
          .map((i) => `${i.kind()} ${JSON.stringify(i.shape(-1))}`)
          .sort();

      h.gen.SyncRouterWorld(true);
      const synced = signature();

      start(h, aAction);
      click(h, at(0.1));
      const sizes = aVia.map((t) => {
        move(h, at(t));
        return items();
      });
      expect(new Set(sizes).size).toBe(1); // nothing left behind, nothing lost

      // The lane was split where the pattern starts and ends; the next preview starts without that.
      const world = (h.gen.Router() as PnsRouter).world();
      expect(signature()).not.toEqual(synced);
      const placer = h.gen.Router()!.placer() as unknown as { tuningLengthResult(): number };
      const result = [placer.tuningLengthResult(), sizes[0]!];

      h.gen.SyncRouterWorld(true);
      // A boolean: a failed `toBe(world)` would print the whole world.
      expect((h.gen.Router() as PnsRouter).world() === world).toBe(true);
      expect(signature()).toEqual(synced);
      return result;
    };

    for (const action of [
      PCB_ACTIONS.tuneDiffPair,
      PCB_ACTIONS.tuneSkew,
      PCB_ACTIONS.tuneSingleTrack,
    ])
      expect(lengths(action, [0.3, 0.9, 0.2, 0.6])).toEqual(lengths(action, [0.6]));
  }, 60_000);

  it('a preview reuses the world it synced only while the board stays as it was', () => {
    const h = open('issue22536');
    const world = () => (h.gen.Router() as PnsRouter).world();

    h.gen.SyncRouterWorld(true);
    const first = world();
    h.gen.SyncRouterWorld(true);
    expect(world() === first).toBe(true);

    h.board.IncrementTimeStamp();
    h.gen.SyncRouterWorld(true);
    expect(world() === first).toBe(false);
  }, 30_000);

  it('will not tune a track that already belongs to a pattern', () => {
    const h = open('issue22536');
    const [t] = members(pattern(h.board, '9f7edeb4')).filter((x) => x.GetLength() > 1_000_000);

    start(h, PCB_ACTIONS.tuneSingleTrack);
    click(h, t!.GetCenter());

    expect(h.frame.warnings).toEqual(['Unable to tune segments inside other tuning patterns.']);
  }, 30_000);

  it('spacing and amplitude keys step the pattern; before a track is picked they say so', () => {
    const place = (aKeys: TOOL_ACTION[]): PCB_TUNING_PATTERN => {
      const h = straight();
      start(h, PCB_ACTIONS.tuneSingleTrack);
      click(h, mm(145, 87.46));
      move(h, mm(155, 87));
      for (const k of aKeys) h.mgr.RunAction(k);
      click(h, mm(155, 87));
      return drawn(h);
    };

    const plain = place([]);
    const stepped = place([PCB_ACTIONS.spacingIncrease, PCB_ACTIONS.amplDecrease]);

    // MEANDER_PLACER_BASE::SpacingStep and AmplitudeStep: the step is 50 um
    expect(stepped.GetSpacing() - plain.GetSpacing()).toBe(50_000);
    expect(stepped.GetMaxAmplitude() - plain.GetMaxAmplitude()).toBe(-50_000);

    const h = straight();
    start(h, PCB_ACTIONS.tuneSingleTrack);
    h.mgr.RunAction(PCB_ACTIONS.spacingIncrease);
    expect(h.frame.warnings).toEqual(['Select a track to tune first.']);
  }, 60_000);

  it('the settings dialog changes the pattern being drawn; Cancel leaves it alone', async () => {
    const h = straight();
    start(h, PCB_ACTIONS.tuneSingleTrack);
    click(h, mm(145, 87.46));
    move(h, mm(155, 87));

    h.mgr.RunAction(PCB_ACTIONS.lengthTunerSettings);
    await settle();
    h.frame.answer = { singleSided: true };
    h.mgr.RunAction(PCB_ACTIONS.lengthTunerSettings);
    await settle();
    click(h, mm(155, 87));

    expect(h.frame.asked.map((s) => s.singleSided)).toEqual([false, false]);
    const g = drawn(h);
    // One side only: nothing crosses the baseline.
    const sides = new Set(
      members(g).flatMap((t) => [t.GetStart(), t.GetEnd()].map((p) => Math.sign(p.y - 87_460_000))),
    );
    sides.delete(0);
    expect(sides.size).toBe(1);
  }, 30_000);
});

describe('PCB_TUNING_PATTERN edit points', () => {
  const edit = (h: H, g: PCB_TUNING_PATTERN, aIndex: number, aBy: Vec2): EDIT_POINTS => {
    const points = new EDIT_POINTS(g);
    g.MakeEditPoints(points);
    const p = points.Point(aIndex);
    p.SetPosition({ x: p.GetPosition().x + aBy.x, y: p.GetPosition().y + aBy.y });
    p.SetActive(true);
    const commit = new BOARD_COMMIT(h.gen);
    g.EditStart(h.gen, h.board, commit);
    g.UpdateFromEditPoints(points);
    g.Update(h.gen, h.board, commit);
    g.EditFinish(h.gen, h.board, commit);
    commit.Push('Edit');
    return points;
  };

  it('undoing an edit gives back exactly the tracks it had, visible', () => {
    const h = open('diff_pair_uncoupled_tuning_drc');
    const g = pattern(h.board);
    const before = copper(g);
    const total = h.board.Tracks().length;

    edit(h, g, 1, mm(-2.4, 0));
    const after = copper(g);
    expect(after).not.toEqual(before);

    h.frame.RestoreCopyFromUndoList();
    expect(h.board.Tracks()).toHaveLength(total);
    expect(copper(pattern(h.board))).toEqual(before);
    for (const t of members(pattern(h.board))) {
      expect(h.board.Tracks()).toContain(t);
      expect(h.view.IsVisible(t)).toBe(true);
    }

    h.frame.RestoreCopyFromRedoList();
    expect(copper(pattern(h.board))).toEqual(after);
    h.frame.RestoreCopyFromUndoList();
    expect(copper(pattern(h.board))).toEqual(before);
  });

  it('the end handle shortens it, the amplitude handle flattens it, the last one spreads it', () => {
    const h = open('issue22536');
    const g = pattern(h.board, '9f7edeb4');
    const at = new EDIT_POINTS(g);
    g.MakeEditPoints(at);

    expect(at.Point(0).GetPosition()).toEqual(mm(142.389384, 87.46)); // (origin ...)
    expect(at.Point(1).GetPosition()).toEqual(mm(162.4, 87.46)); // (end ...)
    // max_amplitude 1 plus half the 0.2 track, on the left of a line drawn left to right
    expect(at.Point(2).GetPosition()).toEqual(mm(142.389384, 86.36));
    // min_spacing 0.6 x 1.5 further along
    expect(at.Point(3).GetPosition()).toEqual(mm(143.289384, 86.36));

    edit(h, g, 1, mm(-12, 0));
    expect(g.GetEnd()).toEqual(mm(150.4, 87.46));
    expect(status(g)).toMatch(/\(too short\)$/);

    edit(h, g, 2, mm(0, 0.4));
    expect(g.GetMaxAmplitude()).toBe(600_000);

    edit(h, g, 3, mm(0.3, 0));
    expect(g.GetSpacing()).toBe(800_000);
  }, 30_000);
});

describe('regressions KiCad tests for', () => {
  // qa/tests/pcbnew/test_tuning_pattern_layer.cpp, issue 17971
  const ID = '24d674f0-f4fd-411b-8bf7-cc6e9297d826';

  it('SetLayer carries the member tracks', () => {
    const { board } = open('issue17971');
    const g = pattern(board, ID);

    expect(g.GetLayer()).toBe(PCB_LAYER_ID.B_Cu);
    g.SetLayer(PCB_LAYER_ID.In2_Cu);
    expect(g.GetLayer()).toBe(PCB_LAYER_ID.In2_Cu);
    for (const t of members(g)) expect(t.GetLayer()).toBe(PCB_LAYER_ID.In2_Cu);
  });

  it('a pattern moved to another layer recovers its baseline there', () => {
    const h = open('issue17971');
    const g = pattern(h.board, ID);
    g.SetLayer(PCB_LAYER_ID.In2_Cu);

    h.gen.ClearRouterChanges();
    const router = h.gen.Router() as PnsRouter;
    router.syncWorld();
    const iface = h.gen.GetInterface()!;
    const ok = (
      g as unknown as { recoverBaseline(r: PnsRouter, l: number): boolean }
    ).recoverBaseline(router, iface.GetPNSLayerFromBoardLayer(g.GetLayer()));

    expect(ok).toBe(true);
    const added = [...h.gen.GetRouterChanges()].flatMap((c) => [...c.addedItems]);
    expect(added.length).toBeGreaterThan(0);
    for (const item of added) expect(item.GetLayer()).toBe(PCB_LAYER_ID.In2_Cu);
  });
});
