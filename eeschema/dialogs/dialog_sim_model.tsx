// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `DIALOG_SIM_MODEL` (eeschema/dialogs/dialog_sim_model.{h,cpp}) over DIALOG_SIM_MODEL_BASE: a
 * symbol's simulation model, from a library file or built in, its parameters and which symbol pin
 * is which model pin. It works on a copy of the symbol's fields, for the caller to take over.
 *
 */
import { IO_ERROR } from '@ziroeda/common/exceptions.js';
import { type JSX, useState } from 'react';
import { DisplayErrorMessage } from '@ziroeda/common/confirm.js';
import type { EDA_DRAW_FRAME } from '@ziroeda/common/eda_draw_frame.js';
import { GRAPHIC_PINSHAPE } from '@ziroeda/common/pin_type.js';
import { type EMBEDDED_FILES, KiCadUriPrefix } from '@ziroeda/common/embedded_files.js';
import { GRID_TRICKS } from '@ziroeda/common/grid_tricks.js';
import {
  NULL_REPORTER,
  type Reporter,
  RPT_SEVERITY_ERROR,
  RPT_SEVERITY_UNDEFINED,
  WX_STRING_REPORTER,
} from '@ziroeda/common/reporter.js';
import { strNumCmp, wildCompareString } from '@ziroeda/common/string_utils.js';
import { FIELD_T } from '@ziroeda/common/template_fieldnames.js';
import { GRID_CELL_ICON_TEXT_POPUP } from '@ziroeda/common/widgets/grid_icon_text_helpers.js';
import { WX_GRID } from '@ziroeda/common/widgets/wx_grid.js';
import { wxCheckBox } from '@ziroeda/wx/checkbox.js';
import { wxChoice, wxComboBox } from '@ziroeda/wx/choice.js';
import { IsPickedFilePath } from '@ziroeda/wx/filedlg.js';
import { wxReadFileSync, wxWriteFileSync } from '@ziroeda/wx/filefn.js';
import { type wxGridEvent, wxEVT_GRID_CELL_CHANGED, wxGridTableRequest } from '@ziroeda/wx/grid.js';
import { wxListBox, wxNOT_FOUND } from '@ziroeda/wx/listbox.js';
import { wxNotebook } from '@ziroeda/wx/notebook.js';
import {
  type wxPGProperty,
  wxPropertyCategory,
  wxPropertyGridManager,
  wxStringProperty,
} from '@ziroeda/wx/propgrid.js';
import { wxRadioButton } from '@ziroeda/wx/radiobut.js';
import { wxTextCtrl } from '@ziroeda/wx/textctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import type { LIB_SYMBOL } from '../lib_symbol.js';
import { OPTION_DEFAULT_FLAGS } from '../netlist_exporters/netlist_exporter_spice.js';
import { PinShapeIcons } from '../pin_type.js';
import type { FIELDS_GRID_TABLE } from '../fields_grid_table.js';
import { FindField, GetFieldValue, SCH_FIELD, SetFieldValue } from '../sch_field.js';
import type { SCH_PIN } from '../sch_pin.js';
import { SCH_SYMBOL } from '../sch_symbol.js';
import type { SCHEMATIC } from '../schematic.js';
import { SIM_LIB_MGR } from '../sim/sim_lib_mgr.js';
import type { SIM_LIBRARY } from '../sim/sim_library.js';
import { IBIS_DIFF_FIELD, NOT_CONNECTED, SIM_MODEL, strtol } from '../sim/sim_model.js';
import { IBIS_MODEL_FIELD, IBIS_PIN_FIELD, SIM_MODEL_IBIS } from '../sim/sim_model_ibis.js';
import { SIM_MODEL_L_MUTUAL } from '../sim/sim_model_l_mutual.js';
import { SIM_MODEL_RAW_SPICE } from '../sim/sim_model_raw_spice.js';
import { SIM_MODEL_SPICE_FALLBACK } from '../sim/sim_model_spice_fallback.js';
import { SIM_MODEL_SUBCKT } from '../sim/sim_model_subckt.js';
import {
  CATEGORY,
  DEVICE_T,
  DeviceInfo,
  DIR,
  SIM_DEVICE_FIELD,
  SIM_DEVICE_SUBTYPE_FIELD,
  SIM_LIBRARY_FIELD,
  SIM_NAME_FIELD,
  SIM_PARAMS_FIELD,
  SIM_PINS_FIELD,
  TYPE,
  TypeInfo,
  TYPES,
} from '../sim/sim_model_types.js';
import { SIM_LIBRARY_IBIS } from '../sim/sim_library_ibis.js';
import { SIM_BOOL_PROPERTY, SIM_ENUM_PROPERTY, SIM_STRING_PROPERTY } from '../sim/sim_property.js';
import { NOTATION, SIM_VALUE_TYPE } from '../sim/sim_value.js';
import { SPICE_CIRCUIT_MODEL } from '../sim/spice_circuit_model.js';
import { makeSpiceItem } from '../sim/spice_generator.js';
import { DIALOG_SIM_MODEL_BASE } from './dialog_sim_model_base.js';

export enum PARAM_COLUMN {
  DESCRIPTION,
  VALUE,
  UNIT,
  DEFAULT,
  TYPE,
  END_,
}

export enum PIN_COLUMN {
  SYMBOL,
  MODEL,
}

/** The categories of the parameter grid, in the order they are added. */
const CATEGORIES: readonly (readonly [CATEGORY, string])[] = [
  [CATEGORY.GEOMETRY, 'Geometry'],
  [CATEGORY.AC, 'AC'],
  [CATEGORY.DC, 'DC'],
  [CATEGORY.S_PARAM, 'S-Parameters'],
  [CATEGORY.CAPACITANCE, 'Capacitance'],
  [CATEGORY.TEMPERATURE, 'Temperature'],
  [CATEGORY.NOISE, 'Noise'],
  [CATEGORY.DISTRIBUTED_QUANTITIES, 'Distributed Quantities'],
  [CATEGORY.WAVEFORM, 'Waveform'],
  [CATEGORY.LIMITING_VALUES, 'Limiting Values'],
  [CATEGORY.ADVANCED, 'Advanced'],
  [CATEGORY.FLAGS, 'Flags'],
];

const CATEGORY_NAMES: ReadonlyMap<CATEGORY, string> = new Map(CATEGORIES);

const TYPE_NAMES: Readonly<Record<SIM_VALUE_TYPE, string>> = {
  [SIM_VALUE_TYPE.TYPE_BOOL]: 'Bool',
  [SIM_VALUE_TYPE.TYPE_INT]: 'Int',
  [SIM_VALUE_TYPE.TYPE_FLOAT]: 'Float',
  [SIM_VALUE_TYPE.TYPE_COMPLEX]: 'Complex',
  [SIM_VALUE_TYPE.TYPE_STRING]: 'String',
  [SIM_VALUE_TYPE.TYPE_BOOL_VECTOR]: 'Bool Vector',
  [SIM_VALUE_TYPE.TYPE_INT_VECTOR]: 'Int Vector',
  [SIM_VALUE_TYPE.TYPE_FLOAT_VECTOR]: 'Float Vector',
  [SIM_VALUE_TYPE.TYPE_COMPLEX_VECTOR]: 'Complex Vector',
};

/** Types the Device type choice leaves to the IBIS waveform choice. */
const KIBIS_TYPES: readonly TYPE[] = [
  TYPE.KIBIS_DEVICE,
  TYPE.KIBIS_DRIVER_DC,
  TYPE.KIBIS_DRIVER_RECT,
  TYPE.KIBIS_DRIVER_PRBS,
];

const DEVICES: readonly DEVICE_T[] = Object.values(DEVICE_T).filter(
  (device): device is DEVICE_T => typeof device === 'number',
);

/** One item in the Device choice stands for voltage and current sources' several device types. */
const equivalent = (a: DEVICE_T, b: DEVICE_T): boolean =>
  a === b || DeviceInfo(a).description === DeviceInfo(b).description;

/** Where Browse opens: the folder of the last library picked. */
let s_mruPath = '';

export type SIM_MODEL_SYMBOL = SCH_SYMBOL | LIB_SYMBOL;

export class DIALOG_SIM_MODEL {
  readonly m_notebook = new wxNotebook<'model' | 'pins'>();
  readonly m_modelNotebook = new wxNotebook<'parameters' | 'code'>();
  readonly m_rbLibraryModel = new wxRadioButton(_('SPICE model from file (*.lib, *.sub or *.ibs)'));
  readonly m_rbBuiltinModel = new wxRadioButton(_('Built-in SPICE model'), this.m_rbLibraryModel);
  readonly m_libraryPathText = new wxTextCtrl();
  readonly m_modelFilter = new wxTextCtrl();
  readonly m_modelListBox = new wxListBox();
  readonly m_pinCombobox = new wxComboBox();
  readonly m_differentialCheckbox = new wxCheckBox(_('Differential'));
  readonly m_pinModelCombobox = new wxComboBox();
  readonly m_waveformChoice = new wxChoice();
  readonly m_deviceChoice = new wxChoice();
  readonly m_deviceSubtypeChoice = new wxChoice();
  readonly m_paramGridMgr = new wxPropertyGridManager();
  readonly m_codePreview = new wxTextCtrl();
  readonly m_saveInValueCheckbox = new wxCheckBox();
  readonly m_pinAssignmentsGrid = new WX_GRID();
  readonly m_gridTricks: GRID_TRICKS;
  readonly m_subckt = new wxTextCtrl();
  /** `m_subcktLabel` and `m_subckt` are shown, for a subcircuit. */
  m_subcktShown = true;
  /** What `m_infoBar` shows; null while it is hidden. */
  m_infoBar: string | null = null;

  private readonly m_filesStack: EMBEDDED_FILES[] = [];
  /** The Value text the ${SIM.PARAMS} placeholder took the place of; null when none did. */
  private m_inferredValueRestore: string | null = null;
  private readonly m_libraryModelsMgr: SIM_LIB_MGR;
  private readonly m_builtinModelsMgr: SIM_LIB_MGR;
  private m_prevLibrary = '';
  private m_prevModel: SIM_MODEL | null = null;
  private readonly m_modelListBoxEntryToLibraryIdx = new Map<string, number>();
  /** Pins of the current part. */
  private readonly m_sortedPartPins: SCH_PIN[];
  private readonly m_curModelTypeOfDeviceType = new Map<DEVICE_T, TYPE>();
  private m_curModelType = TYPE.NONE;
  /** Used to add principal parameters to root. */
  private m_firstCategory: wxPGProperty | null = null;
  private m_prevParamGridSelection: wxPGProperty | null = null;

  constructor(
    private readonly m_frame: EDA_DRAW_FRAME,
    private readonly m_symbol: SIM_MODEL_SYMBOL,
    readonly m_fields: SCH_FIELD[],
  ) {
    this.m_libraryModelsMgr = new SIM_LIB_MGR(m_frame.Prj());
    this.m_builtinModelsMgr = new SIM_LIB_MGR(m_frame.Prj());

    this.m_notebook.AddPage('model', _('Model'), true);
    this.m_notebook.AddPage('pins', _('Pin Assignments'));
    this.m_modelNotebook.AddPage('parameters', _('Parameters'), true);
    this.m_modelNotebook.AddPage('code', _('Code'));

    if (m_symbol instanceof SCH_SYMBOL) {
      const schematic = m_symbol.Schematic();

      if (schematic) this.m_filesStack.push(schematic.GetEmbeddedFiles());
    }

    const symbolEmbeddedFiles = m_symbol.GetEmbeddedFiles();

    if (symbolEmbeddedFiles) {
      this.m_filesStack.push(symbolEmbeddedFiles);

      const part = m_symbol instanceof SCH_SYMBOL ? m_symbol.GetLibSymbolRef() : m_symbol;

      part?.AppendParentEmbeddedFiles(this.m_filesStack);
    }

    this.m_libraryModelsMgr.SetFilesStack(this.m_filesStack);
    this.m_builtinModelsMgr.SetFilesStack(this.m_filesStack);

    // Body styles (including De Morgan variants) are equivalences, not additional items to simulate
    this.m_sortedPartPins = this.symbolPins()
      .filter((pin) => !pin.GetParentSymbol()?.IsMultiBodyStyle() || pin.GetBodyStyle() < 2)
      // SIM_MODEL sorts with StrNumCmp too
      .sort((lhs, rhs) => strNumCmp(lhs.GetNumber(), rhs.GetNumber(), true));

    this.m_paramGridMgr.BindSelected(() => this.onParamGridSelectionChange());

    this.m_pinAssignmentsGrid.CreateGrid(0, 2);
    this.m_pinAssignmentsGrid.SetColLabelValue(PIN_COLUMN.SYMBOL, _('Symbol Pin'));
    this.m_pinAssignmentsGrid.SetColLabelValue(PIN_COLUMN.MODEL, _('Model Pin'));
    this.m_gridTricks = new GRID_TRICKS(this.m_pinAssignmentsGrid);
    this.m_pinAssignmentsGrid.Connect(wxEVT_GRID_CELL_CHANGED, (aEvent: wxGridEvent) =>
      this.onPinAssignmentsGridCellChange(aEvent),
    );
  }

  private symbolPins(): SCH_PIN[] {
    return this.m_symbol instanceof SCH_SYMBOL
      ? [...this.m_symbol.GetPins(null)]
      : [...this.m_symbol.GetGraphicalPins(0, 0)];
  }

  // ---- transfer ------------------------------------------------------------------------------

  TransferDataToWindow(): boolean {
    const reporter = new WX_STRING_REPORTER();
    let storeInValue = false;

    // Infer RLC and VI models if they aren't specified
    const inferred = SIM_MODEL.InferSimModel(
      { prefix: this.m_symbol.GetPrefix(), pins: this.symbolPins() },
      this.m_fields,
      false,
      0,
      NOTATION.SI,
    );

    if (inferred.inferred) {
      SetFieldValue(this.m_fields, SIM_DEVICE_FIELD, inferred.deviceType);

      if (inferred.modelType !== '')
        SetFieldValue(this.m_fields, SIM_DEVICE_SUBTYPE_FIELD, inferred.modelType);

      SetFieldValue(this.m_fields, SIM_PARAMS_FIELD, inferred.modelParams);
      SetFieldValue(this.m_fields, SIM_PINS_FIELD, inferred.pinMap);

      storeInValue = true;

      // WriteFields() only rewrites Value when storeInValue stays on, so remember the original
      // text first to restore it verbatim if the user turns storeInValue off.
      const valueField = FindField(this.m_fields, FIELD_T.VALUE)!;

      this.m_inferredValueRestore = valueField.GetText();
      valueField.SetText('${SIM.PARAMS}');
    }

    const libraryFilename = GetFieldValue(this.m_fields, SIM_LIBRARY_FIELD, true, 0);

    if (libraryFilename.slice(libraryFilename.lastIndexOf('/') + 1) !== '') {
      // The model is sourced from a library, optionally with instance overrides.
      this.m_rbLibraryModel.SetValue(true);

      if (!this.loadLibrary(libraryFilename, reporter)) {
        if (reporter.HasMessage()) this.m_infoBar = reporter.GetMessages();

        this.m_libraryPathText.SetValue(libraryFilename);
        this.m_curModelType = SIM_MODEL.ReadTypeFromFields(this.m_fields, true, 0, reporter);

        this.m_libraryModelsMgr.CreateModelFromBase(
          null,
          this.m_sortedPartPins,
          this.m_fields,
          true,
          0,
          reporter,
        );

        this.m_modelListBox.Clear();
        this.m_modelListBox.Append(_('<unknown>'));
        this.m_modelListBox.SetSelection(0);
      } else {
        const modelName = GetFieldValue(this.m_fields, SIM_NAME_FIELD, true, 0);
        const modelIdx = this.m_modelListBox.FindString(modelName);

        if (modelIdx === wxNOT_FOUND) {
          this.m_infoBar = wxFormat(_("No model named '%s' in library."), modelName);

          // Default to first item in library if any exist
          if (this.m_modelListBox.GetCount() > 0) this.m_modelListBox.SetSelection(0);
        } else {
          this.m_infoBar = null;
          this.m_modelListBox.SetSelection(modelIdx);
        }

        this.m_curModelType = this.curModel().GetType();
      }

      this.readIbisFields();
    } else if (
      GetFieldValue(this.m_fields, SIM_DEVICE_FIELD, false, 0) !== '' ||
      GetFieldValue(this.m_fields, SIM_DEVICE_SUBTYPE_FIELD, false, 0) !== ''
    ) {
      // The model is sourced from the instance.
      this.m_rbBuiltinModel.SetValue(true);

      reporter.Clear();
      this.m_curModelType = SIM_MODEL.ReadTypeFromFields(this.m_fields, true, 0, reporter);

      if (reporter.HasMessage()) DisplayErrorMessage(reporter.GetMessages());
    }

    for (const type of TYPES) {
      if (this.m_rbBuiltinModel.GetValue() && type === this.m_curModelType) {
        reporter.Clear();
        this.m_builtinModelsMgr.CreateModelFromFields(
          this.m_fields,
          true,
          0,
          this.m_sortedPartPins,
          reporter,
        );

        if (reporter.HasMessage()) {
          DisplayErrorMessage(
            `${_('Failed to read simulation model from fields.')}\n\n${reporter.GetMessages()}`,
          );
        }
      } else {
        this.m_builtinModelsMgr.CreateModelOfType(type, this.m_sortedPartPins);
      }

      const { deviceType } = TypeInfo(type);

      if (!this.m_curModelTypeOfDeviceType.has(deviceType))
        this.m_curModelTypeOfDeviceType.set(deviceType, type);
    }

    if (storeInValue) this.curModel().SetIsStoredInValue(true);

    this.m_saveInValueCheckbox.SetValue(this.curModel().IsStoredInValue());

    this.onRadioButton();
    return true;
  }

  TransferDataFromWindow(): boolean {
    if (!this.m_pinAssignmentsGrid.CommitPendingChanges()) return false;
    if (!this.m_paramGridMgr.CommitChangesFromEditor()) return false;

    const model = this.curModel();
    let path = '';
    let name = '';

    if (this.m_rbLibraryModel.GetValue()) {
      path = this.m_libraryPathText.GetValue();

      if (!path.startsWith(KiCadUriPrefix)) path = this.relativeToProject(path);

      if (this.m_modelListBox.GetSelection() >= 0) name = this.m_modelListBox.GetStringSelection();
      else if (model instanceof SIM_MODEL_SPICE_FALLBACK)
        name = GetFieldValue(this.m_fields, SIM_NAME_FIELD, false, 0);
    }

    SetFieldValue(this.m_fields, SIM_LIBRARY_FIELD, path, false);
    SetFieldValue(this.m_fields, SIM_NAME_FIELD, name, false);

    this.writeIbisFields();

    if (model.GetType() === TYPE.RAWSPICE) {
      if (this.m_modelNotebook.GetSelection() === 0) this.updateModelCodeTab(model);

      model.SetParamValue('model', this.m_codePreview.GetValue().trim());
    }

    model.SetIsStoredInValue(this.m_saveInValueCheckbox.GetValue());

    for (let row = 0; row < this.m_pinAssignmentsGrid.GetNumberRows(); ++row) {
      const modelPin = this.getModelPinIndex(
        this.m_pinAssignmentsGrid.GetCellValue(row, PIN_COLUMN.MODEL),
      );

      if (modelPin !== NOT_CONNECTED) {
        model.AssignSymbolPinNumberToModelPin(
          modelPin,
          this.m_sortedPartPins[row]!.GetShownNumber(),
        );
      }
    }

    this.removeOrphanedPinAssignments(model);

    model.WriteFields(this.m_fields);

    DIALOG_SIM_MODEL.RestoreInferredValue(
      this.m_fields,
      this.m_inferredValueRestore,
      model.IsStoredInValue(),
    );

    return true;
  }

  /**
   * Restore an inferred passive's Value field after WriteFields(), which rewrites Value only when
   * the model is stored in it: opting out would leave the parked ${SIM.PARAMS} placeholder behind.
   *
   * @param aOriginalValue the Value the placeholder replaced, or null when it replaced none.
   */
  static RestoreInferredValue(
    aFields: readonly SCH_FIELD[],
    aOriginalValue: string | null,
    aStoredInValue: boolean,
  ): void {
    if (aOriginalValue === null || aStoredInValue) return;

    FindField(aFields, FIELD_T.VALUE)?.SetText(aOriginalValue);
  }

  /** The library's model for the chosen component, when it is an IBIS one. */
  private ibisModel(): SIM_MODEL_IBIS | null {
    const model = this.IsIbisLoaded()
      ? this.m_libraryModelsMgr.GetModels()[this.libraryIdx() ?? 0]
      : undefined;

    return model instanceof SIM_MODEL_IBIS ? model : null;
  }

  private readIbisFields(): void {
    const model = this.m_modelListBox.GetSelection() >= 0 ? this.ibisModel() : null;

    if (!model) return;

    this.onModelNameChoice(); // refresh list of pins

    const pin = GetFieldValue(this.m_fields, IBIS_PIN_FIELD, true, 0);
    const i = model.GetIbisPins().findIndex(([number]) => number === pin);

    if (i >= 0) {
      this.m_pinCombobox.SetSelection(i);
      this.onPinCombobox(); // refresh list of models
      this.m_pinModelCombobox.SetStringSelection(
        GetFieldValue(this.m_fields, IBIS_MODEL_FIELD, true, 0),
      );
    }

    const diff = GetFieldValue(this.m_fields, IBIS_DIFF_FIELD, true, 0) === '1';

    model.SwitchSingleEndedDiff(diff);
    this.m_differentialCheckbox.SetValue(diff);
  }

  private writeIbisFields(): void {
    const model = this.ibisModel();

    if (!model) return;

    const pin = model.GetIbisPins()[this.m_pinCombobox.GetSelection()]?.[0] ?? '';
    const diff = model.CanDifferential() && this.m_differentialCheckbox.GetValue();

    SetFieldValue(this.m_fields, IBIS_PIN_FIELD, pin);
    SetFieldValue(this.m_fields, IBIS_MODEL_FIELD, this.m_pinModelCombobox.GetValue());
    SetFieldValue(this.m_fields, IBIS_DIFF_FIELD, diff ? '1' : '');
  }

  /** \a aPath from the project's folder, when it is in there. */
  private relativeToProject(aPath: string): string {
    const projectPath = this.m_frame.Prj().GetProjectPath();
    const folder = projectPath.endsWith('/') ? projectPath : `${projectPath}/`;

    return aPath.startsWith(folder) ? aPath.slice(folder.length) : aPath;
  }

  // ---- what the window shows -----------------------------------------------------------------

  /** Library controls are live: chosen, or nothing chosen yet, which leaves everything live. */
  LibCtrlsEnabled(): boolean {
    return this.m_rbLibraryModel.GetValue() || !this.m_rbBuiltinModel.GetValue();
  }

  BuiltinCtrlsEnabled(): boolean {
    return this.m_rbBuiltinModel.GetValue() || !this.m_rbLibraryModel.GetValue();
  }

  /** `isIbisLoaded`: the Pin, Pin model and Waveform rows are shown. */
  IsIbisLoaded(): boolean {
    return this.library() instanceof SIM_LIBRARY_IBIS;
  }

  DifferentialShown(): boolean {
    const model = this.curModel();

    return this.IsIbisLoaded() && model instanceof SIM_MODEL_IBIS && model.CanDifferential();
  }

  /** The Device type row is shown. */
  SubtypeShown(): boolean {
    return this.m_deviceSubtypeChoice.GetCount() > 1;
  }

  private updateWidgets(): void {
    const enableLibCtrls = this.LibCtrlsEnabled();
    const enableBuiltinCtrls = this.BuiltinCtrlsEnabled();

    this.m_libraryPathText.Enable(enableLibCtrls);
    this.m_modelFilter.Enable(enableLibCtrls && !this.IsIbisLoaded());
    this.m_modelListBox.Enable(enableLibCtrls);
    this.m_pinCombobox.Enable(enableLibCtrls);
    this.m_differentialCheckbox.Enable(enableLibCtrls);
    this.m_pinModelCombobox.Enable(enableLibCtrls);
    this.m_waveformChoice.Enable(enableLibCtrls);
    this.m_deviceChoice.Enable(enableBuiltinCtrls);
    this.m_deviceSubtypeChoice.Enable(enableBuiltinCtrls);

    const model = this.curModel();

    this.updateIbisWidgets(model);
    this.updateBuiltinModelWidgets(model);
    this.updateModelParamsTab(model);
    this.updateModelCodeTab(model);
    this.updatePinAssignments(model, false);

    this.m_prevModel = model;
  }

  private updateIbisWidgets(aModel: SIM_MODEL): void {
    if (aModel === this.m_prevModel) return;

    this.m_waveformChoice.Clear();

    if (!this.IsIbisLoaded()) return;

    for (const type of KIBIS_TYPES) {
      if (!equivalent(TypeInfo(type).deviceType, aModel.GetDeviceType())) continue;

      this.m_waveformChoice.Append(TypeInfo(type).description);

      if (type === aModel.GetType())
        this.m_waveformChoice.SetSelection(this.m_waveformChoice.GetCount() - 1);
    }
  }

  private updateBuiltinModelWidgets(aModel: SIM_MODEL): void {
    // Change the Type choice to match the current device type.
    if (aModel !== this.m_prevModel) {
      this.m_deviceChoice.Clear();
      this.m_deviceSubtypeChoice.Clear();

      if (!this.m_rbLibraryModel.GetValue()) {
        for (const deviceType of DEVICES) {
          if (!DeviceInfo(deviceType).showInMenu) continue;

          this.m_deviceChoice.Append(DeviceInfo(deviceType).description);

          if (equivalent(deviceType, aModel.GetDeviceType()))
            this.m_deviceChoice.SetSelection(this.m_deviceChoice.GetCount() - 1);
        }

        for (const type of TYPES) {
          if (KIBIS_TYPES.includes(type)) continue;

          if (equivalent(TypeInfo(type).deviceType, aModel.GetDeviceType())) {
            this.m_deviceSubtypeChoice.Append(TypeInfo(type).description);

            if (type === aModel.GetType())
              this.m_deviceSubtypeChoice.SetSelection(this.m_deviceSubtypeChoice.GetCount() - 1);
          }
        }
      }
    }

    this.m_modelNotebook.SetSelection(aModel instanceof SIM_MODEL_RAW_SPICE ? 1 : 0);

    if (aModel.HasPrimaryValue()) {
      const { info } = aModel.GetParam(0);

      this.m_saveInValueCheckbox.SetLabel(
        wxFormat(_("Save parameter '%s (%s)' in Value field"), info.description, info.name),
      );
      this.m_saveInValueCheckbox.Enable(true);
    } else {
      this.m_saveInValueCheckbox.SetLabel(_('Save primary parameter in Value field'));
      this.m_saveInValueCheckbox.SetValue(false);
      this.m_saveInValueCheckbox.Enable(false);
    }
  }

  private updateModelParamsTab(aModel: SIM_MODEL): void {
    const grid = this.m_paramGridMgr;

    if (aModel !== this.m_prevModel) {
      grid.SetColumnCount(PARAM_COLUMN.END_);

      grid.SetColumnTitle(PARAM_COLUMN.DESCRIPTION, _('Parameter'));
      grid.SetColumnTitle(PARAM_COLUMN.VALUE, _('Value'));
      grid.SetColumnTitle(PARAM_COLUMN.UNIT, _('Unit'));
      grid.SetColumnTitle(PARAM_COLUMN.DEFAULT, _('Default'));
      grid.SetColumnTitle(PARAM_COLUMN.TYPE, _('Type'));

      grid.Clear();
      this.m_firstCategory = null;
      this.m_prevParamGridSelection = null;

      for (const [, name] of CATEGORIES) {
        const category = grid.Append(new wxPropertyCategory(name));

        this.m_firstCategory ??= category;
        grid.HideProperty(name);
      }

      for (let i = 0; i < aModel.GetParamCount(); ++i) this.addParamPropertyIfRelevant(aModel, i);

      grid.CollapseAll();
      grid.Expand('AC');
      grid.Expand('Waveform');
    }

    // Model values other than the currently edited value may have changed. Update them.
    // This feature is called "autofill" and present only in certain models. Don't do it for
    // models that don't have it for performance reasons.
    if (aModel.HasAutofill()) {
      for (const property of grid.Properties()) {
        if ('GetParam' in property)
          property.SetValueFromString(
            (property as wxPGProperty & { GetParam(): { value: string } }).GetParam().value,
          );
      }

      grid.Refresh();
    }
  }

  private updateModelCodeTab(aModel: SIM_MODEL): void {
    if (aModel instanceof SIM_MODEL_SPICE_FALLBACK) return;

    let modelName = this.m_modelListBox.GetStringSelection();

    if (this.m_rbBuiltinModel.GetValue() || modelName === '')
      modelName = GetFieldValue(this.m_fields, FIELD_T.REFERENCE);

    this.m_codePreview.SetValue(aModel.SpiceGenerator().Preview(makeSpiceItem({ modelName })));
  }

  private updatePinAssignments(aModel: SIM_MODEL, aForceRefreshFromModel: boolean): void {
    const grid = this.m_pinAssignmentsGrid;
    let refreshFromModel = aForceRefreshFromModel;

    if (grid.GetNumberRows() === 0) {
      grid.AppendRows(this.m_sortedPartPins.length);

      for (let ii = 0; ii < grid.GetNumberRows(); ++ii) {
        grid.SetReadOnly(ii, PIN_COLUMN.SYMBOL);
        grid.SetCellValue(ii, PIN_COLUMN.SYMBOL, this.getSymbolPinString(ii));
      }

      refreshFromModel = true;
    }

    if (refreshFromModel) {
      // Reset the grid.
      for (let row = 0; row < grid.GetNumberRows(); ++row)
        grid.SetCellValue(row, PIN_COLUMN.MODEL, _('Not Connected'));

      // Now set up the grid values in the Model column.
      for (let modelPin = 0; modelPin < aModel.GetPinCount(); ++modelPin) {
        const { symbolPinNumber } = aModel.GetPin(modelPin);

        if (symbolPinNumber === '') continue;

        const row = this.m_sortedPartPins.findIndex((pin) => pin.GetNumber() === symbolPinNumber);

        if (row >= 0)
          grid.SetCellValue(row, PIN_COLUMN.MODEL, this.getModelPinString(aModel, modelPin));
      }
    }

    // Set up the Model column cell editors with dropdown options.
    const icons: string[] = [];
    const choices: string[] = [];

    for (let jj = 0; jj < aModel.GetPinCount(); ++jj) {
      icons.push(
        aModel.GetPin(jj).symbolPinNumber !== '' ? PinShapeIcons()[GRAPHIC_PINSHAPE.LINE]! : '',
      );
      choices.push(this.getModelPinString(aModel, jj));
    }

    icons.push('');
    choices.push(_('Not Connected'));

    for (let ii = 0; ii < grid.GetNumberRows(); ++ii) {
      grid.SetCellEditor(ii, PIN_COLUMN.MODEL, new GRID_CELL_ICON_TEXT_POPUP(icons, choices));

      // Assignment stays the same, but model pin names need to be updated
      const modelPin = this.getModelPinIndex(grid.GetCellValue(ii, PIN_COLUMN.MODEL));

      if (modelPin >= 0)
        grid.SetCellValue(ii, PIN_COLUMN.MODEL, this.getModelPinString(aModel, modelPin));
    }

    // Hidden once for a model that is no subcircuit, upstream never shows them again
    if (aModel instanceof SIM_MODEL_SUBCKT) this.m_subckt.SetValue(aModel.GetSpiceCode());
    else this.m_subcktShown = false;
  }

  private removeOrphanedPinAssignments(aModel: SIM_MODEL): void {
    for (let i = 0; i < aModel.GetPinCount(); ++i) {
      if (!this.m_symbol.GetPin(aModel.GetPin(i).symbolPinNumber))
        aModel.AssignSymbolPinNumberToModelPin(i, '');
    }
  }

  // ---- the library ---------------------------------------------------------------------------

  private loadLibrary(aLibraryPath: string, aReporter: Reporter, aForceReload = false): boolean {
    if (this.m_prevLibrary === aLibraryPath && !aForceReload) return true;

    this.m_libraryModelsMgr.SetLibrary(aLibraryPath, aReporter);
    this.m_libraryPathText.SetValue(aLibraryPath);
    this.m_modelListBoxEntryToLibraryIdx.clear();

    if (aReporter.HasMessageOfSeverity(RPT_SEVERITY_UNDEFINED | RPT_SEVERITY_ERROR)) {
      this.m_libraryModelsMgr.Clear();
      this.m_modelListBox.Clear();
      this.m_pinModelCombobox.Set([]);
      this.m_pinCombobox.Set([]);
      this.m_waveformChoice.Clear();
      this.m_prevLibrary = '';
      return false;
    }

    const modelName = GetFieldValue(this.m_fields, SIM_NAME_FIELD, true, 0);
    const models = this.library()?.GetModels() ?? [];

    for (const { name, model } of models) {
      this.m_libraryModelsMgr.CreateModelFromBase(
        model,
        this.m_sortedPartPins,
        name === modelName ? this.m_fields : null,
        true,
        0,
        aReporter,
      );
    }

    this.m_rbLibraryModel.SetValue(true);

    for (const { name } of models)
      this.m_modelListBoxEntryToLibraryIdx.set(name, this.m_modelListBoxEntryToLibraryIdx.size);

    this.m_modelListBox.Clear();
    this.m_modelListBox.Append(models.map(({ name }) => name).sort());

    if (!models.some(({ name }) => name === modelName)) {
      this.m_infoBar = wxFormat(_("No model named '%s' in '%s'."), modelName, aLibraryPath);
      return false;
    }

    if (this.IsIbisLoaded()) {
      this.m_pinModelCombobox.Set([]);
      this.m_pinCombobox.Set([]);
    }

    this.m_modelListBox.SetStringSelection(modelName);

    this.m_curModelType = this.curModel().GetType();

    this.m_prevLibrary = aLibraryPath;
    return true;
  }

  private library(): SIM_LIBRARY | null {
    const libraries = [...this.m_libraryModelsMgr.GetLibraries().values()];

    return libraries.length === 1 ? libraries[0]! : null;
  }

  // ---- parameters ----------------------------------------------------------------------------

  private addParamPropertyIfRelevant(aModel: SIM_MODEL, aParamIndex: number): void {
    const { info } = aModel.GetParam(aParamIndex);

    if (
      info.dir === DIR.DIR_OUT ||
      info.category === CATEGORY.INITIAL_CONDITIONS ||
      info.category === CATEGORY.SUPERFLUOUS
    )
      return;

    const property = this.newParamProperty(aModel, aParamIndex);
    const category = CATEGORY_NAMES.get(info.category);

    if (category === undefined) {
      this.m_paramGridMgr.Insert(this.m_firstCategory!, property);
    } else {
      this.m_paramGridMgr.HideProperty(category, false);
      this.m_paramGridMgr.AppendIn(category, property);
    }
  }

  private newParamProperty(aModel: SIM_MODEL, aParamIndex: number): wxPGProperty {
    const { info } = aModel.GetParam(aParamIndex);
    const label = info.description === '' ? info.name : `${info.description} (${info.name})`;
    let property: wxPGProperty;

    switch (info.type) {
      case SIM_VALUE_TYPE.TYPE_BOOL:
        property = new SIM_BOOL_PROPERTY(label, info.name, aModel, aParamIndex);
        break;

      case SIM_VALUE_TYPE.TYPE_INT:
      case SIM_VALUE_TYPE.TYPE_FLOAT:
        property = new SIM_STRING_PROPERTY(label, info.name, aModel, aParamIndex, info.type);
        break;

      case SIM_VALUE_TYPE.TYPE_STRING: {
        // Special case: K-line mutual inductance statement parameters l1 and l2 are references
        // to other inductors in the circuit.
        const values =
          aModel instanceof SIM_MODEL_L_MUTUAL && (info.name === 'l1' || info.name === 'l2')
            ? this.inductors()
            : info.enumValues;

        property =
          values.length === 0
            ? new SIM_STRING_PROPERTY(label, info.name, aModel, aParamIndex, info.type)
            : new SIM_ENUM_PROPERTY(label, info.name, aModel, aParamIndex, values);
        break;
      }

      default:
        property = new wxStringProperty(label, info.name);
        break;
    }

    property.SetUnits(info.unit);
    property.SetCell(PARAM_COLUMN.DEFAULT, info.defaultValue);
    property.SetCell(PARAM_COLUMN.TYPE, TYPE_NAMES[info.type]);

    return property;
  }

  /** The inductors of the schematic being edited; none from the symbol editor. */
  private inductors(): string[] {
    const schematic: SCHEMATIC | null =
      this.m_symbol instanceof SCH_SYMBOL ? this.m_symbol.Schematic() : null;

    if (!schematic) return [];

    const circuit = new SPICE_CIRCUIT_MODEL(schematic);

    circuit.ReadSchematicAndLibraries(OPTION_DEFAULT_FLAGS, new NULL_REPORTER());

    return circuit
      .GetItems()
      .filter((item) => item.model?.GetDeviceType() === DEVICE_T.L)
      .map((item) => item.refName)
      .sort((a, b) => strNumCmp(a, b, true));
  }

  // ---- models and pins -----------------------------------------------------------------------

  /** Where the library manager keeps the chosen model. */
  private libraryIdx(): number | undefined {
    return this.m_modelListBoxEntryToLibraryIdx.get(this.m_modelListBox.GetStringSelection());
  }

  curModel(): SIM_MODEL {
    const builtin = this.m_builtinModelsMgr.GetModels();

    if (this.m_rbLibraryModel.GetValue()) {
      const idx = this.libraryIdx();
      const model = idx === undefined ? undefined : this.m_libraryModelsMgr.GetModels()[idx];

      if (model) return model;
    } else {
      const model = builtin[this.m_curModelType];

      if (model) return model;
    }

    return builtin[TYPE.NONE]!;
  }

  private getSymbolPinString(aSymbolPinIndex: number): string {
    const pin = this.m_sortedPartPins[aSymbolPinIndex]!;
    const number = pin.GetShownNumber();
    const name = pin.GetShownName();

    return name !== '' && name !== number ? `${number} ("${name}")` : number;
  }

  private getModelPinString(aModel: SIM_MODEL, aModelPinIndex: number): string {
    const number = String(aModelPinIndex + 1);
    const name =
      aModelPinIndex >= 0 && aModelPinIndex < aModel.GetPinCount()
        ? aModel.GetPin(aModelPinIndex).modelPinName
        : '';

    return name !== '' && name !== number ? `${number} ("${name}")` : number;
  }

  /** The number a model pin's text begins with; "Not Connected", in any language, begins with none. */
  private getModelPinIndex(aModelPinString: string): number {
    return strtol(aModelPinString.split(' ')[0]!) - 1;
  }

  // ---- events --------------------------------------------------------------------------------

  onRadioButton(): void {
    this.m_prevModel = null; // Ensure the Model panel will be rebuild after updating other params.
    this.updateWidgets();
  }

  onLibraryPathText(): void {
    this.m_rbLibraryModel.SetValue(true);
  }

  onLibraryPathTextEnter(): void {
    this.m_rbLibraryModel.SetValue(true);

    const reporter = new WX_STRING_REPORTER();
    const path = this.m_libraryPathText.GetValue();

    if (this.loadLibrary(path, reporter, true) || path === '') this.m_infoBar = null;
    else if (reporter.HasMessage()) this.m_infoBar = reporter.GetMessages();

    this.updateWidgets();
  }

  /** Where the Browse Models dialog opens. */
  BrowsePath(): string {
    return s_mruPath || this.m_frame.Prj().GetProjectPath();
  }

  ProjectDir(): string {
    return this.m_frame.Prj().GetProjectPath().replace(/\/$/, '');
  }

  /** `onBrowseButtonClick`, once a file is picked; \a aEmbed is the dialog's Embed File box. */
  OnLibraryBrowsed(aPath: string, aEmbed: boolean): void {
    this.m_rbLibraryModel.SetValue(true);

    const embedded = aEmbed ? this.m_filesStack[0]?.AddFile(aPath, false) : null;
    let file: string | null = aPath;

    // Web delta: upstream points the field at the file where it lies. A page cannot read the
    // computer's disk again, so the file is copied into the project.
    if (!embedded && IsPickedFilePath(aPath)) file = this.copyIntoProject(aPath);

    if (file === null) {
      this.m_infoBar = wxFormat(
        _("The project already has a different '%s'."),
        aPath.slice(aPath.lastIndexOf('/') + 1),
      );
      this.updateWidgets();
      return;
    }

    if (!IsPickedFilePath(file)) s_mruPath = file.slice(0, file.lastIndexOf('/') + 1);

    const path = embedded ? embedded.GetLink() : this.relativeToProject(file);
    const reporter = new WX_STRING_REPORTER();

    if (this.loadLibrary(path, reporter, true)) this.m_infoBar = null;
    else if (reporter.HasMessage()) this.m_infoBar = reporter.GetMessages();

    this.updateWidgets();
  }

  /** The file's place in the project; null when another file has its name there. */
  private copyIntoProject(aPath: string): string | null {
    const target = `${this.ProjectDir()}/${aPath.slice(aPath.lastIndexOf('/') + 1)}`;
    const data = wxReadFileSync(aPath);
    const held = wxReadFileSync(target);

    if (!data) return aPath;
    if (held)
      return held.length === data.length && held.every((b, i) => b === data[i]) ? target : null;

    return wxWriteFileSync(target, data) ? target : aPath;
  }

  /** `onFilterCharHook`: Up and Down move through the models while the filter is typed. */
  onFilterCharHook(aKey: string): boolean {
    const count = this.m_modelListBox.GetCount();

    if (count === 0 || (aKey !== 'ArrowUp' && aKey !== 'ArrowDown')) return false;

    const sel = this.m_modelListBox.GetSelection();

    if (aKey === 'ArrowUp')
      this.m_modelListBox.SetSelection(sel === wxNOT_FOUND ? count - 1 : Math.max(sel - 1, 0));
    else this.m_modelListBox.SetSelection(sel === wxNOT_FOUND ? 0 : Math.min(sel + 1, count - 1));

    return true;
  }

  onModelFilter(): void {
    const library = this.library();

    if (!library) return;

    const current = this.m_modelListBox.GetStringSelection();
    const filter = `*${this.m_modelFilter.GetValue()}*`;

    this.m_modelListBox.Clear();
    this.m_modelListBox.Append(
      library
        .GetModels()
        .map(({ name }) => name)
        .filter((name) => wildCompareString(filter, name, true))
        .sort(),
    );

    if (this.m_modelListBox.GetCount() > 0 && !this.m_modelListBox.SetStringSelection(current))
      this.m_modelListBox.SetSelection(0);
  }

  onModelNameChoice(): void {
    if (this.IsIbisLoaded()) {
      const ibisModel = this.curModel();

      if (!(ibisModel instanceof SIM_MODEL_IBIS)) return;

      this.m_pinCombobox.Set(
        ibisModel.GetIbisPins().map(([number, signal]) => `${number} - ${signal}`),
      );
      this.m_pinModelCombobox.Set([]);
    }

    this.m_rbLibraryModel.SetValue(true);

    const model = this.curModel();

    if (model instanceof SIM_MODEL_SPICE_FALLBACK) {
      const code = model
        .GetSpiceCode()
        .split('\n')
        .filter((line) => !line.startsWith('*'))
        .join('\n');

      this.m_infoBar = wxFormat(_('Failed to parse:\n\n%s\nUsing generic SPICE model.'), code);
    } else {
      this.m_infoBar = null;
    }

    this.updateWidgets();
  }

  onPinCombobox(): void {
    const model = this.curModel();
    const library = this.library();
    const pin =
      model instanceof SIM_MODEL_IBIS
        ? model.GetIbisPins()[this.m_pinCombobox.GetSelection()]?.[0]
        : undefined;

    if (
      !(model instanceof SIM_MODEL_IBIS) ||
      !(library instanceof SIM_LIBRARY_IBIS) ||
      pin === undefined
    )
      return;

    model.ChangePin(library.m_kibis, pin);
    model.m_enableDiff = library.isPinDiff(model.GetComponentName(), pin);

    this.m_pinModelCombobox.Set(model.GetIbisModels());

    if (this.m_pinModelCombobox.GetCount() === 1) this.m_pinModelCombobox.SetSelection(0);

    this.updateWidgets();
  }

  onPinComboboxTextEnter(): void {
    this.m_pinCombobox.SetSelection(this.m_pinCombobox.FindString(this.m_pinCombobox.GetValue()));
    this.onPinModelCombobox();
  }

  onPinModelCombobox(): void {
    this.updateWidgets();
  }

  onPinModelComboboxTextEnter(): void {
    this.m_pinModelCombobox.SetSelection(
      this.m_pinModelCombobox.FindString(this.m_pinModelCombobox.GetValue()),
    );
  }

  onDifferentialCheckbox(): void {
    const model = this.curModel();

    if (!(model instanceof SIM_MODEL_IBIS)) return;

    model.SwitchSingleEndedDiff(this.m_differentialCheckbox.GetValue() && model.CanDifferential());
    this.updateWidgets();
  }

  onWaveformChoice(): void {
    const deviceType = this.curModel().GetDeviceType();
    const description = this.m_waveformChoice.GetStringSelection();
    const type = KIBIS_TYPES.find((t) => description === TypeInfo(t).description);
    const base = this.ibisModel();

    if (type !== undefined && base) {
      const model = new SIM_MODEL_IBIS(type, base);

      this.m_libraryModelsMgr.SetModel(this.libraryIdx() ?? 0, model);

      try {
        model.ReadDataFields(this.m_fields, true, 0, this.m_sortedPartPins);
      } catch (e) {
        if (!(e instanceof IO_ERROR)) throw e;

        DisplayErrorMessage(e.What());
      }

      this.m_curModelType = type;
    }

    this.m_curModelTypeOfDeviceType.set(deviceType, this.m_curModelType);
    this.updateWidgets();
  }

  onDeviceTypeChoice(): void {
    this.m_rbBuiltinModel.SetValue(true);

    const description = this.m_deviceChoice.GetStringSelection();
    const deviceType = DEVICES.find((device) => DeviceInfo(device).description === description);

    if (deviceType !== undefined)
      this.m_curModelType = this.m_curModelTypeOfDeviceType.get(deviceType)!;

    this.updateWidgets();
  }

  onTypeChoice(): void {
    const deviceType = this.curModel().GetDeviceType();
    const description = this.m_deviceSubtypeChoice.GetStringSelection();
    const type = TYPES.find(
      (t) =>
        equivalent(deviceType, TypeInfo(t).deviceType) && description === TypeInfo(t).description,
    );

    if (type !== undefined) this.m_curModelType = type;

    this.m_curModelTypeOfDeviceType.set(deviceType, this.m_curModelType);
    this.updateWidgets();
  }

  onPinAssignmentsGridSize(aGridWidth: number): void {
    this.m_pinAssignmentsGrid.SetColSize(PIN_COLUMN.MODEL, Math.trunc(aGridWidth / 2));
    this.m_pinAssignmentsGrid.SetColSize(PIN_COLUMN.SYMBOL, Math.trunc(aGridWidth / 2));
  }

  onPageChanging(): void {
    this.updateModelCodeTab(this.curModel());
  }

  private onPinAssignmentsGridCellChange(aEvent: wxGridEvent): void {
    const oldModelPin = this.getModelPinIndex(aEvent.GetString());
    const modelPin = this.getModelPinIndex(
      this.m_pinAssignmentsGrid.GetCellValue(aEvent.GetRow(), aEvent.GetCol()),
    );
    const model = this.curModel();

    if (oldModelPin !== NOT_CONNECTED) model.AssignSymbolPinNumberToModelPin(oldModelPin, '');

    if (modelPin !== NOT_CONNECTED) {
      model.AssignSymbolPinNumberToModelPin(
        modelPin,
        this.m_sortedPartPins[aEvent.GetRow()]!.GetShownNumber(),
      );
    }

    this.updatePinAssignments(model, true);
    aEvent.Skip();
  }

  /** Jump over categories, opening a closed one on the way. */
  private onParamGridSelectionChange(): void {
    const grid = this.m_paramGridMgr;
    const selection = grid.GetSelection();

    if (selection?.IsCategory()) {
      const rows = grid.VisibleRows();
      const fromBelow =
        this.m_prevParamGridSelection !== null &&
        rows[rows.indexOf(selection) + 1] === this.m_prevParamGridSelection;
      const wasExpanded = selection.m_expanded;

      if (!wasExpanded) grid.Expand(selection);

      this.m_prevParamGridSelection = selection;
      grid.Navigate(fromBelow && wasExpanded ? -1 : 1);
      return;
    }

    this.m_prevParamGridSelection = selection;
  }
}

/**
 * `OnEditSpiceModel` of the two symbol properties dialogs, before the window: copies of the fields
 * in \a aTable for DIALOG_SIM_MODEL to work on; null when a cell edit will not end.
 */
export function CopyFieldsForSimModel(
  aGrid: WX_GRID,
  aTable: FIELDS_GRID_TABLE,
): SCH_FIELD[] | null {
  if (!aGrid.CommitPendingChanges()) return null;

  aGrid.ClearSelection();
  return aTable.Fields().map((field) => SCH_FIELD.copyOf(field));
}

/** ...and after its OK: what it did to them, into the table. */
export function TakeSimModelFields(
  aGrid: WX_GRID,
  aTable: FIELDS_GRID_TABLE,
  aFields: readonly SCH_FIELD[],
): void {
  // Add in any new fields
  for (const editedField of aFields) {
    const existingField = aTable.Fields().find((f) => f.GetName() === editedField.GetName());

    if (existingField) {
      existingField.SetText(editedField.GetText());
    } else {
      aTable.push_back(editedField);
      aGrid.ProcessTableMessage(wxGridTableRequest.wxGRIDTABLE_NOTIFY_ROWS_APPENDED, 1, 0);
    }
  }

  // Remove any deleted fields
  for (let ii = aTable.size() - 1; ii >= 0; --ii) {
    const name = aTable.at(ii).GetName();

    if (aFields.some((f) => f.GetName() === name)) continue;

    aGrid.ClearSelection();
    aTable.erase(ii);
    aGrid.ProcessTableMessage(wxGridTableRequest.wxGRIDTABLE_NOTIFY_ROWS_DELETED, ii, 1);
  }

  aGrid.ForceRefresh();
}

/** DIALOG_SIM_MODEL's window over its base. */
export function DialogSimModel({
  dlg,
  onOk,
  onCancel,
}: {
  dlg: DIALOG_SIM_MODEL;
  onOk: () => void;
  onCancel: () => void;
}): JSX.Element {
  // The controls redraw themselves; what the dialog shows and hides is redrawn from here
  const [, refresh] = useState(() => dlg.TransferDataToWindow() && 0);

  return (
    <DIALOG_SIM_MODEL_BASE
      dlg={dlg}
      onChange={() => refresh((n) => Number(n) + 1)}
      onOK={() => {
        if (dlg.TransferDataFromWindow()) onOk();
      }}
      onCancel={onCancel}
    />
  );
}
