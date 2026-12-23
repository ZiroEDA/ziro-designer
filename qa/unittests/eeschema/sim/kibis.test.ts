// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * IBIS. The parser against KiCad's own `qa/tests/spice/test_kibis.cpp`, and the subcircuits against
 * the ones kicad-cli 10.0.6 left in its cache for the same schematics:
 *
 *   XDG_CACHE_HOME=... kicad-cli sch export netlist --format spice ibis.kicad_sch
 *
 * ibis.kicad_sch is KiCad's demo, which takes its edges from [Ramp]. waveforms.kicad_sch is the same
 * sheet with its symbols on ibis_v5_1.ibs, whose waveform tables take a simulation each.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PGM_BASE, SETTINGS_MANAGER, SetPgm } from '@ziroeda/common/pgm_base.js';
import { PROJECT } from '@ziroeda/common/project.js';
import { PROJECT_FILE } from '@ziroeda/common/project/project_file.js';
import {
  RPT_SEVERITY_ERROR,
  RPT_SEVERITY_WARNING,
  WX_STRING_REPORTER,
} from '@ziroeda/common/reporter.js';
import { LoadSchematic } from '@ziroeda/eeschema/eeschema_helpers.js';
import {
  IBIS_MODEL_ENABLE,
  IBIS_MODEL_POLARITY,
  IBIS_MODEL_TYPE,
  IBIS_SUBMODEL_MODE,
  IBIS_SUBMODEL_TYPE,
  IBIS_WAVEFORM_TYPE,
  IbisParser,
} from '@ziroeda/eeschema/sim/kibis/ibis_parser.js';
import {
  KIBIS,
  KIBIS_PARAMETER,
  KIBIS_WAVEFORM_PRBS,
  KIBIS_WAVEFORM_RECTANGULAR,
} from '@ziroeda/eeschema/sim/kibis/kibis.js';
import { NGSPICE } from '@ziroeda/eeschema/sim/ngspice.js';
import { SPICE_CIRCUIT_MODEL } from '@ziroeda/eeschema/sim/spice_circuit_model.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem, wxReadFileSync } from '@ziroeda/wx/filefn.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enginePort } from './spice_fixture.js';

const DIR = resolve(__dirname, '../../../data/eeschema/ibis');
const read = (aFile: string): string => readFileSync(join(DIR, aFile), 'utf8');
let unmount = (): void => {};
const files = new MEMORY_FILESYSTEM();

beforeAll(() => {
  SetPgm(new PGM_BASE(null, new SETTINGS_MANAGER()));

  for (const f of readdirSync(DIR)) {
    if (f.endsWith('.ibs')) files.Write(f, readFileSync(join(DIR, f)));
  }

  unmount = wxMountFileSystem('/ibis', files);
});
afterAll(() => {
  unmount();
  SetPgm(null);
});

/** BOOST's tolerance( 1e-15 ), and NaN, "not available", as itself. */
function near(aActual: number, aExpected: number): void {
  if (Number.isNaN(aExpected)) expect(aActual).toBeNaN();
  else expect(Math.abs(aActual - aExpected)).toBeLessThanOrEqual(1e-15 * Math.abs(aExpected));
}

const allNear = (aActual: readonly number[], aExpected: readonly number[]): void => {
  expect(aActual.length).toBe(aExpected.length);
  aExpected.forEach((value, ii) => {
    near(aActual[ii]!, value);
  });
};

const load = (aFile: string) => {
  const reporter = new WX_STRING_REPORTER();
  return { reporter, top: new KIBIS(`/ibis/${aFile}`, reporter) };
};

describe('test_kibis.cpp', () => {
  it('Null', () => {
    const kibis = new KIBIS();

    expect(kibis.m_valid).toBe(false);
    expect(kibis.m_Reporter).toBeNull();
    kibis.Report('Dummy');
  });

  it('Load_v1_1', () => {
    const { top } = load('ibis_v1_1.ibs');
    const model = top.GetModel('Input')!;

    expect(top.m_valid).toBe(true);
    expect(model.m_type).toBe(IBIS_MODEL_TYPE.INPUT_STD);
    expect(model.m_source.m_polarity).toBe(IBIS_MODEL_POLARITY.NON_INVERTING);
    expect(model.m_source.m_enable).toBe(IBIS_MODEL_ENABLE.ACTIVE_HIGH);
    expect(model.HasGNDClamp()).toBe(true);
    expect(top.GetComponent('Virtual')!.m_pins.length).toBe(4);
  });

  it('Load_v5_1', () => {
    const { top } = load('ibis_v5_1.ibs');
    const comp = top.GetComponent('Virtual')!;
    let pin = comp.GetPin('A1')!;
    let model = top.GetModel('AC40')!;

    expect(top.m_valid).toBe(true);
    expect(comp.m_name).toBe('Virtual');
    expect(comp.m_manufacturer).toBe('KiCad');
    near(comp.m_pins.length, 4);
    pin = comp.GetPin('A1')!;
    expect(pin.m_signalName).toBe('VSS');
    expect(pin.m_pinNumber).toBe('A1');
    near(pin.m_Rpin.value[0], 0.246);
    near(pin.m_Rpin.value[1], 0.165);
    near(pin.m_Rpin.value[2], 0.377);
    near(pin.m_Lpin.value[0], 1.49e-9);
    near(pin.m_Lpin.value[1], 0.98e-9);
    near(pin.m_Lpin.value[2], 2.23e-9);
    near(pin.m_Cpin.value[0], 0.4e-12);
    near(pin.m_Cpin.value[1], 0.29e-12);
    near(pin.m_Cpin.value[2], 0.56e-12);
    near(pin.m_models.length, 0);
    pin = comp.GetPin('A2')!;
    expect(pin.m_signalName).toBe('VDD');
    expect(pin.m_pinNumber).toBe('A2');
    near(pin.m_Rpin.value[0], 0.246);
    near(pin.m_Rpin.value[1], 0.165);
    near(pin.m_Rpin.value[2], 0.377);
    near(pin.m_Lpin.value[0], 1.49e-9);
    near(pin.m_Lpin.value[1], 0.98e-9);
    near(pin.m_Lpin.value[2], 2.23e-9);
    near(pin.m_Cpin.value[0], 0.4e-12);
    near(pin.m_Cpin.value[1], 0.29e-12);
    near(pin.m_Cpin.value[2], 0.56e-12);
    near(pin.m_models.length, 0);
    pin = comp.GetPin('B1')!;
    expect(pin.m_signalName).toBe('A0');
    expect(pin.m_pinNumber).toBe('B1');
    near(pin.m_Rpin.value[0], 0.225);
    near(pin.m_Rpin.value[1], 0.225);
    near(pin.m_Rpin.value[2], 0.225);
    near(pin.m_Lpin.value[0], 1.18e-9);
    near(pin.m_Lpin.value[1], 1.18e-9);
    near(pin.m_Lpin.value[2], 1.18e-9);
    near(pin.m_Cpin.value[0], 0.39e-12);
    near(pin.m_Cpin.value[1], 0.39e-12);
    near(pin.m_Cpin.value[2], 0.39e-12);
    near(pin.m_models.length, 1);
    expect(pin.m_models[0]!.m_name).toBe('AC40');
    pin = comp.GetPin('B2')!;
    expect(pin.m_signalName).toBe('DQ0');
    expect(pin.m_pinNumber).toBe('B2');
    near(pin.m_Rpin.value[0], 0.214);
    near(pin.m_Rpin.value[1], 0.214);
    near(pin.m_Rpin.value[2], 0.214);
    near(pin.m_Lpin.value[0], 1.05e-9);
    near(pin.m_Lpin.value[1], 1.05e-9);
    near(pin.m_Lpin.value[2], 1.05e-9);
    near(pin.m_Cpin.value[0], 0.39e-12);
    near(pin.m_Cpin.value[1], 0.39e-12);
    near(pin.m_Cpin.value[2], 0.39e-12);
    near(pin.m_models.length, 2);
    expect(pin.m_models[0]!.m_name).toBe('DQ40');
    expect(pin.m_models[1]!.m_name).toBe('DQ40_ODT40');
    model = top.GetModel('AC40')!;
    expect(model.m_name).toBe('AC40');
    expect(model.m_type).toBe(IBIS_MODEL_TYPE.OUTPUT);
    expect(model.m_source.m_polarity).toBe(IBIS_MODEL_POLARITY.NON_INVERTING);
    expect(model.m_source.m_enable).toBe(IBIS_MODEL_ENABLE.ACTIVE_HIGH);
    near(model.m_source.m_vmeas, 0.675);
    near(model.m_source.m_cref, 5e-12);
    near(model.m_source.m_rref, 50.0);
    near(model.m_source.m_vref, 0.675);
    near(model.m_C_comp.value[0], 2.68e-12);
    near(model.m_C_comp.value[1], 2.64e-12);
    near(model.m_C_comp.value[2], 2.75e-12);
    near(model.m_source.m_voltageRange.value[0], 1.35);
    near(model.m_source.m_voltageRange.value[1], 1.28);
    near(model.m_source.m_voltageRange.value[2], 1.42);
    near(model.m_source.m_temperatureRange.value[0], 50.0);
    near(model.m_source.m_temperatureRange.value[1], 100.0);
    near(model.m_source.m_temperatureRange.value[2], 0.0);
    expect(model.HasGNDClamp()).toBe(true);
    near(model.m_source.m_GNDClamp.m_entries.length, 4);
    near(model.m_source.m_GNDClamp.m_entries[0]!.V, -1.35);
    near(model.m_source.m_GNDClamp.m_entries[0]!.I.value[0], -26.89e-3);
    near(model.m_source.m_GNDClamp.m_entries[0]!.I.value[1], -20.44e-3);
    near(model.m_source.m_GNDClamp.m_entries[0]!.I.value[2], -35.94e-3);
    near(model.m_source.m_GNDClamp.m_entries[1]!.V, 0.0);
    near(model.m_source.m_GNDClamp.m_entries[1]!.I.value[0], -29.09e-9);
    near(model.m_source.m_GNDClamp.m_entries[1]!.I.value[1], -44.53e-9);
    near(model.m_source.m_GNDClamp.m_entries[1]!.I.value[2], -51.87e-9);
    near(model.m_source.m_GNDClamp.m_entries[2]!.V, 1.35);
    near(model.m_source.m_GNDClamp.m_entries[2]!.I.value[0], 0.518e-6);
    near(model.m_source.m_GNDClamp.m_entries[2]!.I.value[1], 0.0);
    near(model.m_source.m_GNDClamp.m_entries[2]!.I.value[2], 0.444e-6);
    near(model.m_source.m_GNDClamp.m_entries[3]!.V, 2.7);
    near(model.m_source.m_GNDClamp.m_entries[3]!.I.value[0], 0.0);
    near(model.m_source.m_GNDClamp.m_entries[3]!.I.value[1], 0.0);
    near(model.m_source.m_GNDClamp.m_entries[3]!.I.value[2], 0.0);
    expect(model.HasPOWERClamp()).toBe(true);
    near(model.m_source.m_POWERClamp.m_entries.length, 4);
    near(model.m_source.m_POWERClamp.m_entries[0]!.V, -1.35);
    near(model.m_source.m_POWERClamp.m_entries[0]!.I.value[0], 55.06e-3);
    near(model.m_source.m_POWERClamp.m_entries[0]!.I.value[1], 46.76e-3);
    near(model.m_source.m_POWERClamp.m_entries[0]!.I.value[2], 74.09e-3);
    near(model.m_source.m_POWERClamp.m_entries[1]!.V, 0.0);
    near(model.m_source.m_POWERClamp.m_entries[1]!.I.value[0], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[1]!.I.value[1], 0.515e-6);
    near(model.m_source.m_POWERClamp.m_entries[1]!.I.value[2], 74.94e-9);
    near(model.m_source.m_POWERClamp.m_entries[2]!.V, 1.35);
    near(model.m_source.m_POWERClamp.m_entries[2]!.I.value[0], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[2]!.I.value[1], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[2]!.I.value[2], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[3]!.V, 2.7);
    near(model.m_source.m_POWERClamp.m_entries[3]!.I.value[0], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[3]!.I.value[1], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[3]!.I.value[2], 0.0);
    expect(model.HasPullup()).toBe(true);
    near(model.m_source.m_pullup.m_entries.length, 4);
    near(model.m_source.m_pullup.m_entries[0]!.V, -1.35);
    near(model.m_source.m_pullup.m_entries[0]!.I.value[0], 18.04e-3);
    near(model.m_source.m_pullup.m_entries[0]!.I.value[1], 16.15e-3);
    near(model.m_source.m_pullup.m_entries[0]!.I.value[2], 17.46e-3);
    near(model.m_source.m_pullup.m_entries[1]!.V, 0.0);
    near(model.m_source.m_pullup.m_entries[1]!.I.value[0], 3.412e-9);
    near(model.m_source.m_pullup.m_entries[1]!.I.value[1], 0.527e-6);
    near(model.m_source.m_pullup.m_entries[1]!.I.value[2], 0.327e-6);
    near(model.m_source.m_pullup.m_entries[2]!.V, 1.35);
    near(model.m_source.m_pullup.m_entries[2]!.I.value[0], -26.46e-3);
    near(model.m_source.m_pullup.m_entries[2]!.I.value[1], -24.75e-3);
    near(model.m_source.m_pullup.m_entries[2]!.I.value[2], -22.82e-3);
    near(model.m_source.m_pullup.m_entries[3]!.V, 2.7);
    near(model.m_source.m_pullup.m_entries[3]!.I.value[0], -31.03e-3);
    near(model.m_source.m_pullup.m_entries[3]!.I.value[1], -28.82e-3);
    near(model.m_source.m_pullup.m_entries[3]!.I.value[2], -27.31e-3);
    expect(model.HasPulldown()).toBe(true);
    near(model.m_source.m_pulldown.m_entries.length, 4);
    near(model.m_source.m_pulldown.m_entries[0]!.V, -1.35);
    near(model.m_source.m_pulldown.m_entries[0]!.I.value[0], -23.01e-3);
    near(model.m_source.m_pulldown.m_entries[0]!.I.value[1], -20.02e-3);
    near(model.m_source.m_pulldown.m_entries[0]!.I.value[2], -20.46e-3);
    near(model.m_source.m_pulldown.m_entries[1]!.V, 0.0);
    near(model.m_source.m_pulldown.m_entries[1]!.I.value[0], -38.81e-9);
    near(model.m_source.m_pulldown.m_entries[1]!.I.value[1], -32.33e-9);
    near(model.m_source.m_pulldown.m_entries[1]!.I.value[2], -49.77e-9);
    near(model.m_source.m_pulldown.m_entries[2]!.V, 1.35);
    near(model.m_source.m_pulldown.m_entries[2]!.I.value[0], 26.98e-3);
    near(model.m_source.m_pulldown.m_entries[2]!.I.value[1], 23.63e-3);
    near(model.m_source.m_pulldown.m_entries[2]!.I.value[2], 26.6e-3);
    near(model.m_source.m_pulldown.m_entries[3]!.V, 2.7);
    near(model.m_source.m_pulldown.m_entries[3]!.I.value[0], 29.2e-3);
    near(model.m_source.m_pulldown.m_entries[3]!.I.value[1], 25.4e-3);
    near(model.m_source.m_pulldown.m_entries[3]!.I.value[2], 29.03e-3);
    near(model.m_source.m_ramp.m_Rload, 50.0);
    near(model.m_source.m_ramp.m_rising.value[0]!.m_dv, 0.462);
    near(model.m_source.m_ramp.m_rising.value[0]!.m_dt, 0.131e-9);
    near(model.m_source.m_ramp.m_rising.value[1]!.m_dv, 0.439);
    near(model.m_source.m_ramp.m_rising.value[1]!.m_dt, 0.138e-9);
    near(model.m_source.m_ramp.m_rising.value[2]!.m_dv, 0.462);
    near(model.m_source.m_ramp.m_rising.value[2]!.m_dt, 0.158e-9);
    near(model.m_source.m_ramp.m_falling.value[0]!.m_dv, 0.465);
    near(model.m_source.m_ramp.m_falling.value[0]!.m_dt, 0.116e-9);
    near(model.m_source.m_ramp.m_falling.value[1]!.m_dv, 0.438);
    near(model.m_source.m_ramp.m_falling.value[1]!.m_dt, 0.126e-9);
    near(model.m_source.m_ramp.m_falling.value[2]!.m_dv, 0.468);
    near(model.m_source.m_ramp.m_falling.value[2]!.m_dt, 0.117e-9);
    near(model.m_source.m_risingWaveforms.length, 2);
    expect(model.m_source.m_risingWaveforms[1]!.m_type).toBe(IBIS_WAVEFORM_TYPE.RISING);
    near(model.m_source.m_risingWaveforms[1]!.m_R_fixture, 50.0);
    near(model.m_source.m_risingWaveforms[1]!.m_V_fixture, 1.35);
    near(model.m_source.m_risingWaveforms[1]!.m_V_fixture_min, 1.28);
    near(model.m_source.m_risingWaveforms[1]!.m_V_fixture_max, 1.42);
    near(model.m_source.m_risingWaveforms[1]!.m_table.length, 5);
    near(model.m_source.m_risingWaveforms[1]!.m_table[0]!.t, 0);
    near(model.m_source.m_risingWaveforms[1]!.m_table[0]!.V.value[0], 0.573);
    near(model.m_source.m_risingWaveforms[1]!.m_table[0]!.V.value[1], 0.55);
    near(model.m_source.m_risingWaveforms[1]!.m_table[0]!.V.value[2], 0.636);
    near(model.m_source.m_risingWaveforms[1]!.m_table[1]!.t, 1.001e-9);
    near(model.m_source.m_risingWaveforms[1]!.m_table[1]!.V.value[0], 0.574);
    near(model.m_source.m_risingWaveforms[1]!.m_table[1]!.V.value[1], 0.551);
    near(model.m_source.m_risingWaveforms[1]!.m_table[1]!.V.value[2], 0.906);
    near(model.m_source.m_risingWaveforms[1]!.m_table[2]!.t, 2e-9);
    near(model.m_source.m_risingWaveforms[1]!.m_table[2]!.V.value[0], 1.348);
    near(model.m_source.m_risingWaveforms[1]!.m_table[2]!.V.value[1], 1.269);
    near(model.m_source.m_risingWaveforms[1]!.m_table[2]!.V.value[2], 1.416);
    near(model.m_source.m_risingWaveforms[1]!.m_table[3]!.t, 2.491e-9);
    near(model.m_source.m_risingWaveforms[1]!.m_table[3]!.V.value[0], 1.349);
    near(model.m_source.m_risingWaveforms[1]!.m_table[3]!.V.value[1], 1.28);
    near(model.m_source.m_risingWaveforms[1]!.m_table[3]!.V.value[2], 1.416);
    near(model.m_source.m_risingWaveforms[1]!.m_table[4]!.t, 10e-9);
    near(model.m_source.m_risingWaveforms[1]!.m_table[4]!.V.value[0], 1.349);
    near(model.m_source.m_risingWaveforms[1]!.m_table[4]!.V.value[1], 1.282);
    near(model.m_source.m_risingWaveforms[1]!.m_table[4]!.V.value[2], 1.417);
    near(model.m_source.m_fallingWaveforms.length, 2);
    expect(model.m_source.m_fallingWaveforms[1]!.m_type).toBe(IBIS_WAVEFORM_TYPE.FALLING);
    near(model.m_source.m_fallingWaveforms[1]!.m_R_fixture, 50.0);
    near(model.m_source.m_fallingWaveforms[1]!.m_V_fixture, 1.35);
    near(model.m_source.m_fallingWaveforms[1]!.m_V_fixture_min, 1.28);
    near(model.m_source.m_fallingWaveforms[1]!.m_V_fixture_max, 1.42);
    near(model.m_source.m_fallingWaveforms[1]!.m_table.length, 5);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[0]!.t, 0);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[0]!.V.value[0], 1.349);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[0]!.V.value[1], 1.282);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[0]!.V.value[2], 1.417);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[1]!.t, 1.02e-9);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[1]!.V.value[0], 1.35);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[1]!.V.value[1], 1.283);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[1]!.V.value[2], 1.382);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[2]!.t, 1.988e-9);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[2]!.V.value[0], 0.576);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[2]!.V.value[1], 0.606);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[2]!.V.value[2], 0.638);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[3]!.t, 2.51e-9);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[3]!.V.value[0], 0.574);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[3]!.V.value[1], 0.552);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[3]!.V.value[2], 0.637);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[4]!.t, 10e-9);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[4]!.V.value[0], 0.573);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[4]!.V.value[1], 0.55);
    near(model.m_source.m_fallingWaveforms[1]!.m_table[4]!.V.value[2], 0.636);
    near(model.m_submodels.length, 0);
    model = top.GetModel('DQ40_ODT40')!;
    expect(model.m_name).toBe('DQ40_ODT40');
    expect(model.m_type).toBe(IBIS_MODEL_TYPE.IO);
    near(model.m_source.m_vinl, 0.515);
    near(model.m_source.m_vinh, 0.835);
    near(model.m_source.m_vmeas, 0.675);
    near(model.m_source.m_cref, 0.0);
    near(model.m_source.m_rref, 25.0);
    near(model.m_source.m_vref, 0.675);
    near(model.m_C_comp.value[0], 1.36e-12);
    near(model.m_C_comp.value[1], 1.26e-12);
    near(model.m_C_comp.value[2], 1.46e-12);
    near(model.m_source.m_voltageRange.value[0], 1.35);
    near(model.m_source.m_voltageRange.value[1], 1.28);
    near(model.m_source.m_voltageRange.value[2], 1.42);
    near(model.m_source.m_temperatureRange.value[0], 50.0);
    near(model.m_source.m_temperatureRange.value[1], 100.0);
    near(model.m_source.m_temperatureRange.value[2], 0.0);
    expect(model.HasGNDClamp()).toBe(true);
    near(model.m_source.m_GNDClamp.m_entries.length, 4);
    near(model.m_source.m_GNDClamp.m_entries[0]!.V, -1.35);
    near(model.m_source.m_GNDClamp.m_entries[0]!.I.value[0], -39.74e-3);
    near(model.m_source.m_GNDClamp.m_entries[0]!.I.value[1], -37.76e-3);
    near(model.m_source.m_GNDClamp.m_entries[0]!.I.value[2], -41.37e-3);
    near(model.m_source.m_GNDClamp.m_entries[1]!.V, -0.175);
    expect(model.m_source.m_GNDClamp.m_entries[1]!.I.value[0]).toBe(NaN);
    expect(model.m_source.m_GNDClamp.m_entries[1]!.I.value[1]).toBe(NaN);
    near(model.m_source.m_GNDClamp.m_entries[1]!.I.value[2], 0.0);
    near(model.m_source.m_GNDClamp.m_entries[2]!.V, 1.35);
    near(model.m_source.m_GNDClamp.m_entries[2]!.I.value[0], 0.0);
    near(model.m_source.m_GNDClamp.m_entries[2]!.I.value[1], 0.0);
    near(model.m_source.m_GNDClamp.m_entries[2]!.I.value[2], 0.0);
    near(model.m_source.m_GNDClamp.m_entries[3]!.V, 2.7);
    near(model.m_source.m_GNDClamp.m_entries[3]!.I.value[0], 0.0);
    near(model.m_source.m_GNDClamp.m_entries[3]!.I.value[1], 0.0);
    near(model.m_source.m_GNDClamp.m_entries[3]!.I.value[2], 0.0);
    expect(model.HasPOWERClamp()).toBe(true);
    near(model.m_source.m_POWERClamp.m_entries.length, 4);
    near(model.m_source.m_POWERClamp.m_entries[0]!.V, -1.35);
    near(model.m_source.m_POWERClamp.m_entries[0]!.I.value[0], 88.45e-3);
    near(model.m_source.m_POWERClamp.m_entries[0]!.I.value[1], 79.46e-3);
    near(model.m_source.m_POWERClamp.m_entries[0]!.I.value[2], 95.25e-3);
    near(model.m_source.m_POWERClamp.m_entries[1]!.V, -0.28);
    expect(model.m_source.m_POWERClamp.m_entries[1]!.I.value[0]).toBe(NaN);
    near(model.m_source.m_POWERClamp.m_entries[1]!.I.value[1], 0.0);
    expect(model.m_source.m_POWERClamp.m_entries[1]!.I.value[2]).toBe(NaN);
    near(model.m_source.m_POWERClamp.m_entries[2]!.V, 1.35);
    near(model.m_source.m_POWERClamp.m_entries[2]!.I.value[0], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[2]!.I.value[1], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[2]!.I.value[2], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[3]!.V, 2.7);
    near(model.m_source.m_POWERClamp.m_entries[3]!.I.value[0], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[3]!.I.value[1], 0.0);
    near(model.m_source.m_POWERClamp.m_entries[3]!.I.value[2], 0.0);
    expect(model.HasPullup()).toBe(true);
    near(model.m_source.m_pullup.m_entries.length, 4);
    near(model.m_source.m_pullup.m_entries[0]!.V, -1.35);
    near(model.m_source.m_pullup.m_entries[0]!.I.value[0], 7.027e-3);
    near(model.m_source.m_pullup.m_entries[0]!.I.value[1], 7.411e-3);
    near(model.m_source.m_pullup.m_entries[0]!.I.value[2], 8.62e-3);
    near(model.m_source.m_pullup.m_entries[1]!.V, 0.0);
    near(model.m_source.m_pullup.m_entries[1]!.I.value[0], 31.17e-6);
    near(model.m_source.m_pullup.m_entries[1]!.I.value[1], 35.34e-6);
    near(model.m_source.m_pullup.m_entries[1]!.I.value[2], 10.66e-6);
    near(model.m_source.m_pullup.m_entries[2]!.V, 1.35);
    near(model.m_source.m_pullup.m_entries[2]!.I.value[0], -21.21e-3);
    near(model.m_source.m_pullup.m_entries[2]!.I.value[1], -19.19e-3);
    near(model.m_source.m_pullup.m_entries[2]!.I.value[2], -25.02e-3);
    near(model.m_source.m_pullup.m_entries[3]!.V, 2.7);
    near(model.m_source.m_pullup.m_entries[3]!.I.value[0], -25.77e-3);
    near(model.m_source.m_pullup.m_entries[3]!.I.value[1], -23.32e-3);
    near(model.m_source.m_pullup.m_entries[3]!.I.value[2], -30.53e-3);
    expect(model.HasPulldown()).toBe(true);
    near(model.m_source.m_pulldown.m_entries.length, 4);
    near(model.m_source.m_pulldown.m_entries[0]!.V, -1.35);
    near(model.m_source.m_pulldown.m_entries[0]!.I.value[0], -13.96e-3);
    near(model.m_source.m_pulldown.m_entries[0]!.I.value[1], -12.59e-3);
    near(model.m_source.m_pulldown.m_entries[0]!.I.value[2], -15.56e-3);
    near(model.m_source.m_pulldown.m_entries[1]!.V, 0.0);
    near(model.m_source.m_pulldown.m_entries[1]!.I.value[0], -3.893e-6);
    near(model.m_source.m_pulldown.m_entries[1]!.I.value[1], -4.109e-6);
    near(model.m_source.m_pulldown.m_entries[1]!.I.value[2], -1.483e-6);
    near(model.m_source.m_pulldown.m_entries[2]!.V, 1.35);
    near(model.m_source.m_pulldown.m_entries[2]!.I.value[0], 26.08e-3);
    near(model.m_source.m_pulldown.m_entries[2]!.I.value[1], 22.37e-3);
    near(model.m_source.m_pulldown.m_entries[2]!.I.value[2], 30.44e-3);
    near(model.m_source.m_pulldown.m_entries[3]!.V, 2.7);
    near(model.m_source.m_pulldown.m_entries[3]!.I.value[0], 30.2e-3);
    near(model.m_source.m_pulldown.m_entries[3]!.I.value[1], 25.46e-3);
    near(model.m_source.m_pulldown.m_entries[3]!.I.value[2], 36.99e-3);
    near(model.m_source.m_ramp.m_Rload, 50.0);
    near(model.m_source.m_ramp.m_rising.value[0]!.m_dv, 0.451);
    near(model.m_source.m_ramp.m_rising.value[0]!.m_dt, 134e-12);
    near(model.m_source.m_ramp.m_rising.value[1]!.m_dv, 0.424);
    near(model.m_source.m_ramp.m_rising.value[1]!.m_dt, 184e-12);
    near(model.m_source.m_ramp.m_rising.value[2]!.m_dv, 0.495);
    near(model.m_source.m_ramp.m_rising.value[2]!.m_dt, 103e-12);
    near(model.m_source.m_ramp.m_falling.value[0]!.m_dv, 0.438);
    near(model.m_source.m_ramp.m_falling.value[0]!.m_dt, 120e-12);
    near(model.m_source.m_ramp.m_falling.value[1]!.m_dv, 0.411);
    near(model.m_source.m_ramp.m_falling.value[1]!.m_dt, 159e-12);
    near(model.m_source.m_ramp.m_falling.value[2]!.m_dv, 0.475);
    near(model.m_source.m_ramp.m_falling.value[2]!.m_dt, 90e-12);
    near(model.m_source.m_risingWaveforms.length, 2);
    expect(model.m_source.m_risingWaveforms[0]!.m_type).toBe(IBIS_WAVEFORM_TYPE.RISING);
    near(model.m_source.m_risingWaveforms[0]!.m_R_fixture, 50.0);
    near(model.m_source.m_risingWaveforms[0]!.m_V_fixture, 1.35);
    near(model.m_source.m_risingWaveforms[0]!.m_V_fixture_min, 1.28);
    near(model.m_source.m_risingWaveforms[0]!.m_V_fixture_max, 1.42);
    near(model.m_source.m_risingWaveforms[0]!.m_table.length, 4);
    near(model.m_source.m_risingWaveforms[0]!.m_table[0]!.t, 0);
    near(model.m_source.m_risingWaveforms[0]!.m_table[0]!.V.value[0], 0.6179);
    near(model.m_source.m_risingWaveforms[0]!.m_table[0]!.V.value[1], 0.5969);
    near(model.m_source.m_risingWaveforms[0]!.m_table[0]!.V.value[2], 0.6325);
    near(model.m_source.m_risingWaveforms[0]!.m_table[1]!.t, 199e-12);
    near(model.m_source.m_risingWaveforms[0]!.m_table[1]!.V.value[0], 0.9465);
    near(model.m_source.m_risingWaveforms[0]!.m_table[1]!.V.value[1], 0.8243);
    near(model.m_source.m_risingWaveforms[0]!.m_table[1]!.V.value[2], 1.143);
    near(model.m_source.m_risingWaveforms[0]!.m_table[2]!.t, 399e-12);
    near(model.m_source.m_risingWaveforms[0]!.m_table[2]!.V.value[0], 1.34);
    near(model.m_source.m_risingWaveforms[0]!.m_table[2]!.V.value[1], 1.261);
    near(model.m_source.m_risingWaveforms[0]!.m_table[2]!.V.value[2], 1.42);
    near(model.m_source.m_risingWaveforms[0]!.m_table[3]!.t, 937e-12);
    near(model.m_source.m_risingWaveforms[0]!.m_table[3]!.V.value[0], 1.349);
    near(model.m_source.m_risingWaveforms[0]!.m_table[3]!.V.value[1], 1.282);
    near(model.m_source.m_risingWaveforms[0]!.m_table[3]!.V.value[2], 1.424);
    near(model.m_source.m_fallingWaveforms.length, 2);
    expect(model.m_source.m_fallingWaveforms[0]!.m_type).toBe(IBIS_WAVEFORM_TYPE.FALLING);
    near(model.m_source.m_fallingWaveforms[0]!.m_R_fixture, 50.0);
    near(model.m_source.m_fallingWaveforms[0]!.m_V_fixture, 1.35);
    near(model.m_source.m_fallingWaveforms[0]!.m_V_fixture_min, 1.28);
    near(model.m_source.m_fallingWaveforms[0]!.m_V_fixture_max, 1.42);
    near(model.m_source.m_fallingWaveforms[0]!.m_table.length, 4);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[0]!.t, 0);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[0]!.V.value[0], 1.349);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[0]!.V.value[1], 1.282);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[0]!.V.value[2], 1.424);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[1]!.t, 198e-12);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[1]!.V.value[0], 1.27);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[1]!.V.value[1], 1.248);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[1]!.V.value[2], 1.203);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[2]!.t, 398e-12);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[2]!.V.value[0], 0.6815);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[2]!.V.value[1], 0.7726);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[2]!.V.value[2], 0.6551);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[3]!.t, 937e-12);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[3]!.V.value[0], 0.6179);
    near(model.m_source.m_fallingWaveforms[0]!.m_table[3]!.V.value[2], 0.6325);
    near(model.m_submodels.length, 1);
    expect(model.m_submodels[0]!.m_name).toBe('40ohm_ODT');
    expect(model.m_submodels[0]!.m_type).toBe(IBIS_SUBMODEL_TYPE.DYNAMIC_CLAMP);
    expect(model.m_submodels[0]!.m_mode).toBe(IBIS_SUBMODEL_MODE.NON_DRIVING);
    expect(model.m_submodels[0]!.HasGNDClamp()).toBe(true);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries.length, 4);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[0]!.V, -1.35);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[0]!.I.value[0], -6.975e-3);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[0]!.I.value[1], -6.287e-3);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[0]!.I.value[2], -7.776e-3);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[1]!.V, 0.0);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[1]!.I.value[0], -1.585e-6);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[1]!.I.value[1], -2.224e-6);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[1]!.I.value[2], -819.6e-9);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[2]!.V, 1.35);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[2]!.I.value[0], 12.86e-3);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[2]!.I.value[1], 11.1e-3);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[2]!.I.value[2], 14.96e-3);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[3]!.V, 2.7);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[3]!.I.value[0], 15.1e-3);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[3]!.I.value[1], 12.73e-3);
    near(model.m_submodels[0]!.m_GNDClamp.m_entries[3]!.I.value[2], 18.5e-3);
    expect(model.m_submodels[0]!.HasPOWERClamp()).toBe(true);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries.length, 4);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[0]!.V, -1.35);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[0]!.I.value[0], 3.515e-3);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[0]!.I.value[1], 3.706e-3);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[0]!.I.value[2], 4.312e-3);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[1]!.V, 0.0);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[1]!.I.value[0], 13.01e-6);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[1]!.I.value[1], 18.85e-6);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[1]!.I.value[2], 5.723e-6);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[2]!.V, 1.35);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[2]!.I.value[0], -10.5e-3);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[2]!.I.value[1], -9.514e-3);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[2]!.I.value[2], -12.39e-3);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[3]!.V, 2.7);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[3]!.I.value[0], -12.88e-3);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[3]!.I.value[1], -11.66e-3);
    near(model.m_submodels[0]!.m_POWERClamp.m_entries[3]!.I.value[2], -15.26e-3);
  });

  it('Load_v4_1_SeriesPinMapping', () => {
    const { reporter, top } = load('ibis_v4_1_series_pin_mapping.ibs');

    expect(top.m_valid).toBe(true);
    expect(reporter.HasMessageOfSeverity(RPT_SEVERITY_ERROR)).toBe(false);
    expect(top.GetComponent('SeriesSwitchDevice')!.m_pins.length).toBe(4);
  });

  it('RectangularDriver_TwoWaveformPairs_NoSpuriousWarning', async () => {
    const { reporter, top } = load('ibis_v5_1.ibs');
    const model = top.GetModel('AC40')!;
    const params = new KIBIS_PARAMETER();
    const waveform = new KIBIS_WAVEFORM_RECTANGULAR(top);

    waveform.m_ton = 20e-9;
    waveform.m_toff = 50e-9;
    waveform.m_delay = 10e-9;
    waveform.m_cycles = 1;
    params.m_waveform = waveform;

    expect(model.waveformPairs().length).toBe(2);
    await top.GetComponent('Virtual')!.GetPin('B1')!.writeSpiceDriver('DRIVER', model, params);
    expect(reporter.GetMessages()).not.toContain('more than 2 waveform pairs');
  });
});

/** The numbers of a cache file apart from the rest of it. */
function split(aText: string): { text: string; numbers: number[] } {
  const numbers: number[] = [];
  const text = aText.replace(/-?\d\.\d{6}e[+-]\d\d/g, (number) => {
    numbers.push(Number(number));
    return '#';
  });
  return { text, numbers };
}

async function caches(aName: string): Promise<{
  log: string;
  cache(aRef: string): string;
  plot(aNet: string): Promise<{ min: number; max: number }>;
}> {
  const project = new PROJECT();
  const projectFile = new PROJECT_FILE(`/ibis/${aName}.kicad_pro`);

  project.setProjectFullName(`/ibis/${aName}.kicad_pro`);
  project.setProjectFile(projectFile);
  projectFile.LoadFromFile(JSON.parse(read(`${aName}.kicad_pro`)));

  const schematic = LoadSchematic(`/ibis/${aName}.kicad_sch`, project, (path) => {
    const real = join(DIR, path.replace(/^\/?ibis\//, ''));
    return existsSync(real) ? readFileSync(real, 'utf8') : null;
  })!;
  const reporter = new WX_STRING_REPORTER();
  const ngspice = new NGSPICE(enginePort);

  await ngspice.Init();
  await ngspice.Attach(new SPICE_CIRCUIT_MODEL(schematic), '', 0, '/ibis/', reporter);

  const plot = async (aNet: string): Promise<{ min: number; max: number }> => {
    await ngspice.Command('tran 1n 400n');
    const v = await ngspice.GetRealVector(aNet);
    return { min: Math.min(...v), max: Math.max(...v) };
  };
  const paths = [...ngspice.GetNetlist().matchAll(/^\.include "(.*\/(U\d)\.cache)"/gm)];
  const byRef = new Map(paths.map((m) => [m[2], m[1]!]));

  return {
    log: reporter.GetMessages(),
    plot,
    cache: (ref) => new TextDecoder().decode(wxReadFileSync(byRef.get(ref)!)!),
  };
}

describe('what a netlist may do in its control section', () => {
  it('plot goes on without a display', async () => {
    const ngspice = new NGSPICE(enginePort);
    const log = new WX_STRING_REPORTER();

    ngspice.SetReporter(log);
    await ngspice.Init();
    await ngspice.LoadNetlist(
      '*plot\nV1 a 0 1\nR1 a 0 1k\n.control\nop\nplot v(a)\niplot v(a)\necho still here\n.endc\n.end\n',
    );

    expect(log.GetMessages()).toMatch(
      /No graphics interface: plot v\(a\)[\s\S]*: iplot v\(a\)[\s\S]*still here/,
    );
    expect([...(await ngspice.GetRealVector('a'))]).toEqual([1]);
  });
});

describe('the cache files, against kicad-cli', () => {
  it.each(['ibis', 'waveforms'])('%s.kicad_sch', async (name) => {
    const { cache } = await caches(name);

    for (const ref of ['U1', 'U2', 'U3', 'U4', 'U5', 'U6']) {
      const ours = split(cache(ref));
      const theirs = split(read(`expected/${name}/${ref}.cache`));

      expect(ours.text, ref).toBe(theirs.text);
      expect(ours.numbers, ref).toEqual(theirs.numbers);
    }
  }, 60_000);
});

it('the demo runs: a square wave from one rail to the other', async () => {
  const { plot, log } = await caches('ibis');
  const { min, max } = await plot('rect_output');

  // The pins report to nobody, upstream too
  expect(log).toBe('');
  expect(min).toBeLessThan(0.1);
  expect(max).toBeGreaterThan(4.9);
}, 60_000);

describe('IbisParser', () => {
  const parse = (aText: string) => {
    const reporter = new WX_STRING_REPORTER();
    const parser = new IbisParser(reporter);

    files.Write('text.ibs', new TextEncoder().encode(aText));
    return { ok: parser.ParseFile('/ibis/text.ibs'), file: parser.m_ibisFile, reporter };
  };
  const HEADER = '[IBIS Ver] 3.2\n[File name] text.ibs\n[File Rev] 1\n';
  const COMPONENT = `${HEADER}[Component] C\n[Manufacturer] M\n[Package]\nR_pkg 1m NA NA\nL_pkg 2n 1n 3n\nC_pkg 3p NA NA\n`;
  const PINS = '[Pin] signal_name model_name R_pin L_pin C_pin\n1 S M 5m 6n 7p\n';
  const MODEL =
    '[Model] M\nModel_type Input\nVinl = 0.5\nVinh = 1.5\nC_comp 1p 2p 3p\n[Voltage Range] 5 4 6\n';

  it('ibis_v2_1.ibs', () => {
    const { reporter, top } = load('ibis_v2_1.ibs');

    expect(top.m_valid, reporter.GetMessages()).toBe(true);
    expect(top.GetComponent('Virtual')!.GetPin('4')).not.toBeNull();
    expect(top.GetComponent('Virtual')!.m_pins.some((pin) => pin.isDiffPin())).toBe(true);
  });

  it('ibis_v3_2.ibs: [Series Switch Groups] is not a keyword it knows, upstream either', () => {
    const { reporter, top } = load('ibis_v3_2.ibs');

    expect(top.m_valid).toBe(false);
    expect(reporter.GetMessages()).toContain('COMPONENT context: Series_Switch_Groups');
  });

  it('a package value of NA is not available, and the pin table follows its own header', () => {
    const { ok, file, reporter } = parse(
      `${COMPONENT}[Pin] signal_name model_name C_pin R_pin L_pin\n1 S M 7p 5m 6n\n${MODEL}[End]\n`,
    );
    const [component] = file.m_components;

    expect(ok, reporter.GetMessages()).toBe(true);
    allNear(component!.m_package.m_Rpkg.value, [1e-3, NaN, NaN]);
    allNear(component!.m_package.m_Lpkg.value, [2e-9, 1e-9, 3e-9]);
    expect(component!.m_pins[1]).toMatchObject({ m_Rpin: 5e-3, m_Lpin: 6 * 1e-9, m_Cpin: 7e-12 });
  });

  it('the subparameters of a model', () => {
    const { file } = parse(`${COMPONENT}${PINS}${MODEL}[End]\n`);

    expect(file.m_models[0]).toMatchObject({ m_vinl: 0.5, m_vinh: 1.5 });
    expect(file.m_models[0]!.m_C_comp.value).toEqual([1e-12, 2e-12, 3e-12]);
    expect(file.m_models[0]!.m_temperatureRange.value).toEqual([50, 0, 100]);
  });

  it('a package model: full, banded and sparse matrices', () => {
    const { ok, file, reporter } = parse(
      `${COMPONENT}${PINS}${MODEL}[Define Package Model] P\n[Manufacturer] M\n[OEM] O\n` +
        '[Description] D\n[Number Of Pins] 3\n[Pin Numbers]\nA\nB\nC\n[Model Data]\n' +
        '[Resistance Matrix] Banded_matrix\n[Bandwidth] 1\n[Row] A\n1 2\n[Row] B\n3 4\n[Row] C\n5\n' +
        '[Inductance Matrix] Full_matrix\n[Row] A\n1n 2n 3n\n[Row] B\n4n 5n\n[Row] C\n6n\n' +
        '[Capacitance Matrix] Sparse_matrix\n[Row] A\nA 1p\nC 2p\n[Row] B\nB 3p\n[Row] C\nC 4p\n' +
        '[End Model Data]\n[End Package Model]\n[End]\n',
    );
    const [model] = file.m_packageModels;

    expect(ok, reporter.GetMessages()).toBe(true);
    expect([...model!.m_pins]).toEqual([
      ['A', 0],
      ['B', 1],
      ['C', 2],
    ]);
    allNear(model!.m_resistanceMatrix.m_data, [1, 2, 3, 4, 5, 0]);
    allNear(model!.m_inductanceMatrix.m_data, [1e-9, 2e-9, 3e-9, 0, 4e-9, 5e-9, 0, 0, 6e-9]);
    allNear(model!.m_capacitanceMatrix.m_data, [1e-12, 0, 2e-12, 0, 3e-12, 0, 0, 0, 4e-12]);
  });

  it.each([
    [`${COMPONENT}${PINS}[Nonsense]\n`, 'Unknown keyword in COMPONENT context: Nonsense'],
    [
      `${COMPONENT}[Pin] signal_name model_name\n1 S M 5m 6n 7p\n`,
      '6 values from a table with only 3',
    ],
    [`${COMPONENT}[Pin] signal_name model_name R_pin L_pin X\n`, 'Invalid field name in [Pin]'],
    [`${HEADER}[Component] C\n[Package]\nR_pkg 1\n`, 'requires exactly 4 elements'],
    [`${COMPONENT}${PINS}[Model] M\nModel_type Sideways\n`, 'Unknown Model_type Sideways'],
    [`${COMPONENT}${PINS}[Diff Pin] inv_pin\n1\n`, 'Incorrect inv_pin name'],
  ])('refuses %#', (text, message) => {
    const { ok, reporter } = parse(text);

    expect(ok).toBe(false);
    expect(reporter.GetMessages()).toContain(message);
  });
});

describe('waveforms', () => {
  const top = new KIBIS();

  it('RECTANGULAR: each cycle on, then off, after the delay', () => {
    const wave = new KIBIS_WAVEFORM_RECTANGULAR(top);

    wave.m_ton = 1;
    wave.m_toff = 2;
    wave.m_delay = 10;
    wave.m_cycles = 2;
    expect(wave.GenerateBitSequence()).toEqual([
      [1, 10],
      [0, 11],
      [1, 13],
      [0, 14],
    ]);
    expect(wave.GetDuration()).toBe(6);
    wave.inverted = true;
    expect(wave.GenerateBitSequence().map(([bit]) => bit)).toEqual([0, 1, 0, 1]);
  });

  it('PRBS7: 127 bits, 64 of them ones, then the same again', () => {
    const wave = new KIBIS_WAVEFORM_PRBS(top);

    wave.m_bitrate = 1;
    wave.SetBits(-254);

    const bits = wave.GenerateBitSequence().map(([bit]) => bit);

    expect(bits.length).toBe(254);
    expect(bits.slice(0, 127).filter((bit) => bit === 1).length).toBe(64);
    expect(bits.slice(127)).toEqual(bits.slice(0, 127));
    // 0x12, from its low end
    expect(bits.slice(0, 5)).toEqual([0, 1, 0, 0, 1]);
  });

  it('says what is wrong with its times', async () => {
    const { reporter, top: kibis } = load('ibis_v5_1.ibs');
    const params = new KIBIS_PARAMETER();
    const wave = new KIBIS_WAVEFORM_RECTANGULAR(kibis);

    wave.m_ton = 1e-9;
    wave.m_toff = 0;
    params.m_waveform = wave;
    await kibis
      .GetComponent('Virtual')!
      .GetPin('B1')!
      .writeSpiceDriver('D', kibis.GetModel('AC40')!, params);

    const messages = reporter.GetMessages();

    expect(messages).toContain('OFF time should be greater than 0.');
    expect(messages).not.toContain('\nON time');
    expect(messages).toContain('Rising edge is longer than on time.');
    expect(reporter.HasMessageOfSeverity(RPT_SEVERITY_WARNING)).toBe(true);
  });

  it('a device is not a driver, and a driver is not a device', async () => {
    const { reporter, top: kibis } = load('ibis_v1_1.ibs');
    const pin = kibis.GetComponent('Virtual')!.m_pins[0]!;
    const params = new KIBIS_PARAMETER();

    expect(await pin.writeSpiceDriver('D', kibis.GetModel('Input')!, params)).toBeNull();
    expect(pin.writeSpiceDevice('D', kibis.GetModel('Output')!, params)).toBeNull();
    expect(reporter.GetMessages()).toContain('Invalid model type for a driver.');
    expect(reporter.GetMessages()).toContain('Invalid model type for a device');
  });
});
