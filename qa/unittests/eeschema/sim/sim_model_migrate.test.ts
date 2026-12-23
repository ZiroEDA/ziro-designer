// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `SIM_MODEL::MigrateSimModel` rules no spice_netlists project uses, read from sim_model.cpp:1369. */
import { LoadSchematic } from '@ziroeda/eeschema/eeschema_helpers.js';
import type { SCH_SYMBOL } from '@ziroeda/eeschema/sch_symbol.js';
import { KICAD_T } from '@ziroeda/core/typeinfo.js';
import { PROJECT } from '@ziroeda/common/project.js';
import { PROJECT_FILE } from '@ziroeda/common/project/project_file.js';
import { describe, expect, it } from 'vitest';
import { mountSpiceProjects } from './spice_fixture.js';

mountSpiceProjects();

const PIN = (n: number) =>
  `(pin passive line (at 0 ${n * 2.54} 0) (length 0)
    (name "~" (effects (font (size 1.27 1.27)))) (number "${n}" (effects (font (size 1.27 1.27)))))`;

/** The fields of a two-pin symbol once loading has migrated it. */
function migrated(aValue: string, aFields: Record<string, string>): Record<string, string> {
  const project = new PROJECT();
  const file = new PROJECT_FILE('/spice_netlists/legacy_laser_driver/x.kicad_pro');
  project.setProjectFullName('/spice_netlists/legacy_laser_driver/x.kicad_pro');
  project.setProjectFile(file);

  const quoted = (s: string) => `"${s.replaceAll('"', '\\"')}"`;
  const text = `(kicad_sch (version 20230121) (generator eeschema)
    (lib_symbols (symbol "x:D" (property "Reference" "D" (at 0 0 0)) (symbol "D_1_1" ${PIN(1)} ${PIN(2)})))
    (symbol (lib_id "x:D") (at 10 10 0) (unit 1) (uuid "d1")
      (property "Reference" "D1" (at 0 0 0)) (property "Value" ${quoted(aValue)} (at 0 0 0))
      ${Object.entries(aFields)
        .map(([k, v]) => `(property "${k}" ${quoted(v)} (at 0 0 0))`)
        .join('\n')}))`;
  const schematic = LoadSchematic(
    '/spice_netlists/legacy_laser_driver/x.kicad_sch',
    project,
    () => text,
  )!;
  const symbol = [...schematic.RootScreen()!.Items().OfType(KICAD_T.SCH_SYMBOL_T)][0] as SCH_SYMBOL;

  return Object.fromEntries(symbol.GetFields().map((f) => [f.GetName(), f.GetText()]));
}

describe('MigrateSimModel', () => {
  it('8.0RC1 random sources: NORMAL is GAUSSIAN, dt is ts, unset min and max go', () => {
    const f = migrated('x', {
      'Sim.Device': 'V',
      'Sim.Type': 'RANDNORMAL',
      'Sim.Params': 'min=0 max=0 dt=1u offset=2',
    });
    expect(f['Sim.Type']).toBe('RANDGAUSSIAN');
    expect(f['Sim.Params']).toBe('ts=1u offset=2');
  });

  it('a library model named in the Value field leaves ${SIM.NAME} there', () => {
    const f = migrated('LASER', {
      Spice_Primitive: 'D',
      Spice_Netlist_Enabled: 'Y',
      Spice_Lib_File: 'laser.lib',
    });
    expect(f).toMatchObject({
      Value: '${SIM.NAME}',
      'Sim.Library': 'laser.lib',
      'Sim.Name': 'LASER',
    });
  });

  it('a node sequence that is not a number reads as pin 1, as ToLong leaves it', () => {
    const f = migrated('DMOD', {
      Spice_Primitive: 'D',
      Spice_Node_Sequence: '2,x',
    });
    expect(f['Sim.Pins']).toBe('2=1 1=2');
  });
});
