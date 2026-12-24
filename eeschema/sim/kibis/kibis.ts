// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/kibis/kibis.{h,cpp}`: `KIBIS`, which makes SPICE subcircuits of the pins in an IBIS
 * file.
 *
 * A driver with waveform tables needs a simulation of its own first, to find how far the pullup and
 * the pulldown are switched on at each moment (Ku and Kd). Upstream makes a second simulator and
 * waits for it; here that is `KIBIS.m_simulate`, given by whoever has a simulator, and the driver
 * writers are async.
 */
import { _ } from '@ziroeda/wx/translation.js';
import {
  RPT_SEVERITY_ERROR,
  RPT_SEVERITY_INFO,
  RPT_SEVERITY_WARNING,
} from '@ziroeda/common/reporter.js';
import { stod } from '@ziroeda/libc/stdlib.js';
import {
  doubleToString,
  type dvdtTypMinMax,
  IBIS_BASE,
  IBIS_CORNER,
  IBIS_MODEL_TYPE,
  IBIS_SUBMODEL_MODE,
  IBIS_SUBMODEL_TYPE,
  type IbisComponent,
  type IbisComponentPackage,
  type IbisComponentPin,
  type IbisModel,
  IbisParser,
  type IbisSubmodel,
  type IbisWaveform,
  type IVtable,
  type REPORTER,
  type TypMinMaxValue,
  type VTtableEntry,
} from './ibis_parser.js';

/** Run a netlist whose control section writes \a aOutputFile, and return that file's text. */
export type KIBIS_SIMULATE = (aNetlist: string, aOutputFile: string) => Promise<string | null>;

/** A bit and when it starts. */
export type KIBIS_BIT = readonly [bit: number, time: number];

/** A rising and a falling waveform of one fixture. */
export type WAVEFORM_PAIR = readonly [rising: IbisWaveform, falling: IbisWaveform];

const { TYP, MIN, MAX } = IBIS_CORNER;

export function SimplifyBitSequence(aBits: readonly KIBIS_BIT[]): KIBIS_BIT[] {
  return aBits.filter(([bit], ii) => ii === 0 || aBits[ii - 1]![0] !== bit);
}

export enum KIBIS_WAVEFORM_TYPE {
  NONE = 0, // Used for three state
  PRBS,
  RECTANGULAR,
  STUCK_HIGH,
  STUCK_LOW,
  HIGH_Z,
}

/** What a driver puts out. A plain one is NONE. */
export class KIBIS_WAVEFORM extends IBIS_BASE {
  readonly m_type: KIBIS_WAVEFORM_TYPE = KIBIS_WAVEFORM_TYPE.NONE;
  /** Used for differential drivers */
  inverted = false;

  constructor(aTopLevel: KIBIS) {
    super(aTopLevel.m_Reporter);
  }

  GetDuration(): number {
    return 1;
  }

  GenerateBitSequence(): KIBIS_BIT[] {
    return [];
  }

  /** `Check()`, the overload for waveform tables. */
  CheckWaveforms(_aRisingWf: IbisWaveform, _aFallingWf: IbisWaveform): boolean {
    return true;
  }

  /** `Check()`, the overload for ramps. */
  CheckRamps(_aRisingRp: dvdtTypMinMax, _aFallingRp: dvdtTypMinMax): boolean {
    return true;
  }

  /** Report every one that failed. */
  protected report(aChecks: readonly (readonly [failed: boolean, message: string])[]): boolean {
    const failed = aChecks.filter(([fails]) => fails);

    for (const [, message] of failed) this.Report(message, RPT_SEVERITY_ERROR);

    return failed.length === 0;
  }

  protected warn(aFailed: boolean, aMessage: string): boolean {
    if (aFailed) this.Report(aMessage, RPT_SEVERITY_WARNING);

    return !aFailed;
  }
}

/** When the last row of a table is. */
const lastTime = (aWaveform: IbisWaveform): number =>
  aWaveform.m_table[aWaveform.m_table.length - 1]?.t ?? 0;

export class KIBIS_WAVEFORM_RECTANGULAR extends KIBIS_WAVEFORM {
  override readonly m_type = KIBIS_WAVEFORM_TYPE.RECTANGULAR;
  m_ton = 100e-9;
  m_toff = 100e-9;
  m_delay = 0;
  m_cycles = 1;

  override GetDuration(): number {
    return (this.m_ton + this.m_toff) * this.m_cycles;
  }

  override GenerateBitSequence(): KIBIS_BIT[] {
    const bits: KIBIS_BIT[] = [];

    for (let i = 0; i < this.m_cycles; i++) {
      const start = (this.m_ton + this.m_toff) * i + this.m_delay;

      bits.push([this.inverted ? 0 : 1, start]);
      bits.push([this.inverted ? 1 : 0, start + this.m_ton]);
    }

    return bits;
  }

  private checkTimes(): boolean {
    return this.report([
      [this.m_cycles < 1, _('Number of cycles should be greater than 0.')],
      [this.m_ton <= 0, _('ON time should be greater than 0.')],
      [this.m_toff <= 0, _('OFF time should be greater than 0.')],
    ]);
  }

  override CheckWaveforms(aRisingWf: IbisWaveform, aFallingWf: IbisWaveform): boolean {
    const times = this.checkTimes();
    const rising = this.warn(
      this.m_ton < lastTime(aRisingWf),
      _('Rising edge is longer than on time.'),
    );
    const falling = this.warn(
      this.m_toff < lastTime(aFallingWf),
      _('Falling edge is longer than off time.'),
    );

    return times && rising && falling;
  }

  override CheckRamps(aRisingRp: dvdtTypMinMax, aFallingRp: dvdtTypMinMax): boolean {
    const times = this.checkTimes();
    const edges = this.report([
      [
        aRisingRp.value.some(({ m_dt }) => this.m_ton < m_dt / 0.6),
        _('Rising edge is longer than ON time.'),
      ],
      [
        aFallingRp.value.some(({ m_dt }) => this.m_toff < m_dt / 0.6),
        _('Falling edge is longer than OFF time.'),
      ],
    ]);

    return times && edges;
  }
}

/** For now, we only support PRBS7 */
export class KIBIS_WAVEFORM_PRBS extends KIBIS_WAVEFORM {
  override readonly m_type = KIBIS_WAVEFORM_TYPE.PRBS;
  m_bitrate = 10e6;
  /** Not used, upstream either: the sequence starts at 0. */
  m_delay = 0;
  m_bits = 10;

  SetBits(aBits: number): void {
    this.m_bits = Math.abs(aBits);
  }

  override GetDuration(): number {
    return this.m_bits / this.m_bitrate;
  }

  override GenerateBitSequence(): KIBIS_BIT[] {
    const bitSequence: KIBIS_BIT[] = [];
    const polynomial = 0b1100000; // x^7+x^6+1
    let lfsr = 0x12; // Any non zero state

    if (this.m_bitrate === 0) return bitSequence;

    const period = 1 / this.m_bitrate;
    let t = 0;
    let bits = 0;

    do {
      const lsb = lfsr & 0x01;

      bitSequence.push([lsb ^ (this.inverted ? 1 : 0), t]);
      lfsr >>= 1;

      if (lsb) lfsr ^= polynomial;

      t += period;
    } while (++bits < this.m_bits);

    return bitSequence;
  }

  private checkBits(): boolean {
    return this.report([
      [this.m_bitrate <= 0, _('Bitrate should be greater than 0.')],
      [this.m_bits <= 0, _('Number of bits should be greater than 0.')],
    ]);
  }

  /** Whether a bit is shorter than \a aEdges. */
  private tooFast(aEdges: number): boolean {
    return this.m_bitrate !== 0 && 1 / this.m_bitrate < aEdges;
  }

  override CheckWaveforms(aRisingWf: IbisWaveform, aFallingWf: IbisWaveform): boolean {
    const bits = this.checkBits();
    const edges = this.warn(
      this.tooFast(lastTime(aRisingWf) + lastTime(aFallingWf)),
      _('Bitrate could be too high for rising / falling edges'),
    );

    return bits && edges;
  }

  override CheckRamps(aRisingRp: dvdtTypMinMax, aFallingRp: dvdtTypMinMax): boolean {
    const bits = this.checkBits();
    // Upstream tests the typical corner three times over
    const edges = aRisingRp.value[TYP].m_dt / 0.6 + aFallingRp.value[TYP].m_dt / 0.6;
    const fits = this.report([
      [this.tooFast(edges), _('Bitrate is too high for rising / falling edges')],
    ]);

    return bits && fits;
  }
}

export class KIBIS_WAVEFORM_STUCK_HIGH extends KIBIS_WAVEFORM {
  override readonly m_type = KIBIS_WAVEFORM_TYPE.STUCK_HIGH;
}

export class KIBIS_WAVEFORM_STUCK_LOW extends KIBIS_WAVEFORM {
  override readonly m_type = KIBIS_WAVEFORM_TYPE.STUCK_LOW;
}

export class KIBIS_WAVEFORM_HIGH_Z extends KIBIS_WAVEFORM {
  override readonly m_type = KIBIS_WAVEFORM_TYPE.HIGH_Z;
}

export enum KIBIS_ACCURACY {
  LEVEL_0,
  LEVEL_1,
  LEVEL_2,
  LEVEL_3,
}

export class KIBIS_PARAMETER {
  m_Rpin = TYP;
  m_Lpin = TYP;
  m_Cpin = TYP;
  m_Ccomp = TYP;
  m_supply = TYP;
  m_waveform: KIBIS_WAVEFORM | null = null;
  m_accuracy = KIBIS_ACCURACY.LEVEL_2;

  /**
   * `SetCornerFromString`. The parameters' own values are "min" and "max", which this does not
   * match, upstream either: a corner chosen in the dialog is simulated as the typical one.
   */
  static CornerFromString(aString: string): IBIS_CORNER {
    switch (aString) {
      case 'MIN':
        return MIN;
      case 'MAX':
        return MAX;
      default:
        return TYP;
    }
  }
}

/** Currently we only support static mode dynamic clamp submodels. */
export class KIBIS_SUBMODEL {
  readonly m_name: string;
  readonly m_type: IBIS_SUBMODEL_TYPE;
  readonly m_GNDClamp: IVtable;
  readonly m_POWERClamp: IVtable;

  constructor(
    aSource: IbisSubmodel,
    readonly m_mode: IBIS_SUBMODEL_MODE,
  ) {
    this.m_name = aSource.m_name;
    this.m_type = aSource.m_type;
    this.m_GNDClamp = aSource.m_GNDClamp;
    this.m_POWERClamp = aSource.m_POWERClamp;
  }

  HasGNDClamp(): boolean {
    return this.m_GNDClamp.m_entries.length > 0;
  }

  HasPOWERClamp(): boolean {
    return this.m_POWERClamp.m_entries.length > 0;
  }
}

/** The clamps of a model or a submodel, the \a aIndex-th on the die, with a meter each. */
function clamps(
  aModel: { m_GNDClamp: IVtable; m_POWERClamp: IVtable },
  aDie: string,
  aIndex: number,
  aSupply: IBIS_CORNER,
): string {
  let result = '';

  if (aModel.m_GNDClamp.m_entries.length > 0) {
    const [gnd, name] = [`GC_GND${aIndex}`, `GC${aIndex}`];

    result += aModel.m_GNDClamp.Spice(aIndex * 4 + 1, aDie, gnd, false, name, aSupply);
    result += `Vmeas${name} GND ${gnd} 0\n`;
  }

  if (aModel.m_POWERClamp.m_entries.length > 0) {
    const [pwr, name] = [`PC_PWR${aIndex}`, `PC${aIndex}`];

    result += aModel.m_POWERClamp.Spice(aIndex * 4 + 2, pwr, aDie, true, name, aSupply);
    result += `Vmeas${name} POWER ${pwr} 0\n`;
  }

  return result;
}

export class KIBIS_MODEL extends IBIS_BASE {
  readonly m_valid = true;
  readonly m_name: string;
  readonly m_description: string;
  readonly m_type: IBIS_MODEL_TYPE;
  readonly m_C_comp: TypMinMaxValue;
  readonly m_submodels: KIBIS_SUBMODEL[] = [];

  /** The tables and values that are the file's as they are. */
  constructor(
    aTopLevel: KIBIS,
    readonly m_source: IbisModel,
    aParser: IbisParser,
  ) {
    super(aTopLevel.m_Reporter);

    const file = aParser.m_ibisFile;

    this.m_name = m_source.m_name;
    this.m_type = m_source.m_type;
    this.m_description =
      file.m_modelSelectors
        .flatMap((selector) => selector.m_models)
        .filter((entry) => entry.m_modelName === this.m_name)
        .at(-1)?.m_modelDescription ?? 'No description available.';

    this.m_C_comp = m_source.m_C_comp.Clone();

    if (m_source.m_C_comp.isNA()) {
      this.m_C_comp.value.fill(0);
      this.m_C_comp.Add(m_source.m_C_comp_pullup);
      this.m_C_comp.Add(m_source.m_C_comp_pulldown);
      this.m_C_comp.Add(m_source.m_C_comp_gnd_clamp);
      this.m_C_comp.Add(m_source.m_C_comp_power_clamp);
    }

    for (const { m_name, m_mode } of m_source.m_submodels) {
      const submodel = file.m_submodels.get(m_name);

      if (!submodel) continue;

      // For now, we only support static mode dynamic clamp submodels.
      if (
        submodel.m_type !== IBIS_SUBMODEL_TYPE.DYNAMIC_CLAMP ||
        !submodel.m_VtriggerR.isNA() ||
        !submodel.m_VtriggerF.isNA()
      ) {
        break;
      }

      this.m_submodels.push(new KIBIS_SUBMODEL(submodel, m_mode));
    }
  }

  HasPulldown(): boolean {
    return this.m_source.m_pulldown.m_entries.length > 0;
  }

  HasPullup(): boolean {
    return this.m_source.m_pullup.m_entries.length > 0;
  }

  HasGNDClamp(): boolean {
    return this.m_source.m_GNDClamp.m_entries.length > 0;
  }

  HasPOWERClamp(): boolean {
    return this.m_source.m_POWERClamp.m_entries.length > 0;
  }

  SpiceDie(aParam: KIBIS_PARAMETER, aIndex: number, aDriver: boolean): string {
    const source = this.m_source;
    const supply = aParam.m_supply;
    const PU_PWR = `PU_PWR${aIndex}`;
    const PD_GND = `PD_GND${aIndex}`;
    const DIE = `DIE${aIndex}`;
    const DIEBUFF = `DIEBUFF${aIndex}`;

    let result = '\n';

    result += `VPWR POWER GND ${doubleToString(source.m_voltageRange.value[supply])}\n`;
    result += `CCPOMP ${DIE} GND ${doubleToString(this.m_C_comp.value[aParam.m_Ccomp])}\n`;
    result += clamps(source, DIE, aIndex, supply);

    if (aDriver && this.HasPulldown()) {
      const PD = `PD${aIndex}`;

      result += source.m_pulldown.Spice(aIndex * 4 + 3, DIEBUFF, PD_GND, false, PD, supply);
      result += `VmeasPD GND ${PD_GND} 0\n`;
      result += `BKD GND ${DIE} i=( i(VmeasPD) * v(KD) )\n`;
    }

    if (aDriver && this.HasPullup()) {
      const PU = `PU${aIndex}`;

      result += source.m_pullup.Spice(aIndex * 4 + 4, PU_PWR, DIEBUFF, false, PU, supply);
      result += `VmeasPU POWER ${PU_PWR} 0\n`;
      result += `BKU POWER ${DIE} i=( -i(VmeasPU) * v(KU) )\n`;
    }

    if (aDriver && (this.HasPullup() || this.HasPulldown())) {
      result += `BDIEBUFF ${DIEBUFF} GND v=v(${DIE})\n`;
    }

    const otherMode = aDriver ? IBIS_SUBMODEL_MODE.NON_DRIVING : IBIS_SUBMODEL_MODE.DRIVING;
    let index = aIndex;

    for (const submodel of this.m_submodels) {
      if (submodel.m_mode !== otherMode) result += clamps(submodel, DIE, ++index, supply);
    }

    return result;
  }

  /** Every rising waveform with every falling one that was measured with the same fixture. */
  waveformPairs(): WAVEFORM_PAIR[] {
    const { m_risingWaveforms, m_fallingWaveforms } = this.m_source;

    return m_risingWaveforms.flatMap((rising) =>
      m_fallingWaveforms
        .filter(
          (falling) =>
            rising.m_R_fixture === falling.m_R_fixture &&
            rising.m_L_fixture === falling.m_L_fixture &&
            rising.m_C_fixture === falling.m_C_fixture &&
            rising.m_V_fixture === falling.m_V_fixture &&
            rising.m_V_fixture_min === falling.m_V_fixture_min &&
            rising.m_V_fixture_max === falling.m_V_fixture_max,
        )
        .map((falling): WAVEFORM_PAIR => [rising, falling]),
    );
  }

  /**
   * `TrimWaveform`: \a aIn's voltages at one corner, from its first one. A table of two rows is
   * one too, where upstream gives an empty one back and then reads past its end.
   */
  private trimWaveform(aIn: IbisWaveform, aCorner: IBIS_CORNER): { t: number; V: number }[] {
    if (aIn.m_table.length < 2) {
      this.Report(_('waveform has less than two points'), RPT_SEVERITY_ERROR);
      return [];
    }

    const dc = firstVoltage(aIn, aCorner);

    return aIn.m_table.map((entry: VTtableEntry) => ({
      t: entry.t,
      V: entry.V.value[aCorner] - dc,
    }));
  }

  generateSquareWave(
    aNode1: string,
    aNode2: string,
    aBits: readonly KIBIS_BIT[],
    [aRising, aFalling]: WAVEFORM_PAIR,
    aParam: KIBIS_PARAMETER,
  ): string {
    const supply = aParam.m_supply;
    const rising = this.trimWaveform(aRising, supply);
    const falling = this.trimWaveform(aFalling, supply);

    // Ideally, delta should be equal to zero.
    // It can be different from zero if the falling waveform does not start were the rising one
    // ended.
    const delta = (rising.at(-1)?.V ?? 0) + (falling.at(-1)?.V ?? 0);
    const stimuli: string[] = [];
    let simul = '';

    aBits.forEach(([bit, timing], i) => {
      const wf = bit === 1 ? rising : falling;

      if (i > 0 && aBits[i - 1]![0] === bit) return;

      stimuli.push(` v( stimuli${i} ) +\n+`);
      simul += `Vstimuli${i} stimuli${i} ${aNode2} pwl ( \n+`;

      if (i !== 0 && wf.length > 1) {
        const deltaT = wf[1]!.t - wf[0]!.t;

        simul += `0 0 ${doubleToString(wf[0]!.t + timing - deltaT)} 0\n+`;
      }

      for (const { t, V } of wf) {
        simul += `${doubleToString(t + timing)} ${doubleToString(V - delta)}\n+`;
      }

      simul += ')\n';
    });

    // Depending on the first bit, we add a different DC value
    // The DC value we add is the first value of the first bit.
    const dc = firstVoltage(aBits[0]?.[0] === 0 ? aFalling : aRising, supply);

    simul += `bin ${aNode1} ${aNode2} v=(${stimuli.join('')}${doubleToString(dc)})\n`;
    return simul;
  }
}

const firstVoltage = (aWaveform: IbisWaveform, aCorner: IBIS_CORNER): number =>
  aWaveform.m_table[0]?.V.value[aCorner] ?? 0;

const DRIVER_TYPES: ReadonlySet<IBIS_MODEL_TYPE> = new Set([
  IBIS_MODEL_TYPE.OUTPUT,
  IBIS_MODEL_TYPE.IO,
  IBIS_MODEL_TYPE.THREE_STATE,
  IBIS_MODEL_TYPE.OPEN_DRAIN,
  IBIS_MODEL_TYPE.IO_OPEN_DRAIN,
  IBIS_MODEL_TYPE.OPEN_SINK,
  IBIS_MODEL_TYPE.IO_OPEN_SINK,
  IBIS_MODEL_TYPE.OPEN_SOURCE,
  IBIS_MODEL_TYPE.IO_OPEN_SOURCE,
  IBIS_MODEL_TYPE.OUTPUT_ECL,
  IBIS_MODEL_TYPE.IO_ECL,
  IBIS_MODEL_TYPE.THREE_STATE_ECL,
]);

const DEVICE_TYPES: ReadonlySet<IBIS_MODEL_TYPE> = new Set([
  IBIS_MODEL_TYPE.INPUT_STD,
  IBIS_MODEL_TYPE.IO,
  IBIS_MODEL_TYPE.IO_OPEN_DRAIN,
  IBIS_MODEL_TYPE.IO_OPEN_SINK,
  IBIS_MODEL_TYPE.IO_OPEN_SOURCE,
  IBIS_MODEL_TYPE.IO_ECL,
]);

/** The subcircuit of a pin's two halves, from theirs. */
const diffSubckt = (aKind: string, aName: string, aHalves: string): string =>
  `\n*Differential ${aKind} model generated by Kicad using Ibis data. ` +
  `\n.SUBCKT ${aName} GND PIN_P PIN_N\n\n${aHalves}\n` +
  `x1 GND PIN_P ${aName}_P \n` +
  `x2 GND PIN_N ${aName}_N \n\n` +
  `\n.ENDS ${aName}\n\n`;

export class KIBIS_PIN extends IBIS_BASE {
  readonly m_valid = true;
  readonly m_signalName: string;
  readonly m_pinNumber: string;
  readonly m_Rpin: TypMinMaxValue;
  readonly m_Lpin: TypMinMaxValue;
  readonly m_Cpin: TypMinMaxValue;
  readonly m_models: KIBIS_MODEL[];
  m_complementaryPin: KIBIS_PIN | null = null;

  private m_t: number[] = [];
  private m_Ku: number[] = [];
  private m_Kd: number[] = [];

  constructor(
    private readonly m_topLevel: KIBIS,
    aPin: IbisComponentPin,
    aPackage: IbisComponentPackage,
    aParser: IbisParser,
  ) {
    super(m_topLevel.m_Reporter);

    this.m_signalName = aPin.m_signalName;
    this.m_pinNumber = aPin.m_pinName;

    // The values listed in the [Pin] description section override the default
    // values defined in [Package]
    const value = (aDefault: TypMinMaxValue, aOwn: number): TypMinMaxValue => {
      const result = aDefault.Clone();

      if (!Number.isNaN(aOwn)) result.value.fill(aOwn);

      return result;
    };

    this.m_Rpin = value(aPackage.m_Rpkg, aPin.m_Rpin);
    this.m_Lpin = value(aPackage.m_Lpkg, aPin.m_Lpin);
    this.m_Cpin = value(aPackage.m_Cpkg, aPin.m_Cpin);

    const selector = aParser.m_ibisFile.m_modelSelectors.find(
      ({ m_name }) => m_name === aPin.m_modelName,
    );
    const names = selector?.m_models.map((entry) => entry.m_modelName) ?? [aPin.m_modelName];

    this.m_models = names.flatMap((name) => m_topLevel.m_models.filter((m) => m.m_name === name));
  }

  isDiffPin(): boolean {
    return this.m_complementaryPin !== null;
  }

  private setKuKd(aRows: readonly (readonly [t: number, ku: number, kd: number])[]): void {
    this.m_t = aRows.map(([t]) => t);
    this.m_Ku = aRows.map(([, ku]) => ku);
    this.m_Kd = aRows.map(([, , kd]) => kd);
  }

  /** From the file ngspice wrote: a header, then time, Ku and Kd on a line each. */
  private async getKuKdFromFile(aSimul: string, aOutputFile: string): Promise<void> {
    const text = await this.m_topLevel.m_simulate(aSimul, aOutputFile);
    const rows: [number, number, number][] = [];

    this.setKuKd(rows);

    if (text === null) {
      this.Report(_('Error while creating temporary output file'), RPT_SEVERITY_ERROR);
      return;
    }

    const lines = text.split('\n');
    const values = lines.findIndex((line) => line.includes('Values:'));

    if (values < 0) {
      this.Report(_("Missing 'Values:' tag in temporary file"), RPT_SEVERITY_ERROR);
      return;
    }

    const numbers = lines
      .slice(values + 1)
      .filter((line) => line !== '')
      // The time comes after the row's number
      .map((line, ii) => stod(ii % 3 === 0 ? line.slice(line.indexOf('\t') + 1) : line)?.value);

    for (let ii = 0; ii + 2 < numbers.length; ii += 3) {
      const [t, ku, kd] = numbers.slice(ii, ii + 3);

      if (t === undefined || ku === undefined || kd === undefined) {
        this.Report(_('Error while reading temporary file'), RPT_SEVERITY_ERROR);
        break;
      }

      rows.push([t, ku, kd]);
    }

    this.setKuKd(rows);
  }

  /** `addDie` */
  private addDie(aModel: KIBIS_MODEL, aParam: KIBIS_PARAMETER, aIndex: number): string {
    const { m_GNDClamp, m_POWERClamp, m_pulldown, m_pullup } = aModel.m_source;
    const supply = aParam.m_supply;
    const DIE = `DIE${aIndex}`;
    const n = aIndex * 4;

    return (
      m_GNDClamp.Spice(n + 1, DIE, `GC_GND${aIndex}`, false, `GC${aIndex}`, supply) +
      m_POWERClamp.Spice(n + 2, `PC_PWR${aIndex}`, DIE, true, `PC${aIndex}`, supply) +
      m_pulldown.Spice(n + 3, DIE, `PD_GND${aIndex}`, false, `PD${aIndex}`, supply) +
      m_pullup.Spice(n + 4, `PU_PWR${aIndex}`, DIE, false, `PU${aIndex}`, supply)
    );
  }

  private KuKdDriver(
    aModel: KIBIS_MODEL,
    aPair: WAVEFORM_PAIR,
    aParam: KIBIS_PARAMETER,
    aWave: KIBIS_WAVEFORM,
    aIndex: number,
  ): string {
    const [rising, falling] = aPair;
    let simul = '*THIS IS NOT A VALID SPICE MODEL.\n';

    simul += '*This part is intended to be executed by Kibis internally.\n';
    simul += '*You should not be able to read this.\n\n';
    simul += `.SUBCKT DRIVER${aIndex} POWER GND PIN \n`; // 1: POWER, 2:GND, 3:PIN
    simul += 'Vdummy 2 PIN 0\n';

    if (rising.m_R_dut !== 0 || rising.m_L_dut !== 0 || rising.m_C_dut !== 0) {
      this.Report(
        _('Kibis does not support DUT values yet. https://ibis.org/summits/nov16a/chen.pdf'),
        RPT_SEVERITY_WARNING,
      );
    }

    simul += `\nCCPOMP 2 GND ${doubleToString(aModel.m_C_comp.value[aParam.m_Ccomp])}\n`;

    switch (aWave.m_type) {
      case KIBIS_WAVEFORM_TYPE.RECTANGULAR:
      case KIBIS_WAVEFORM_TYPE.PRBS:
        aWave.CheckWaveforms(rising, falling);
        simul += aModel.generateSquareWave(
          'DIE0',
          'GND',
          SimplifyBitSequence(aWave.GenerateBitSequence()),
          aPair,
          aParam,
        );
        break;

      case KIBIS_WAVEFORM_TYPE.STUCK_HIGH:
      case KIBIS_WAVEFORM_TYPE.STUCK_LOW: {
        // Where a falling edge starts is high
        const high = (aWave.m_type === KIBIS_WAVEFORM_TYPE.STUCK_HIGH) !== aWave.inverted;
        const voltage = firstVoltage(high ? falling : rising, aParam.m_supply);

        simul += `Vsig DIE0 GND ${doubleToString(voltage)}\n`;
        break;
      }
    }

    simul += this.addDie(aModel, aParam, 0);
    simul += '\n.ENDS DRIVER\n\n';
    return simul;
  }

  /** The driver at \a aNode through the fixture its waveforms were measured with. */
  private fixture(
    aWaveform: IbisWaveform,
    aSuffix: string,
    [aNode, aMiddle, aEnd]: readonly [number, number, number],
  ): string {
    return (
      `Lfixture${aSuffix} ${aNode} ${aMiddle} ${doubleToString(aWaveform.m_L_fixture)}\n` +
      `Rfixture${aSuffix} ${aMiddle} ${aEnd} ${doubleToString(aWaveform.m_R_fixture)}\n` +
      `Cfixture${aSuffix} ${aMiddle} 0 ${doubleToString(aWaveform.m_C_fixture)}\n` +
      `Vfixture${aSuffix} ${aEnd} 0 ${doubleToString(aWaveform.m_V_fixture)}\n`
    );
  }

  private meters(aDriver: string, aSuffix: string): string {
    return (
      `VmeasPD${aSuffix} 0 ${aDriver}.PD_GND0 0\n` +
      `VmeasPU${aSuffix} ${aDriver}.PU_PWR0 3 0\n` +
      `VmeasPC${aSuffix} ${aDriver}.PC_PWR0 3 0\n` +
      `VmeasGC${aSuffix} 0 ${aDriver}.GC_GND0 0\n`
    );
  }

  /** The analysis, and the control section that runs it and writes v(KU) and v(KD). */
  private control(aWave: KIBIS_WAVEFORM, aOutputFile: string, aPlot: string): string {
    const pulses =
      aWave.m_type === KIBIS_WAVEFORM_TYPE.PRBS || aWave.m_type === KIBIS_WAVEFORM_TYPE.RECTANGULAR;

    return (
      `.tran ${pulses ? `0.1n ${doubleToString(aWave.GetDuration())}` : '0.5 1 '}\n` +
      '.control run \nset filetype=ascii\nrun \n' +
      `${aPlot}write '${aOutputFile}' v(KU) v(KD)\n` +
      'quit\n.endc \n.end \n'
    );
  }

  private async getKuKdOneWaveform(
    aModel: KIBIS_MODEL,
    aPair: WAVEFORM_PAIR,
    aParam: KIBIS_PARAMETER,
    aWave: KIBIS_WAVEFORM,
  ): Promise<void> {
    const vcc = aModel.m_source.m_voltageRange.value[aParam.m_supply];
    const outputFile = `${this.m_topLevel.m_cacheDir}temp_output.spice`;
    let simul = this.KuKdDriver(aModel, aPair, aParam, aWave, 0);

    simul += `\n x1 3 0 1 DRIVER0 \nVCC 3 0 ${doubleToString(vcc)}\n`;
    simul += this.fixture(aPair[0], '', [1, 4, 5]);
    simul += 'VmeasIout x1.DIE0 x1.2 0\n';
    simul += this.meters('x1', '');

    if (aModel.HasPullup() && aModel.HasPulldown()) {
      this.Report(_('Model has only one waveform pair, reduced accuracy'), RPT_SEVERITY_WARNING);
      simul +=
        'Bku KU 0 v=( (i(VmeasIout)-i(VmeasPC)-i(VmeasGC)-i(VmeasPD) )/(i(VmeasPU)-i(VmeasPD)))\n';
      simul += 'Bkd KD 0 v=(1-v(KU))\n';
    } else if (aModel.HasPulldown()) {
      simul += 'Bku KD 0 v=( ( i(VmeasIout)+i(VmeasPC)+i(VmeasGC) )/(i(VmeasPD)))\n';
      simul += 'Bkd KU 0 v=0\n';
    } else if (aModel.HasPullup()) {
      simul += 'Bku KU 0 v=( ( i(VmeasIout)+i(VmeasPC)+i(VmeasGC) )/(i(VmeasPU)))\n';
      simul += 'Bkd KD 0 v=0\n';
    } else {
      this.Report(_('Driver needs at least a pullup or a pulldown'), RPT_SEVERITY_ERROR);
    }

    simul += this.control(aWave, outputFile, '');
    await this.getKuKdFromFile(simul, outputFile);
  }

  private getKuKdNoWaveform(
    aModel: KIBIS_MODEL,
    aParam: KIBIS_PARAMETER,
    aWave: KIBIS_WAVEFORM,
  ): void {
    const { m_rising, m_falling } = aModel.m_source.m_ramp;

    switch (aWave.m_type) {
      case KIBIS_WAVEFORM_TYPE.RECTANGULAR:
      case KIBIS_WAVEFORM_TYPE.PRBS:
        aWave.CheckRamps(m_rising, m_falling);
        this.setKuKd(
          SimplifyBitSequence(aWave.GenerateBitSequence()).flatMap(([bit, t]) => {
            const { m_dt } = (bit ? m_rising : m_falling).value[aParam.m_supply];

            return [
              [t, bit ? 0 : 1, bit ? 1 : 0],
              // 0.6 because ibis only gives 20%-80% time
              [t + m_dt / 0.6, bit ? 1 : 0, bit ? 0 : 1],
            ] as const;
          }),
        );
        break;

      case KIBIS_WAVEFORM_TYPE.STUCK_HIGH:
      case KIBIS_WAVEFORM_TYPE.STUCK_LOW: {
        const high = (aWave.m_type === KIBIS_WAVEFORM_TYPE.STUCK_HIGH) !== aWave.inverted;

        this.setKuKd([[0, high ? 1 : 0, high ? 0 : 1]]);
        break;
      }

      default:
        this.setKuKd([[0, 0, 0]]);
    }
  }

  private async getKuKdTwoWaveforms(
    aModel: KIBIS_MODEL,
    aPair1: WAVEFORM_PAIR,
    aPair2: WAVEFORM_PAIR,
    aParam: KIBIS_PARAMETER,
    aWave: KIBIS_WAVEFORM,
  ): Promise<void> {
    const vcc = aModel.m_source.m_voltageRange.value[aParam.m_supply];
    const outputFile = `${this.m_topLevel.m_cacheDir}temp_output.spice`;
    let simul = this.KuKdDriver(aModel, aPair1, aParam, aWave, 0);

    simul += this.KuKdDriver(aModel, aPair2, aParam, aWave, 1);
    simul += `\n x1 3 0 1 DRIVER0 \nVCC 3 0 ${doubleToString(vcc)}\n`;
    simul += this.fixture(aPair1[0], '0', [1, 4, 5]);
    simul += 'VmeasIout0 x1.2 x1.DIE0 0\n';
    simul += this.meters('x1', '0');

    simul += '\n x2 3 0 7 DRIVER1 \n';
    simul += this.fixture(aPair2[0], '1', [7, 8, 9]);
    simul += 'VmeasIout1 x2.2 x2.DIE0 0\n';
    simul += this.meters('x2', '1');

    if (aModel.HasPullup() && aModel.HasPulldown()) {
      const current = (n: number): string =>
        `( i(VmeasIout${n}) + i(VmeasPC${n}) + i(VmeasGC${n}) )`;
      const solve = (a: string, b: string): string =>
        `v=(  ( i(Vmeas${b}1) * ${current(0)} - i(Vmeas${b}0) * ${current(1)}  )/ ` +
        `( i(Vmeas${a}1) * i(Vmeas${b}0) - i(Vmeas${a}0) * i(Vmeas${b}1)  ) )\n`;

      simul += `Bku KU 0 ${solve('PU', 'PD')}`;
      simul += `Bkd KD 0 ${solve('PD', 'PU')}`;
    } else if (aModel.HasPulldown() || aModel.HasPullup()) {
      this.Report(
        _('There are two waveform pairs, but only one transistor. More equations than unknowns.'),
        RPT_SEVERITY_WARNING,
      );

      // Upstream's line for a pullup alone names meters without their numbers, which there are none
      // of here, so that it never simulates
      const [on, off, meter] = aModel.HasPulldown() ? ['KD', 'KU', 'PD'] : ['KU', 'KD', 'PU'];

      simul += `Bku ${on} 0 v=( ( i(VmeasIout0)+i(VmeasPC0)+i(VmeasGC0) )/(i(Vmeas${meter}0)))\n`;
      simul += `Bkd ${off} 0 v=0\n`;
    } else {
      this.Report(_('Driver needs at least a pullup or a pulldown'), RPT_SEVERITY_ERROR);
    }

    simul += this.control(aWave, outputFile, 'plot v(KU) v(KD)\n');
    await this.getKuKdFromFile(simul, outputFile);
  }

  private async getKuKd(aModel: KIBIS_MODEL, aParam: KIBIS_PARAMETER): Promise<void> {
    const pairs = aModel.waveformPairs();
    const accuracy = aParam.m_accuracy;
    const wave = aParam.m_waveform;

    if (pairs.length < 1 || accuracy <= KIBIS_ACCURACY.LEVEL_0) {
      if (accuracy > KIBIS_ACCURACY.LEVEL_0) {
        this.Report(
          _('Model has no waveform pair, using [Ramp] instead, poor accuracy'),
          RPT_SEVERITY_INFO,
        );
      }

      if (wave) this.getKuKdNoWaveform(aModel, aParam, wave);
      return;
    }

    const single = pairs.length === 1 || accuracy <= KIBIS_ACCURACY.LEVEL_1;

    if (!single && pairs.length > 2) {
      this.Report(
        _('Model has more than 2 waveform pairs, using the first two.'),
        RPT_SEVERITY_WARNING,
      );
    }

    if (!wave) return;

    if (wave.m_type === KIBIS_WAVEFORM_TYPE.NONE) this.setKuKd([[0, 0, 0]]);
    else if (single) await this.getKuKdOneWaveform(aModel, pairs[0]!, aParam, wave);
    else await this.getKuKdTwoWaveforms(aModel, pairs[0]!, pairs[1]!, aParam, wave);
  }

  /** The package's parasitics, between the pin and the die. */
  private parasitics(aParam: KIBIS_PARAMETER): string {
    return (
      `RPIN 1 PIN ${doubleToString(this.m_Rpin.value[aParam.m_Rpin])}\n` +
      `LPIN DIE0 1 ${doubleToString(this.m_Lpin.value[aParam.m_Lpin])}\n` +
      `CPIN PIN GND ${doubleToString(this.m_Cpin.value[aParam.m_Cpin])}\n`
    );
  }

  /** The driver's subcircuit, or null for a model that is not one. */
  async writeSpiceDriver(
    aName: string,
    aModel: KIBIS_MODEL,
    aParam: KIBIS_PARAMETER,
  ): Promise<string | null> {
    if (!DRIVER_TYPES.has(aModel.m_type)) {
      this.Report(_('Invalid model type for a driver.'), RPT_SEVERITY_ERROR);
      return null;
    }

    let result = '\n*Driver model generated by Kicad using Ibis data. ';

    result += `\n*Pin number: ${this.m_pinNumber}`;
    result += `\n*Signal name: ${this.m_signalName}`;
    result += `\n*Model: ${aModel.m_name}`;
    result += `\n.SUBCKT ${aName} GND PIN \n\n`;
    result += this.parasitics(aParam);

    await this.getKuKd(aModel, aParam);

    const pwl = (aValues: readonly number[]): string =>
      this.m_t.map((t, i) => `${doubleToString(t)} ${doubleToString(aValues[i]!)} `).join('');

    result += `Vku KU GND pwl ( ${pwl(this.m_Ku)}) \n`;
    result += `Vkd KD GND pwl ( ${pwl(this.m_Kd)}) \n`;
    result += aModel.SpiceDie(aParam, 0, true);
    result += '\n.ENDS DRIVER\n\n';

    return result;
  }

  /** The device's subcircuit, or null for a model that is not one. */
  writeSpiceDevice(aName: string, aModel: KIBIS_MODEL, aParam: KIBIS_PARAMETER): string | null {
    if (!DEVICE_TYPES.has(aModel.m_type)) {
      this.Report(_('Invalid model type for a device'), RPT_SEVERITY_ERROR);
      return null;
    }

    return (
      '*Device model generated by Kicad using Ibis data.' +
      `\n.SUBCKT ${aName} GND PIN\n\n\n` +
      this.parasitics(aParam) +
      aModel.SpiceDie(aParam, 0, false) +
      '\n.ENDS DEVICE\n\n'
    );
  }

  async writeSpiceDiffDriver(
    aName: string,
    aModel: KIBIS_MODEL,
    aParam: KIBIS_PARAMETER,
  ): Promise<string | null> {
    const wave = aParam.m_waveform;

    if (!wave) return null;

    const p = await this.writeSpiceDriver(`${aName}_P`, aModel, aParam);

    wave.inverted = !wave.inverted;
    const n = await this.writeSpiceDriver(`${aName}_N`, aModel, aParam);
    wave.inverted = !wave.inverted;

    return p === null || n === null ? null : diffSubckt('driver', aName, p + n);
  }

  /** Upstream's second half overwrites the first and the line that opens the subcircuit. */
  writeSpiceDiffDevice(aName: string, aModel: KIBIS_MODEL, aParam: KIBIS_PARAMETER): string | null {
    const p = this.writeSpiceDevice(`${aName}_P`, aModel, aParam);
    const n = this.writeSpiceDevice(`${aName}_N`, aModel, aParam);

    return p === null || n === null ? null : diffSubckt('device', aName, p + n);
  }
}

export class KIBIS_COMPONENT {
  readonly m_valid = true;
  readonly m_name: string;
  readonly m_manufacturer: string;
  readonly m_pins: KIBIS_PIN[];

  constructor(aTopLevel: KIBIS, aSource: IbisComponent, aParser: IbisParser) {
    this.m_name = aSource.m_name;
    this.m_manufacturer = aSource.m_manufacturer;
    this.m_pins = aSource.m_pins
      .filter((pin) => !pin.m_dummy)
      .map((pin) => new KIBIS_PIN(aTopLevel, pin, aSource.m_package, aParser));

    for (const { pinA, pinB } of aSource.m_diffPins) {
      const a = this.GetPin(pinA);
      const b = this.GetPin(pinB);

      if (a && b) {
        a.m_complementaryPin = b;
        b.m_complementaryPin = a;
      }
    }
  }

  GetPin(aPinNumber: string): KIBIS_PIN | null {
    return this.m_pins.find((pin) => pin.m_pinNumber === aPinNumber) ?? null;
  }
}

export class KIBIS extends IBIS_BASE {
  m_valid = false;
  readonly m_components: KIBIS_COMPONENT[] = [];
  readonly m_models: KIBIS_MODEL[] = [];
  m_cacheDir = '';
  m_simulate: KIBIS_SIMULATE = async () => null;

  /** No file name is an empty, invalid one. */
  constructor(aFileName: string | null = null, aReporter: REPORTER = null) {
    super(aReporter);

    if (aFileName === null) return;

    const parser = new IbisParser(aReporter);

    this.m_valid = parser.ParseFile(aFileName);

    for (const model of parser.m_ibisFile.m_models) {
      this.m_models.push(new KIBIS_MODEL(this, model, parser));
    }

    for (const component of parser.m_ibisFile.m_components) {
      this.m_components.push(new KIBIS_COMPONENT(this, component, parser));
    }
  }

  GetModel(aName: string): KIBIS_MODEL | null {
    return this.m_models.find((model) => model.m_name === aName) ?? null;
  }

  GetComponent(aName: string): KIBIS_COMPONENT | null {
    return this.m_components.find((component) => component.m_name === aName) ?? null;
  }
}
