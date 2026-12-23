// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * NETLIST_EXPORTER_SPICE's rules one at a time, each read from netlist_exporter_spice.cpp: net-name
 * markup and ground aliases, unique model names, which text is a directive, the save options and
 * what is left out. Whole netlists are held to kicad-cli in netlist_exporter_spice_oracle.test.ts;
 * the values and inferred models in sim/sim_model.test.ts.
 */
import { PGM_BASE, SETTINGS_MANAGER, SetPgm } from '@ziroeda/common/pgm_base.js';
import { WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { STRING_FORMATTER } from '@ziroeda/common/richio.js';
import { loadProjectSchematic } from '@ziroeda/eeschema/cross-probing.js';
import {
  NAME_GENERATOR,
  NETLIST_EXPORTER_SPICE,
  OPTION_ADJUST_INCLUDE_PATHS,
  OPTION_CUR_SHEET_AS_ROOT,
  OPTION_SAVE_ALL_CURRENTS,
  OPTION_SAVE_ALL_DISSIPATIONS,
  OPTION_SAVE_ALL_VOLTAGES,
  OPTION_SIM_COMMAND,
} from '@ziroeda/eeschema/netlist_exporters/netlist_exporter_spice.js';
import { NETLIST_EXPORTER_SPICE_MODEL } from '@ziroeda/eeschema/netlist_exporters/netlist_exporter_spice_model.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

beforeAll(() => SetPgm(new PGM_BASE(null, new SETTINGS_MANAGER())));
afterAll(() => SetPgm(null));

describe('ConvertToSpiceMarkup', () => {
  it.each([
    ['~{CLK}', '_CLK'], // '~' + CLK, then ~ -> _
    ['V_{OUT}', 'VOUT'], // subscript = pretty print
    ['A(1)', 'A_1_'],
    ['D[3]', 'D_3_'],
    ['a b', 'a_b'],
    ['/sub/0', '0'],
    ['x//0', 'x//0'],
    ['/gnd', 'gnd'],
    ['/GND', 'GND'],
    ['//foo', '/root/foo'],
  ])('%s -> %s', (name, want) => {
    expect(NETLIST_EXPORTER_SPICE.ConvertToSpiceMarkup(name)).toBe(want);
  });
});

it('NAME_GENERATOR suffixes a repeated name and forgets on Clear', () => {
  const names = new NAME_GENERATOR();
  expect(['Q', 'Q', 'Q', 'D'].map((n) => names.Generate(n))).toEqual(['Q', 'Q#1', 'Q#2', 'D']);
  names.Clear();
  expect(names.Generate('Q')).toBe('Q');
});

const LIB = `(lib_symbols
  (symbol "Device:R" (property "Reference" "R" (at 0 0 0))
    (symbol "R_1_1"
      (pin passive line (at 0 2.54 270) (length 0)
        (name "~" (effects (font (size 1.27 1.27))))
        (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -2.54 90) (length 0)
        (name "~" (effects (font (size 1.27 1.27))))
        (number "2" (effects (font (size 1.27 1.27))))))))`;

const sym = (ref: string, value: string, x: number, uuid: string): string => `
  (symbol (lib_id "Device:R") (at ${x} 10 90) (unit 1) (uuid "${uuid}")
    (property "Reference" "${ref}" (at 0 0 0))
    (property "Value" "${value}" (at 0 0 0)))`;

const netlist = (body: string, options = OPTION_SIM_COMMAND, subckt = false) => {
  const schematic = loadProjectSchematic(
    [
      {
        name: 'amp.kicad_sch',
        text: `(kicad_sch (version 20230121) (generator eeschema) ${LIB} ${body})`,
      },
    ],
    'amp.kicad_sch',
  )!;
  const exporter = new (subckt ? NETLIST_EXPORTER_SPICE_MODEL : NETLIST_EXPORTER_SPICE)(schematic);
  const reporter = new WX_STRING_REPORTER();
  const formatter = new STRING_FORMATTER();
  const ok = exporter.DoWriteNetlist('', options, formatter, reporter);
  return { ok, exporter, text: formatter.GetString(), messages: reporter.GetMessages() };
};

describe('NETLIST_EXPORTER_SPICE', () => {
  it('names dangling pins like KiCad and writes the save options before the items', () => {
    const { ok, text } = netlist(
      `${sym('R1', '1M', 10, 'r1')}
      (text ".tran 1u 10m" (at 50 50 0) (uuid "t1"))
      (text "just a note" (at 50 60 0) (uuid "t2"))`,
      OPTION_SIM_COMMAND |
        OPTION_SAVE_ALL_VOLTAGES |
        OPTION_SAVE_ALL_CURRENTS |
        OPTION_SAVE_ALL_DISSIPATIONS,
    );
    expect(ok).toBe(true);
    // A net whose only driver is one pin is unconnected-(R1-Pad1) (connection_graph.cpp:2650).
    expect(text).toBe(
      [
        '.title KiCad schematic',
        '.save all',
        '.probe alli',
        '.probe p(R1)',
        '.tran 1u 10m',
        'R1 unconnected-_R1-Pad1_ unconnected-_R1-Pad2_ 1Meg',
        '.end',
        '',
      ].join('\n'),
    );
  });

  it('the simulation command is left out unless asked for, other directives never', () => {
    const { text } = netlist(
      `${sym('R1', '1k', 10, 'r1')}
      (text ".tran 1u 10m" (at 50 50 0) (uuid "t1"))
      (text ".MODEL sw SW(Ron=1)" (at 50 60 0) (uuid "t2"))`,
      0,
    );
    expect(text).not.toContain('.tran');
    expect(text).toContain('.MODEL sw SW(Ron=1)\n');
  });

  it('only a listed directive or a whole K line makes text a directive', () => {
    const { exporter } = netlist(`
      (text ".settings nope" (at 0 10 0) (uuid "t2"))
      (text "K1 L1 L2 0.99" (at 0 20 0) (uuid "t3"))
      (text "K1 L1 L2" (at 0 30 0) (uuid "t4"))
      (text "K1 R1 L2 0.99" (at 0 40 0) (uuid "t5"))
      (text "note\\n.ic v(a)=1" (at 0 50 0) (uuid "t6"))`);
    expect([...exporter.GetDirectives()].sort()).toEqual(['K1 L1 L2 0.99', 'note\n.ic v(a)=1']);
  });

  it('leaves out a symbol excluded from simulation, and an excluded directive', () => {
    const { text } = netlist(`
      (symbol (lib_id "Device:R") (at 10 10 90) (unit 1) (uuid "r1") (exclude_from_sim yes)
        (property "Reference" "R1" (at 0 0 0))
        (property "Value" "10k" (at 0 0 0)))
      ${sym('R2', '1k', 30, 'r2')}
      (text ".ic v(a)=1" (exclude_from_sim yes) (at 50 50 0) (uuid "t1"))`);
    expect(text).not.toContain('R1 ');
    expect(text).not.toContain('.ic');
    expect(text).toMatch(/^R2 .* 1k$/m);
  });

  it('writes no directives when no item is netlisted (the ngspice-segfault guard)', () => {
    expect(netlist('(text ".tran 1u 10m" (at 50 50 0) (uuid "t1"))').text).toBe(
      '.title KiCad schematic\n.end\n',
    );
  });

  const RAW = `
      (symbol (lib_id "Device:R") (at 10 10 90) (unit 1) (uuid "u1")
        (property "Reference" "U1" (at 0 0 0))
        (property "Value" "x" (at 0 0 0))
        (property "Sim.Device" "SPICE" (at 0 0 0))
        (property "Sim.Params" "type=\\"X\\" model=\\"x\\" lib=\\"no\\\\such.lib\\"" (at 0 0 0)))`;

  it('a missing include is reported only when its path is to be found', () => {
    const plain = netlist(RAW);
    expect([plain.ok, plain.messages]).toEqual([true, '']);
    const adjusted = netlist(RAW, OPTION_ADJUST_INCLUDE_PATHS);
    // DoWriteNetlist's result is ReadSchematicAndLibraries', taken before the includes.
    expect(adjusted.ok).toBe(true);
    expect(adjusted.messages).toContain("Could not find library file 'no/such.lib'");
  });

  it('XSPICE: nodes as Sim.NodesFormat writes them, and no power probe', () => {
    const { text } = netlist(
      `
      (symbol (lib_id "Device:R") (at 10 10 90) (unit 1) (uuid "u1")
        (property "Reference" "U1" (at 0 0 0))
        (property "Value" "x" (at 0 0 0))
        (property "Sim.Device" "SPICE" (at 0 0 0))
        (property "Sim.Type" "" (at 0 0 0))
        (property "Sim.Params" "type=\\"A\\" model=\\"d_buffer\\"" (at 0 0 0))
        (property "Sim.Pins" "1=1 2=2" (at 0 0 0))
        (property "Sim.NodesFormat" "[%d?] ~?" (at 0 0 0)))
      ${sym('R1', '1k', 30, 'r1')}`,
      OPTION_SAVE_ALL_DISSIPATIONS,
    );
    expect(text).toMatch(/^AU1 \[%d unconnected-_U1-Pad1_ \] ~ unconnected-_U1-Pad2_ /m);
    expect(text).toContain('.probe p(R1)');
    expect(text).not.toContain('.probe p(AU1)');
  });

  it('a second netlist from the same exporter names its models afresh', () => {
    const { exporter } = netlist(
      '(symbol (lib_id "Device:R") (at 10 10 90) (unit 1) (uuid "d1")' +
        '(property "Reference" "D1" (at 0 0 0)) (property "Value" "x" (at 0 0 0))' +
        '(property "Sim.Device" "D" (at 0 0 0)) (property "Sim.Params" "is=1p" (at 0 0 0)))',
    );
    const formatter = new STRING_FORMATTER();
    exporter.DoWriteNetlist('', 0, formatter, new WX_STRING_REPORTER());
    expect(formatter.GetString()).toContain('.model __D1 ');
    expect(formatter.GetString()).not.toContain('#1');
  });

  it('a multi-unit symbol takes Sim.Pins from all its units, the first word on a pin kept', () => {
    const pin = (n: number) =>
      `(pin passive line (at 0 ${n * 2.54} 270) (length 0)
        (name "~" (effects (font (size 1.27 1.27)))) (number "${n}" (effects (font (size 1.27 1.27)))))`;
    const lib = `(lib_symbols (symbol "x:DUAL" (property "Reference" "U" (at 0 0 0))
      (symbol "DUAL_1_1" ${pin(1)}) (symbol "DUAL_2_1" ${pin(2)})))`;
    const unit = (n: number, pins: string) => `
      (symbol (lib_id "x:DUAL") (at ${n * 20} 10 0) (unit ${n}) (uuid "u${n}")
        (property "Reference" "R7" (at 0 0 0)) (property "Value" "1k" (at 0 0 0))
        (property "Sim.Device" "R" (at 0 0 0)) (property "Sim.Params" "r=1k" (at 0 0 0))
        (property "Sim.Pins" "${pins}" (at 0 0 0)))`;
    const schematic = loadProjectSchematic(
      [
        {
          name: 'amp.kicad_sch',
          text: `(kicad_sch (version 20230121) (generator eeschema) ${lib}
            ${unit(1, '1=-')} ${unit(2, '2=+ 1=+')})`,
        },
      ],
      'amp.kicad_sch',
    )!;
    const formatter = new STRING_FORMATTER();
    new NETLIST_EXPORTER_SPICE(schematic).DoWriteNetlist(
      '',
      0,
      formatter,
      new WX_STRING_REPORTER(),
    );
    // + is pin 2 and - is pin 1, though the unit written says nothing of pin 2
    expect(formatter.GetString()).toMatch(/^R7 unconnected-_R7-Pad2_ unconnected-_R7-Pad1_ 1k$/m);
  });

  it('a sheet excluded from simulation is left out with all it holds', () => {
    const page = (body: string) =>
      `(kicad_sch (version 20250114) (generator eeschema) ${LIB} ${body})`;
    const sheet = (name: string, x: number, attr: string) => `
      (sheet (at ${x} 50) (size 20 20) ${attr} (uuid "${name}")
        (property "Sheetname" "${name}" (at 50 49 0))
        (property "Sheetfile" "${name}.kicad_sch" (at 50 71 0)))`;
    const schematic = loadProjectSchematic(
      [
        {
          name: 'amp.kicad_sch',
          text: page(sheet('in', 50, '') + sheet('out', 90, '(exclude_from_sim yes)')),
        },
        { name: 'in.kicad_sch', text: page(sym('R1', '1k', 10, 'r1')) },
        { name: 'out.kicad_sch', text: page(sym('R2', '2k', 10, 'r2')) },
      ],
      'amp.kicad_sch',
    )!;
    const formatter = new STRING_FORMATTER();
    new NETLIST_EXPORTER_SPICE(schematic).DoWriteNetlist(
      '',
      0,
      formatter,
      new WX_STRING_REPORTER(),
    );
    expect(formatter.GetString()).toMatch(/^R1 .* 1k$/m);
    expect(formatter.GetString()).not.toContain('2k');
  });

  it('OPTION_CUR_SHEET_AS_ROOT starts from the current sheet', () => {
    expect(netlist(sym('R1', '1k', 10, 'r1'), OPTION_CUR_SHEET_AS_ROOT).text).toMatch(/^R1 /m);
  });
});

describe('NETLIST_EXPORTER_SPICE_MODEL', () => {
  it('.subckt with the hierarchical labels as ports, in map order', () => {
    // WriteHead: a std::map keyed by connection name. A pin on a port's net is written under the
    // PORT name (GenerateItemPinNetName), so the connection's sheet path never reaches the file.
    const { text } = netlist(
      `${sym('R1', '10k', 10, 'r1')}
      (wire (pts (xy 0 10) (xy 7.46 10)) (uuid "wa"))
      (wire (pts (xy 12.54 10) (xy 20 10)) (uuid "wb"))
      (hierarchical_label "VIN" (shape input) (at 0 10 180) (uuid "ha"))
      (hierarchical_label "OUT" (shape output) (at 20 10 0) (uuid "hb"))
      (hierarchical_label "BUS_IO" (shape bidirectional) (at 40 40 0) (uuid "hc"))
      (hierarchical_label "EN" (shape tri_state) (at 40 50 0) (uuid "hd"))
      (hierarchical_label "PAD" (shape passive) (at 40 60 0) (uuid "he"))
      (text ".model D1N4148 D" (at 50 50 0) (uuid "t1"))`,
      0,
      true,
    );
    expect(text).toBe(
      [
        '*',
        '',
        '.subckt amp',
        '+       BUS_IO ; inout',
        '+       EN ; tristate',
        '+       OUT ; output',
        '+       PAD ; passive',
        '+       VIN ; input',
        '',
        '',
        '.model D1N4148 D',
        'R1 VIN OUT 10k',
        '',
        '.ends',
        '',
      ].join('\n'),
    );
  });

  it('one port per net, a label with no shape an input', () => {
    const { text } = netlist(
      `${sym('R1', '10k', 10, 'r1')}
      (wire (pts (xy 0 10) (xy 7.46 10)) (uuid "wa"))
      (hierarchical_label "A" (at 0 10 180) (uuid "ha"))`,
      0,
      true,
    );
    expect(text.match(/^\+ {7}A ; input$/gm)).toHaveLength(1);
  });
});
