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
import { SIM_PLOT_TAB } from '@ziroeda/eeschema/sim/sim_plot_tab.js';
import {
  SIMULATOR_FRAME,
  type SIMULATOR_FRAME_HOOKS,
} from '@ziroeda/eeschema/sim/simulator_frame.js';
import { wxFileExists, wxReadFileSync, wxRemoveFile, wxWriteFileSync } from '@ziroeda/wx/filefn.js';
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
  const [[, trace]] = plotTab(again).GetTraces() as [[string, { GetDataY(): ArrayLike<number> }]];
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
