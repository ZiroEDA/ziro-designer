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
import { IsPickedFilePath, wxFileDialogGetPath } from '@ziroeda/wx/filedlg.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem, wxReadFileSync } from '@ziroeda/wx/filefn.js';
import type { wxPGProperty } from '@ziroeda/wx/propgrid.js';
import { describe, expect, it } from 'vitest';
import { loadIbisProject, loadSpiceProject, mountSpiceProjects } from './sim/spice_fixture.js';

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

describe('an IBIS component', () => {
  const field = (aDlg: DIALOG_SIM_MODEL, aName: string) => text(aDlg, `Sim.Ibis.${aName}`);

  it('shows the pin, its models and the waveform', () => {
    const dlg = open(loadIbisProject('ibis'), 'U4');

    expect(dlg.IsIbisLoaded()).toBe(true);
    expect(dlg.m_modelListBox.GetStringSelection()).toBe('Virtual');
    expect(dlg.m_modelFilter.IsEnabled()).toBe(false);
    expect(dlg.m_pinCombobox.GetStrings()).toEqual(['1 - VCC', '2 - GND', '3 - X', '4 - Y']);
    expect(dlg.m_pinCombobox.GetValue()).toBe('4 - Y');
    expect(dlg.m_pinModelCombobox.GetValue()).toBe('Output');
    expect(dlg.m_waveformChoice.GetStrings()).toEqual([
      'Device',
      'DC driver',
      'Rectangular wave driver',
      'PRBS driver',
    ]);
    expect(dlg.m_waveformChoice.GetStringSelection()).toBe('Rectangular wave driver');
    expect(prop(dlg, 'n').GetValueAsString()).toBe('50');
    expect(pins(dlg).map(([, model]) => model)).toEqual(['1 ("GND")', '2 ("IN/OUT")']);
    expect(dlg.DifferentialShown()).toBe(false);
  });

  it('a pin with one model takes it; with several, none until one is chosen', () => {
    const dlg = open(loadIbisProject('waveforms'), 'U4');

    expect(dlg.m_pinModelCombobox.GetStrings()).toEqual(['AC40']);
    dlg.m_pinCombobox.SetSelection(3);
    dlg.onPinCombobox();
    expect(dlg.m_pinModelCombobox.GetStrings()).toEqual(['DQ40', 'DQ40_ODT40']);
    expect(dlg.m_pinModelCombobox.GetValue()).toBe('');
    dlg.m_pinCombobox.SetSelection(2);
    dlg.onPinCombobox();
    expect(dlg.m_pinModelCombobox.GetValue()).toBe('AC40');
  });

  it('another waveform keeps what the two have in common, and is written back', () => {
    const dlg = open(loadIbisProject('waveforms'), 'U4');

    dlg.m_waveformChoice.SetStringSelection('PRBS driver');
    dlg.onWaveformChoice();
    expect(prop(dlg, 'vcc').GetValueAsString()).toBe('min');
    expect(prop(dlg, 'n').GetValueAsString()).toBe('3');
    expect(prop(dlg, 'ton')).toBeUndefined();
    type(dlg, 'f0', '10M');
    dlg.m_pinCombobox.SetSelection(3);
    dlg.onPinCombobox();
    dlg.m_pinModelCombobox.SetStringSelection('DQ40');

    expect(dlg.TransferDataFromWindow()).toBe(true);
    expect(text(dlg, 'Sim.Type')).toBe('PRBSDRIVER');
    expect(text(dlg, 'Sim.Params')).toContain('f0=10M');
    expect(field(dlg, 'Pin')).toBe('B2');
    expect(field(dlg, 'Model')).toBe('DQ40');
  });

  it('Differential: the pins it has, and the field', () => {
    const dlg = open(loadIbisProject('waveforms'), 'U3');

    expect(dlg.DifferentialShown()).toBe(true);
    expect(dlg.m_differentialCheckbox.GetValue()).toBe(true);
    expect(dlg.curModel().GetPinCount()).toBe(3);
    dlg.TransferDataFromWindow();
    expect(field(dlg, 'Diff')).toBe('1');

    dlg.m_differentialCheckbox.SetValue(false);
    dlg.onDifferentialCheckbox();
    expect(dlg.curModel().GetPinCount()).toBe(2);
    dlg.TransferDataFromWindow();
    expect(field(dlg, 'Diff')).toBeUndefined();
  });

  it('a pin typed in full is that pin; anything else is none', () => {
    const dlg = open(loadIbisProject('ibis'), 'U4');

    dlg.m_pinCombobox.SetValue('1 - VCC');
    expect(dlg.m_pinCombobox.GetSelection()).toBe(0);
    dlg.onPinComboboxTextEnter();
    expect(dlg.m_pinCombobox.GetSelection()).toBe(0);
    dlg.m_pinCombobox.SetValue('9');
    expect(dlg.m_pinCombobox.GetSelection()).toBe(-1);
    dlg.onPinComboboxTextEnter();
    dlg.TransferDataFromWindow();
    expect(field(dlg, 'Pin')).toBeUndefined();
  });

  it('a SPICE library has none of it', () => {
    const dlg = open(rectifier(), 'D1');

    expect(dlg.IsIbisLoaded()).toBe(false);
    expect(dlg.m_modelFilter.IsEnabled()).toBe(true);
    expect(dlg.m_waveformChoice.GetCount()).toBe(0);
  });
});

describe('a model file off the computer', () => {
  const MODEL = '.model MYDIODE D(IS=1n)\n';
  const pick = (aName: string, aText: string) =>
    wxFileDialogGetPath({
      path: aName,
      text: aText,
      bytes: new TextEncoder().encode(aText),
      rest: [],
    });

  /** The dialog in a project folder that can be written, holding `held.lib`. */
  const inProject = () => {
    const dlg = open(rectifier(), 'D1');
    const fs = new MEMORY_FILESYSTEM();

    fs.Write('held.lib', new TextEncoder().encode(MODEL));
    const unmount = wxMountFileSystem('/mine', fs);
    const project = { GetProjectPath: () => '/mine/' };
    const { m_frame: frame } = dlg as unknown as { m_frame: EDA_DRAW_FRAME };
    const real = frame.Prj();

    frame.Prj = () =>
      new Proxy(real, {
        get: (t, k) => (k in project ? project.GetProjectPath : Reflect.get(t, k)),
      });
    return { dlg, unmount };
  };

  it('is copied into the project, which the field then names', () => {
    const { dlg, unmount } = inProject();
    const path = pick('mine.lib', MODEL);

    expect(IsPickedFilePath(path)).toBe(true);
    dlg.OnLibraryBrowsed(path, false);
    expect(dlg.m_libraryPathText.GetValue()).toBe('mine.lib');
    expect(new TextDecoder().decode(wxReadFileSync('/mine/mine.lib')!)).toBe(MODEL);
    expect(dlg.BrowsePath()).toBe('/mine/');
    unmount();
  });

  it('never replaces a different file of its name, and takes the same one', () => {
    const { dlg, unmount } = inProject();

    dlg.OnLibraryBrowsed(pick('held.lib', '.model OTHER D\n'), false);
    expect(dlg.m_infoBar).toBe("The project already has a different 'held.lib'.");
    expect(dlg.m_libraryPathText.GetValue()).toBe('diode.lib');
    expect(new TextDecoder().decode(wxReadFileSync('/mine/held.lib')!)).toBe(MODEL);

    dlg.OnLibraryBrowsed(pick('held.lib', MODEL), false);
    expect(dlg.m_libraryPathText.GetValue()).toBe('held.lib');
    unmount();
  });
});
