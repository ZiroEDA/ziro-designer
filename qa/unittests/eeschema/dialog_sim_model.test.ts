// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * DIALOG_SIM_MODEL over KiCad's own spice_netlists projects: what the dialog reads out of a symbol's
 * fields and what it writes back. Expectations are read from dialog_sim_model.cpp, and the diode and
 * sine source from the same dialog open in KiCad 10.0.6.
 */
import type { EDA_DRAW_FRAME } from '@ziroeda/common/eda_draw_frame.js';
import { FIELD_T } from '@ziroeda/common/template_fieldnames.js';
import { DIALOG_SIM_MODEL, PARAM_COLUMN } from '@ziroeda/eeschema/dialogs/dialog_sim_model.js';
import { SCH_FIELD } from '@ziroeda/eeschema/sch_field.js';
import { SCH_SYMBOL } from '@ziroeda/eeschema/sch_symbol.js';
import type { SCHEMATIC } from '@ziroeda/eeschema/schematic.js';
import type { wxPGProperty } from '@ziroeda/wx/propgrid.js';
import { describe, expect, it } from 'vitest';
import { loadSpiceProject, mountSpiceProjects } from './sim/spice_fixture.js';

mountSpiceProjects();

function open(aSchematic: SCHEMATIC, aRef: string, aEdit?: (aFields: SCH_FIELD[]) => void) {
  const [sheet] = [...aSchematic.Hierarchy()];
  const symbol = [...sheet!.LastScreen()!.Items()].find(
    (item): item is SCH_SYMBOL => item instanceof SCH_SYMBOL && item.GetRef(sheet!) === aRef,
  )!;
  const fields = symbol.GetFields().map((field) => SCH_FIELD.copyOf(field));

  aEdit?.(fields);

  const frame = { Prj: () => aSchematic.Project() } as unknown as EDA_DRAW_FRAME;
  const dlg = new DIALOG_SIM_MODEL(frame, symbol, fields);

  dlg.TransferDataToWindow();
  return dlg;
}

const text = (aDlg: DIALOG_SIM_MODEL, aName: string) =>
  aDlg.m_fields.find((field) => field.GetName() === aName)?.GetText();

const setText = (aFields: SCH_FIELD[], aName: string, aText: string) =>
  aFields.find((field) => field.GetName() === aName)!.SetText(aText);

const prop = (aDlg: DIALOG_SIM_MODEL, aName: string): wxPGProperty =>
  aDlg.m_paramGridMgr.Properties().find((property) => property.GetName() === aName)!;

const pins = (aDlg: DIALOG_SIM_MODEL) =>
  Array.from({ length: aDlg.m_pinAssignmentsGrid.GetNumberRows() }, (_x, row) =>
    [0, 1].map((col) => aDlg.m_pinAssignmentsGrid.GetCellValue(row, col)),
  );

function type(aDlg: DIALOG_SIM_MODEL, aName: string, aText: string): void {
  aDlg.m_paramGridMgr.SelectProperty(prop(aDlg, aName));
  aDlg.m_paramGridMgr.SetEditorText(aText);
  aDlg.m_paramGridMgr.CommitChangesFromEditor();
}

const rectifier = () => loadSpiceProject('rectifier');

describe('a model from a library', () => {
  it('fills the window as KiCad does', () => {
    const dlg = open(rectifier(), 'D1');

    expect(dlg.m_rbLibraryModel.GetValue()).toBe(true);
    expect(dlg.m_rbBuiltinModel.GetValue()).toBe(false);
    expect(dlg.m_libraryPathText.GetValue()).toBe('diode.lib');
    expect(dlg.m_modelListBox.GetStringSelection()).toBe('DIODE1');
    expect(dlg.m_deviceChoice.GetCount()).toBe(0);
    expect(dlg.m_deviceChoice.IsEnabled()).toBe(false);
    expect(dlg.m_modelListBox.IsEnabled()).toBe(true);
    expect(dlg.m_infoBar).toBeNull();
    expect(dlg.m_saveInValueCheckbox.IsEnabled()).toBe(false);
    expect(dlg.m_saveInValueCheckbox.GetLabel()).toBe('Save primary parameter in Value field');
  });

  it('a file that is not there leaves <unknown> and says so', () => {
    const dlg = open(rectifier(), 'D1', (f) => setText(f, 'Sim.Library', 'gone.lib'));

    expect(dlg.m_infoBar).toContain('gone.lib');
    expect(dlg.m_modelListBox.GetStrings()).toEqual(['<unknown>']);
    expect(dlg.m_libraryPathText.GetValue()).toBe('gone.lib');
  });

  it('the filter keeps the picked model, or takes the first that is left', () => {
    const dlg = open(rectifier(), 'D1');
    const all = dlg.m_modelListBox.GetStrings().length;

    dlg.m_modelFilter.SetValue('IODE1');
    dlg.onModelFilter();
    expect(dlg.m_modelListBox.GetStringSelection()).toBe('DIODE1');

    dlg.m_modelFilter.SetValue('no such model');
    dlg.onModelFilter();
    expect(dlg.m_modelListBox.GetCount()).toBe(0);
    expect(dlg.onFilterCharHook('ArrowDown')).toBe(false);

    dlg.m_modelFilter.SetValue('');
    dlg.onModelFilter();
    expect(dlg.m_modelListBox.GetCount()).toBe(all);
    expect(dlg.m_modelListBox.GetSelection()).toBe(0);
    expect(dlg.onFilterCharHook('ArrowUp')).toBe(true);
    expect(dlg.m_modelListBox.GetSelection()).toBe(0);
  });

  it('an edited parameter is an override in Sim.Params, and the library stays', () => {
    const dlg = open(rectifier(), 'D1');

    type(dlg, 'rs', '7');
    expect(dlg.TransferDataFromWindow()).toBe(true);
    expect(text(dlg, 'Sim.Params')).toBe('rs=7');
    expect(text(dlg, 'Sim.Library')).toBe('diode.lib');
    expect(text(dlg, 'Sim.Name')).toBe('DIODE1');
  });

  it('switching to a built-in model lets go of the library', () => {
    const dlg = open(rectifier(), 'D1');

    dlg.m_rbBuiltinModel.SetValue(true);
    dlg.onRadioButton();
    expect(dlg.m_libraryPathText.IsEnabled()).toBe(false);
    dlg.m_deviceChoice.SetStringSelection('Resistor');
    dlg.onDeviceTypeChoice();
    expect(dlg.TransferDataFromWindow()).toBe(true);
    expect(text(dlg, 'Sim.Device')).toBe('R');
    expect(text(dlg, 'Sim.Library') ?? '').toBe('');
    expect(text(dlg, 'Sim.Name') ?? '').toBe('');
  });
});

describe('a built-in model', () => {
  it("shows a sine source's devices, types, parameters and code", () => {
    const dlg = open(rectifier(), 'V1');

    expect(dlg.m_rbBuiltinModel.GetValue()).toBe(true);
    expect(dlg.m_deviceChoice.GetStringSelection()).toBe('Voltage Source');
    expect(dlg.m_deviceSubtypeChoice.GetStringSelection()).toBe('Sine');
    expect(dlg.SubtypeShown()).toBe(true);
    // The rows KiCad shows, AC and Waveform open
    const rows = dlg.m_paramGridMgr.VisibleRows().map((row) => row.GetLabel());
    expect(rows.slice(0, 7)).toEqual([
      'DC offset (dc)',
      'Amplitude (ampl)',
      'Frequency (f)',
      'Delay (td)',
      'Damping factor (theta)',
      'Phase (phase)',
      'AC',
    ]);
    expect(rows.some((label) => label.endsWith('(ac)'))).toBe(true);
    const cells = (name: string) =>
      [PARAM_COLUMN.UNIT, PARAM_COLUMN.DEFAULT, PARAM_COLUMN.TYPE].map((column) =>
        prop(dlg, name).GetCellText(column),
      );
    expect(cells('f')).toEqual(['Hz', '1/tstop', 'Float']);
    expect(cells('theta')).toEqual(['1/s', '0', 'Float']);
    expect(dlg.m_subcktShown).toBe(false);
  });

  it('an expression typed as a value becomes what it comes to, and is there to edit again', () => {
    const dlg = open(rectifier(), 'V1');

    type(dlg, 'f', '2*500');
    expect(dlg.curModel().FindParam('f')!.value).toBe('1k');
    dlg.m_paramGridMgr.SelectProperty(prop(dlg, 'td'));
    dlg.m_paramGridMgr.SelectProperty(prop(dlg, 'f'));
    expect(dlg.m_paramGridMgr.GetEditorText()).toBe('2*500');
  });

  it('each device remembers the type last picked for it', () => {
    const dlg = open(rectifier(), 'V1');
    const device = (name: string) => {
      dlg.m_deviceChoice.SetStringSelection(name);
      dlg.onDeviceTypeChoice();
    };

    dlg.m_deviceSubtypeChoice.SetStringSelection('Pulse');
    dlg.onTypeChoice();
    device('Resistor');
    expect(dlg.m_deviceChoice.GetStringSelection()).toBe('Resistor');
    device('Voltage Source');
    expect(dlg.m_deviceSubtypeChoice.GetStringSelection()).toBe('Pulse');
  });

  it('takes a model pin off the symbol pin that had it', () => {
    const dlg = open(rectifier(), 'V1');
    const before = pins(dlg);

    expect(before).toEqual([
      ['1', '1 ("+")'],
      ['2', '2 ("-")'],
    ]);
    dlg.m_pinAssignmentsGrid.SetGridCursor(0, 1);
    dlg.m_pinAssignmentsGrid.EnableCellEditControl();
    dlg.m_pinAssignmentsGrid.GetCurrentEditor()!.m_value = '2 ("-")';
    dlg.m_pinAssignmentsGrid.DisableCellEditControl();
    expect(pins(dlg)).toEqual([
      ['1', '2 ("-")'],
      ['2', 'Not Connected'],
    ]);
    expect([0, 1].map((pin) => dlg.curModel().GetPin(pin).symbolPinNumber)).toEqual(['', '1']);
  });
});

describe('an inferred model', () => {
  it("offers to keep a resistor's value in Value, and keeps it", () => {
    const dlg = open(rectifier(), 'R1');
    const value = text(open(rectifier(), 'R1'), 'Value');

    expect(value).toBe('${SIM.PARAMS}');
    expect(dlg.m_saveInValueCheckbox.GetLabel()).toBe(
      "Save parameter 'Resistance (r)' in Value field",
    );
    expect(dlg.m_saveInValueCheckbox.GetValue()).toBe(true);
    type(dlg, 'r', '4k7');
    expect(dlg.TransferDataFromWindow()).toBe(true);
    expect(text(dlg, 'Value')).toBe('4.7k');
  });

  it('turned off, the Value it had comes back', () => {
    const dlg = open(rectifier(), 'R1');

    dlg.m_saveInValueCheckbox.SetValue(false);
    expect(dlg.TransferDataFromWindow()).toBe(true);
    expect(dlg.m_fields.find((f) => f.GetId() === FIELD_T.VALUE)!.GetText()).toBe('10K');
    expect(text(dlg, 'Sim.Params')).toBe('r=10K');
  });
});
