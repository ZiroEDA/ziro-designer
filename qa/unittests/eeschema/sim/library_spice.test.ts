// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * KiCad's own qa/tests/spice/test_library_spice.cpp, over KiCad's own library files: what
 * SIM_LIBRARY_SPICE reads from subcircuits, diodes, BJTs and FETs, a file that is no library, and
 * coupled lines.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { NULL_REPORTER, WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { SIM_LIBRARY_SPICE } from '@ziroeda/eeschema/sim/sim_library_spice.js';
import type { SIM_MODEL } from '@ziroeda/eeschema/sim/sim_model.js';
import { SIM_MODEL_SPICE_FALLBACK } from '@ziroeda/eeschema/sim/sim_model_spice_fallback.js';
import { CATEGORY, TYPE } from '@ziroeda/eeschema/sim/sim_model_types.js';
import { SIM_VALUE_TYPE } from '@ziroeda/eeschema/sim/sim_value.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem } from '@ziroeda/wx/filefn.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DIR = resolve(__dirname, '../../../data/eeschema/spice_netlists/libraries');
let unmount = (): void => {};

beforeAll(() => {
  const fs = new MEMORY_FILESYSTEM();
  for (const f of readdirSync(DIR)) fs.Write(f, readFileSync(join(DIR, f)));
  fs.Write('includes.lib', new TextEncoder().encode('.include "sub.lib"\n.model top D(is=1n)\n'));
  fs.Write('sub.lib', new TextEncoder().encode('.model inner D(is=2n)\n'));
  fs.Write('ako.lib', new TextEncoder().encode('.model b ako:a D(n=2)\n.model a D(is=3n)\n'));
  unmount = wxMountFileSystem('/libs', fs);
});
afterAll(() => unmount());

function load(aName: string) {
  const library = new SIM_LIBRARY_SPICE((path) => path);
  library.ReadFile(`/libs/${aName}.lib.spice`, new NULL_REPORTER());
  return library.GetModels();
}

const value = (aModel: SIM_MODEL, aName: string) => aModel.FindParam(aName)?.value;

function CompareToUsualDiodeModel(aModel: SIM_MODEL, aModelName: string, aIndex: number) {
  expect(aModel.GetType()).toBe(TYPE.D);
  expect(aModelName).toBe(`${aModel.GetSpiceInfo().modelType.toUpperCase()}${aIndex}_Usual`);
  expect(['bv', 'cjo', 'ibv', 'is', 'm_', 'n'].map((p) => value(aModel, p))).toEqual([
    '1.1u',
    '2.2m',
    '3.3',
    '4.4k',
    '5.5M',
    '6.6G',
  ]);
}

function CompareToEmptyModel(aModel: SIM_MODEL, aModelName: string, aIndex: number) {
  expect(aModelName).toBe(`${aModel.GetSpiceInfo().modelType.toUpperCase()}${aIndex}_Empty`);

  for (let i = 0; i < aModel.GetParamCount(); ++i) {
    expect([aModel.GetParam(i).info.name, aModel.GetParamOverride(i).value]).toEqual([
      aModel.GetParam(i).info.name,
      '',
    ]);
  }
}

function TestTransistor(
  aModel: SIM_MODEL,
  aModelName: string,
  aIndex: number,
  aType: TYPE,
  aParamNames: string[],
) {
  expect(TYPE[aModel.GetType()]).toBe(TYPE[aType]);

  let modelType = aModel.GetSpiceInfo().modelType;
  let fieldValue = aModel.GetTypeInfo().fieldValue;

  // Special case for VDMOS because Ngspice parses it differently.
  if (modelType === 'VDMOS NCHAN') [modelType, fieldValue] = ['NMOS', 'VD'];
  if (modelType === 'VDMOS PCHAN') [modelType, fieldValue] = ['PMOS', 'VD'];

  expect(aModelName).toBe(`_${aIndex}_${modelType}_${fieldValue}`);

  aParamNames.forEach((name, i) => {
    const param = aModel.FindParam(name)!;
    const d = i % 10;

    if (d === 0) expect([name, ['0M', '0'].includes(param.value)]).toEqual([name, true]);
    else if (param.info.type === SIM_VALUE_TYPE.TYPE_INT)
      expect([name, param.value]).toEqual([name, `${d}`]);
    else if (param.info.category === CATEGORY.FLAGS)
      expect([name, param.value]).toEqual([name, '']);
    else expect([name, param.value]).toEqual([name, `${d}000.0${d}M`]);
  });
}

describe('SimLibrarySpice', () => {
  it('Subckts', () => {
    const models = load('subckts');

    expect(models.length).toBe(7);

    for (let i = 0; i < models.length; ++i) {
      const { name: modelName, model } = models[i]!;

      switch (i) {
        case 0:
          expect(model.GetType()).toBe(TYPE.SUBCKT);
          expect(modelName).toBe('NO_PARAMS_0');
          break;

        case 1:
          expect(model.GetType()).toBe(TYPE.SUBCKT);
          expect(modelName).toBe('ONE_PARAM_1');
          expect(model.GetParamCount()).toBe(1);
          expect(model.GetParam(0).info.name).toBe('PARAM1');
          expect(model.GetParam(0).info.defaultValue).toBe('1');
          expect(model.GetPinCount()).toBe(2);
          expect(model.GetPin(0).modelPinName).toBe('1');
          expect(model.GetPin(1).modelPinName).toBe('2');
          break;

        case 2:
          expect(model.GetType()).toBe(TYPE.SUBCKT);
          expect(modelName).toBe('ONE_PARAM_SHORT_FORM_2');
          expect(model.GetParamCount()).toBe(1);
          expect(model.GetParam(0).info.name).toBe('PARAM1');
          expect(model.GetParam(0).info.defaultValue).toBe('1.0');
          expect(model.GetPin(0).modelPinName).toBe('1');
          expect(model.GetPin(1).modelPinName).toBe('2');
          break;

        case 3:
          expect(model.GetType()).toBe(TYPE.SUBCKT);
          expect(modelName).toBe('two_params_3');
          expect(model.GetParamCount()).toBe(2);
          expect(model.GetParam(0).info.name).toBe('param1');
          expect(model.GetParam(0).info.defaultValue).toBe('1.1e+1');
          expect(model.GetParam(1).info.name).toBe('param2');
          expect(model.GetParam(1).info.defaultValue).toBe('2.2e+2');
          expect(model.GetPinCount()).toBe(2);
          expect(model.GetPin(0).modelPinName).toBe('1');
          expect(model.GetPin(1).modelPinName).toBe('2');
          break;

        case 4:
          expect(model.GetType()).toBe(TYPE.SUBCKT);
          expect(modelName).toBe('two_params_short_form_4');
          expect(model.GetParamCount()).toBe(2);
          expect(model.GetParam(0).info.name).toBe('param1');
          expect(model.GetParam(0).info.defaultValue).toBe('1.1E+1');
          expect(model.GetParam(1).info.name).toBe('param2');
          expect(model.GetParam(1).info.defaultValue).toBe('2.2E+2');
          expect(model.GetPinCount()).toBe(2);
          expect(model.GetPin(0).modelPinName).toBe('1');
          expect(model.GetPin(1).modelPinName).toBe('2');
          break;

        case 5:
          expect(model.GetType()).toBe(TYPE.SUBCKT);
          expect(modelName).toBe('NOTHING_5');
          expect(model.GetParamCount()).toBe(0);
          expect(model.GetPinCount()).toBe(0);
          break;

        case 6:
          expect(model.GetType()).toBe(TYPE.SUBCKT);
          expect(modelName).toBe('Numparam_inside_6');
          expect(model.GetParamCount()).toBe(0);
          expect(model.GetPinCount()).toBe(2);
          break;
      }
    }
  });
  it('Diodes', () => {
    const models = load('diodes');

    expect(models.length).toBe(26);

    for (let i = 0; i < models.length; ++i) {
      const { name: modelName, model } = models[i]!;

      switch (i) {
        case 0:
          expect(model.GetType()).toBe(TYPE.D);
          expect(modelName).toBe('1N4148');
          expect(['bv', value(model, 'bv')]).toEqual(['bv', '100']);
          expect(['cjo', value(model, 'cjo')]).toEqual(['cjo', '4p']);
          expect(['ibv', value(model, 'ibv')]).toEqual(['ibv', '100u']);
          expect(['is', value(model, 'is')]).toEqual(['is', '4n']);
          expect(['m_', value(model, 'm_')]).toEqual(['m_', '0.33']);
          expect(['n', value(model, 'n')]).toEqual(['n', '2']);
          expect(['rs', value(model, 'rs')]).toEqual(['rs', '0.5']);
          expect(['tt', value(model, 'tt')]).toEqual(['tt', '10n']);
          expect(['vj', value(model, 'vj')]).toEqual(['vj', '0.8']);
          break;

        case 1:
          expect(model.GetType()).toBe(TYPE.D);
          expect(modelName).toBe('D1');
          expect(['is', value(model, 'is')]).toEqual(['is', '1.23n']);
          expect(['n', value(model, 'n')]).toEqual(['n', '1.23']);
          expect(['rs', value(model, 'rs')]).toEqual(['rs', '.7890']);
          expect(['ikf', value(model, 'ikf')]).toEqual(['ikf', '12.34m']);
          expect(['xti', value(model, 'xti')]).toEqual(['xti', '3']);
          expect(['eg', value(model, 'eg')]).toEqual(['eg', '1.23']);
          expect(['cjo', value(model, 'cjo')]).toEqual(['cjo', '0.9p']);
          expect(['m_', value(model, 'm_')]).toEqual(['m_', '.56']);
          expect(['vj', value(model, 'vj')]).toEqual(['vj', '.78']);
          expect(['fc', value(model, 'fc')]).toEqual(['fc', '.9']);
          expect(['isr', value(model, 'isr')]).toEqual(['isr', '12.34n']);
          expect(['nr', value(model, 'nr')]).toEqual(['nr', '2.345']);
          expect(['bv', value(model, 'bv')]).toEqual(['bv', '100']);
          expect(['ibv', value(model, 'ibv')]).toEqual(['ibv', '100u']);
          expect(['tt', value(model, 'tt')]).toEqual(['tt', '12.34n']);
          break;

        case 2:
        case 3:
          CompareToUsualDiodeModel(model, modelName, i);
          break;

        case 4:
          expect(model.GetType()).toBe(TYPE.D);
          expect(modelName).toBe('D4');
          expect(['is', value(model, 'is')]).toEqual(['is', '0.1p']);
          expect(['rs', value(model, 'rs')]).toEqual(['rs', '2']);
          expect(['cjo', value(model, 'cjo')]).toEqual(['cjo', '3p']);
          expect(['tt', value(model, 'tt')]).toEqual(['tt', '45n']);
          expect(['bv', value(model, 'bv')]).toEqual(['bv', '678']);
          expect(['ibv', value(model, 'ibv')]).toEqual(['ibv', '0.1p']);
          break;

        case 5:
        case 6:
        case 7:
        case 8:
        case 9:
          CompareToEmptyModel(model, modelName, i);
          break;

        case 10:
        case 11:
        case 12:
        case 13:
        case 14:
        case 15:
        case 16:
        case 17:
          CompareToUsualDiodeModel(model, modelName, i);
          break;

        case 18:
          expect(model.GetType()).toBe(TYPE.D);
          expect(modelName).toBe('D<>/?:\\|[]!@#$%^&-_18');
          expect(['n', value(model, 'n')]).toEqual(['n', '-1.1']);
          expect(['m_', value(model, 'm_')]).toEqual(['m_', '2.2']);
          expect(['is', value(model, 'is')]).toEqual(['is', '-3.3m']);
          expect(['ibv', value(model, 'ibv')]).toEqual(['ibv', '44k']);
          expect(['cjo', value(model, 'cjo')]).toEqual(['cjo', '55u']);
          expect(['bv', value(model, 'bv')]).toEqual(['bv', '6.6M']);
          break;

        case 19:
        case 20:
        case 21:
          CompareToUsualDiodeModel(model, modelName, i);
          break;

        case 22:
          expect(model.GetType()).toBe(TYPE.D);
          expect(modelName).toBe('D22');
          expect(['is', value(model, 'is')]).toEqual(['is', '11.1n']);
          expect(['n', value(model, 'n')]).toEqual(['n', '2.2']);
          expect(['rs', value(model, 'rs')]).toEqual(['rs', '33.3m']);
          expect(['ikf', value(model, 'ikf')]).toEqual(['ikf', '99.9']);
          expect(['xti', value(model, 'xti')]).toEqual(['xti', '3']);
          expect(['eg', value(model, 'eg')]).toEqual(['eg', '1.1']);
          break;

        case 23:
          expect(model.GetType()).toBe(TYPE.D);
          expect(modelName).toBe('D23');
          expect(['is', value(model, 'is')]).toEqual(['is', '11.1n']);
          expect(['n', value(model, 'n')]).toEqual(['n', '2.2']);
          expect(['rs', value(model, 'rs')]).toEqual(['rs', '33.3m']);
          expect(['ikf', value(model, 'ikf')]).toEqual(['ikf', '111.1']);
          expect(['xti', value(model, 'xti')]).toEqual(['xti', '3']);
          expect(['eg', value(model, 'eg')]).toEqual(['eg', '2.2']);
          expect(['m_', value(model, 'm_')]).toEqual(['m_', '.3']);
          break;

        case 24:
          expect(model.GetType()).toBe(TYPE.D);
          expect(modelName).toBe('D24');
          expect(['is', value(model, 'is')]).toEqual(['is', '11.1n']);
          expect(['n', value(model, 'n')]).toEqual(['n', '1.1']);
          expect(['rs', value(model, 'rs')]).toEqual(['rs', '33.3m']);
          expect(['ikf', value(model, 'ikf')]).toEqual(['ikf', '99.9']);
          expect(['xti', value(model, 'xti')]).toEqual(['xti', '3']);
          expect(['eg', value(model, 'eg')]).toEqual(['eg', '1.1']);
          break;

        case 25:
          expect(model.GetType()).toBe(TYPE.D);
          expect(modelName).toBe('D25');

          expect(['is', value(model, 'is')]).toEqual(['is', '0M']);

          expect(['jsw', value(model, 'jsw')]).toEqual(['jsw', '1000.01M']);
          expect(['tnom', value(model, 'tnom')]).toEqual(['tnom', '2000.02M']);

          expect(['rs', value(model, 'rs')]).toEqual(['rs', '3000.03M']);
          expect(['trs', value(model, 'trs')]).toEqual(['trs', '4000.04M']);

          expect(['trs2', value(model, 'trs2')]).toEqual(['trs2', '5000.05M']);
          expect(['n', value(model, 'n')]).toEqual(['n', '6000.06M']);
          expect(['ns', value(model, 'ns')]).toEqual(['ns', '7000.07M']);
          expect(['tt', value(model, 'tt')]).toEqual(['tt', '8000.08M']);
          expect(['ttt1', value(model, 'ttt1')]).toEqual(['ttt1', '9000.09M']);
          expect(['ttt2', value(model, 'ttt2')]).toEqual(['ttt2', '0M']);
          expect(['cjo', value(model, 'cjo')]).toEqual(['cjo', '1000.01M']);

          expect(['vj', value(model, 'vj')]).toEqual(['vj', '2000.02M']);

          expect(['m_', value(model, 'm_')]).toEqual(['m_', '3000.03M']);

          expect(['tm1', value(model, 'tm1')]).toEqual(['tm1', '4000.04M']);
          expect(['tm2', value(model, 'tm2')]).toEqual(['tm2', '5000.05M']);
          expect(['cjp', value(model, 'cjp')]).toEqual(['cjp', '6000.06M']);

          expect(['php', value(model, 'php')]).toEqual(['php', '7000.07M']);
          expect(['mjsw', value(model, 'mjsw')]).toEqual(['mjsw', '8000.08M']);
          expect(['ikf', value(model, 'ikf')]).toEqual(['ikf', '9000.09M']);

          expect(['ikr', value(model, 'ikr')]).toEqual(['ikr', '0M']);
          expect(['nbv', value(model, 'nbv')]).toEqual(['nbv', '1000.01M']);
          expect(['area_', value(model, 'area_')]).toEqual(['area_', '2000.02M']);
          expect(['pj_', value(model, 'pj_')]).toEqual(['pj_', '3000.03M']);
          expect(['tlev', value(model, 'tlev')]).toEqual(['tlev', '4']);
          expect(['tlevc', value(model, 'tlevc')]).toEqual(['tlevc', '5']);
          expect(['eg', value(model, 'eg')]).toEqual(['eg', '6000.06M']);
          expect(['xti', value(model, 'xti')]).toEqual(['xti', '7000.07M']);
          expect(['cta', value(model, 'cta')]).toEqual(['cta', '8000.08M']);

          expect(['ctp', value(model, 'ctp')]).toEqual(['ctp', '9000.09M']);
          expect(['tpb', value(model, 'tpb')]).toEqual(['tpb', '0M']);

          expect(['tphp', value(model, 'tphp')]).toEqual(['tphp', '1000.01M']);
          expect(['jtun', value(model, 'jtun')]).toEqual(['jtun', '2000.02M']);
          expect(['jtunsw', value(model, 'jtunsw')]).toEqual(['jtunsw', '3000.03M']);
          expect(['ntun', value(model, 'ntun')]).toEqual(['ntun', '4000.04M']);
          expect(['xtitun', value(model, 'xtitun')]).toEqual(['xtitun', '5000.05M']);
          expect(['keg', value(model, 'keg')]).toEqual(['keg', '6000.06M']);
          expect(['kf', value(model, 'kf')]).toEqual(['kf', '7000.07M']);
          expect(['af', value(model, 'af')]).toEqual(['af', '8000.08M']);
          expect(['fc', value(model, 'fc')]).toEqual(['fc', '9000.09M']);
          expect(['fcs', value(model, 'fcs')]).toEqual(['fcs', '0M']);
          expect(['bv', value(model, 'bv')]).toEqual(['bv', '1000.01M']);
          expect(['ibv', value(model, 'ibv')]).toEqual(['ibv', '2000.02M']);

          expect(['tcv', value(model, 'tcv')]).toEqual(['tcv', '3000.03M']);
          expect(['cond', value(model, 'cond')]).toEqual(['cond', '4000.04M']);
          expect(['isr', value(model, 'isr')]).toEqual(['isr', '5000.05M']);
          expect(['nr', value(model, 'nr')]).toEqual(['nr', '6000.06M']);
          expect(['fv_max', value(model, 'fv_max')]).toEqual(['fv_max', '7000.07M']);
          expect(['bv_max', value(model, 'bv_max')]).toEqual(['bv_max', '8000.08M']);
          expect(['id_max', value(model, 'id_max')]).toEqual(['id_max', '9000.09M']);
          expect(['te_max', value(model, 'te_max')]).toEqual(['te_max', '0M']);
          expect(['pd_max', value(model, 'pd_max')]).toEqual(['pd_max', '1000.01M']);
          expect(['rth0', value(model, 'rth0')]).toEqual(['rth0', '2000.02M']);
          expect(['cth0', value(model, 'cth0')]).toEqual(['cth0', '3000.03M']);
          expect(['lm_', value(model, 'lm_')]).toEqual(['lm_', '4000.04M']);
          expect(['lp_', value(model, 'lp_')]).toEqual(['lp_', '5000.05M']);
          expect(['wm_', value(model, 'wm_')]).toEqual(['wm_', '6000.06M']);
          expect(['wp_', value(model, 'wp_')]).toEqual(['wp_', '7000.07M']);
          expect(['xom', value(model, 'xom')]).toEqual(['xom', '8000.08M']);
          expect(['xoi', value(model, 'xoi')]).toEqual(['xoi', '9000.09M']);
          expect(['xm', value(model, 'xm')]).toEqual(['xm', '0M']);
          expect(['xp', value(model, 'xp')]).toEqual(['xp', '1000.01M']);

          break;

        default:
          throw new Error('Unknown parameter index');
      }
    }
  });
  it('Bjts', () => {
    const models = load('bjts');

    expect(models.length).toBe(8);

    for (let i = 0; i < models.length; ++i) {
      const { name: modelName, model } = models[i]!;

      switch (i) {
        case 0:
          TestTransistor(model, modelName, i, TYPE.NPN_VBIC, [
            'rcx',
            'rci',
            'vo',
            'gamm',
            'hrcf',
            'rbx',
            'rbi',
            're',
            'rs',
            'rbp',
            'is_',
            'nf',
            'nr',
            'fc',
            'cbeo',
            'cje',
            'pe',
            'me',
            'aje',
            'cbco',
            'cjc',
            'qco',
            'cjep',
            'pc',
            'mc',
            'ajc',
            'cjcp',
            'ps',
            'ms',
            'ajs',
            'ibei',
            'wbe',
            'nei',
            'iben',
            'nen',
            'ibci',
            'nci',
            'ibcn',
            'ncn',
            'avc1',
            'avc2',
            'isp',
            'wsp',
            'nfp',
            'ibeip',
            'ibenp',
            'ibcip',
            'ncip',
            'ibcnp',
            'ncnp',
            'vef',
            'ver',
            'ikf',
            'ikr',
            'ikp',
            'tf',
            'qtf',
            'xtf',
            'vtf',
            'itf',
            'tr',
            'td',
            'kfn',
            'afn',
            'bfn',
            'xre',
            'xrb',
            'xrbi',
            'xrc',
            'xrci',
            'xrs',
            'xvo',
            'ea',
            'eaie',
            'eaic',
            'eais',
            'eane',
            'eanc',
            'eans',
            'xis',
            'xii',
            'xin',
            'tnf',
            'tavc',
            'rth',
            'cth',
            'vrt',
            'art',
            'ccso',
            'qbm',
            'nkf',
            'xikf',
            'xrcx',
            'xrbx',
            'xrbp',
            'isrr',
            'xisr',
            'dear',
            'eap',
            'vbbe',
            'nbbe',
            'ibbe',
            'tvbbe1',
            'tvbbe2',
            'tnbbe',
            'ebbe',
            'dtemp_',
            'vers',
            'vref',
            'vbe_max',
            'vbc_max',
            'vce_max',
          ]);
          break;

        case 1:
          TestTransistor(model, modelName, i, TYPE.PNP_VBIC, [
            'rcx',
            'rci',
            'vo',
            'gamm',
            'hrcf',
            'rbx',
            'rbi',
            're',
            'rs',
            'rbp',
            'is_',
            'nf',
            'nr',
            'fc',
            'cbeo',
            'cje',
            'pe',
            'me',
            'aje',
            'cbco',
            'cjc',
            'qco',
            'cjep',
            'pc',
            'mc',
            'ajc',
            'cjcp',
            'ps',
            'ms',
            'ajs',
            'ibei',
            'wbe',
            'nei',
            'iben',
            'nen',
            'ibci',
            'nci',
            'ibcn',
            'ncn',
            'avc1',
            'avc2',
            'isp',
            'wsp',
            'nfp',
            'ibeip',
            'ibenp',
            'ibcip',
            'ncip',
            'ibcnp',
            'ncnp',
            'vef',
            'ver',
            'ikf',
            'ikr',
            'ikp',
            'tf',
            'qtf',
            'xtf',
            'vtf',
            'itf',
            'tr',
            'td',
            'kfn',
            'afn',
            'bfn',
            'xre',
            'xrb',
            'xrbi',
            'xrc',
            'xrci',
            'xrs',
            'xvo',
            'ea',
            'eaie',
            'eaic',
            'eais',
            'eane',
            'eanc',
            'eans',
            'xis',
            'xii',
            'xin',
            'tnf',
            'tavc',
            'rth',
            'cth',
            'vrt',
            'art',
            'ccso',
            'qbm',
            'nkf',
            'xikf',
            'xrcx',
            'xrbx',
            'xrbp',
            'isrr',
            'xisr',
            'dear',
            'eap',
            'vbbe',
            'nbbe',
            'ibbe',
            'tvbbe1',
            'tvbbe2',
            'tnbbe',
            'ebbe',
            'dtemp_',
            'vers',
            'vref',
            'vbe_max',
            'vbc_max',
            'vce_max',
          ]);
          break;

        case 2:
          TestTransistor(model, modelName, i, TYPE.NPN_GUMMELPOON, [
            'is_',
            'nf',
            'ise',
            'ne',
            'bf',
            'ikf',
            'vaf',
            'nr',
            'isc',
            'nc',
            'br',
            'ikr',
            'var',
            'rb',
            'irb',
            'rbm',
            're',
            'rc',
            'xtb',
            'eg',
            'xti',
            'cje',
            'vje',
            'mje',
            'tf',
            'xtf',
            'vtf',
            'itf',
            'ptf',
            'cjc',
            'vjc',
            'mjc',
            'xcjc',
            'tr',
            'cjs',
            'vjs',
            'mjs',
            'fc',
          ]);
          break;

        case 3:
          TestTransistor(model, modelName, i, TYPE.PNP_GUMMELPOON, [
            'is_',
            'nf',
            'ise',
            'ne',
            'bf',
            'ikf',
            'vaf',
            'nr',
            'isc',
            'nc',
            'br',
            'ikr',
            'var',
            'rb',
            'irb',
            'rbm',
            're',
            'rc',
            'xtb',
            'eg',
            'xti',
            'cje',
            'vje',
            'mje',
            'tf',
            'xtf',
            'vtf',
            'itf',
            'ptf',
            'cjc',
            'vjc',
            'mjc',
            'xcjc',
            'tr',
            'cjs',
            'vjs',
            'mjs',
            'fc',
          ]);
          break;

        case 4:
          TestTransistor(model, modelName, i, TYPE.NPN_HICUM2, [
            'c10',
            'qp0',
            'ich',
            'hf0',
            'hfe',
            'hfc',
            'hjei',
            'ahjei',
            'rhjei',
            'hjci',
            'ibeis',
            'mbei',
            'ireis',
            'mrei',
            'ibeps',
            'mbep',
            'ireps',
            'mrep',
            'mcf',
            'tbhrec',
            'ibcis',
            'mbci',
            'ibcxs',
            'mbcx',
            'ibets',
            'abet',
            'tunode',
            'favl',
            'qavl',
            'kavl',
            'alfav',
            'alqav',
            'alkav',
            'rbi0',
            'rbx',
            'fgeo',
            'fdqr0',
            'fcrbi',
            'fqi',
            're',
            'rcx',
            'itss',
            'msf',
            'iscs',
            'msc',
            'tsf',
            'rsu',
            'csu',
            'cjei0',
            'vdei',
            'zei',
            'ajei',

            'cjep0',
            'vdep',
            'zep',
            'ajep',

            'cjci0',
            'vdci',
            'zci',
            'vptci',
            'cjcx0',
            'vdcx',
            'zcx',
            'vptcx',
            'fbcpar',

            'fbepar',

            'cjs0',
            'vds',
            'zs',
            'vpts',
            'cscp0',
            'vdsp',
            'zsp',
            'vptsp',
            't0',
            'dt0h',
            'tbvl',
            'tef0',
            'gtfe',
            'thcs',
            'ahc',

            'fthc',
            'rci0',
            'vlim',
            'vces',
            'vpt',
            'aick',
            'delck',
            'tr',
            'vcbar',
            'icbar',
            'acbar',
            'cbepar',

            'cbcpar',

            'alqf',
            'alit',
            'flnqs',
            'kf',
            'af',
            'cfbe',
            'flcono',
            'kfre',
            'afre',
            'latb',
            'latl',
            'vgb',
            'alt0',
            'kt0',
            'zetaci',
            'alvs',
            'alces',
            'zetarbi',
            'zetarbx',
            'zetarcx',
            'zetare',
            'zetacx',
            'vge',
            'vgc',
            'vgs',
            'f1vg',
            'f2vg',
            'zetact',
            'zetabet',
            'alb',
            'dvgbe',
            'zetahjei',
            'zetavgbe',
            'flsh',
            'rth',
            'zetarth',
            'alrth',
            'cth',
            'flcomp',
            'vbe_max',
            'vbc_max',
            'vce_max',
          ]);
          break;

        case 5:
          TestTransistor(model, modelName, i, TYPE.PNP_HICUM2, [
            'c10',
            'qp0',
            'ich',
            'hf0',
            'hfe',
            'hfc',
            'hjei',
            'ahjei',
            'rhjei',
            'hjci',
            'ibeis',
            'mbei',
            'ireis',
            'mrei',
            'ibeps',
            'mbep',
            'ireps',
            'mrep',
            'mcf',
            'tbhrec',
            'ibcis',
            'mbci',
            'ibcxs',
            'mbcx',
            'ibets',
            'abet',
            'tunode',
            'favl',
            'qavl',
            'kavl',
            'alfav',
            'alqav',
            'alkav',
            'rbi0',
            'rbx',
            'fgeo',
            'fdqr0',
            'fcrbi',
            'fqi',
            're',
            'rcx',
            'itss',
            'msf',
            'iscs',
            'msc',
            'tsf',
            'rsu',
            'csu',
            'cjei0',
            'vdei',
            'zei',
            'ajei',

            'cjep0',
            'vdep',
            'zep',
            'ajep',

            'cjci0',
            'vdci',
            'zci',
            'vptci',
            'cjcx0',
            'vdcx',
            'zcx',
            'vptcx',
            'fbcpar',

            'fbepar',

            'cjs0',
            'vds',
            'zs',
            'vpts',
            'cscp0',
            'vdsp',
            'zsp',
            'vptsp',
            't0',
            'dt0h',
            'tbvl',
            'tef0',
            'gtfe',
            'thcs',
            'ahc',

            'fthc',
            'rci0',
            'vlim',
            'vces',
            'vpt',
            'aick',
            'delck',
            'tr',
            'vcbar',
            'icbar',
            'acbar',
            'cbepar',

            'cbcpar',

            'alqf',
            'alit',
            'flnqs',
            'kf',
            'af',
            'cfbe',
            'flcono',
            'kfre',
            'afre',
            'latb',
            'latl',
            'vgb',
            'alt0',
            'kt0',
            'zetaci',
            'alvs',
            'alces',
            'zetarbi',
            'zetarbx',
            'zetarcx',
            'zetare',
            'zetacx',
            'vge',
            'vgc',
            'vgs',
            'f1vg',
            'f2vg',
            'zetact',
            'zetabet',
            'alb',
            'dvgbe',
            'zetahjei',
            'zetavgbe',
            'flsh',
            'rth',
            'zetarth',
            'alrth',
            'cth',
            'flcomp',
            'vbe_max',
            'vbc_max',
            'vce_max',
          ]);

          break;

        case 6:
        case 7:
          TestTransistor(model, modelName, i, TYPE.NPN_GUMMELPOON, [
            'is_',
            'nf',
            'ise',
            'ne',
            'bf',
            'ikf',
            'vaf',
            'nr',
            'isc',
            'nc',
          ]);
          break;
      }
    }
  });
  it('Fets', () => {
    const models = load('fets');

    expect(models.length).toBe(46);

    for (let i = 0; i < models.length; ++i) {
      const { name: modelName, model } = models[i]!;

      switch (i) {
        case 0:
          TestTransistor(model, modelName, i, TYPE.NJFET_SHICHMANHODGES, [
            'vt0',
            'beta',
            'lambda',
            'rd',
            'rs',
            'cgs',
            'cgd',
            'pb',
            'is_',
            'fc',
          ]);
          break;

        case 1:
          TestTransistor(model, modelName, i, TYPE.PJFET_SHICHMANHODGES, [
            'vt0',
            'beta',
            'lambda',
            'rd',
            'rs',
            'cgs',
            'cgd',
            'pb',
            'is_',
            'fc',
          ]);
          break;

        case 2:
          TestTransistor(model, modelName, i, TYPE.NJFET_PARKERSKELLERN, [
            'vbi',
            'af',
            'beta',
            'cds',
            'cgd',
            'cgs',
            'delta',
            'hfeta',
            'mvst',
            'mxi',
          ]);
          break;

        case 3:
          TestTransistor(model, modelName, i, TYPE.PJFET_PARKERSKELLERN, [
            'vbi',
            'af',
            'beta',
            'cds',
            'cgd',
            'cgs',
            'delta',
            'hfeta',
            'mvst',
            'mxi',
          ]);
          break;

        case 4:
          TestTransistor(model, modelName, i, TYPE.NMES_STATZ, [
            'vt0',
            'alpha',
            'beta',
            'lambda',
            'b',
            'rd',
            'rs',
            'cgs',
            'cgd_',
            'pb',
          ]);
          break;

        case 5:
          TestTransistor(model, modelName, i, TYPE.PMES_STATZ, [
            'vt0',
            'alpha',
            'beta',
            'lambda',
            'b',
            'rd',
            'rs',
            'cgs',
            'cgd_',
            'pb',
          ]);
          break;

        case 6:
          TestTransistor(model, modelName, i, TYPE.NMES_YTTERDAL, [
            'vto',
            'lambda',
            'lambdahf',
            'beta',
            'vs',
            'rd',
            'rs',
            'rg',
            'ri',
            'rf',
          ]);
          break;

        case 7:
          TestTransistor(model, modelName, i, TYPE.PMES_YTTERDAL, [
            'vto',
            'lambda',
            'lambdahf',
            'beta',
            'vs',
            'rd',
            'rs',
            'rg',
            'ri',
            'rf',
          ]);
          break;

        case 8:
          TestTransistor(model, modelName, i, TYPE.NMES_HFET1, [
            'vt0',
            'lambda',
            'rd',
            'rs',
            'rg',
            'rdi',
            'rsi',
            'rgs',
            'rgd',
            'eta',
          ]);
          break;

        case 9:
          TestTransistor(model, modelName, i, TYPE.PMES_HFET1, [
            'vt0',
            'lambda',
            'rd',
            'rs',
            'rg',
            'rdi',
            'rsi',
            'rgs',
            'rgd',
            'eta',
          ]);
          break;

        case 10:
          TestTransistor(model, modelName, i, TYPE.NMES_HFET2, [
            'vs',
            'ggr',
            'js',
            'del',
            'delta',
            'deltad',
            'di',
            'epsi',
            'eta',
            'eta1',
          ]);
          break;

        case 11:
          TestTransistor(model, modelName, i, TYPE.PMES_HFET2, [
            'vs',
            'ggr',
            'js',
            'del',
            'delta',
            'deltad',
            'di',
            'epsi',
            'eta',
            'eta1',
          ]);
          break;

        case 12:
          TestTransistor(model, modelName, i, TYPE.NMOS_VDMOS, [
            'vto',

            'kp',
            'phi',
            'lambda',
            'theta',
            'rd_',
            'rs_',
            'rg',
            'tnom',
            'kf',
            'af',

            'rq',
            'vq',
            'mtriode',
            'tcvth',

            'mu',

            'texp0',
            'texp1',
            'trd1',
            'trd2',
            'trg1',
            'trg2',
            'trs1',
            'trs2',
            'trb1',
            'trb2',
            'subshift',
            'ksubthres',
            'tksubthres1',
            'tksubthres2',
            'bv',
            'ibv',
            'nbv',
            'rds',
            'rb',
            'n',
            'tt',
            'eg',
            'xti',
            'is_',
            'vj',
            'cjo',
            'm_',
            'fc',
            'cgdmin',
            'cgdmax',
            'a',
            'cgs_',
            'rthjc',
            'rthca',
            'cthj',
            'vgs_max',
            'vgd_max',
            'vds_max',
            'vgsr_max',
            'vgdr_max',
            'pd_max',
            'id_max',
            'idr_max',
            'te_max',
            'rth_ext',
            'derating',
          ]);
          break;

        case 13:
          TestTransistor(model, modelName, i, TYPE.PMOS_VDMOS, [
            'vto',

            'kp',
            'phi',
            'lambda',
            'theta',
            'rd_',
            'rs_',
            'rg',
            'tnom',
            'kf',
            'af',

            'rq',
            'vq',
            'mtriode',
            'tcvth',

            'mu',

            'texp0',
            'texp1',
            'trd1',
            'trd2',
            'trg1',
            'trg2',
            'trs1',
            'trs2',
            'trb1',
            'trb2',
            'subshift',
            'ksubthres',
            'tksubthres1',
            'tksubthres2',
            'bv',
            'ibv',
            'nbv',
            'rds',
            'rb',
            'n',
            'tt',
            'eg',
            'xti',
            'is_',
            'vj',
            'cjo',
            'm_',
            'fc',
            'cgdmin',
            'cgdmax',
            'a',
            'cgs_',
            'rthjc',
            'rthca',
            'cthj',
            'vgs_max',
            'vgd_max',
            'vds_max',
            'vgsr_max',
            'vgdr_max',
            'pd_max',
            'id_max',
            'idr_max',
            'te_max',
            'rth_ext',
            'derating',
          ]);
          break;

        case 14:
          TestTransistor(model, modelName, i, TYPE.NMOS_MOS1, [
            'vto',
            'kp',
            'gamma',
            'phi',
            'lambda',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 15:
          TestTransistor(model, modelName, i, TYPE.PMOS_MOS1, [
            'vto',
            'kp',
            'gamma',
            'phi',
            'lambda',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 16:
          TestTransistor(model, modelName, i, TYPE.NMOS_MOS2, [
            'vto',
            'kp',
            'gamma',
            'phi',
            'lambda',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 17:
          TestTransistor(model, modelName, i, TYPE.PMOS_MOS2, [
            'vto',
            'kp',
            'gamma',
            'phi',
            'lambda',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 18:
          TestTransistor(model, modelName, i, TYPE.NMOS_MOS3, [
            'vto',
            'theta',
            'gamma',
            'phi',
            'eta',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 19:
          TestTransistor(model, modelName, i, TYPE.PMOS_MOS3, [
            'vto',
            'theta',
            'gamma',
            'phi',
            'eta',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 20:
          TestTransistor(model, modelName, i, TYPE.NMOS_BSIM1, [
            'vfb',
            'lvfb',
            'wvfb',
            'phi',
            'lphi',
            'wphi',
            'k1',
            'lk1',
            'wk1',
            'k2',
          ]);
          break;

        case 21:
          TestTransistor(model, modelName, i, TYPE.PMOS_BSIM1, [
            'vfb',
            'lvfb',
            'wvfb',
            'phi',
            'lphi',
            'wphi',
            'k1',
            'lk1',
            'wk1',
            'k2',
          ]);
          break;

        case 22:
          TestTransistor(model, modelName, i, TYPE.NMOS_BSIM2, [
            'bib',
            'lbib',
            'wbib',
            'vghigh',
            'lvghigh',
            'wvghigh',
            'waib',
            'bi0',
            'lbi0',
            'wbi0',
          ]);
          break;

        case 23:
          TestTransistor(model, modelName, i, TYPE.PMOS_BSIM2, [
            'bib',
            'lbib',
            'wbib',
            'vghigh',
            'lvghigh',
            'wvghigh',
            'waib',
            'bi0',
            'lbi0',
            'wbi0',
          ]);
          break;

        case 24:
          TestTransistor(model, modelName, i, TYPE.NMOS_MOS6, [
            'vto',
            'nvth',
            'gamma',
            'phi',
            'lambda',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 25:
          TestTransistor(model, modelName, i, TYPE.PMOS_MOS6, [
            'vto',
            'nvth',
            'gamma',
            'phi',
            'lambda',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 26:
          TestTransistor(model, modelName, i, TYPE.NMOS_BSIM3, [
            'tox',
            'toxm',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'xj',
            'vsat',
            'at',
          ]);
          break;

        case 27:
          TestTransistor(model, modelName, i, TYPE.PMOS_BSIM3, [
            'tox',
            'toxm',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'xj',
            'vsat',
            'at',
          ]);
          break;

        case 28:
          TestTransistor(model, modelName, i, TYPE.NMOS_MOS9, [
            'vto',
            'theta',
            'gamma',
            'phi',
            'eta',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 29:
          TestTransistor(model, modelName, i, TYPE.PMOS_MOS9, [
            'vto',
            'theta',
            'gamma',
            'phi',
            'eta',
            'rd_',
            'rs_',
            'cbd_',
            'cbs_',
            'is_',
          ]);
          break;

        case 30:
          TestTransistor(model, modelName, i, TYPE.NMOS_B4SOI, [
            'tox',
            'toxp',
            'toxm',
            'dtoxcv',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'vsat',
          ]);
          break;

        case 31:
          TestTransistor(model, modelName, i, TYPE.PMOS_B4SOI, [
            'tox',
            'toxp',
            'toxm',
            'dtoxcv',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'vsat',
          ]);
          break;

        case 32:
          TestTransistor(model, modelName, i, TYPE.NMOS_BSIM4, [
            'rbps0',
            'rbpsl',
            'rbpsw',
            'rbpsnf',
            'rbpd0',
            'rbpdl',
            'rbpdw',
            'rbpdnf',
            'rbpbx0',
            'rbpbxl',
          ]);
          break;

        case 33:
          TestTransistor(model, modelName, i, TYPE.PMOS_BSIM4, [
            'rbps0',
            'rbpsl',
            'rbpsw',
            'rbpsnf',
            'rbpd0',
            'rbpdl',
            'rbpdw',
            'rbpdnf',
            'rbpbx0',
            'rbpbxl',
          ]);
          break;

        case 34:
          TestTransistor(model, modelName, i, TYPE.NMOS_B3SOIFD, [
            'tox',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'vsat',
            'at',
            'a0',
            'ags',
          ]);
          break;

        case 35:
          TestTransistor(model, modelName, i, TYPE.PMOS_B3SOIFD, [
            'tox',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'vsat',
            'at',
            'a0',
            'ags',
          ]);
          break;

        case 36:
          TestTransistor(model, modelName, i, TYPE.NMOS_B3SOIDD, [
            'tox',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'vsat',
            'at',
            'a0',
            'ags',
          ]);
          break;

        case 37:
          TestTransistor(model, modelName, i, TYPE.PMOS_B3SOIDD, [
            'tox',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'vsat',
            'at',
            'a0',
            'ags',
          ]);
          break;

        case 38:
          TestTransistor(model, modelName, i, TYPE.NMOS_B3SOIPD, [
            'tox',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'vsat',
            'at',
            'a0',
            'ags',
          ]);
          break;

        case 39:
          TestTransistor(model, modelName, i, TYPE.PMOS_B3SOIPD, [
            'tox',
            'cdsc',
            'cdscb',
            'cdscd',
            'cit',
            'nfactor',
            'vsat',
            'at',
            'a0',
            'ags',
          ]);
          break;

        case 40:
          TestTransistor(model, modelName, i, TYPE.NMOS_HISIM2, [
            'depmue0',
            'depmue0l',
            'depmue0lp',
            'depmue1',
            'depmue1l',
            'depmue1lp',
            'depmueback0',
            'depmueback0l',
            'depmueback0lp',
            'depmueback1',
          ]);
          break;

        case 41:
          TestTransistor(model, modelName, i, TYPE.PMOS_HISIM2, [
            'depmue0',
            'depmue0l',
            'depmue0lp',
            'depmue1',
            'depmue1l',
            'depmue1lp',
            'depmueback0',
            'depmueback0l',
            'depmueback0lp',
            'depmueback1',
          ]);
          break;

        case 42:
          TestTransistor(model, modelName, i, TYPE.NMOS_HISIMHV1, [
            'prd',
            'prd22',
            'prd23',
            'prd24',
            'prdict1',
            'prdov13',
            'prdslp1',
            'prdvb',
            'prdvd',
            'prdvg11',
          ]);
          break;

        case 43:
          TestTransistor(model, modelName, i, TYPE.PMOS_HISIMHV1, [
            'prd',
            'prd22',
            'prd23',
            'prd24',
            'prdict1',
            'prdov13',
            'prdslp1',
            'prdvb',
            'prdvd',
            'prdvg11',
          ]);
          break;

        case 44:
          TestTransistor(model, modelName, i, TYPE.NMOS_HISIMHV2, [
            'pjs0d',
            'pjs0swd',
            'pnjd',
            'pcisbkd',
            'pvdiffjd',
            'pjs0s',
            'pjs0sws',
            'prs',
            'prth0',
            'pvover',
          ]);
          break;

        case 45:
          TestTransistor(model, modelName, i, TYPE.PMOS_HISIMHV2, [
            'pjs0d',
            'pjs0swd',
            'pnjd',
            'pcisbkd',
            'pvdiffjd',
            'pjs0s',
            'pjs0sws',
            'prs',
            'prth0',
            'pvover',
          ]);
          break;
      }
    }
  });
  it('InvalidBinaryFile', () => {
    expect(load('invalid_binary')).toEqual([]);
  });

  it('CplModels', () => {
    const spice = new Map(
      load('cpl_models').map(({ name, model }) => {
        expect(model.GetType()).toBe(TYPE.RAWSPICE);
        expect(model).toBeInstanceOf(SIM_MODEL_SPICE_FALLBACK);
        return [name, (model as SIM_MODEL_SPICE_FALLBACK).GetSpiceCode()];
      }),
    );

    expect(spice.size).toBe(5);
    expect(spice.get('PLINE_MIXED')).toContain(
      'R=1 0 1 L={L11} {L12} {L22} G=0 0 0 C={C11} {C12} {C22}',
    );
    expect(spice.get('PLINE_BRACE_FIRST')).toContain('R={R11} 0 {R22} L=1e-9 {L12} 1e-9');
    expect(spice.get('PLINE_BRACED')).toContain('R={R11} {R12} {R22}');
    expect(spice.get('PLINE_NUMERIC')).toContain('R=1 0 1 L=1e-9 0 1e-9');
    expect(spice.get('PLINE_EMPTY')).toContain('PLINE_EMPTY CPL');
  });
});

describe('SIM_LIBRARY_SPICE, beyond KiCad’s tests', () => {
  it('reads the models of an included file, in place', () => {
    const library = new SIM_LIBRARY_SPICE((path, from) => {
      expect([path, from]).toEqual(['sub.lib', '/libs/includes.lib']);
      return '/libs/sub.lib';
    });
    library.ReadFile('/libs/includes.lib', new NULL_REPORTER());
    expect(library.GetModels().map((m) => m.name)).toEqual(['inner', 'top']);
    expect(value(library.FindModel('INNER')!, 'is')).toBe('2n');
    expect(library.FindModel('nosuch')).toBeNull();
  });

  it('reads an AKO model whose base comes after it', () => {
    const library = new SIM_LIBRARY_SPICE((path) => path);
    library.ReadFile('/libs/ako.lib', new NULL_REPORTER());
    const b = library.FindModel('b')!;
    expect(b.GetType()).toBe(TYPE.D);
    expect([value(b, 'is'), value(b, 'n')]).toEqual(['3n', '2']);
  });

  it('reports a file it cannot read', () => {
    const reporter = new WX_STRING_REPORTER();
    new SIM_LIBRARY_SPICE((path) => path).ReadFile('/libs/none.lib', reporter);
    expect(reporter.GetMessages()).toContain('/libs/none.lib');
  });
});
