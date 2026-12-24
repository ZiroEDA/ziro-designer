// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * SIMULATOR_FRAME with the real engine: a run fills the grids, the workbook and the project keep
 * what the user set up, and closing asks about it (simulator_frame.cpp, simulator_frame_ui.cpp).
 */
import { Pgm } from '@ziroeda/common/pgm_base.js';
import {
  EESCHEMA_DEFAULTS,
  setEeschemaSettingsProvider,
  setUpdateEeschemaSettingsProvider,
} from '@ziroeda/eeschema/eeschema_settings.js';
import type { SCH_EDIT_FRAME } from '@ziroeda/eeschema/sch_edit_frame.js';
import { SCH_SYMBOL } from '@ziroeda/eeschema/sch_symbol.js';
import { SPT_CURRENT, SPT_VOLTAGE } from '@ziroeda/eeschema/sim/sim_types.js';
import { SPICE_VALUE } from '@ziroeda/eeschema/sim/spice_value.js';
import { RUN_MODE } from '@ziroeda/eeschema/widgets/tuner_slider.js';
import { SIM_PLOT_TAB } from '@ziroeda/eeschema/sim/sim_plot_tab.js';
import {
  SIMULATOR_FRAME,
  type SIMULATOR_FRAME_HOOKS,
} from '@ziroeda/eeschema/sim/simulator_frame.js';
import {
  CURSORS_GRID_COLUMNS,
  MEASUREMENTS_GRID_COLUMNS,
  SIGNALS_GRID_COLUMNS,
} from '@ziroeda/eeschema/sim/simulator_frame_ui.js';
import { wxEVT_GRID_CELL_CHANGED, wxGridEvent } from '@ziroeda/wx/grid.js';
import { wxFileExists, wxReadFileSync, wxRemoveFile, wxWriteFileSync } from '@ziroeda/wx/filefn.js';
import type { WX_GRID } from '@ziroeda/common/widgets/wx_grid.js';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { schFrame, schToolHarness } from '../support/sch_tool_harness.js';
import { enginePort, mountSpiceProjects } from './spice_fixture.js';

const PROJECT_DIR = '/spice_netlists/rectifier';
const WORKBOOK = `${PROJECT_DIR}/rectifier.wbk`;
const text = (aPath: string): string => new TextDecoder().decode(wxReadFileSync(aPath)!);

mountSpiceProjects();

beforeAll(() => {
  const settings = structuredClone(EESCHEMA_DEFAULTS);
  setEeschemaSettingsProvider(() => settings);
  setUpdateEeschemaSettingsProvider((mutate) => mutate(settings));
  // `new Worker( ngspice_worker )`: the engine in this process
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        // biome-ignore lint/correctness/noConstructorReturn: stands in for the browser's Worker
        return enginePort() as never;
      }
    },
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
  setEeschemaSettingsProvider(() => EESCHEMA_DEFAULTS);
  setUpdateEeschemaSettingsProvider(() => {});
});

afterEach(() => {
  if (wxFileExists(WORKBOOK)) wxRemoveFile(WORKBOOK);
});

function schematic(): SCH_EDIT_FRAME {
  const { frame } = schToolHarness(schFrame());
  frame.OpenProjectFiles([`${PROJECT_DIR}/rectifier.kicad_sch`], 0, (p) =>
    wxFileExists(p) ? text(p) : null,
  );
  return frame;
}

async function open(
  aSchematic: SCH_EDIT_FRAME,
  aHooks: SIMULATOR_FRAME_HOOKS = {},
): Promise<SIMULATOR_FRAME> {
  const frame = new SIMULATOR_FRAME(aSchematic, aHooks);
  await frame.Start();
  return frame;
}

async function run(aFrame: SIMULATOR_FRAME): Promise<void> {
  await aFrame.StartSimulation();
  await vi.waitFor(() => expect(aFrame.SimFinished()).toBe(true), { timeout: 15000 });
}

const plotTab = (aFrame: SIMULATOR_FRAME): SIM_PLOT_TAB => {
  const tab = aFrame.GetCurrentSimTab();
  expect(tab).toBeInstanceOf(SIM_PLOT_TAB);
  return tab as SIM_PLOT_TAB;
};

it('runs the command the schematic states, and lists its signals', async () => {
  const frame = await open(schematic());

  expect(frame.GetCurrentSimTab()!.GetSimCommand()).toBe('.tran 1u 10m');
  await run(frame);
  expect(frame.Signals()).toEqual(expect.arrayContaining(['V(/in)', 'V(/out)', 'I(R1)']));
  await frame.Close(true);
});

it('a saved workbook is remembered by the project, and opens as it was', async () => {
  const sch = schematic();
  const first = await open(sch);
  await run(first);
  await first.AddVoltageTrace('V(/out)');
  expect(plotTab(first).GetTraces().length).toBe(1);

  expect(first.SaveWorkbook(WORKBOOK)).toBe(true);
  expect(JSON.parse(text(WORKBOOK)).tabs[0].traces[0].signal).toBe('V(/out)');
  // Before any close: a browser tab goes without one
  expect(
    JSON.parse(text(`${PROJECT_DIR}/rectifier.kicad_pro`)).schematic.ngspice.workbook_filename,
  ).toBe('rectifier.wbk');
  await first.Close(true);

  const again = await open(sch);
  expect(again.GetCurrentSimTab()!.GetSimCommand()).toBe('.tran 1u 10m');
  await run(again);
  const [, trace] = [...plotTab(again).GetTraces()][0]!;
  // A 5 V sine through a diode into 10 uF: a diode drop below the peak
  expect(Math.max(...Array.from(trace.GetDataY()))).toBeGreaterThan(4);
  expect(Math.max(...Array.from(trace.GetDataY()))).toBeLessThan(5);
  await again.Close(true);
});

it('closing asks about a changed workbook, and Cancel keeps the window', async () => {
  const destroy = vi.fn();
  const answers = ['cancel', 'discard'] as const;
  let asked = 0;
  const frame = await open(schematic(), {
    destroy,
    unsavedChanges: () => Promise.resolve(answers[asked++]!),
  });
  await run(frame);
  await frame.AddVoltageTrace('V(/out)');

  expect(await frame.Close()).toBe(false);
  expect(destroy).not.toHaveBeenCalled();
  expect(await frame.Close()).toBe(true);
  expect(destroy).toHaveBeenCalledOnce();
  expect(asked).toBe(2);
  expect(wxFileExists(WORKBOOK)).toBe(false);
});

it('a frame taken off with its schematic writes nothing into the project', async () => {
  const save = vi.spyOn(Pgm().GetSettingsManager(), 'SaveProject');
  const frame = await open(schematic());
  save.mockClear();

  await frame.Close(true);
  expect(save).not.toHaveBeenCalled();
  save.mockRestore();
});

it('another workbook, once opened, is the one the project remembers', async () => {
  const sch = schematic();
  const frame = await open(sch);
  const other = `${PROJECT_DIR}/other.wbk`;
  expect(frame.SaveWorkbook(WORKBOOK)).toBe(true);
  expect(wxWriteFileSync(other, wxReadFileSync(WORKBOOK)!)).toBe(true);

  expect(await frame.LoadWorkbook(other)).toBe(true);
  await frame.Close();
  expect(
    JSON.parse(text(`${PROJECT_DIR}/rectifier.kicad_pro`)).schematic.ngspice.workbook_filename,
  ).toBe('other.wbk');
  wxRemoveFile(other);
});

// ---- what is read off a run: V1 is 5 V at 1 kHz, then D1, 10 uF and 10K to ground ------------

/** A cell changed by its editor. */
function change(aGrid: WX_GRID, aRow: number, aCol: number, aText: string): void {
  aGrid.SetCellValue(aRow, aCol, aText);
  aGrid.ProcessEvent(new wxGridEvent(wxEVT_GRID_CELL_CHANGED, aGrid, aRow, aCol));
}

const signalRow = (aFrame: SIMULATOR_FRAME, aName: string): number => {
  const grid = aFrame.GetUI().m_signalsGrid;
  return Array.from({ length: grid.GetNumberRows() }, (_v, row) =>
    grid.GetCellValue(row, SIGNALS_GRID_COLUMNS.COL_SIGNAL_NAME),
  ).indexOf(aName);
};

const placed = (aSch: SCH_EDIT_FRAME, aRef: string): SCH_SYMBOL =>
  [...aSch.GetScreen()!.Items()].find(
    (i): i is SCH_SYMBOL => i instanceof SCH_SYMBOL && i.GetRef(aSch.GetCurrentSheet()) === aRef,
  )!;

const peak = (aFrame: SIMULATOR_FRAME, aVector: string, aType: number): number =>
  Math.max(...Array.from(plotTab(aFrame).GetTrace(aVector, aType)!.GetDataY(), Math.abs));

it('measures what the run holds, in its units', async () => {
  const frame = await open(schematic());
  const grid = frame.GetUI().m_measurementsGrid;
  const result = (row: number) =>
    grid.GetCellValue(row, MEASUREMENTS_GRID_COLUMNS.COL_MEASUREMENT_VALUE);

  await run(frame);
  await frame.GetUI().AddMeasurement('PP V(/in)');
  await frame.GetUI().AddMeasurement('MAX I(R1)');
  await frame.GetUI().AddMeasurement('PP V(/in)');

  // Twice the 5 V amplitude; the same measurement is not added again, and one row stays empty
  expect(new SPICE_VALUE(result(0)).ToDouble()).toBeCloseTo(10, 1);
  expect(result(0)).toMatch(/V$/);
  expect(result(1)).toMatch(/A$/);
  expect(grid.GetNumberRows()).toBe(3);
  await frame.Close(true);
});

it('a tuned value is run, and only Save puts it in the schematic', async () => {
  const sch = schematic();
  const frame = await open(sch);
  const r1 = placed(sch, 'R1');

  await run(frame);
  await frame.AddCurrentTrace('I(R1)');
  const before = peak(frame, 'I(R1)', SPT_CURRENT);

  frame.AddTuner(sch.GetCurrentSheet(), r1);
  frame.AddTuner(sch.GetCurrentSheet(), r1);
  const [tuner] = frame.GetUI().GetTuners();
  expect(frame.GetUI().GetTuners().length).toBe(1);
  // Half to twice the value
  expect([tuner!.GetMin().ToDouble(), tuner!.GetMax().ToDouble()]).toEqual([5000, 20000]);

  tuner!.SetValue(new SPICE_VALUE('5K'));
  await run(frame);
  // Half the resistance across nearly the same voltage
  expect(peak(frame, 'I(R1)', SPT_CURRENT) / before).toBeCloseTo(2, 1);
  expect(r1.GetField('Value')!.GetText()).toBe('10K');

  tuner!.onSave();
  expect(r1.GetField('Value')!.GetText()).toBe('5k');
  await frame.Close(true);
});

it('a multi-run tuner draws one curve for each step', async () => {
  const sch = schematic();
  const frame = await open(sch);

  await run(frame);
  await frame.AddCurrentTrace('I(R1)');
  frame.AddTuner(sch.GetCurrentSheet(), placed(sch, 'R1'));
  const [tuner] = frame.GetUI().GetTuners();
  tuner!.onStepsChanged(3);
  tuner!.onRunModeChanged(RUN_MODE.MULTI);

  await frame.StartSimulation();
  const trace = () => plotTab(frame).GetTrace('I(R1)', SPT_CURRENT)!;
  await vi.waitFor(() => expect(trace().GetMultiRunLabels()).toHaveLength(3), { timeout: 20000 });

  expect(trace().IsMultiRun()).toBe(true);
  // 5K to 20K in three steps
  expect(trace().GetMultiRunLabels()).toEqual(['R1=5k', 'R1=12.5k', 'R1=20k']);
  const y = Array.from(trace().GetDataY(), Math.abs);
  const n = y.length / 3;
  const peaks = [0, 1, 2].map((i) => Math.max(...y.slice(i * n, (i + 1) * n)));
  expect(peaks[0]! / peaks[2]!).toBeCloseTo(4, 0);
  expect(peaks[0]!).toBeGreaterThan(peaks[1]!);
  await frame.Close(true);
}, 30000);

it("a signal of the user's own is computed from the run", async () => {
  const frame = await open(schematic());
  const ui = frame.GetUI();

  await run(frame);
  await ui.SetUserDefinedSignals(new Map([[0, 'V(/in)-V(/out)']]));
  expect(ui.Signals()).toContain('V(/in)-V(/out)');

  const names = ['V(/in)', 'V(/out)', 'V(/in)-V(/out)'];
  // Together, as several selected rows are toggled
  for (const name of names)
    change(ui.m_signalsGrid, signalRow(frame, name), SIGNALS_GRID_COLUMNS.COL_SIGNAL_SHOW, '1');
  await vi.waitFor(() => expect([...plotTab(frame).GetTraces()]).toHaveLength(3));

  // simulator_frame_ui.cpp:1203: a user signal's vector is user<id>
  const [vin, vout, diff] = ['V(/in)', 'V(/out)', 'user0'].map((vector) =>
    Array.from(plotTab(frame).GetTrace(vector, SPT_VOLTAGE)!.GetDataY()),
  );
  expect(diff!.length).toBeGreaterThan(100);
  expect(Math.max(...diff!.map((d, i) => Math.abs(d - (vin![i]! - vout![i]!))))).toBeLessThan(1e-9);
  await frame.Close(true);
});

it('a cursor reads its trace, and moves to the time typed for it', async () => {
  const frame = await open(schematic());
  const ui = frame.GetUI();
  await run(frame);
  await frame.AddVoltageTrace('V(/in)');
  change(ui.m_signalsGrid, signalRow(frame, 'V(/in)'), SIGNALS_GRID_COLUMNS.COL_CURSOR_1, '1');
  await vi.waitFor(() => expect(ui.m_cursorsGrid.GetNumberRows()).toBe(1));
  expect(ui.m_cursorsGrid.GetCellValue(0, CURSORS_GRID_COLUMNS.COL_CURSOR_SIGNAL)).toBe('V(/in)');

  // A quarter of the 1 ms period: the sine's peak
  change(ui.m_cursorsGrid, 0, CURSORS_GRID_COLUMNS.COL_CURSOR_X, '250u');
  const y = ui.m_cursorsGrid.GetCellValue(0, CURSORS_GRID_COLUMNS.COL_CURSOR_Y);
  expect(new SPICE_VALUE(y).ToDouble()).toBeCloseTo(5, 2);
  await frame.Close(true);
});
