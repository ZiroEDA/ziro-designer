// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/kibis/ibis_parser.{h,cpp}`: `IbisParser`, a reader of IBIS files (I/O Buffer
 * Information Specification), and the classes it fills. Its messages are plain English upstream
 * too.
 *
 * KiCad keeps two NaNs apart by their bits, "NA" and invalid. A JavaScript NaN has no bits to tell,
 * so NA is the NaN here, and `TypMinMaxValue`, the only class an invalid number is ever checked in,
 * remembers which of its values are the other kind.
 */
import { _ } from '@ziroeda/wx/translation.js';
import {
  type Reporter,
  RPT_SEVERITY_ACTION,
  RPT_SEVERITY_ERROR,
  RPT_SEVERITY_INFO,
  RPT_SEVERITY_WARNING,
  type Severity,
} from '@ziroeda/common/reporter.js';
import { stod, strtol10 } from '@ziroeda/libc/stdlib.js';
import { wxReadFileSync } from '@ziroeda/wx/filefn.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';

/** Up to v7.0, IBIS is fully backward compatible. */
const IBIS_MAX_VERSION = 7.0;
/** The official limit is 1024. */
const IBIS_MAX_LINE_LENGTH = 2048;

/** `nan( NAN_NA )`. */
const NA = Number.NaN;

export type REPORTER = Reporter | null;

export class IBIS_BASE {
  constructor(public m_Reporter: REPORTER) {}

  Report(aMsg: string, aSeverity: Severity = RPT_SEVERITY_INFO): void {
    this.m_Reporter?.Report(aMsg, aSeverity);
  }
}

/** `IBIS_BASE::doubleToString`: scientific notation. */
export const doubleToString = (aNumber: number): string => wxFormat('%e', aNumber);

/** The errors of one Check(): the first is announced by \a aHeading. */
class CHECKER {
  status = true;

  constructor(
    private readonly m_owner: IBIS_BASE,
    private readonly m_heading: string,
  ) {}

  /** Report \a aMsg if \a aFailed. */
  Fail(aFailed: boolean, aMsg: string): void {
    if (!aFailed) return;

    if (this.status) this.m_owner.Report(this.m_heading, RPT_SEVERITY_ACTION);

    this.FailQuietly(true, aMsg);
  }

  /** The same, without the heading. */
  FailQuietly(aFailed: boolean, aMsg: string): void {
    if (!aFailed) return;

    this.m_owner.Report(aMsg, RPT_SEVERITY_ERROR);
    this.status = false;
  }
}

export enum IBIS_CORNER {
  TYP = 0,
  MIN,
  MAX,
}

export enum IBIS_MATRIX_TYPE {
  // All matrices are supposed to be symmetrical, only upper right triangle is given
  UNDEFINED,
  BANDED, // Give the main diagonal + [bandwidth] elements on the right
  SPARSE, // Only give non-zero values.
  FULL, // Give the whole upper triangle.
}

export class IBIS_MATRIX extends IBIS_BASE {
  m_type = IBIS_MATRIX_TYPE.UNDEFINED;
  m_rows = -1;
  m_cols = -1;
  m_data: number[] = [];

  Check(): boolean {
    if (this.m_rows < 1 || this.m_cols < 1) {
      this.Report(_('Dimension of matrices should be >= 1.'), RPT_SEVERITY_ERROR);
      return false;
    }

    if (this.m_data.some(Number.isNaN)) {
      this.Report(_('There are NaN elements in a matrix.'), RPT_SEVERITY_ERROR);
      return false;
    }

    return true;
  }
}

export class IbisHeader extends IBIS_BASE {
  m_ibisVersion = -1;
  m_fileRevision = -1;
  m_fileName = '';
  m_source = '';
  m_date = '';
  m_notes = '';
  m_disclaimer = '';
  m_copyright = '';

  Check(): boolean {
    const check = new CHECKER(this, _('Checking Header...'));

    check.Fail(this.m_ibisVersion === -1, _('Missing [IBIS Ver]'));
    check.Fail(
      this.m_ibisVersion > IBIS_MAX_VERSION,
      _('The parser does not handle this IBIS version'),
    );
    check.Fail(this.m_fileRevision === -1, _('Missing [File Rev]'));
    check.Fail(this.m_fileName === '', _('Missing [File Name]'));
    check.Fail(
      !/\.(ibs|pkg|ebd|ims)$/.test(this.m_fileName),
      'Invalid file extension in [File Name]',
    );

    return check.status;
  }
}

export class TypMinMaxValue extends IBIS_BASE {
  readonly value: [number, number, number] = [NA, NA, NA];
  /** Which values are an invalid number rather than NA. */
  private readonly m_invalid: [boolean, boolean, boolean] = [false, false, false];

  Set(aCorner: IBIS_CORNER, aNumber: IBIS_NUMBER): void {
    this.value[aCorner] = aNumber.value;
    this.m_invalid[aCorner] = aNumber.invalid;
  }

  Clone(): TypMinMaxValue {
    const copy = new TypMinMaxValue(this.m_Reporter);

    this.value.forEach((value, ii) => copy.Set(ii, { value, invalid: this.m_invalid[ii]! }));
    return copy;
  }

  isNA(): boolean {
    return this.isNumberNA(IBIS_CORNER.TYP);
  }

  isNumberNA(aCorner: IBIS_CORNER): boolean {
    return Number.isNaN(this.value[aCorner]) && !this.m_invalid[aCorner];
  }

  Check(): boolean {
    return !this.m_invalid.includes(true);
  }

  Add(aValue: TypMinMaxValue): void {
    if (aValue.isNA()) return;

    this.value[IBIS_CORNER.TYP] += aValue.value[IBIS_CORNER.TYP];
    this.value[IBIS_CORNER.MIN] += aValue.value[IBIS_CORNER.MIN];
    this.value[IBIS_CORNER.MAX] += aValue.value[IBIS_CORNER.MAX];
  }
}

export class IbisComponentPackage extends IBIS_BASE {
  readonly m_Rpkg = new TypMinMaxValue(this.m_Reporter);
  readonly m_Lpkg = new TypMinMaxValue(this.m_Reporter);
  readonly m_Cpkg = new TypMinMaxValue(this.m_Reporter);

  Check(): boolean {
    let status = true;

    for (const [name, value] of [
      ['R_pkg', this.m_Rpkg],
      ['L_pkg', this.m_Lpkg],
      ['C_pkg', this.m_Cpkg],
    ] as const) {
      if (!value.Check() || value.isNA()) {
        this.Report(_(`Missing or invalid ${name} value.`), RPT_SEVERITY_ERROR);
        status = false;
      }
    }

    return status;
  }
}

/** A pin whose R, L or C cannot be read ends the parsing, so Check() never sees one. */
export class IbisComponentPin extends IBIS_BASE {
  m_pinName = '';
  m_signalName = '';
  m_modelName = '';
  m_Rpin = NA;
  m_Lpin = NA;
  m_Cpin = NA;
  m_Rcol = 0;
  m_Lcol = 0;
  m_Ccol = 0;
  m_dummy = false;

  Check(): boolean {
    if (this.m_dummy) return true;

    const check = new CHECKER(this, `Checking pin ${this.m_pinName}`);

    check.Fail(this.m_pinName === '', _('Pin name cannot be empty.'));
    check.Fail(this.m_signalName === '', _('Signal name cannot be empty.'));
    check.Fail(this.m_modelName === '', _('Model name cannot be empty.'));

    return check.status;
  }
}

export interface IbisComponentPinMapping {
  m_pinName: string;
  m_PDref: string;
  m_PUref: string;
  m_GNDClampRef: string;
  m_POWERClampRef: string;
  m_extRef: string;
}

export interface IbisDiffPinEntry {
  pinA: string;
  pinB: string;
}

export interface IbisComponentSeriesPinMapping {
  m_pin1: string;
  m_pin2: string;
  m_modelName: string;
  m_functionTableGroup: string;
}

export class IbisComponent extends IBIS_BASE {
  m_name = '';
  m_manufacturer = '';
  readonly m_package = new IbisComponentPackage(this.m_Reporter);
  readonly m_pins: IbisComponentPin[] = [];
  readonly m_pinMappings: IbisComponentPinMapping[] = [];
  m_packageModel = '';
  /** `m_diffPin.m_entries` */
  readonly m_diffPins: IbisDiffPinEntry[] = [];
  readonly m_seriesPinMappings: IbisComponentSeriesPinMapping[] = [];

  Check(): boolean {
    const check = new CHECKER(this, `Checking component ${this.m_name}`);

    check.Fail(this.m_name === '', _('Component: name cannot be empty.'));
    check.Fail(this.m_manufacturer === '', _('Component: manufacturer cannot be empty.'));
    check.Fail(!this.m_package.Check(), _('Component: invalid package.'));
    check.Fail(this.m_pins.length < 1, _('Component: no pin'));

    return this.m_pins.map((pin) => pin.Check()).every(Boolean) && check.status;
  }
}

export interface IbisModelSelectorEntry {
  m_modelName: string;
  m_modelDescription: string;
}

export interface IbisModelSelector {
  m_name: string;
  m_models: IbisModelSelectorEntry[];
}

export interface IVtableEntry {
  V: number;
  I: TypMinMaxValue;
}

export class IVtable extends IBIS_BASE {
  readonly m_entries: IVtableEntry[] = [];

  /** TODO upstream: check that the table is monotonic. */
  Check(): boolean {
    for (const entry of this.m_entries) {
      const bad = Number.isNaN(entry.V) ? 'voltage' : entry.I.Check() ? null : 'current';

      if (bad) {
        this.Report(_(`There is an invalid ${bad} in an IV table`), RPT_SEVERITY_ERROR);
        return false;
      }
    }

    return true;
  }

  /** An XSPICE pwl source that has this table's current. */
  Spice(
    aN: number,
    aPort1: string,
    aPort2: string,
    aNegateI: boolean,
    aModelName: string,
    aCorner: IBIS_CORNER,
  ): string {
    if (this.m_entries.length === 0) return '';

    const entries = this.m_entries.filter((entry) => !entry.I.isNumberNA(aCorner));
    const array = (aValue: (aEntry: IVtableEntry) => number): string =>
      entries.map((entry) => `${doubleToString(aValue(entry))}\n+`).join('');
    const current = aNegateI ? `${aPort2} ${aPort1}` : `${aPort1} ${aPort2}`;

    return (
      `a${aN} %vd(${aPort1} ${aPort2}) %id(${current}) ${aModelName}\n\n` +
      `.model ${aModelName} pwl(\n+ x_array=[${array((entry) => entry.V)}]\n` +
      `+ y_array=[${array((entry) => entry.I.value[aCorner])}]\n` +
      '+ input_domain=0.05 fraction=TRUE)\n\n'
    );
  }
}

export interface VTtableEntry {
  t: number;
  V: TypMinMaxValue;
}

/** Model_type, spelled in the file as MODEL_TYPE_NAMES has it. */
export enum IBIS_MODEL_TYPE {
  UNDEFINED,
  INPUT_STD,
  OUTPUT,
  IO,
  THREE_STATE,
  OPEN_DRAIN,
  IO_OPEN_DRAIN,
  OPEN_SINK,
  IO_OPEN_SINK,
  OPEN_SOURCE,
  IO_OPEN_SOURCE,
  INPUT_ECL,
  OUTPUT_ECL,
  IO_ECL,
  THREE_STATE_ECL,
  TERMINATOR,
  SERIES,
  SERIES_SWITCH,
}

const MODEL_TYPE_NAMES: ReadonlyMap<string, IBIS_MODEL_TYPE> = new Map([
  ['input', IBIS_MODEL_TYPE.INPUT_STD],
  ['output', IBIS_MODEL_TYPE.OUTPUT],
  ['i/o', IBIS_MODEL_TYPE.IO],
  ['3-state', IBIS_MODEL_TYPE.THREE_STATE],
  ['open_drain', IBIS_MODEL_TYPE.OPEN_DRAIN],
  ['i/o_open_drain', IBIS_MODEL_TYPE.IO_OPEN_DRAIN],
  ['open_sink', IBIS_MODEL_TYPE.OPEN_SINK],
  ['i/o_open_sink', IBIS_MODEL_TYPE.IO_OPEN_SINK],
  ['open_source', IBIS_MODEL_TYPE.OPEN_SOURCE],
  ['i/o_open_source', IBIS_MODEL_TYPE.IO_OPEN_SOURCE],
  ['input_ecl', IBIS_MODEL_TYPE.INPUT_ECL],
  ['output_ecl', IBIS_MODEL_TYPE.OUTPUT_ECL],
  ['i/o_ecl', IBIS_MODEL_TYPE.IO_ECL],
  ['3-state_ecl', IBIS_MODEL_TYPE.THREE_STATE_ECL],
  ['terminator', IBIS_MODEL_TYPE.TERMINATOR],
  ['series', IBIS_MODEL_TYPE.SERIES],
  ['series_switch', IBIS_MODEL_TYPE.SERIES_SWITCH],
]);

/** The types that have no [Ramp]. */
const RAMPLESS_TYPES: ReadonlySet<IBIS_MODEL_TYPE> = new Set([
  IBIS_MODEL_TYPE.INPUT_ECL,
  IBIS_MODEL_TYPE.INPUT_STD,
  IBIS_MODEL_TYPE.TERMINATOR,
  IBIS_MODEL_TYPE.SERIES,
  IBIS_MODEL_TYPE.SERIES_SWITCH,
]);

export enum IBIS_MODEL_ENABLE {
  UNDEFINED,
  ACTIVE_HIGH,
  ACTIVE_LOW,
}

export interface dvdt {
  m_dv: number;
  m_dt: number;
}

/** Indexed by corner. One that cannot be read ends the parsing, so any NaN Check() sees is NA. */
export class dvdtTypMinMax extends IBIS_BASE {
  readonly value: [dvdt, dvdt, dvdt] = [
    { m_dv: 1, m_dt: 1 },
    { m_dv: 1, m_dt: 1 },
    { m_dv: 1, m_dt: 1 },
  ];

  Check(): boolean {
    const typ = this.value[IBIS_CORNER.TYP];

    return !Number.isNaN(typ.m_dv) && !Number.isNaN(typ.m_dt);
  }
}

export class IbisRamp extends IBIS_BASE {
  readonly m_falling = new dvdtTypMinMax(this.m_Reporter);
  readonly m_rising = new dvdtTypMinMax(this.m_Reporter);
  /** The R_load subparameter is optional if the default 50 ohm load is used */
  m_Rload = 50;

  Check(): boolean {
    let status = true;

    for (const [ok, message] of [
      [!Number.isNaN(this.m_Rload), _('Invalid R_load.')],
      [this.m_falling.Check(), _('Invalid falling dV/dt.')],
      [this.m_rising.Check(), _('Invalid rising dV/dt.')],
    ] as const) {
      if (!ok) {
        this.Report(message, RPT_SEVERITY_ERROR);
        status = false;
      }
    }

    return status;
  }
}

export enum IBIS_WAVEFORM_TYPE {
  RISING,
  FALLING,
}

export class IbisWaveform {
  /** `m_table.m_entries` */
  readonly m_table: VTtableEntry[] = [];
  m_R_dut = 0;
  m_C_dut = 0;
  m_L_dut = 0;
  m_R_fixture = 0;
  m_C_fixture = 0;
  m_L_fixture = 0;
  m_V_fixture = 0;
  m_V_fixture_min = 0;
  m_V_fixture_max = 0;

  constructor(readonly m_type: IBIS_WAVEFORM_TYPE) {}
}

export enum IBIS_MODEL_POLARITY {
  UNDEFINED,
  INVERTING,
  NON_INVERTING,
}

export enum IBIS_SUBMODEL_MODE {
  ALL,
  DRIVING,
  NON_DRIVING,
}

export interface IbisSubmodelMode {
  m_name: string;
  m_mode: IBIS_SUBMODEL_MODE;
}

export class IbisModel extends IBIS_BASE {
  m_name = '';
  m_type = IBIS_MODEL_TYPE.UNDEFINED;
  /* The Polarity, Enable, Vinl, Vinh, Vmeas, Cref, Rref, and Vref subparameters are optional. */
  /* the default values of Vinl = 0.8 V and Vinh = 2.0 V are assumed. */
  m_vinl = 0.8;
  m_vinh = 2;
  m_vref = 0;
  m_rref = 0;
  m_cref = 0;
  m_vmeas = 0;
  m_enable = IBIS_MODEL_ENABLE.UNDEFINED;
  m_polarity = IBIS_MODEL_POLARITY.UNDEFINED;
  // End of optional subparameters

  readonly m_C_comp = new TypMinMaxValue(this.m_Reporter);
  readonly m_C_comp_gnd_clamp = new TypMinMaxValue(this.m_Reporter);
  readonly m_C_comp_power_clamp = new TypMinMaxValue(this.m_Reporter);
  readonly m_C_comp_pullup = new TypMinMaxValue(this.m_Reporter);
  readonly m_C_comp_pulldown = new TypMinMaxValue(this.m_Reporter);
  readonly m_voltageRange = new TypMinMaxValue(this.m_Reporter);
  readonly m_temperatureRange = new TypMinMaxValue(this.m_Reporter);
  readonly m_pullupReference = new TypMinMaxValue(this.m_Reporter);
  readonly m_pulldownReference = new TypMinMaxValue(this.m_Reporter);
  readonly m_GNDClampReference = new TypMinMaxValue(this.m_Reporter);
  readonly m_POWERClampReference = new TypMinMaxValue(this.m_Reporter);
  readonly m_Rgnd = new TypMinMaxValue(this.m_Reporter);
  readonly m_Rpower = new TypMinMaxValue(this.m_Reporter);
  readonly m_Rac = new TypMinMaxValue(this.m_Reporter);
  readonly m_Cac = new TypMinMaxValue(this.m_Reporter);
  readonly m_GNDClamp = new IVtable(this.m_Reporter);
  readonly m_POWERClamp = new IVtable(this.m_Reporter);
  readonly m_pullup = new IVtable(this.m_Reporter);
  readonly m_pulldown = new IVtable(this.m_Reporter);
  readonly m_ISSO_PU = new IVtable(this.m_Reporter);
  readonly m_ISSO_PD = new IVtable(this.m_Reporter);
  readonly m_compositeCurrent = new IVtable(this.m_Reporter);
  readonly m_risingWaveforms: IbisWaveform[] = [];
  readonly m_fallingWaveforms: IbisWaveform[] = [];
  readonly m_ramp = new IbisRamp(this.m_Reporter);
  readonly m_submodels: IbisSubmodelMode[] = [];

  /** Upstream checks Vinh and the other plain numbers too, but a bad one ends the parsing. */
  Check(): boolean {
    const check = new CHECKER(this, `Checking model ${this.m_name}`);
    const invalid = (aValue: TypMinMaxValue, aName: string): void =>
      check.Fail(!aValue.Check(), _(`Missing or invalid ${aName} value.`));

    check.FailQuietly(this.m_name === '', _('Model name cannot be empty'));
    check.Fail(this.m_type === IBIS_MODEL_TYPE.UNDEFINED, _('Undefined model type.'));

    invalid(this.m_C_comp, 'C_comp');
    invalid(this.m_C_comp_gnd_clamp, 'C_comp_gnd_clamp');
    invalid(this.m_C_comp_power_clamp, 'C_comp_power_clamp');
    invalid(this.m_C_comp_pullup, 'C_comp_pullup');
    invalid(this.m_C_comp_pulldown, 'C_comp_pulldown');

    check.Fail(
      this.m_C_comp.isNA() &&
        this.m_C_comp_gnd_clamp.isNA() &&
        this.m_C_comp_power_clamp.isNA() &&
        this.m_C_comp_pullup.isNA() &&
        this.m_C_comp_pulldown.isNA(),
      _('No C_comp values are available.'),
    );
    check.Fail(
      !this.m_temperatureRange.Check() || this.m_temperatureRange.isNA(),
      _('Missing or invalid Temperature Range value.'),
    );

    invalid(this.m_voltageRange, 'Voltage Range');
    invalid(this.m_pullupReference, 'Pullup Reference');
    invalid(this.m_pulldownReference, 'Pulldown Reference');
    invalid(this.m_GNDClampReference, 'GND Clamp Reference');
    invalid(this.m_POWERClampReference, 'POWER Clamp Reference');

    check.Fail(
      this.m_voltageRange.isNA() &&
        (this.m_pullupReference.isNA() ||
          this.m_pulldownReference.isNA() ||
          this.m_GNDClampReference.isNA() ||
          this.m_POWERClampReference.isNA()),
      _('Voltage Range or Reference is missing.'),
    );

    check.FailQuietly(!this.m_pulldown.Check(), _('Invalid Pulldown table.'));
    check.FailQuietly(!this.m_pullup.Check(), _('Invalid Pullup table.'));
    check.FailQuietly(!this.m_ISSO_PD.Check(), _('Invalid ISSO_PD table.'));
    check.FailQuietly(!this.m_ISSO_PU.Check(), _('Invalid ISSO_PU table.'));
    check.FailQuietly(!this.m_compositeCurrent.Check(), _('Invalid Composite Current table.'));
    check.FailQuietly(!this.m_POWERClamp.Check(), _('Invalid POWER Clamp table.'));
    check.FailQuietly(!this.m_GNDClamp.Check(), _('Invalid GND Clamp table.'));

    // Reported, but upstream lets the model pass
    if (!RAMPLESS_TYPES.has(this.m_type) && !this.m_ramp.Check()) {
      this.Report(_('Invalid Ramp specification.'), RPT_SEVERITY_ERROR);
    }

    return check.status;
  }
}

export enum IBIS_SUBMODEL_TYPE {
  UNDEFINED,
  DYNAMIC_CLAMP,
  BUS_HOLD,
  FALL_BACK,
}

export class IbisSubmodel extends IBIS_BASE {
  m_name = '';
  m_type = IBIS_SUBMODEL_TYPE.UNDEFINED;
  readonly m_VtriggerR = new TypMinMaxValue(this.m_Reporter);
  readonly m_VtriggerF = new TypMinMaxValue(this.m_Reporter);
  readonly m_offDelay = new TypMinMaxValue(this.m_Reporter);
  readonly m_pullup = new IVtable(this.m_Reporter);
  readonly m_pulldown = new IVtable(this.m_Reporter);
  readonly m_GNDClamp = new IVtable(this.m_Reporter);
  readonly m_POWERClamp = new IVtable(this.m_Reporter);
  readonly m_GNDPulse = new IVtable(this.m_Reporter);
  readonly m_POWERPulse = new IVtable(this.m_Reporter);
  readonly m_ramp = new IbisRamp(this.m_Reporter);
  readonly m_risingWaveforms: IbisWaveform[] = [];
  readonly m_fallingWaveforms: IbisWaveform[] = [];

  Check(): boolean {
    const check = new CHECKER(this, `Checking submodel ${this.m_name}`);

    check.FailQuietly(this.m_name === '', _('Submodel name cannot be empty.'));
    check.Fail(this.m_type === IBIS_SUBMODEL_TYPE.UNDEFINED, _('The submodel has no type.'));
    check.Fail(!this.m_VtriggerR.Check(), _('Missing or invalid V_trigger_r value.'));
    check.Fail(!this.m_VtriggerF.Check(), _('Missing or invalid V_trigger_f value.'));
    check.Fail(!this.m_offDelay.Check(), _('Missing or invalid Off_delay value.'));
    check.FailQuietly(!this.m_pullup.Check(), _('Invalid Pullup table.'));
    check.FailQuietly(!this.m_pulldown.Check(), _('Invalid Pulldown table.'));
    check.FailQuietly(!this.m_GNDClamp.Check(), _('Invalid GND Clamp table.'));
    check.FailQuietly(!this.m_POWERClamp.Check(), _('Invalid POWER Clamp table.'));
    check.FailQuietly(!this.m_GNDPulse.Check(), _('Invalid GND Pulse table.'));
    check.FailQuietly(!this.m_POWERPulse.Check(), _('Invalid POWER Pulse table.'));
    check.FailQuietly(!this.m_ramp.Check(), _('Invalid Ramp specification.'));

    switch (this.m_type) {
      case IBIS_SUBMODEL_TYPE.UNDEFINED:
        return false;
      case IBIS_SUBMODEL_TYPE.BUS_HOLD:
        check.FailQuietly(true, 'Bus Hold submodels are not yet supported.');
        break;
      case IBIS_SUBMODEL_TYPE.FALL_BACK:
        check.FailQuietly(true, 'Fall Back submodels are not yet supported.');
        break;
      case IBIS_SUBMODEL_TYPE.DYNAMIC_CLAMP:
        check.FailQuietly(
          !this.m_VtriggerR.isNA() || !this.m_VtriggerF.isNA(),
          _('Triggered mode dynamic clamp submodels are not yet supported.'),
        );
        break;
    }

    return check.status;
  }
}

export class IbisPackageModel extends IBIS_BASE {
  m_name = '';
  m_manufacturer = '';
  m_OEM = '';
  m_description = '';
  m_numberOfPins = 0;
  readonly m_pins = new Map<string, number>();
  readonly m_resistanceMatrix = new IBIS_MATRIX(this.m_Reporter);
  readonly m_capacitanceMatrix = new IBIS_MATRIX(this.m_Reporter);
  readonly m_inductanceMatrix = new IBIS_MATRIX(this.m_Reporter);

  Check(): boolean {
    const check = new CHECKER(this, `Checking package model ${this.m_name}`);

    check.FailQuietly(this.m_name === '', _('Package model name cannot be empty.'));
    check.Fail(this.m_manufacturer === '', _('Manufacturer cannot be empty.'));
    check.Fail(this.m_OEM === '', _('OEM cannot be empty.'));
    check.Fail(this.m_numberOfPins < 0, _('Negative number of pins.'));
    check.Fail(
      this.m_pins.size !== this.m_numberOfPins,
      'Number of pins does not match [Pin Numbers] size.',
    );
    check.Fail(!this.m_resistanceMatrix.Check(), _('Resistance matrix is incorrect.'));

    for (const [name, matrix] of [
      ['Capacitance', this.m_capacitanceMatrix],
      ['Inductance', this.m_inductanceMatrix],
    ] as const) {
      check.Fail(matrix.m_type === IBIS_MATRIX_TYPE.UNDEFINED, _(`${name} matrix is undefined.`));
      check.Fail(!matrix.Check(), _(`${name} matrix is incorrect.`));
    }

    return check.status;
  }
}

export class IbisFile {
  readonly m_header: IbisHeader;
  readonly m_components: IbisComponent[] = [];
  readonly m_modelSelectors: IbisModelSelector[] = [];
  readonly m_models: IbisModel[] = [];
  readonly m_packageModels: IbisPackageModel[] = [];
  readonly m_submodels = new Map<string, IbisSubmodel>();

  constructor(aReporter: REPORTER) {
    this.m_header = new IbisHeader(aReporter);
  }
}

/** What a line without a keyword goes on with. */
type CONTINUE = (() => boolean) | null;

enum IBIS_PARSER_CONTEXT {
  HEADER,
  COMPONENT,
  MODELSELECTOR,
  MODEL,
  SUBMODEL,
  PACKAGEMODEL,
  PACKAGEMODEL_MODELDATA,
  ALGORITHMIC_MODEL,
  END,
}

/** The names the "Unknown keyword" message has for the contexts. */
const CONTEXT_NAMES: Partial<Record<IBIS_PARSER_CONTEXT, string>> = {
  [IBIS_PARSER_CONTEXT.HEADER]: 'HEADER',
  [IBIS_PARSER_CONTEXT.COMPONENT]: 'COMPONENT',
  [IBIS_PARSER_CONTEXT.MODELSELECTOR]: 'MODEL_SELECTOR',
  [IBIS_PARSER_CONTEXT.MODEL]: 'MODEL',
  [IBIS_PARSER_CONTEXT.PACKAGEMODEL]: 'PACKAGE_MODEL',
  [IBIS_PARSER_CONTEXT.PACKAGEMODEL_MODELDATA]: 'PACKAGE_MODEL_MODEL_DATA',
};

/** A number read; `invalid` when it is neither one nor NA. */
export interface IBIS_NUMBER {
  value: number;
  invalid: boolean;
}

const INVALID: IBIS_NUMBER = { value: Number.NaN, invalid: true };

const MULTIPLIERS: Readonly<Record<string, number>> = {
  T: 1e12,
  G: 1e9,
  M: 1e6,
  k: 1e3,
  m: 1e-3,
  u: 1e-6,
  n: 1e-9,
  p: 1e-12,
  f: 1e-15,
};

const COMMENT_CHARS = '!"#$%&\'()*,:;<>?@\\^`{|}~';

/** isspace, in the "C" locale. */
const isspace = (aChar: string): boolean => aChar !== '' && ' \t\n\v\f\r'.includes(aChar);

/** compareIbisWord */
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** `std::vector::at`, whose out_of_range upstream does not catch. Here the line is in error. */
function at<T>(aList: readonly T[], aIndex: number): T {
  if (aIndex >= aList.length) throw new RangeError();

  return aList[aIndex]!;
}

export class IbisParser extends IBIS_BASE {
  private m_lineCounter = 0;
  private m_commentChar = '|';
  private m_buffer = '';
  private m_bufferIndex = 0;
  private m_lineOffset = 0;
  private m_lineIndex = 0;
  private m_lineLength = 0;

  readonly m_ibisFile = new IbisFile(this.m_Reporter);
  private m_currentComponent: IbisComponent | null = null;
  private m_currentModel!: IbisModel;
  private m_currentSubmodel!: IbisSubmodel;
  private m_currentPackageModel!: IbisPackageModel;
  private m_currentMatrix: IBIS_MATRIX | null = null;
  private m_currentMatrixRow = 0;
  private m_currentMatrixCol = 0;
  private m_currentWaveform: IbisWaveform | null = null;

  private m_continue: CONTINUE = null;
  private m_context = IBIS_PARSER_CONTEXT.HEADER;

  ParseFile(aFileName: string): boolean {
    const data = wxReadFileSync(aFileName);

    if (!data) {
      this.Report(`${_('Cannot open file ')}${aFileName}`, RPT_SEVERITY_ERROR);
      return false;
    }

    return this.ParseText(new TextDecoder().decode(data));
  }

  ParseText(aText: string): boolean {
    this.m_buffer = `${aText}\0`;
    this.m_lineCounter = 0;
    this.m_bufferIndex = 0;

    while (this.m_bufferIndex < this.m_buffer.length) {
      if (!this.getNextLine()) {
        this.Report(_('Unexpected end of file. Missing [END] ?'), RPT_SEVERITY_ERROR);
        return false;
      }

      if (!this.tryNewLine()) {
        this.Report(`${_('Error on line ')}${this.m_lineCounter}`, RPT_SEVERITY_ERROR);
        return false;
      }

      if (this.m_context === IBIS_PARSER_CONTEXT.END) break;
    }

    for (const model of this.m_ibisFile.m_models) {
      for (const submodel of model.m_submodels) {
        if (!this.m_ibisFile.m_submodels.has(submodel.m_name)) {
          this.Report(`${submodel.m_name}${_(' submodel not found.')}`, RPT_SEVERITY_ERROR);
          return false;
        }
      }
    }

    return true;
  }

  private tryNewLine(): boolean {
    try {
      return this.onNewLine();
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;

      return false;
    }
  }

  // The line

  /** The character \a aIndex along the line; past the buffer, its terminating zero. */
  private char(aIndex: number): string {
    return this.m_buffer[this.m_lineOffset + aIndex] ?? '\0';
  }

  private skipWhitespaces(): void {
    while (this.m_lineIndex < this.m_lineLength && isspace(this.char(this.m_lineIndex))) {
      this.m_lineIndex++;
    }
  }

  private isLineEmptyFromCursor(): boolean {
    const rest = this.m_lineOffset + this.m_lineIndex;

    return ![...this.m_buffer.slice(rest, this.m_lineOffset + this.m_lineLength)].some(
      (c) => !isspace(c),
    );
  }

  private getNextLine(): boolean {
    this.m_lineCounter++;
    this.m_lineOffset = this.m_bufferIndex;

    if (this.m_bufferIndex >= this.m_buffer.length) return false;

    const ends = (c: string): boolean => c === '\0' || c === '\n';
    let c = this.m_buffer[this.m_bufferIndex++]!;
    let i = 1;

    while (c !== this.m_commentChar && !ends(c) && i < IBIS_MAX_LINE_LENGTH) {
      c = this.m_buffer[this.m_bufferIndex++]!;
      i++;
    }

    if (i === IBIS_MAX_LINE_LENGTH) {
      this.Report(_('Line exceeds maximum length.'), RPT_SEVERITY_ERROR);
      return false;
    }

    this.m_lineLength = this.m_bufferIndex - this.m_lineOffset - 1; // Don't add the end of line
    this.m_lineIndex = 0;

    if (c === this.m_commentChar) while (!ends(c)) c = this.m_buffer[this.m_bufferIndex++]!;

    return true;
  }

  // Values

  private parseDouble(aStr: string): IBIS_NUMBER {
    // "  an entry of the C matrix could be given as 1.23e-12 or as 1.23p or 1.23pF."
    // Kibis: This implementation will also allow 1.23e-3n
    if (aStr === 'NA') return { value: NA, invalid: false };

    const parsed = stod(aStr);

    if (!parsed) return INVALID;

    // In some files, "vinh = 3.0V", therefore any other suffix is let pass
    const value = parsed.value * (MULTIPLIERS[aStr[parsed.size] ?? ''] ?? 1);

    return { value, invalid: Number.isNaN(value) };
  }

  /** Null for a "dV/dt" that is not one; without a '/' upstream runs off the string's end. */
  private parseDvdt(aString: string): dvdt | null {
    if (aString === 'NA') return { m_dv: NA, m_dt: NA };

    const slash = aString.indexOf('/', 1);

    if (slash < 0) return null;

    const dv = this.parseDouble(aString.slice(0, slash));
    const dt = this.parseDouble(aString.slice(slash + 1));

    return dv.invalid || dt.invalid ? null : { m_dv: dv.value, m_dt: dt.value };
  }

  private readDvdt(): dvdt | null {
    const str = this.readWord();

    if (str === '') {
      this.Report(_('A dV/dt value is missing.'), RPT_SEVERITY_WARNING);
      return null;
    }

    const value = this.parseDvdt(str);

    if (!value) this.Report(`${str}${_(' is not a valid dV/dt value.')}`, RPT_SEVERITY_WARNING);

    return value;
  }

  /** Null when there is nothing to read. */
  private readDouble(): IBIS_NUMBER | null {
    const str = this.readWord();

    if (str === '') {
      this.Report(_('Failed to read a word.'), RPT_SEVERITY_WARNING);
      return null;
    }

    const value = this.parseDouble(str);

    if (value.invalid) this.Report(_('Failed to read a double.'), RPT_SEVERITY_WARNING);

    return value;
  }

  /** readDouble() into a plain number: null if there is not a good one. */
  private readNumber(): number | null {
    const number = this.readDouble();

    return number && !number.invalid ? number.value : null;
  }

  private readInt(): number | null {
    const str = this.readWord();

    if (str === '') {
      this.Report(_('Failed to read a word.'), RPT_SEVERITY_WARNING);
      return null;
    }

    const { value, end } = strtol10(str);

    if (end !== str.length) {
      this.Report(_('Number is not an integer'), RPT_SEVERITY_WARNING);
      return null;
    }

    return value;
  }

  /** The next word, or '' when the line has no more. */
  private readWord(): string {
    this.skipWhitespaces();

    const start = this.m_lineIndex;

    while (this.m_lineIndex < this.m_lineLength && !isspace(this.char(this.m_lineIndex))) {
      this.m_lineIndex++;
    }

    return this.m_buffer.slice(this.m_lineOffset + start, this.m_lineOffset + this.m_lineIndex);
  }

  /** \a aBefore and the rest of the line, without the blanks at the end. */
  private readString(aBefore = ''): string {
    const text =
      aBefore +
      this.m_buffer.slice(
        this.m_lineOffset + this.m_lineIndex,
        this.m_lineOffset + this.m_lineLength,
      );
    let length = text.length;

    this.m_lineIndex = this.m_lineLength;

    while (length > 1 && isspace(text[length - 1]!)) length--;

    return text.slice(0, length);
  }

  /** storeString: the rest of the line, and with \a aMultiline the lines without a keyword. */
  private storeString(aStore: (aText: string) => void, aMultiline: boolean): boolean {
    this.skipWhitespaces();

    let text = this.readString();
    aStore(text);

    this.m_continue = aMultiline
      ? (): boolean => {
          text = this.readString(`${text}\n`);
          aStore(text);
          return true;
        }
      : null;

    return true;
  }

  private readTableLine(): string[] {
    const fields: string[] = [];

    for (let word = this.readWord(); word !== ''; word = this.readWord()) fields.push(word);

    return fields;
  }

  private changeCommentChar(): boolean {
    this.skipWhitespaces();

    // We cannot stop at m_lineLength here, because lineLength could stop before |_char
    // if the char remains the same
    let index = this.m_lineIndex;
    const d = this.char(index++);

    if (!COMMENT_CHARS.includes(d)) {
      this.Report(_('New comment character is invalid.'), RPT_SEVERITY_ERROR);
    }

    let strChar = '';
    let c = this.char(index++);

    while (!isspace(c) && c !== '\0') {
      strChar += c;
      c = this.char(index++);
    }

    if (strChar !== '_char') {
      this.Report(_('Invalid syntax. Should be |_char or &_char, etc...'), RPT_SEVERITY_ERROR);
      return false;
    }

    while (isspace(c) && c !== '\n') c = this.char(index++);

    if (!isspace(c) && c !== d) {
      this.Report(_('No extra argument was expected'), RPT_SEVERITY_ERROR);
      return false;
    }

    this.m_commentChar = d;
    this.m_continue = null;

    return true;
  }

  /**
   * "Keywords must be enclosed in square brackets, “[]”, and must start in column 1 of the line."
   * '' when the line has none.
   */
  private getKeyword(): string {
    if (this.char(this.m_lineIndex) !== '[') return '';

    this.m_lineIndex++;

    let keyword = '';
    let c = this.char(this.m_lineIndex++);

    while (c !== ']' && this.m_lineIndex < this.m_lineLength) {
      // "Underscores and spaces are equivalent in keywords"
      keyword += c === ' ' ? '_' : c;
      c = this.char(this.m_lineIndex++);
    }

    return keyword;
  }

  // Contexts

  /** What the context that ends has to say for itself. */
  private checkContext(): boolean {
    const file = this.m_ibisFile;

    switch (this.m_context) {
      case IBIS_PARSER_CONTEXT.HEADER:
        return file.m_header.Check();
      case IBIS_PARSER_CONTEXT.COMPONENT:
        return this.m_currentComponent!.Check();
      case IBIS_PARSER_CONTEXT.MODEL:
        return this.m_currentModel.Check();
      case IBIS_PARSER_CONTEXT.SUBMODEL:
        return this.m_currentSubmodel.Check();
      case IBIS_PARSER_CONTEXT.MODELSELECTOR:
        return true;
      case IBIS_PARSER_CONTEXT.PACKAGEMODEL:
        return this.m_currentPackageModel.Check();
      default:
        this.Report('Changing context from an undefined context');
        return true;
    }
  }

  private changeContext(aKeyword: string): boolean {
    const status = this.checkContext();

    if (!status || same(aKeyword, 'End')) {
      this.m_context = IBIS_PARSER_CONTEXT.END;
      return status;
    }

    const name = (aStore: (aText: string) => void): void => void this.storeString(aStore, false);
    const file = this.m_ibisFile;

    switch (aKeyword.toLowerCase()) {
      case 'component': {
        const component = new IbisComponent(this.m_Reporter);

        name((text) => {
          component.m_name = text;
        });
        file.m_components.push(component);
        this.m_currentComponent = component;
        this.m_context = IBIS_PARSER_CONTEXT.COMPONENT;
        return true;
      }

      case 'model_selector': {
        const selector: IbisModelSelector = { m_name: '', m_models: [] };

        name((text) => {
          selector.m_name = text;
        });
        file.m_modelSelectors.push(selector);
        this.m_context = IBIS_PARSER_CONTEXT.MODELSELECTOR;
        this.m_continue = () => this.readModelSelector(selector);
        return true;
      }

      case 'model': {
        const model = new IbisModel(this.m_Reporter);

        model.m_temperatureRange.value[IBIS_CORNER.MIN] = 0;
        model.m_temperatureRange.value[IBIS_CORNER.TYP] = 50;
        model.m_temperatureRange.value[IBIS_CORNER.MAX] = 100;
        name((text) => {
          model.m_name = text;
        });
        file.m_models.push(model);
        this.m_currentModel = model;
        this.m_context = IBIS_PARSER_CONTEXT.MODEL;
        this.m_continue = () => this.readModel();
        return true;
      }

      case 'submodel': {
        const submodel = new IbisSubmodel(this.m_Reporter);

        name((text) => {
          submodel.m_name = text;
        });

        if (file.m_submodels.has(submodel.m_name)) {
          this.Report(
            `${_('Submodel name is not unique: ')}${submodel.m_name}`,
            RPT_SEVERITY_ERROR,
          );
          return false;
        }

        file.m_submodels.set(submodel.m_name, submodel);
        this.m_currentSubmodel = submodel;
        this.m_context = IBIS_PARSER_CONTEXT.SUBMODEL;
        this.m_continue = () => this.readSubmodel();
        return true;
      }

      case 'define_package_model': {
        const model = new IbisPackageModel(this.m_Reporter);

        name((text) => {
          model.m_name = text;
        });
        file.m_packageModels.push(model);
        this.m_currentPackageModel = model;
        this.m_context = IBIS_PARSER_CONTEXT.PACKAGEMODEL;
        return true;
      }

      case 'end_package_model':
        // A .pkg file goes back to the header, to get the [END] keyword. This will cause the
        // header to be checked twice.
        this.m_context = this.m_currentComponent
          ? IBIS_PARSER_CONTEXT.COMPONENT
          : IBIS_PARSER_CONTEXT.HEADER;
        this.m_continue = null;
        return true;

      default:
        this.Report(
          `${_('Unknown keyword in ')}${CONTEXT_NAMES[this.m_context] ?? '???'}${_(' context: ')}${aKeyword}`,
          RPT_SEVERITY_ERROR,
        );
        return false;
    }
  }

  private onNewLine(): boolean {
    const keyword = this.getKeyword();

    if (keyword !== '') {
      this.m_continue = null;

      switch (this.m_context) {
        case IBIS_PARSER_CONTEXT.HEADER:
          return this.parseHeader(keyword);
        case IBIS_PARSER_CONTEXT.COMPONENT:
          return this.parseComponent(keyword);
        case IBIS_PARSER_CONTEXT.MODELSELECTOR:
          return this.changeContext(keyword);
        case IBIS_PARSER_CONTEXT.MODEL:
          return this.parseModel(keyword);
        case IBIS_PARSER_CONTEXT.SUBMODEL:
          return this.parseSubmodel(keyword);
        case IBIS_PARSER_CONTEXT.PACKAGEMODEL:
          return this.parsePackageModel(keyword);
        case IBIS_PARSER_CONTEXT.PACKAGEMODEL_MODELDATA:
          return this.parsePackageModelModelData(keyword);
        case IBIS_PARSER_CONTEXT.ALGORITHMIC_MODEL:
          return this.parseAlgorithmicModel(keyword);
        default:
          this.Report(_('Internal error: Bad parser context.'), RPT_SEVERITY_ERROR);
          return false;
      }
    }

    this.skipWhitespaces();

    if (this.m_lineIndex === this.m_lineLength) return true; // That was an empty line

    // No new keyword ? Then it is the continuation of the previous one !
    if (this.m_continue) return this.m_continue();

    this.Report(_('Missing keyword.'), RPT_SEVERITY_ERROR);
    return false;
  }

  // [IBIS Ver] to [Copyright]

  private parseHeader(aKeyword: string): boolean {
    const header = this.m_ibisFile.m_header;

    switch (aKeyword.toLowerCase()) {
      case 'ibis_ver': {
        const version = this.readNumber();

        header.m_ibisVersion = version ?? header.m_ibisVersion;
        return version !== null;
      }
      case 'comment_char':
        return this.changeCommentChar();
      case 'file_name':
        return this.storeString((text) => {
          header.m_fileName = text;
        }, false);
      case 'file_rev': {
        const revision = this.readNumber();

        header.m_fileRevision = revision ?? header.m_fileRevision;
        return revision !== null;
      }
      case 'source':
        return this.storeString((text) => {
          header.m_source = text;
        }, true);
      case 'notes':
        return this.storeString((text) => {
          header.m_notes = text;
        }, true);
      case 'disclaimer':
        return this.storeString((text) => {
          header.m_disclaimer = text;
        }, true);
      case 'copyright':
        return this.storeString((text) => {
          header.m_copyright = text;
        }, true);
      case 'date':
        return this.storeString((text) => {
          header.m_date = text;
        }, false);
      default:
        return this.changeContext(aKeyword);
    }
  }

  // [Component]

  private parseComponent(aKeyword: string): boolean {
    const component = this.m_currentComponent!;

    switch (aKeyword.toLowerCase()) {
      case 'manufacturer':
        return this.storeString((text) => {
          component.m_manufacturer = text;
        }, true);
      case 'package':
        return this.readPackage(1);
      case 'pin':
        return this.readPinHeader();
      case 'pin_mapping':
        this.m_continue = () => this.readPinMapping();
        return true;
      case 'diff_pin':
        this.m_continue = () => this.readDiffPin();
        return true;
      case 'series_pin_mapping':
        this.m_continue = () => this.readSeriesPinMapping();
        return true;
      case 'package_model':
        return this.storeString((text) => {
          component.m_packageModel = text;
        }, true);
      default:
        return this.changeContext(aKeyword);
    }
  }

  /** \a aExtraArg is 1 on the line of the keyword. */
  private readPackage(aExtraArg: number): boolean {
    const fields = this.readTableLine();

    this.m_continue = () => this.readPackage(0);

    if (fields.length !== 4 + aExtraArg) {
      if (fields.length === 0) return true;

      this.Report(_('A [Package] line requires exactly 4 elements.'), RPT_SEVERITY_ERROR);
      return false;
    }

    const { m_Rpkg, m_Lpkg, m_Cpkg } = this.m_currentComponent!.m_package;
    const value = { R_pkg: m_Rpkg, L_pkg: m_Lpkg, C_pkg: m_Cpkg }[fields[0]!];

    if (!value) {
      this.Report('Invalid field in [Package]');
      return false;
    }

    const typ = this.parseDouble(fields[1]!);

    value.Set(IBIS_CORNER.TYP, typ);
    // Min / max values are optional, so don't update the status
    value.Set(IBIS_CORNER.MIN, this.parseDouble(fields[2]!));
    value.Set(IBIS_CORNER.MAX, this.parseDouble(fields[3]!));

    return !typ.invalid;
  }

  /** The line of the keyword: "[Pin] signal_name model_name R_pin L_pin C_pin". */
  private readPinHeader(): boolean {
    const pin = new IbisComponentPin(this.m_Reporter);
    let status = true;

    this.m_lineIndex = 0;

    const fields = this.readTableLine();

    pin.m_dummy = true;

    if (fields.length !== 3) {
      for (let i = 3; i < 6; i++) {
        const field = at(fields, i);

        if (field === 'R_pin') pin.m_Rcol = i;
        else if (field === 'L_pin') pin.m_Lcol = i;
        else if (field === 'C_pin') pin.m_Ccol = i;
        else {
          this.Report(_('Invalid field name in [Pin]'), RPT_SEVERITY_ERROR);
          status = false;
        }
      }

      if (pin.m_Rcol === 0 || pin.m_Lcol === 0 || pin.m_Ccol === 0) {
        this.Report(_('Missing argument in [Pin]'), RPT_SEVERITY_ERROR);
        status = false;
      }
    }

    this.m_currentComponent!.m_pins.push(pin);
    this.m_continue = () => this.readPin();

    return status;
  }

  private readPin(): boolean {
    const pins = this.m_currentComponent!.m_pins;
    const last = pins[pins.length - 1]!;
    const pin = new IbisComponentPin(this.m_Reporter);

    this.m_lineIndex = 0;

    const fields = this.readTableLine();

    pin.m_pinName = at(fields, 0);
    pin.m_signalName = at(fields, 1);
    pin.m_modelName = at(fields, 2);
    pin.m_Rcol = last.m_Rcol;
    pin.m_Lcol = last.m_Lcol;
    pin.m_Ccol = last.m_Ccol;

    if (fields.length !== 3) {
      if (pin.m_Rcol === 0 || pin.m_Lcol === 0 || pin.m_Ccol === 0) {
        // Did we just try to go from a 3 column table to a 6 ?
        this.Report(_('Invalid pin entry: 6 values from a table with only 3.'), RPT_SEVERITY_ERROR);
        return false;
      }

      const values = [pin.m_Rcol, pin.m_Lcol, pin.m_Ccol].map((col) =>
        this.parseDouble(at(fields, col)),
      );

      if (values.some(({ invalid }) => invalid)) {
        this.Report(_("Can't read a R, L or C value for a pin."), RPT_SEVERITY_ERROR);
        return false;
      }

      [pin.m_Rpin, pin.m_Lpin, pin.m_Cpin] = values.map(({ value }) => value) as [
        number,
        number,
        number,
      ];
    }

    pins.push(pin);
    return true;
  }

  private readPinMapping(): boolean {
    const fields = this.readTableLine();

    if (fields.length > 6 || fields.length < 3) {
      this.Report(_('Wrong number of columns for pin mapping.'), RPT_SEVERITY_ERROR);
      return false;
    }

    this.m_currentComponent!.m_pinMappings.push({
      m_pinName: fields[0]!,
      m_PDref: fields[1]!,
      m_PUref: fields[2]!,
      m_GNDClampRef: fields[3] ?? '',
      m_POWERClampRef: fields[4] ?? '',
      m_extRef: fields[5] ?? '',
    });
    return true;
  }

  private readDiffPin(): boolean {
    this.m_lineIndex = 0; // rewind

    const pinA = this.readWord();
    const pinB = this.readWord();

    if (pinB === '') {
      this.Report(_('Incorrect inv_pin name'), RPT_SEVERITY_ERROR);
      return false;
    }

    this.m_currentComponent!.m_diffPins.push({ pinA, pinB });
    return true;
  }

  /**
   * IBIS 4.1+ [Series Pin Mapping] row: pin_1 pin_2 model_name [function_table_group].
   * Rows with fewer than three columns are tolerated with a warning so that an
   * unusual layout does not abort parsing of the whole file.
   */
  private readSeriesPinMapping(): boolean {
    const fields = this.readTableLine();

    if (fields.length < 3) {
      this.Report(_('Wrong number of columns for series pin mapping.'), RPT_SEVERITY_WARNING);
      return true;
    }

    this.m_currentComponent!.m_seriesPinMappings.push({
      m_pin1: fields[0]!,
      m_pin2: fields[1]!,
      m_modelName: fields[2]!,
      m_functionTableGroup: fields[3] ?? '',
    });
    return true;
  }

  // [Model Selector]

  private readModelSelector(aSelector: IbisModelSelector): boolean {
    const m_modelName = this.readWord();

    aSelector.m_models.push({ m_modelName, m_modelDescription: this.readString() });
    return true;
  }

  // [Model]

  private parseModel(aKeyword: string): boolean {
    const model = this.m_currentModel;

    switch (aKeyword.toLowerCase()) {
      case 'voltage_range':
        return this.readTypMinMaxValue(model.m_voltageRange);
      case 'temperature_range':
        return this.readTypMinMaxValue(model.m_temperatureRange);
      case 'gnd_clamp':
        return this.readIVtableEntry(model.m_GNDClamp);
      case 'power_clamp':
        return this.readIVtableEntry(model.m_POWERClamp);
      case 'pulldown':
        return this.readIVtableEntry(model.m_pulldown);
      case 'pullup':
        return this.readIVtableEntry(model.m_pullup);
      case 'isso_pd':
        return this.readIVtableEntry(model.m_ISSO_PD);
      case 'isso_pu':
        return this.readIVtableEntry(model.m_ISSO_PU);
      case 'composite_current':
        return this.readIVtableEntry(model.m_compositeCurrent);
      case 'rising_waveform':
        return this.newWaveform(IBIS_WAVEFORM_TYPE.RISING, model.m_risingWaveforms);
      case 'falling_waveform':
        return this.newWaveform(IBIS_WAVEFORM_TYPE.FALLING, model.m_fallingWaveforms);
      case 'ramp':
        return this.readRamp(model.m_ramp);
      // TODO upstream: neither is read
      case 'model_spec':
      case 'receiver_thresholds':
        this.m_continue = () => true;
        return true;
      case 'pullup_reference':
        return this.readTypMinMaxValue(model.m_pullupReference);
      case 'pulldown_reference':
        return this.readTypMinMaxValue(model.m_pulldownReference);
      case 'power_clamp_reference':
        return this.readTypMinMaxValue(model.m_POWERClampReference);
      case 'gnd_clamp_reference':
        return this.readTypMinMaxValue(model.m_GNDClampReference);
      case 'rac':
        return this.readTypMinMaxValue(model.m_Rac);
      case 'cac':
        return this.readTypMinMaxValue(model.m_Cac);
      case 'rpower':
        return this.readTypMinMaxValue(model.m_Rpower);
      case 'rgnd':
        return this.readTypMinMaxValue(model.m_Rgnd);
      case 'algorithmic_model':
        this.m_context = IBIS_PARSER_CONTEXT.ALGORITHMIC_MODEL;
        this.m_continue = () => true;
        return true;
      case 'add_submodel':
        return this.readAddSubmodel();
      default:
        return this.changeContext(aKeyword);
    }
  }

  private parseAlgorithmicModel(aKeyword: string): boolean {
    if (!same(aKeyword, 'End_Algorithmic_Model')) return this.changeContext(aKeyword);

    this.m_context = IBIS_PARSER_CONTEXT.MODEL;
    this.m_continue = null;
    return true;
  }

  /** A line of the model's own subparameters. */
  private readModel(): boolean {
    const model = this.m_currentModel;
    const subparam = this.readWord();

    if (subparam.startsWith('Model_type')) {
      const name = this.readWord();
      const type = MODEL_TYPE_NAMES.get(name.toLowerCase());

      if (type !== undefined) {
        model.m_type = type;
        return true;
      }

      this.Report(
        name === ''
          ? _('Internal Error while reading model_type')
          : `${_('Unknown Model_type ')}${name}`,
        RPT_SEVERITY_ERROR,
      );
      return false;
    }

    if (subparam === 'Enable') {
      const name = this.readWord();

      if (name === 'Active-High') model.m_enable = IBIS_MODEL_ENABLE.ACTIVE_HIGH;
      else if (name === 'Active-Low') model.m_enable = IBIS_MODEL_ENABLE.ACTIVE_LOW;
      else {
        this.Report(
          name === ''
            ? _('Internal Error while reading Enable')
            : `${_('Unknown Enable: ')}${name}`,
          RPT_SEVERITY_ERROR,
        );
        return false;
      }

      return true;
    }

    if (subparam === 'Polarity') {
      const name = this.readWord();

      if (name === 'Inverting') model.m_polarity = IBIS_MODEL_POLARITY.INVERTING;
      else if (name === 'Non-Inverting') model.m_polarity = IBIS_MODEL_POLARITY.NON_INVERTING;
      else {
        this.Report(
          name === ''
            ? _('Internal Error while reading Enable')
            : `${_('Unknown polarity ')}${name}`,
          RPT_SEVERITY_ERROR,
        );
        return false;
      }

      return true;
    }

    return (
      this.readNumericSubparam('Vinl', model, 'm_vinl') ||
      this.readNumericSubparam('Vinh', model, 'm_vinh') ||
      this.readNumericSubparam('Vref', model, 'm_vref') ||
      this.readNumericSubparam('Rref', model, 'm_rref') ||
      this.readNumericSubparam('Cref', model, 'm_cref') ||
      this.readNumericSubparam('Vmeas', model, 'm_vmeas') ||
      this.readTypMinMaxValueSubparam('C_comp', model.m_C_comp) ||
      this.readTypMinMaxValueSubparam('C_comp_gnd_clamp', model.m_C_comp_gnd_clamp) ||
      this.readTypMinMaxValueSubparam('C_comp_power_clamp', model.m_C_comp_power_clamp) ||
      this.readTypMinMaxValueSubparam('C_comp_pullup', model.m_C_comp_pullup) ||
      this.readTypMinMaxValueSubparam('C_comp_pulldown', model.m_C_comp_pulldown)
    );
  }

  private readAddSubmodel(): boolean {
    this.m_continue = () => this.readAddSubmodel();

    const m_name = this.readWord();

    if (m_name === '') return true;

    const str = this.readWord();

    if (str === '') {
      this.Report(_('The submodel mode is missing.'));
      return false;
    }

    const m_mode = new Map([
      ['All', IBIS_SUBMODEL_MODE.ALL],
      ['Driving', IBIS_SUBMODEL_MODE.DRIVING],
      ['Non-Driving', IBIS_SUBMODEL_MODE.NON_DRIVING],
    ]).get(str);

    if (m_mode === undefined) {
      this.Report(`${str}${_(' is not a recognised submodel mode.')}`, RPT_SEVERITY_WARNING);
      return false;
    }

    this.m_currentModel.m_submodels.push({ m_name, m_mode });
    return true;
  }

  // [Submodel]

  private parseSubmodel(aKeyword: string): boolean {
    const submodel = this.m_currentSubmodel;

    switch (aKeyword.toLowerCase()) {
      case 'submodel_spec':
        return this.readSubmodelSpec();
      case 'pullup':
        return this.readIVtableEntry(submodel.m_pullup);
      case 'pulldown':
        return this.readIVtableEntry(submodel.m_pulldown);
      case 'gnd_clamp':
        return this.readIVtableEntry(submodel.m_GNDClamp);
      case 'power_clamp':
        return this.readIVtableEntry(submodel.m_POWERClamp);
      case 'gnd_pulse':
        return this.readIVtableEntry(submodel.m_GNDPulse);
      case 'power_pulse':
        return this.readIVtableEntry(submodel.m_POWERPulse);
      case 'rising_waveform':
        return this.newWaveform(IBIS_WAVEFORM_TYPE.RISING, submodel.m_risingWaveforms);
      case 'falling_waveform':
        return this.newWaveform(IBIS_WAVEFORM_TYPE.FALLING, submodel.m_fallingWaveforms);
      case 'ramp':
        return this.readRamp(submodel.m_ramp);
      default:
        return this.changeContext(aKeyword);
    }
  }

  private readSubmodelSpec(): boolean {
    const submodel = this.m_currentSubmodel;

    this.m_continue = () => this.readSubmodelSpec();

    const subparam = this.readWord();

    switch (subparam) {
      case '':
        return true;
      case 'Off_delay':
        return this.readTypMinMaxValue(submodel.m_offDelay);
      case 'V_trigger_r':
        return this.readTypMinMaxValue(submodel.m_VtriggerR);
      case 'V_trigger_f':
        return this.readTypMinMaxValue(submodel.m_VtriggerF);
      default:
        this.Report(
          `${subparam}${_(' is not a recognised Submodel Spec subparameter.')}`,
          RPT_SEVERITY_ERROR,
        );
        return false;
    }
  }

  private readSubmodel(): boolean {
    const subparam = this.readWord();

    if (subparam !== 'Submodel_type') {
      this.Report(
        `${subparam}${_(' is not a recognised Submodel subparameter.')}`,
        RPT_SEVERITY_ERROR,
      );
      return false;
    }

    const name = this.readWord();
    const type = new Map([
      ['Dynamic_clamp', IBIS_SUBMODEL_TYPE.DYNAMIC_CLAMP],
      ['Bus_hold', IBIS_SUBMODEL_TYPE.BUS_HOLD],
      ['Fall_back', IBIS_SUBMODEL_TYPE.FALL_BACK],
    ]).get(name);

    if (type === undefined) {
      this.Report(
        name === ''
          ? _('The Submodel_type value is missing.')
          : `${name}${_(' is not a recognised submodel type.')}`,
        RPT_SEVERITY_ERROR,
      );
      return false;
    }

    this.m_currentSubmodel.m_type = type;
    return true;
  }

  // What models and submodels have in common

  /** "<aSubparam> = value", from the start of the line; the cursor stays where it was if not. */
  private readNumericSubparam<K extends string>(
    aSubparam: string,
    aDest: Record<K, number>,
    aKey: K,
  ): boolean {
    if (aSubparam.length >= this.m_lineLength) return false;

    const oldIndex = this.m_lineIndex;

    this.m_lineIndex = aSubparam.length;

    if (this.m_buffer.startsWith(aSubparam, this.m_lineOffset)) {
      this.skipWhitespaces();

      if (this.char(this.m_lineIndex++) === '=') {
        const number = this.readNumber();

        if (number !== null) {
          aDest[aKey] = number;
          return true;
        }
      }
    }

    this.m_lineIndex = oldIndex;
    return false;
  }

  /** "typ min max", of which only the first has to be there. */
  private readTypMinMaxValue(aDest: TypMinMaxValue): boolean {
    const typ = this.readDouble();

    if (typ) aDest.Set(IBIS_CORNER.TYP, typ);

    if (!typ || typ.invalid) {
      this.Report(_('Typ-Min-Max Values requires at least Typ.'), RPT_SEVERITY_ERROR);
      return false;
    }

    for (const corner of [IBIS_CORNER.MIN, IBIS_CORNER.MAX]) {
      const value = this.readDouble();

      if (value) aDest.Set(corner, value);
    }

    return true;
  }

  /** The name has to be followed by a space; a tab will not do, upstream either. */
  private readTypMinMaxValueSubparam(aSubparam: string, aDest: TypMinMaxValue): boolean {
    this.m_lineIndex = 0; // rewind

    if (
      aSubparam.length >= this.m_lineLength ||
      !this.m_buffer.startsWith(`${aSubparam} `, this.m_lineOffset)
    ) {
      return false;
    }

    this.m_lineIndex = aSubparam.length;
    this.readTypMinMaxValue(aDest);
    return true;
  }

  private readIVtableEntry(aDest: IVtable): boolean {
    this.m_continue = () => this.readIVtableEntry(aDest);
    this.skipWhitespaces();

    if (this.m_lineIndex >= this.m_lineLength) return true;

    const V = this.readNumber();

    if (V === null) return false;

    const I = new TypMinMaxValue(this.m_Reporter);

    if (this.readTypMinMaxValue(I)) aDest.m_entries.push({ V, I });

    return true;
  }

  private readRamp(aRamp: IbisRamp): boolean {
    this.m_continue = () => this.readRamp(aRamp);

    if (this.readNumericSubparam('R_load', aRamp, 'm_Rload')) return true;

    switch (this.readWord()) {
      case '':
        return true;
      case 'dV/dt_r':
        return this.readRampdvdt(aRamp.m_rising);
      case 'dV/dt_f':
        return this.readRampdvdt(aRamp.m_falling);
      default:
        this.Report(_('Invalid ramp data'), RPT_SEVERITY_ERROR);
        return false;
    }
  }

  private readRampdvdt(aDest: dvdtTypMinMax): boolean {
    let status = true;

    for (const corner of [IBIS_CORNER.TYP, IBIS_CORNER.MIN, IBIS_CORNER.MAX]) {
      const value = this.readDvdt();

      if (value) aDest.value[corner] = value;
      else status = false;
    }

    return status;
  }

  private newWaveform(aType: IBIS_WAVEFORM_TYPE, aList: IbisWaveform[]): boolean {
    const waveform = new IbisWaveform(aType);

    aList.push(waveform);

    // What follows the keyword on its own line goes to the waveform before, as upstream
    const status =
      this.isLineEmptyFromCursor() || this.readWaveform(this.m_currentWaveform ?? waveform);

    this.m_currentWaveform = waveform;
    this.m_continue = () => this.readWaveform(waveform);
    return status;
  }

  private readWaveform(aWaveform: IbisWaveform): boolean {
    if (
      this.readNumericSubparam('R_fixture', aWaveform, 'm_R_fixture') ||
      this.readNumericSubparam('L_fixture', aWaveform, 'm_L_fixture') ||
      this.readNumericSubparam('C_fixture', aWaveform, 'm_C_fixture') ||
      this.readNumericSubparam('V_fixture', aWaveform, 'm_V_fixture') ||
      this.readNumericSubparam('V_fixture_min', aWaveform, 'm_V_fixture_min') ||
      this.readNumericSubparam('V_fixture_max', aWaveform, 'm_V_fixture_max') ||
      // Upstream stores the DUT values as the fixture's
      this.readNumericSubparam('R_dut', aWaveform, 'm_R_fixture') ||
      this.readNumericSubparam('L_dut', aWaveform, 'm_L_fixture') ||
      this.readNumericSubparam('C_dut', aWaveform, 'm_C_fixture')
    ) {
      return true;
    }

    // The line is not a subparameter, then let's try to read a VT table entry
    const t = this.readNumber();
    const V = new TypMinMaxValue(this.m_Reporter);

    if (!this.readTypMinMaxValue(V) || t === null) return false;

    aWaveform.m_table.push({ t, V });
    return true;
  }

  // [Define Package Model]

  private parsePackageModel(aKeyword: string): boolean {
    const model = this.m_currentPackageModel;

    switch (aKeyword.toLowerCase()) {
      case 'manufacturer':
        return this.storeString((text) => {
          model.m_manufacturer = text;
        }, false);
      case 'oem':
        return this.storeString((text) => {
          model.m_OEM = text;
        }, false);
      case 'description':
        return this.storeString((text) => {
          model.m_description = text;
        }, false);
      case 'number_of_pins': {
        const pins = this.readInt();

        model.m_numberOfPins = pins ?? model.m_numberOfPins;
        return pins !== null;
      }
      case 'pin_numbers':
        return this.readPackageModelPins();
      case 'model_data':
        this.m_context = IBIS_PARSER_CONTEXT.PACKAGEMODEL_MODELDATA;
        this.m_continue = null;
        return true;
      default:
        return this.changeContext(aKeyword);
    }
  }

  private readPackageModelPins(): boolean {
    const pins = this.m_currentPackageModel.m_pins;
    const name = this.readWord();

    this.m_continue = () => this.readPackageModelPins();

    if (name !== '') pins.set(name, pins.size);

    return true;
  }

  private parsePackageModelModelData(aKeyword: string): boolean {
    const model = this.m_currentPackageModel;

    switch (aKeyword.toLowerCase()) {
      case 'resistance_matrix':
        return this.readMatrixType(model.m_resistanceMatrix);
      case 'capacitance_matrix':
        return this.readMatrixType(model.m_capacitanceMatrix);
      case 'inductance_matrix':
        return this.readMatrixType(model.m_inductanceMatrix);
      case 'bandwidth':
        return this.readMatrixBandwidth();
      case 'row':
        return this.readMatrixRow();
      case 'end_model_data':
        this.m_context = IBIS_PARSER_CONTEXT.PACKAGEMODEL;
        this.m_continue = null;
        return true;
      default:
        return this.changeContext(aKeyword);
    }
  }

  private readMatrixPinIndex(): number | null {
    const name = this.readWord();
    const index = this.m_currentPackageModel.m_pins.get(name);

    if (index !== undefined) return index;

    this.Report(
      name === ''
        ? _('Missing pin name/number for matrix row.')
        : _('Invalid pin name/number in matrix row.'),
    );
    return null;
  }

  private readMatrixType(aDest: IBIS_MATRIX): boolean {
    this.m_currentMatrix = aDest;
    this.m_continue = null;

    const str = this.readWord();

    if (str === '') {
      this.Report(_('The matrix type is missing.'), RPT_SEVERITY_ERROR);
      return false;
    }

    const type = new Map([
      ['banded_matrix', IBIS_MATRIX_TYPE.BANDED],
      ['full_matrix', IBIS_MATRIX_TYPE.FULL],
      ['sparse_matrix', IBIS_MATRIX_TYPE.SPARSE],
    ]).get(str.toLowerCase());

    if (type === undefined) {
      this.Report(str, RPT_SEVERITY_WARNING);
      return false;
    }

    aDest.m_type = type;
    aDest.m_rows = -1;
    aDest.m_cols = -1;

    if (type !== IBIS_MATRIX_TYPE.BANDED) {
      const numPins = this.m_currentPackageModel.m_numberOfPins;

      this.sizeMatrix(aDest, numPins, numPins);
    }

    return true;
  }

  private sizeMatrix(aMatrix: IBIS_MATRIX, aRows: number, aCols: number): void {
    aMatrix.m_rows = aRows;
    aMatrix.m_cols = aCols;
    aMatrix.m_data = new Array<number>(Math.max(0, aRows * aCols)).fill(0);
  }

  private readMatrixBandwidth(): boolean {
    const matrix = this.m_currentMatrix;

    if (!matrix || matrix.m_type !== IBIS_MATRIX_TYPE.BANDED || matrix.m_cols > 0) {
      this.Report(_('Unexpected [Bandwidth] keyword.'), RPT_SEVERITY_ERROR);
      return false;
    }

    const bandwidth = this.readInt();

    if (bandwidth === null) return false;

    if (bandwidth < 0) {
      this.Report(_('Matrix bandwidth must be >= 0.'), RPT_SEVERITY_ERROR);
      return false;
    }

    this.sizeMatrix(matrix, this.m_currentPackageModel.m_numberOfPins, 1 + bandwidth);
    return true;
  }

  private readMatrixRow(): boolean {
    const matrix = this.m_currentMatrix;

    if (!matrix || matrix.m_rows < 0) {
      this.Report(_('Unexpected [Row] keyword.'), RPT_SEVERITY_ERROR);
      return false;
    }

    const index = this.readMatrixPinIndex();

    if (index === null) return false;

    this.m_currentMatrixRow = index;
    this.m_currentMatrixCol = matrix.m_type === IBIS_MATRIX_TYPE.FULL ? index : 0;
    this.m_continue = () =>
      matrix.m_type === IBIS_MATRIX_TYPE.SPARSE
        ? this.readMatrixSparse(matrix)
        : this.readMatrixBandedOrFull(matrix);
    return true;
  }

  private readMatrixBandedOrFull(aMatrix: IBIS_MATRIX): boolean {
    for (const field of this.readTableLine()) {
      if (this.m_currentMatrixCol >= aMatrix.m_cols) {
        this.Report(_('Too much data for this matrix row.'), RPT_SEVERITY_ERROR);
        return false;
      }

      const index = this.m_currentMatrixRow * aMatrix.m_cols + this.m_currentMatrixCol;

      if (!this.storeMatrixElement(aMatrix, index, this.parseDouble(field))) return false;

      this.m_currentMatrixCol++;
    }

    return true;
  }

  private readMatrixSparse(aMatrix: IBIS_MATRIX): boolean {
    const col = this.readMatrixPinIndex();

    if (col === null) {
      this.Report(_('Failed to read a matrix pin name.'), RPT_SEVERITY_ERROR);
      return false;
    }

    const index = this.m_currentMatrixRow * aMatrix.m_cols + col;

    return this.storeMatrixElement(aMatrix, index, this.readDouble() ?? INVALID);
  }

  private storeMatrixElement(aMatrix: IBIS_MATRIX, aIndex: number, aValue: IBIS_NUMBER): boolean {
    if (aValue.invalid) {
      this.Report(_('Failed to read a matrix element.'), RPT_SEVERITY_ERROR);
      return false;
    }

    if (aIndex >= aMatrix.m_data.length) {
      this.Report(_('Element location is outside the matrix.'), RPT_SEVERITY_ERROR);
      return false;
    }

    aMatrix.m_data[aIndex] = aValue.value;
    return true;
  }
}
