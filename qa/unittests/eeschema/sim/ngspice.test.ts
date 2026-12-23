// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `qa/tests/spice/test_netlist_exporter_spice.cpp`: KiCad's projects netlisted, simulated by
 * ngspice and held to the values KiCad's test gives; and what NGSPICE adds around the thread.
 */
import { WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { STRING_FORMATTER } from '@ziroeda/common/richio.js';
import {
  OPTION_ADJUST_INCLUDE_PATHS,
  OPTION_SAVE_ALL_CURRENTS,
  OPTION_SAVE_ALL_DISSIPATIONS,
  OPTION_SAVE_ALL_EVENTS,
  OPTION_SAVE_ALL_VOLTAGES,
  OPTION_SIM_COMMAND,
} from '@ziroeda/eeschema/netlist_exporters/netlist_exporter_spice.js';
import { CollectNetlistFiles, NGSPICE } from '@ziroeda/eeschema/sim/ngspice.js';
import { SIM_TYPE } from '@ziroeda/eeschema/sim/sim_types.js';
import { SPICE_CIRCUIT_MODEL } from '@ziroeda/eeschema/sim/spice_circuit_model.js';
import {
  NGSPICE_COMPATIBILITY_MODE,
  NGSPICE_SETTINGS,
} from '@ziroeda/eeschema/sim/spice_settings.js';
import { SIM_STATE } from '@ziroeda/eeschema/sim/spice_simulator.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  enginePort,
  loadRegression,
  loadSpiceProject,
  mountSpiceProjects,
} from './spice_fixture.js';

const MAX_DEFAULT_REL_ERROR = 2e-2;

const OPTIONS =
  OPTION_SAVE_ALL_VOLTAGES |
  OPTION_SAVE_ALL_CURRENTS |
  OPTION_SAVE_ALL_DISSIPATIONS |
  OPTION_SAVE_ALL_EVENTS |
  OPTION_ADJUST_INCLUDE_PATHS |
  OPTION_SIM_COMMAND;

mountSpiceProjects();

const states: SIM_STATE[] = [];
let ports: ReturnType<typeof enginePort>[] = [];
let ngspice: NGSPICE;
let log: WX_STRING_REPORTER;

const newNgspice = (): NGSPICE =>
  new NGSPICE(() => {
    const port = enginePort();
    ports.push(port);
    return port;
  });

beforeAll(() => {
  ngspice = newNgspice();
  ngspice.SetSimStateListener({ OnSimStateChange: (_o, state) => states.push(state) });
});
afterAll(() => {
  for (const port of ports) port.terminate();
  ports = [];
});

async function untilIdle(): Promise<void> {
  while (ngspice.IsRunning()) await new Promise((resolve) => setTimeout(resolve, 5));
}

/** `CompareNetlists`: load, run, and linearize so the number of points is always the same. */
async function simulate(
  aName: string,
  aSchematic = loadSpiceProject(aName),
  aOptions = OPTIONS,
): Promise<void> {
  const exportLog = new WX_STRING_REPORTER();

  log = new WX_STRING_REPORTER();
  ngspice.SetReporter(log);
  await ngspice.Clean();
  await ngspice.Command('set ngbehavior=ps');
  await ngspice.Command('setseed 1');
  expect(
    await ngspice.Attach(
      new SPICE_CIRCUIT_MODEL(aSchematic),
      '',
      aOptions,
      aSchematic.Project().GetProjectPath(),
      exportLog,
    ),
  ).toBe(true);
  expect(exportLog.GetMessages()).toBe('');
  expect(await ngspice.Run()).toBe(true);
  await untilIdle();
  expect(log.GetMessages()).not.toMatch(/MIF-ERROR|circuit not parsed/);
  await ngspice.Command('linearize');
}

/** `TestPoint`: each vector's magnitude at the X nearest to \a aX. */
async function testPoint(
  aXName: string,
  aX: number,
  aValues: Record<string, number>,
  aMaxRelError = MAX_DEFAULT_REL_ERROR,
) {
  const x = await ngspice.GetRealVector(aXName);
  let i = 0;

  while (i < x.length - 1 && Math.abs(aX - x[i + 1]!) < Math.abs(aX - x[i]!)) i++;

  for (const [name, want] of Object.entries(aValues)) {
    const y = await ngspice.GetGainVector(name);

    expect(y.length, name).toBeGreaterThan(i);
    expect(Math.abs(y[i]! - want), `${name} at ${aX}: ${y[i]}, not ${want}`).toBeLessThanOrEqual(
      Math.abs(want * aMaxRelError) || aMaxRelError,
    );
  }
}

const dB = (aValue: number): number => 10 ** (aValue / 20);

describe('NetlistExporterSpice', () => {
  const SINE_TRAN: [number, Record<string, number>][] = [
    [0, { 'V(/in)': 0, 'V(/out)': 0 }],
    [250e-6, { 'V(/in)': 500e-3, 'V(/out)': 1 }],
    [500e-6, { 'V(/in)': 0, 'V(/out)': 0 }],
    [750e-6, { 'V(/in)': -500e-3, 'V(/out)': -1 }],
    [1e-3, { 'V(/in)': 0, 'V(/out)': 0 }],
  ];

  const CASES: Record<string, ['time' | 'frequency', [number, Record<string, number>][]]> = {
    rectifier: [
      'time',
      [
        [0, { 'V(/in)': 0, 'V(/out)': 0 }],
        [9250e-6, { 'V(/in)': 5, 'V(/out)': 4.26 }],
        [10e-3, { 'V(/in)': 0, 'V(/out)': 4.24 }],
      ],
    ],
    opamp: ['time', SINE_TRAN],
    npn_ce_amp: [
      'time',
      [
        [900e-6, { 'V(/in)': 0, 'V(/out)': 5.32 }],
        [925e-6, { 'V(/in)': 10e-3, 'V(/out)': 5.3 }],
        [950e-6, { 'V(/in)': 0, 'V(/out)': 5.88 }],
        [975e-6, { 'V(/in)': -10e-3, 'V(/out)': 5.91 }],
        [1e-3, { 'V(/in)': 0, 'V(/out)': 5.32 }],
      ],
    ],
    rlc: [
      'time',
      [
        [9.43e-3, { 'V(/Vp)': -19e-3, 'I(Rs1)': 19e-3 }],
        [9.74e-3, { 'V(/Vp)': 19e-3, 'I(Rs1)': -19e-3 }],
      ],
    ],
    tlines: [
      'time',
      [
        [910e-6, { 'V(/z0_in)': 1, 'V(/z0_out)': 0, 'V(/rlgc_in)': 1, 'V(/rlgc_out)': 0 }],
        [970e-6, { 'V(/z0_in)': 0, 'V(/z0_out)': 1, 'V(/rlgc_in)': 0, 'V(/rlgc_out)': 1 }],
      ],
    ],
    cmos_not: [
      'time',
      [
        [0, { 'V(/in)': 2.5, 'V(/out)': 2.64 }],
        [250e-6, { 'V(/in)': 5, 'V(/out)': 0.013 }],
        [500e-6, { 'V(/in)': 2.5, 'V(/out)': 2.64 }],
        [750e-6, { 'V(/in)': 0, 'V(/out)': 5 }],
        [1e-3, { 'V(/in)': 2.5, 'V(/out)': 2.64 }],
      ],
    ],
    fliege_filter: [
      'frequency',
      [
        [0.8e3, { 'V(/in)': 1, 'V(/out)': 1 }],
        [1.061e3, { 'V(/in)': 1, 'V(/out)': 0 }],
        [1.2e3, { 'V(/in)': 1, 'V(/out)': 1 }],
      ],
    ],
    switches: [
      'time',
      [
        [0.5e-3, { 'V(/inswv)': 0, 'V(/outswv)': 0 }],
        [1.5e-3, { 'V(/inswv)': 1, 'V(/outswv)': 5 }],
        [2.5e-3, { 'V(/inswv)': 0, 'V(/outswv)': 0 }],
      ],
    ],
    legacy_pspice: ['frequency', [[190, { 'V(/VIN)': dB(-186e-3), 'V(VOUT)': dB(87e-3) }]]],
    legacy_rectifier: [
      'time',
      [
        [0, { 'V(/signal_in)': 0, 'V(/rect_out)': 0 }],
        [9.75e-3, { 'V(/signal_in)': 1.5, 'V(/rect_out)': 823e-3 }],
      ],
    ],
    legacy_sallen_key: [
      'frequency',
      [
        [1, { 'V(/lowpass)': dB(0) }],
        [1e3, { 'V(/lowpass)': dB(-2.9) }],
      ],
    ],
    legacy_opamp: ['time', SINE_TRAN],
  };

  it.each(Object.keys(CASES))('%s', async (name) => {
    const [xName, points] = CASES[name]!;

    await simulate(name);

    for (const [x, values] of points) await testPoint(xName, x, values);
  });

  it.each(['potentiometers', 'legacy_pot'])('%s', async (name) => {
    await simulate(name);

    for (const [vector, want] of [
      ['V(/out1)', 0.5],
      ['V(/out2)', 0.7],
      ['V(/out3)', 0.9],
    ] as const) {
      const v = await ngspice.GetRealVector(vector);
      expect(v).toHaveLength(1);
      expect(Math.abs(v[0]! - want)).toBeLessThanOrEqual(MAX_DEFAULT_REL_ERROR);
    }
  });

  it('RepeatedExportIsDeterministic', async () => {
    for (const name of ['opamp', 'npn_ce_amp', 'parallel_caps']) {
      const model = new SPICE_CIRCUIT_MODEL(loadSpiceProject(name));
      const netlist = async (): Promise<string> => {
        await ngspice.Attach(model, '', OPTIONS, '', new WX_STRING_REPORTER());
        return ngspice.GetNetlist();
      };
      const first = await netlist();
      expect(first).toContain('.title');
      expect(await netlist()).toBe(first);
    }
  });
});

describe('test_sim_regressions.cpp', () => {
  // The fixture's options: no dissipations
  const DEFAULT = OPTIONS & ~OPTION_SAVE_ALL_DISSIPATIONS;

  it('WindowsPaths (issue13591)', async () => {
    await simulate('issue13591', loadRegression('issue13591'), DEFAULT);
    for (const t of [100e-6, 500e-6]) await testPoint('time', t, { 'I(R1)': 0, 'I(R2)': 0 }, 1e-5);
  });

  it('ImmediateSBCKT (issue13431)', async () => {
    await simulate('issue13431', loadRegression('issue13431'), DEFAULT & ~OPTION_SAVE_ALL_CURRENTS);
    await testPoint('time', 0.005, { 'V(/soft_start)': 2.489 });
    await testPoint('time', 0.012, { 'V(/soft_start)': 5.1 });
  });

  it('DualNMOSAmp (issue13162)', async () => {
    await simulate('issue13162', loadRegression('issue13162'), DEFAULT);
    await testPoint('time', 0.03, { 'V(out)': 0.000829682 });
    await testPoint('time', 0.035, { 'V(out)': -0.000829692 });
  });

  it('VariableSubstitutions (issue12505)', async () => {
    await simulate('issue12505', loadRegression('issue12505'), DEFAULT);
    await testPoint('time', 0.015, { 'V(Net-_R1-Pad2_)': -311 });
    await testPoint('time', 0.025, { 'V(Net-_R1-Pad2_)': 311 });
  });

  it('FFTCommandNotBareInNetlist', () => {
    const formatter = new STRING_FORMATTER();
    const command = 'linearize v(/out)\nfft v(/out)';
    new SPICE_CIRCUIT_MODEL(loadRegression('issue13591')).GetNetlist(
      command,
      DEFAULT,
      formatter,
      new WX_STRING_REPORTER(),
    );
    expect(formatter.GetString()).toContain(`\n.control\n${command}\n.endc\n`);
  });
});

const DIVIDER = 'divider\nV1 in 0 DC 2 AC 1\nR1 in out 1k\nC1 out 0 1u\n';

async function run(aNetlist: string): Promise<void> {
  log = new WX_STRING_REPORTER();
  ngspice.SetReporter(log);
  states.length = 0;
  expect(await ngspice.LoadNetlist(aNetlist)).toBe(true);
  await ngspice.Run();
}

describe('NGSPICE', () => {
  it('gives an AC vector as complex, real, imaginary, magnitude and phase', async () => {
    await run(`${DIVIDER}.ac lin 1 159.15494309189535 1000\n.end\n`);
    await untilIdle();
    // 1 / (1 + j) at the corner frequency
    const c = await ngspice.GetComplexVector('V(out)');
    expect([c.re[0], c.im[0]].map((v) => v!.toFixed(9))).toEqual(['0.500000000', '-0.500000000']);
    expect((await ngspice.GetRealVector('V(out)'))[0]).toBeCloseTo(0.5, 9);
    expect((await ngspice.GetImaginaryVector('V(out)'))[0]).toBeCloseTo(-0.5, 9);
    expect((await ngspice.GetGainVector('V(out)'))[0]).toBeCloseTo(Math.SQRT1_2, 9);
    expect((await ngspice.GetPhaseVector('V(out)'))[0]).toBeCloseTo(-Math.PI / 4, 9);
    expect(await ngspice.CurrentPlotName()).toMatch(/^ac\d+$/);
  });

  it('gives a real vector: its own sign as gain, zero phase, no imaginary part', async () => {
    await run('neg\nV1 in 0 DC 0\nR1 in 0 1k\n.dc V1 -1 1 1\n.end\n');
    await untilIdle();
    expect([...(await ngspice.GetGainVector('V(in)'))]).toEqual([-1, 0, 1]);
    expect([...(await ngspice.GetPhaseVector('V(in)'))]).toEqual([0, 0, 0]);
    expect(await ngspice.GetImaginaryVector('V(in)')).toHaveLength(0);
    expect((await ngspice.GetComplexVector('V(in)')).im).toHaveLength(3);
    expect([...(await ngspice.GetRealVector('V(in)', 2))]).toEqual([-1, 0]);
    expect(await ngspice.GetRealVector('V(in)', 0)).toHaveLength(0);
    expect(await ngspice.GetRealVector('nosuch')).toHaveLength(0);
    expect(await ngspice.AllVectors()).toContain('in');
    expect(await ngspice.GetXAxis(SIM_TYPE.ST_DC)).toBe('v-sweep');
  });

  it('GetXAxis', async () => {
    const T = SIM_TYPE;
    for (const type of [T.ST_AC, T.ST_SP, T.ST_NOISE, T.ST_FFT]) {
      expect(await ngspice.GetXAxis(type)).toBe('frequency');
    }
    expect(await ngspice.GetXAxis(T.ST_TRAN)).toBe('time');
    expect(await ngspice.GetXAxis(T.ST_OP)).toBe('');
  });

  it('reports the log without stdout and stderr, and its state', async () => {
    await run(`${DIVIDER}.op\n.end\n`);
    await untilIdle();
    await ngspice.Command('echo hello there');
    expect(log.GetMessages()).toContain('\nhello there\n');
    expect(log.GetMessages()).not.toMatch(/^std(out|err)/m);
    expect(states).toEqual([SIM_STATE.SIM_RUNNING, SIM_STATE.SIM_IDLE]);
  });

  it('answers while it runs, and stops', async () => {
    await run(`${DIVIDER}.tran 1n 10\n.end\n`);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(ngspice.IsRunning()).toBe(true);
    const early = (await ngspice.GetRealVector('time')).length;
    expect(early).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect((await ngspice.GetRealVector('time')).length).toBeGreaterThan(early);
    expect(await ngspice.Stop()).toBe(true);
    expect(ngspice.IsRunning()).toBe(false);
    const stopped = (await ngspice.GetRealVector('time')).length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await ngspice.GetRealVector('time')).length).toBe(stopped);
    // and the next one is as good as new
    await run(`${DIVIDER}.op\n.end\n`);
    await untilIdle();
    expect((await ngspice.GetRealVector('V(out)'))[0]).toBeCloseTo(2, 9);
  });

  it('is loaded again after ngspice is told to quit', async () => {
    await run(`${DIVIDER}.op\n.end\n`);
    await untilIdle();
    await ngspice.Command('quit');
    await run(`${DIVIDER}.op\n.end\n`);
    await untilIdle();
    expect((await ngspice.GetRealVector('V(out)'))[0]).toBeCloseTo(2, 9);
  });

  it('GetSettingCommands, LT_PSPICE the default', () => {
    const settings = new NGSPICE_SETTINGS(null, 'ngspice');
    const sim = newNgspice();
    expect(sim.GetSettingCommands()).toEqual([]);
    sim.SetSettings(settings);
    expect(sim.GetSettingCommands()).toEqual(['set ngbehavior=ltpsa']);
    const M = NGSPICE_COMPATIBILITY_MODE;
    for (const [mode, commands] of [
      [M.USER_CONFIG, []],
      [M.NGSPICE, ['unset ngbehavior']],
      [M.PSPICE, ['set ngbehavior=psa']],
      [M.LTSPICE, ['set ngbehavior=lta']],
      [M.HSPICE, ['set ngbehavior=hsa']],
    ] as const) {
      settings.SetCompatibilityMode(mode);
      expect(sim.GetSettingCommands()).toEqual(commands);
    }
  });

  it('a worker that dies is reported, its questions answered, and replaced', async () => {
    const mine: ReturnType<typeof enginePort>[] = [];
    const sim = new NGSPICE(() => {
      const port = mine.length === 0 ? { ...enginePort(), postMessage: () => {} } : enginePort();
      mine.push(port);
      ports.push(port);
      return port;
    });
    const messages = new WX_STRING_REPORTER();
    sim.SetReporter(messages);
    const answer = sim.Command('echo x');
    mine[0]!.onerror!({ message: 'boom' });
    expect(await answer).toBe(false);
    expect(messages.GetMessages()).toContain('Simulation crashed (boom).');
    expect(await sim.Command('echo x')).toBe(true);
    expect(mine).toHaveLength(2);
  });

  it('CollectNetlistFiles: includes, and theirs, from where each is named', () => {
    const paths = CollectNetlistFiles(
      '.include "opamp/uopamp.lib.spice"\n.lib rectifier/diode.lib\nA1 file="cmos_not/cmos_not.lib.spice"\n.include "nosuch.lib"\n',
      '/spice_netlists/',
    ).map((f) => f.path);
    expect(paths).toEqual([
      '/spice_netlists/opamp/uopamp.lib.spice',
      '/spice_netlists/rectifier/diode.lib',
      '/spice_netlists/cmos_not/cmos_not.lib.spice',
    ]);
  });
});
