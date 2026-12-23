// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_model_source.{h,cpp}`: `SIM_MODEL_SOURCE`, the voltage and current sources.
 *
 * Every `make…ParamInfos` upstream takes the prefix "y"; it is written into the names here.
 */
import { formatG } from '@ziroeda/common/plotters/fmt.js';
import { type PARAM, PARAM_INFO, SIM_MODEL } from './sim_model.js';
import { CATEGORY, DEVICE_T, TYPE } from './sim_model_types.js';
import { SIM_VALUE, SIM_VALUE_TYPE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

/**
 * Numeric literals inside a brace expression from SI to SPICE notation: 'M' is mega here and
 * milli to ngspice, so "{t_start + 1M}" copied as it is would change the value by nine orders of
 * magnitude. Identifiers, operators and whitespace pass through, and so does a prefix that starts
 * a word ("1Meg").
 */
const NUMERIC_LITERAL =
  /(?<![A-Za-z0-9_])(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:[afpnumkKMGTPE](?![A-Za-z]))?/g;

const rewriteBraceExpression = (aBrace: string): string =>
  aBrace.replace(NUMERIC_LITERAL, (literal) => SIM_VALUE.ToSpice(literal));

/** A PWL value's points in SPICE notation: split at whitespace, except inside braces. */
export function formatPwlValues(aInput: string): string {
  let result = '';
  let pos = 0;
  const isSpace = (c: string) => /[ \t\n\v\f\r]/.test(c);

  while (pos < aInput.length) {
    while (pos < aInput.length && isSpace(aInput[pos]!)) ++pos;

    if (pos >= aInput.length) break;

    const start = pos;
    let braceDepth = 0;

    while (pos < aInput.length && (braceDepth > 0 || !isSpace(aInput[pos]!))) {
      if (aInput[pos] === '{') ++braceDepth;
      else if (aInput[pos] === '}' && braceDepth > 0) --braceDepth;

      ++pos;
    }

    const token = aInput.slice(start, pos);

    result += `${token[0] === '{' ? rewriteBraceExpression(token) : SIM_VALUE.ToSpice(token)} `;
  }

  return result;
}

export class SPICE_GENERATOR_SOURCE extends SPICE_GENERATOR {
  override ModelLine(_aItem: SPICE_ITEM): string {
    return '';
  }

  override TunerCommand(aItem: SPICE_ITEM, aValue: number): string {
    const model = aItem.model!;

    // VDC/IDC: it is clear which parameter should be used; for the others it is not
    if (model.GetType() !== TYPE.V && model.GetType() !== TYPE.I) return '';

    return `alter @${model.SpiceGenerator().ItemName(aItem)}=${formatG(aValue, 6)}`;
  }

  override ItemLine(aItem: SPICE_ITEM): string {
    const model = this.m_model;
    const type = model.GetType();
    const { functionName } = model.GetSpiceInfo();
    const ac = this.getParamValueString('ac', '');
    const dc = this.getParamValueString('dc', '');
    let modelName = '';

    // The keyword "DC" refers to both offset of a sine source, and value for DC analysis.
    // Because of this, both values are always equal in a sine source.
    if (dc !== '') modelName += `DC ${dc} `;

    // DC-only sources are already processed
    if (functionName !== '' && type !== TYPE.V && type !== TYPE.I) {
      modelName += `${functionName}( ${this.functionArgs(ac)}) `;
    } else if (type === TYPE.V_VCL || type === TYPE.I_VCL) {
      modelName += `${this.getParamValueString('gain', '1.0')} `;
    } else if (type === TYPE.V_CCL || type === TYPE.I_CCL) {
      modelName += `${this.getParamValueString('control', 'V?')} ${this.getParamValueString('gain', '1.0')} `;
    }

    if (ac !== '') modelName += `AC ${ac} ${this.getParamValueString('ph', '')} `;

    const emptyLine = modelName === '';
    const portnum = this.getParamValueString('portnum', '');

    if (portnum !== '') {
      modelName += `portnum ${portnum} `;

      const z0 = this.getParamValueString('z0', '');

      if (z0 !== '') modelName += `z0 ${z0} `;
    }

    // A port alone does not count as a value, so it is overwritten here
    if (emptyLine) modelName = SIM_VALUE.ToSpice(model.GetParam(0).value);

    return super.ItemLine({ ...aItem, modelName });
  }

  private functionArgs(aAc: string): string {
    const model = this.m_model;
    const v = (aName: string, aDefault: string) => this.getParamValueString(aName, aDefault);

    switch (model.GetType()) {
      case TYPE.V_PWL:
      case TYPE.I_PWL:
        return formatPwlValues(model.GetParam(0).value);

      case TYPE.V_WHITENOISE:
      case TYPE.I_WHITENOISE:
        return `${v('rms', '0')} ${v('dt', '0')} 0 0 0 0 0 `;

      case TYPE.V_PINKNOISE:
      case TYPE.I_PINKNOISE:
        return `0 ${v('dt', '0')} ${v('slope', '0')} ${v('rms', '0')} 0 0 0 `;

      case TYPE.V_BURSTNOISE:
      case TYPE.I_BURSTNOISE:
        return `0 0 0 0 ${v('ampl', '0')} ${v('tcapt', '0')} ${v('temit', '0')} `;

      case TYPE.V_RANDUNIFORM:
      case TYPE.I_RANDUNIFORM:
        return `1 ${v('ts', '0')} ${v('td', '0')} ${v('range', '1')} ${v('offset', '0')} `;

      case TYPE.V_RANDGAUSSIAN:
      case TYPE.I_RANDGAUSSIAN:
        return `2 ${v('ts', '0')} ${v('td', '0')} ${v('stddev', '1')} ${v('mean', '0')} `;

      case TYPE.V_RANDEXP:
      case TYPE.I_RANDEXP:
        return `3 ${v('ts', '0')} ${v('td', '0')} ${v('mean', '1')} ${v('offset', '0')} `;

      case TYPE.V_RANDPOISSON:
      case TYPE.I_RANDPOISSON:
        return `4 ${v('ts', '0')} ${v('td', '0')} ${v('lambda', '1')} ${v('offset', '0')} `;
    }

    let args = '';

    for (let ii = 0; ii < model.GetParamCount(); ++ii) {
      const param = model.GetParam(ii);

      if (aAc !== '' && (param.Matches('ac') || param.Matches('ph'))) continue;

      const arg = SIM_VALUE.ToSpice(param.value);

      if (arg !== '') args += `${arg} `;
    }

    // ngspice 46+ changed the PULSE PER default from TSTOP to TR+TF+PW, which turns a
    // single-shot pulse into a continuous pulse train. When the user has not provided PER or NP,
    // force a single pulse by appending PER=0 (lets ngspice apply its internal default) and NP=1.
    if (
      (model.GetType() === TYPE.V_PULSE || model.GetType() === TYPE.I_PULSE) &&
      v('per', '') === '' &&
      v('np', '') === ''
    ) {
      args += '0 1 ';
    }

    return args;
  }

  private getParamValueString(aParamName: string, aDefaultValue: string): string {
    const param = this.m_model.FindParam(aParamName);

    return (param && SIM_VALUE.ToSpice(param.value)) || aDefaultValue;
  }
}

const { TYPE_FLOAT: FLOAT, TYPE_INT: INT, TYPE_STRING: STRING } = SIM_VALUE_TYPE;
const { PRINCIPAL, AC, S_PARAM } = CATEGORY;

const p = (
  name: string,
  type: SIM_VALUE_TYPE,
  unit: string,
  category: CATEGORY,
  defaultValue: string,
  description: string,
  id = 0,
): PARAM_INFO => new PARAM_INFO({ name, type, unit, category, defaultValue, description, id });

const appendSpParamInfos = (aUnit: string): PARAM_INFO[] =>
  aUnit === 'V'
    ? [
        p('portnum', INT, '', S_PARAM, '', 'Port number'),
        p('z0', FLOAT, 'Ohm', S_PARAM, '', 'Internal impedance'),
      ]
    : [];

const appendAcParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('ac', FLOAT, aUnit, AC, '0', 'AC magnitude'),
  p('ph', FLOAT, '°', AC, '0', 'AC phase'),
];

const makeDcParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('dc', FLOAT, aUnit, PRINCIPAL, '0', 'DC value'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeSinParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('dc', FLOAT, aUnit, PRINCIPAL, '', 'DC offset'),
  p('ampl', FLOAT, aUnit, PRINCIPAL, '', 'Amplitude'),
  p('f', FLOAT, 'Hz', PRINCIPAL, '1/tstop', 'Frequency'),
  p('td', FLOAT, 's', PRINCIPAL, '0', 'Delay'),
  p('theta', FLOAT, '1/s', PRINCIPAL, '0', 'Damping factor'),
  p('phase', FLOAT, '°', PRINCIPAL, '0', 'Phase'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makePulseParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('y1', FLOAT, aUnit, PRINCIPAL, '', 'Initial value'),
  p('y2', FLOAT, aUnit, PRINCIPAL, '', 'Pulsed value'),
  p('td', FLOAT, 's', PRINCIPAL, '0', 'Delay'),
  p('tr', FLOAT, 's', PRINCIPAL, 'tstep', 'Rise time'),
  p('tf', FLOAT, 's', PRINCIPAL, 'tstep', 'Fall time'),
  p('tw', FLOAT, 's', PRINCIPAL, 'tstop', 'Pulse width'),
  p('per', FLOAT, 's', PRINCIPAL, 'tstop', 'Period'),
  p('np', INT, '', PRINCIPAL, '', 'Number of pulses'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeExpParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('y1', FLOAT, aUnit, PRINCIPAL, '', 'Initial value'),
  p('y2', FLOAT, aUnit, PRINCIPAL, '', 'Pulsed value'),
  p('td1', FLOAT, 's', PRINCIPAL, '0', 'Rise delay time'),
  p('tau1', FLOAT, 's', PRINCIPAL, 'tstep', 'Rise time constant'),
  p('td2', FLOAT, 's', PRINCIPAL, 'td1+tstep', 'Fall delay time'),
  p('tau2', FLOAT, 's', PRINCIPAL, 'tstep', 'Fall time constant'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeAMParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('vo', FLOAT, aUnit, PRINCIPAL, '', 'Overall offset'),
  p('vmo', FLOAT, aUnit, PRINCIPAL, '', 'Modulation signal offset'),
  p('vma', FLOAT, aUnit, PRINCIPAL, '', 'Modulation signal amplitude'),
  p('fm', FLOAT, 'Hz', PRINCIPAL, '5/tstop', 'Modulation signal frequency'),
  p('fc', FLOAT, 'Hz', PRINCIPAL, '500/tstop', 'Carrier signal frequency'),
  p('td', FLOAT, 's', PRINCIPAL, '0', 'Overall delay'),
  p('phasem', FLOAT, '°', PRINCIPAL, '0', 'Modulation signal phase'),
  p('phasec', FLOAT, '°', PRINCIPAL, '0', 'Carrier signal phase'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeSFFMParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('vo', FLOAT, aUnit, PRINCIPAL, '', 'DC offset'),
  p('va', FLOAT, aUnit, PRINCIPAL, '', 'Amplitude'),
  p('fm', FLOAT, 'Hz', PRINCIPAL, '5/tstop', 'Modulating frequency'),
  p('mdi', FLOAT, '', PRINCIPAL, '', 'Modulation index'),
  p('fc', FLOAT, 'Hz', PRINCIPAL, '500/tstop', 'Carrier frequency'),
  p('phasem', FLOAT, '°', PRINCIPAL, '0', 'Modulating signal phase'),
  p('phasec', FLOAT, '°', PRINCIPAL, '0', 'Carrier signal phase'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeCcParamInfos = (aGainUnit: string): PARAM_INFO[] => [
  p('gain', FLOAT, aGainUnit, PRINCIPAL, '', 'Gain', 1),
  p('control', STRING, '', PRINCIPAL, '', 'Controlling voltage source', 2),
];

const makeVcParamInfos = (aGainUnit: string): PARAM_INFO[] => [
  p('gain', FLOAT, aGainUnit, PRINCIPAL, '', 'Gain', 1),
];

const makePwlParamInfos = (aUnit: string): PARAM_INFO[] => [
  p(
    'pwl',
    STRING,
    `s,${aUnit}`,
    PRINCIPAL,
    '',
    aUnit === 'V' ? 'Time-voltage points' : 'Time-current points',
  ),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeWhiteNoiseParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('rms', FLOAT, aUnit, PRINCIPAL, '0', 'White noise RMS amplitude'),
  p('dt', FLOAT, 's', PRINCIPAL, '0', 'Time step'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makePinkNoiseParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('rms', FLOAT, '', PRINCIPAL, '0', '1/f noise RMS amplitude'),
  p('slope', FLOAT, '', PRINCIPAL, '1', '1/f noise exponent'),
  p('dt', FLOAT, 's', PRINCIPAL, '0', 'Time step'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeBurstNoiseParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('ampl', FLOAT, aUnit, PRINCIPAL, '0', 'Burst noise amplitude'),
  p('tcapt', FLOAT, 's', PRINCIPAL, '0', 'Burst noise trap capture time'),
  p('temit', FLOAT, 's', PRINCIPAL, '0', 'Burst noise trap emission time'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeRandomUniformParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('ts', FLOAT, 's', PRINCIPAL, '', 'Individual voltage duration'),
  p('td', FLOAT, 's', PRINCIPAL, '0', 'Delay'),
  p('range', FLOAT, aUnit, PRINCIPAL, '1', 'Range'),
  p('offset', FLOAT, aUnit, PRINCIPAL, '0', 'Offset'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeRandomNormalParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('ts', FLOAT, 's', PRINCIPAL, '', 'Individual voltage duration'),
  p('td', FLOAT, 's', PRINCIPAL, '0', 'Delay'),
  p('stddev', FLOAT, aUnit, PRINCIPAL, '1', 'Standard deviation'),
  p('mean', FLOAT, aUnit, PRINCIPAL, '0', 'Mean'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeRandomExpParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('ts', FLOAT, 's', PRINCIPAL, '', 'Individual voltage duration'),
  p('td', FLOAT, 's', PRINCIPAL, '0', 'Delay'),
  p('mean', FLOAT, aUnit, PRINCIPAL, '1', 'Mean'),
  p('offset', FLOAT, aUnit, PRINCIPAL, '0', 'Offset'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const makeRandomPoissonParamInfos = (aUnit: string): PARAM_INFO[] => [
  p('ts', FLOAT, 's', PRINCIPAL, '', 'Individual voltage duration'),
  p('td', FLOAT, 's', PRINCIPAL, '0', 'Delay'),
  p('lambda', FLOAT, aUnit, PRINCIPAL, '1', 'Lambda'),
  p('offset', FLOAT, aUnit, PRINCIPAL, '0', 'Offset'),
  ...appendAcParamInfos(aUnit),
  ...appendSpParamInfos(aUnit),
];

const PARAMS: Partial<Record<TYPE, readonly PARAM_INFO[]>> = {
  [TYPE.V]: makeDcParamInfos('V'),
  [TYPE.I]: makeDcParamInfos('A'),
  [TYPE.V_SIN]: makeSinParamInfos('V'),
  [TYPE.I_SIN]: makeSinParamInfos('A'),
  [TYPE.V_PULSE]: makePulseParamInfos('V'),
  [TYPE.I_PULSE]: makePulseParamInfos('A'),
  [TYPE.V_EXP]: makeExpParamInfos('V'),
  [TYPE.I_EXP]: makeExpParamInfos('A'),
  [TYPE.V_AM]: makeAMParamInfos('V'),
  [TYPE.I_AM]: makeAMParamInfos('A'),
  [TYPE.V_SFFM]: makeSFFMParamInfos('V'),
  [TYPE.I_SFFM]: makeSFFMParamInfos('A'),
  [TYPE.V_VCL]: makeVcParamInfos(''),
  [TYPE.V_CCL]: makeCcParamInfos('ohm'),
  [TYPE.V_PWL]: makePwlParamInfos('V'),
  [TYPE.I_VCL]: makeVcParamInfos('S'),
  [TYPE.I_CCL]: makeCcParamInfos(''),
  [TYPE.I_PWL]: makePwlParamInfos('A'),
  [TYPE.V_WHITENOISE]: makeWhiteNoiseParamInfos('V'),
  [TYPE.I_WHITENOISE]: makeWhiteNoiseParamInfos('A'),
  [TYPE.V_PINKNOISE]: makePinkNoiseParamInfos('V'),
  [TYPE.I_PINKNOISE]: makePinkNoiseParamInfos('A'),
  [TYPE.V_BURSTNOISE]: makeBurstNoiseParamInfos('V'),
  [TYPE.I_BURSTNOISE]: makeBurstNoiseParamInfos('A'),
  [TYPE.V_RANDUNIFORM]: makeRandomUniformParamInfos('V'),
  [TYPE.I_RANDUNIFORM]: makeRandomUniformParamInfos('A'),
  [TYPE.V_RANDGAUSSIAN]: makeRandomNormalParamInfos('V'),
  [TYPE.I_RANDGAUSSIAN]: makeRandomNormalParamInfos('A'),
  [TYPE.V_RANDEXP]: makeRandomExpParamInfos('V'),
  [TYPE.I_RANDEXP]: makeRandomExpParamInfos('A'),
  [TYPE.V_RANDPOISSON]: makeRandomPoissonParamInfos('V'),
  [TYPE.I_RANDPOISSON]: makeRandomPoissonParamInfos('A'),
};

export class SIM_MODEL_SOURCE extends SIM_MODEL {
  constructor(aType: TYPE) {
    super(aType, SPICE_GENERATOR_SOURCE);
    for (const info of PARAMS[aType]!) this.AddParam(info);
  }

  override HasAutofill(): boolean {
    return true;
  }

  override HasPrimaryValue(): boolean {
    return this.GetType() === TYPE.V || this.GetType() === TYPE.I;
  }

  override GetPinNames(): readonly string[] {
    const device = this.GetDeviceType();

    return device === DEVICE_T.E || device === DEVICE_T.G ? ['+', '-', 'C+', 'C-'] : ['+', '-'];
  }

  override GetTunerParam(): PARAM | null {
    // VDC/IDC: it is clear which parameter should be used; for the others it is not
    return this.HasPrimaryValue() ? this.GetParam(0) : null;
  }

  /**
   * Sources are special. All preceding parameter values must be filled. If they are not, fill
   * them out automatically.
   *
   * The default used is that of the parameter being set, not of the one being filled: upstream
   * indexes with aParamIndex inside the loop, and a file it wrote was read back that way. For the
   * same reason its "delete everything after a nulled value" clears only the value itself.
   */
  protected override doSetParamValue(aParamIndex: number, aValue: string): void {
    if (aValue !== '') {
      const text = this.m_params[aParamIndex]!.info.defaultValue;
      const defaultValue = text.trim() !== '' && !Number.isNaN(Number(text)) ? text : '0';

      for (let ii = 0; ii < aParamIndex; ++ii) {
        if (this.GetParam(ii).value === '') this.SetParamValue(ii, defaultValue);
      }
    }

    super.doSetParamValue(aParamIndex, aValue);
  }
}
