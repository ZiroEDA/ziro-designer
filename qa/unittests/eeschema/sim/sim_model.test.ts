// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * KiCad's own qa/tests/spice tests of SIM_MODEL: test_sim_model_ngspice.cpp (the parameter
 * tables), test_sim_model_inference.cpp and test_sim_model_source_pwl.cpp; and the type lookup.
 */
import { NULL_REPORTER, WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { FIELD_T } from '@ziroeda/common/template_fieldnames.js';
import { SCH_FIELD } from '@ziroeda/eeschema/sch_field.js';
import type { SCH_PIN } from '@ziroeda/eeschema/sch_pin.js';
import { SIM_MODEL } from '@ziroeda/eeschema/sim/sim_model.js';
import { CreateDefaultModel } from '@ziroeda/eeschema/sim/sim_model_create.js';
import { MODEL_TYPES, ModelInfo } from '@ziroeda/eeschema/sim/sim_model_ngspice.js';
import { DIR, TYPE } from '@ziroeda/eeschema/sim/sim_model_types.js';
import { NOTATION } from '@ziroeda/eeschema/sim/sim_value.js';
import { describe, expect, it } from 'vitest';

const COUNTS: [string, number, number][] = [
  ['DIODE', 76, 30],
  ['BJT', 152, 53],
  ['VBIC', 117, 45],
  ['HICUM2', 149, 61],
  ['JFET', 34, 28],
  ['JFET2', 46, 30],
  ['MES', 22, 25],
  ['MESA', 71, 30],
  ['HFET1', 68, 28],
  ['HFET2', 40, 28],
  ['VDMOS', 69, 36],
  ['MOS1', 35, 76],
  ['MOS2', 42, 76],
  ['MOS3', 48, 81],
  ['BSIM1', 81, 14],
  ['BSIM2', 137, 14],
  ['MOS6', 42, 78],
  ['BSIM3', 429, 46],
  ['MOS9', 48, 81],
  ['B4SOI', 915, 74],
  ['BSIM4', 892, 84],
  ['B3SOIFD', 393, 27],
  ['B3SOIDD', 393, 27],
  ['B3SOIPD', 470, 36],
  ['HISIM2', 486, 59],
  ['HISIMHV1', 610, 72],
  ['HISIMHV2', 730, 74],
];

describe('SimModelNgspice', () => {
  it.each(COUNTS)('ParamCount %s', (type, modelParams, instanceParams) => {
    const info = ModelInfo(type as (typeof MODEL_TYPES)[number]);
    expect([info.modelParams.length, info.instanceParams.length]).toEqual([
      modelParams,
      instanceParams,
    ]);
  });

  it('counts every type there is', () => {
    expect([...MODEL_TYPES].sort()).toEqual(COUNTS.map(([t]) => t).sort());
  });

  it('ParamDuplicates', () => {
    for (const type of MODEL_TYPES) {
      const { modelParams, instanceParams } = ModelInfo(type);
      const model = modelParams.map((p) => p.name);
      const instance = instanceParams.map((p) => p.name);
      // Two names' rows may share an id: that is one parameter, stated twice
      const settable = instanceParams.filter((p) => p.dir !== DIR.DIR_OUT);

      expect([type, new Set(model).size]).toEqual([type, model.length]);
      expect([type, model.filter((n) => instance.includes(n))]).toEqual([type, []]);
      expect([
        type,
        model.filter((n) => n.endsWith('_') && !instance.includes(n.slice(0, -1))),
      ]).toEqual([type, []]);
      expect([
        type,
        settable.filter((a) => settable.some((b) => a.id !== b.id && a.name === b.name)),
      ]).toEqual([type, []]);
    }
  });
});

const field = (aId: FIELD_T, aText: string, aName = '') => {
  const f = new SCH_FIELD(null, aId, aName);
  f.SetText(aText);
  return f;
};
const pin = (aNumber: string) => ({ GetNumber: () => aNumber }) as unknown as SCH_PIN;

const INFERENCES: [string, string, string][] = [
  ['C1', '33M', 'c="33Meg"'],
  ['C2', '33m', 'c="33m"'],
  ['C3', '33Meg', 'c="33Meg"'],
  ['C4', '33,000uF', 'c="33000u"'],
  ['C5', '3,300uF', 'c="3300u"'],
  ['C6', '33000uF', 'c="33000u"'],
  ['C7', '3300uF', 'c="3300u"'],
  ['C8', '3.3uF', 'c="3.3u"'],
  ['C9', '3,3uF', 'c="3.3u"'],
  ['C10', '3,32uF', 'c="3.32u"'],
  ['C11', '3u3', 'c="3.3u"'],
  ['C12', '3p3', 'c="3.3p"'],
  ['C13', '3u32', 'c="3.32u"'],
  ['R1', '3R3', 'r="3.3"'],
  ['R2', '3K3', 'r="3.3K"'],
  ['R3', '3K32', 'r="3.32K"'],
  ['R4', '3,000.5', 'r="3000.5"'],
  ['R5', '3.000,5', 'r="3000.5"'],
  ['R6', '3000.5', 'r="3000.5"'],
  ['R7', '3,000K', 'r="3000K"'],
  ['R8', '3.000K', 'r="3.000K"'],
  ['R9', '3.0,000,000', ''],
  ['X1', '3.3K', ''],
  ['C14', '33,000,000uF', 'c="33000000u"'],
  ['C15', '33 000 000uF', 'c="33000000u"'],
  ['C16', '33.000,000uF', 'c="33000.000u"'],
];

describe('SimModelInference', () => {
  it.each(INFERENCES)('InferPassiveValues %s %s', (reference, value, result) => {
    const inferred = SIM_MODEL.InferSimModel(
      { prefix: reference.replace(/\d+$/, ''), pins: [pin(''), pin('')] },
      [field(FIELD_T.REFERENCE, reference), field(FIELD_T.VALUE, value)],
      false,
      0,
      NOTATION.SPICE,
    );
    expect(inferred.modelParams).toBe(result);
  });
});

function pwl(aType: TYPE, aValue: string): string {
  const model = CreateDefaultModel(aType, []);
  model.SetParamValue('pwl', aValue);
  return model.SpiceGenerator().ItemLine({
    refName: '1',
    baseModelName: '',
    modelName: '',
    pinNumbers: [],
    fields: [],
    pinNetNames: ['a', 'b'],
    model,
  });
}

describe('SimModelSourcePwl', () => {
  it.each([
    ['PwlPlainNumbers', TYPE.V_PWL, '0 0 1 1 2 0', ['PWL(', '0 0 1 1 2 0']],
    ['PwlMicroPrefix', TYPE.V_PWL, '0 0 1u 0 2u 1', ['1u', '2u']],
    ['PwlMilliPrefix', TYPE.V_PWL, '0 0 1m 1 2m 0', ['1m']],
    ['PwlMegaPrefix', TYPE.V_PWL, '0 0 1M 1', ['1Meg']],
    ['PwlParameterReference', TYPE.V_PWL, '0 0 {t_start} 1', ['{t_start}']],
    [
      'PwlMixedParamsAndPrefixes',
      TYPE.V_PWL,
      '0 0 {t_rise} 1u {t_fall} 0',
      ['{t_rise}', '{t_fall}', '1u'],
    ],
    ['IpwlPrefixesAndParams', TYPE.I_PWL, '0 0 1u 500m {t_end} 1', ['1u', '500m', '{t_end}']],
    ['PwlBraceExpressionWithSpaces', TYPE.V_PWL, '0 0 {t_start + 1u} 1', ['{t_start + 1u}']],
    ['PwlNestedBraces', TYPE.V_PWL, '0 0 {max( {t_a}, {t_b} )} 1', ['{max( {t_a}, {t_b} )}']],
    ['PwlBraceMegaPrefix', TYPE.V_PWL, '0 0 {t_start + 1M} 1', ['1Meg}']],
    [
      'PwlBracePreservesIdentifiersAndOperators',
      TYPE.V_PWL,
      '0 0 {t_start + 1u * scale} 1',
      ['{t_start + 1u * scale}'],
    ],
    [
      'PwlBraceLeavesExistingMegSpelling',
      TYPE.V_PWL,
      '0 0 {1Meg + t_start} 1',
      ['{1Meg + t_start}'],
    ],
  ] as [string, TYPE, string, string[]][])('%s', (_name, type, value, fragments) => {
    const line = pwl(type, value);
    for (const fragment of fragments) expect(line).toContain(fragment);
    expect(line).not.toContain('PWL( )');
  });
});

describe('ReadTypeFromFields', () => {
  const type = (aDevice: string, aType: string, aReporter = new NULL_REPORTER()) =>
    TYPE[
      SIM_MODEL.ReadTypeFromFields(
        [
          field(FIELD_T.REFERENCE, 'Q1'),
          field(FIELD_T.USER, aDevice, 'Sim.Device'),
          field(FIELD_T.USER, aType, 'Sim.Type'),
        ],
        false,
        0,
        aReporter,
      )
    ];

  it('resolves a device/type pair that names a TYPE', () => {
    expect(type('R', '')).toBe('R');
    expect(type('NPN', 'GUMMELPOON')).toBe('NPN_GUMMELPOON');
    expect(type('V', 'SIN')).toBe('V_SIN');
  });

  it('is silent when Sim.Type is empty', () => {
    const reporter = new WX_STRING_REPORTER();
    expect(type('', '', reporter)).toBe('NONE');
    expect(type('NOSUCH', '', reporter)).toBe('NONE');
    expect(reporter.GetMessages()).toBe('');
  });

  it('reports a type no device provides, naming the symbol', () => {
    const reporter = new WX_STRING_REPORTER();
    expect(type('R', 'SIN', reporter)).toBe('NONE');
    expect(reporter.GetMessages()).toContain(
      "No simulation model definition found for symbol 'Q1'.",
    );
  });
});
