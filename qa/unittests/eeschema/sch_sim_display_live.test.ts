// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * What the schematic shows of the simulation: SCH_EDITOR_CONTROL::MarkSimExclusions and
 * ToggleOPVoltages (sch_editor_control.cpp:3231-3300), and where SCH_EDIT_FRAME refreshes the
 * operating points (sch_edit_frame.cpp:2014, 2344).
 */
import { resolve } from 'node:path';
import { PGM_BASE, SETTINGS_MANAGER, SetPgm } from '@ziroeda/common/pgm_base.js';
import type { VIEW_ITEM } from '@ziroeda/common/view/view_item.js';
import {
  currentEeschemaSettings,
  EESCHEMA_DEFAULTS,
  setEeschemaSettingsProvider,
  setUpdateEeschemaSettingsProvider,
} from '@ziroeda/eeschema/eeschema_settings.js';
import { SCH_LAYER_ID } from '@ziroeda/common/layer_id.js';
import { NETLIST_EXPORTER_SPICE } from '@ziroeda/eeschema/netlist_exporters/netlist_exporter_spice.js';
import { SCH_LINE } from '@ziroeda/eeschema/sch_line.js';
import { SCH_SYMBOL } from '@ziroeda/eeschema/sch_symbol.js';
import { SCH_ACTIONS } from '@ziroeda/eeschema/tools/sch_actions.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openProject, schFrame, schToolHarness } from './support/sch_tool_harness.js';

const ORACLE = resolve(__dirname, '../../data/eeschema/netlist_oracle/complex_hierarchy');
const SHEETS = ['complex_hierarchy.kicad_sch', 'ampli_ht.kicad_sch', 'complex_hierarchy.kicad_pro'];

beforeEach(() => {
  const settings = structuredClone(EESCHEMA_DEFAULTS);
  setEeschemaSettingsProvider(() => settings);
  setUpdateEeschemaSettingsProvider((mutate) => mutate(settings));
  SetPgm(new PGM_BASE(null, new SETTINGS_MANAGER()));
});
afterEach(() => {
  SetPgm(null);
  setEeschemaSettingsProvider(() => EESCHEMA_DEFAULTS);
  setUpdateEeschemaSettingsProvider(() => {});
});

function setUp() {
  const h = schToolHarness(schFrame());
  openProject(h.frame, ORACLE, 'complex_hierarchy', SHEETS);
  return h;
}

const operatingPoints = (aFrame: ReturnType<typeof setUp>['frame']): string[] =>
  [...aFrame.GetScreen()!.Items()]
    .filter((i): i is SCH_LINE => i instanceof SCH_LINE)
    .map((l) => l.GetOperatingPoint())
    .filter((t) => t !== '');

/** A net of the sheet on show that has a wire to carry its voltage. */
function netWithWire(aFrame: ReturnType<typeof setUp>['frame']): string {
  for (const [key, subgraphs] of aFrame.Schematic().ConnectionGraph().GetNetMap())
    for (const s of subgraphs)
      if (
        !/gnd/i.test(key.Name) &&
        s.GetSheet().LastScreen() === aFrame.GetScreen() &&
        [...s.GetItems()].some((i) => i instanceof SCH_LINE && i.IsWire())
      )
        return key.Name;
  throw new Error('no net with a wire');
}

it('marks the items excluded from simulation, and draws only those again', () => {
  const { frame, view } = setUp();
  const symbols = [...frame.GetScreen()!.Items()].filter(
    (i): i is SCH_SYMBOL => i instanceof SCH_SYMBOL,
  );
  const [out, kept] = symbols as [SCH_SYMBOL, SCH_SYMBOL];
  out.SetExcludedFromSim(true);
  kept.SetExcludedFromSim(false);
  const spy = vi.spyOn(view, 'UpdateAllItemsConditionally');

  expect(currentEeschemaSettings().appearance.mark_sim_exclusions).toBe(true);
  frame.GetToolManager()!.RunAction(SCH_ACTIONS.markSimExclusions);
  expect(currentEeschemaSettings().appearance.mark_sim_exclusions).toBe(false);

  const flagsOf = spy.mock.calls[0]![0] as unknown as (aItem: VIEW_ITEM) => number;
  expect(flagsOf(out)).not.toBe(0);
  expect(flagsOf(kept)).toBe(0);

  frame.GetToolManager()!.RunAction(SCH_ACTIONS.markSimExclusions);
  expect(currentEeschemaSettings().appearance.mark_sim_exclusions).toBe(true);
});

it('shows the operating points of a sheet as it is opened', () => {
  const { frame } = setUp();
  frame
    .Schematic()
    .SetOperatingPoint(
      NETLIST_EXPORTER_SPICE.ConvertToSpiceMarkup(netWithWire(frame).toLowerCase()),
      5,
    );
  expect(operatingPoints(frame)).toEqual([]);

  frame.DisplayCurrentSheet();
  expect(operatingPoints(frame)).toEqual(['5.00V']);
});

it('takes the operating point layers from the settings', () => {
  const { frame, view } = setUp();
  frame.GetToolManager()!.RunAction(SCH_ACTIONS.toggleOPVoltages);
  expect(view.IsLayerVisible(SCH_LAYER_ID.LAYER_OP_VOLTAGES)).toBe(false);

  view.SetLayerVisible(SCH_LAYER_ID.LAYER_OP_VOLTAGES, true);
  view.SetLayerVisible(SCH_LAYER_ID.LAYER_OP_CURRENTS, false);
  const refresh = vi.spyOn(frame, 'RefreshOperatingPointDisplay');
  frame.CommonSettingsChanged();

  expect(view.IsLayerVisible(SCH_LAYER_ID.LAYER_OP_VOLTAGES)).toBe(false);
  expect(view.IsLayerVisible(SCH_LAYER_ID.LAYER_OP_CURRENTS)).toBe(true);
  expect(refresh).toHaveBeenCalled();
});
