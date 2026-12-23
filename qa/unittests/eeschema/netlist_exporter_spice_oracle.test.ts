// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * NETLIST_EXPORTER_SPICE and NETLIST_EXPORTER_SPICE_MODEL against `kicad-cli sch export netlist
 * --format spice|spicemodel` (10.0.6), whole files, over KiCad's own spice_netlists projects:
 * every device type, library and subcircuit models, XSPICE, directives, legacy fields. The
 * expected files have the folder they were made in replaced by /spice_netlists, where the
 * projects are mounted here.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  type COMMON_SETTINGS_LIKE,
  PGM_BASE,
  SETTINGS_MANAGER,
  SetPgm,
} from '@ziroeda/common/pgm_base.js';
import { PROJECT } from '@ziroeda/common/project.js';
import { PROJECT_FILE } from '@ziroeda/common/project/project_file.js';
import { WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { InitializeEnvironment } from '@ziroeda/common/settings/common_settings.js';
import { ENV_VAR_MAP } from '@ziroeda/common/settings/environment.js';
import { LoadSchematic } from '@ziroeda/eeschema/eeschema_helpers.js';
import { OPTION_SIM_COMMAND } from '@ziroeda/eeschema/netlist_exporters/netlist_exporter_spice.js';
import { WriteNetListText } from '@ziroeda/eeschema/netlist_exporters/netlist_generator.js';
import { MountStockSimModels } from '@ziroeda/eeschema/sim/simulation_spice_sp.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem, wxReadFileSync } from '@ziroeda/wx/filefn.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DIR = resolve(__dirname, '../../data/eeschema/spice_netlists');
let unmount = (): void => {};

const walk = (aDir: string): string[] =>
  readdirSync(aDir).flatMap((f) =>
    statSync(join(aDir, f)).isDirectory() ? walk(join(aDir, f)) : [join(aDir, f)],
  );

beforeAll(() => {
  // KiCad's variables as the program sets them at startup: a library is named through one.
  const env = { vars: new ENV_VAR_MAP() };
  const pgm = new PGM_BASE(
    { m_Env: env } as unknown as COMMON_SETTINGS_LIKE,
    new SETTINGS_MANAGER(),
  );
  InitializeEnvironment(env);
  pgm.loadCommonSettings();
  SetPgm(pgm);
  const fs = new MEMORY_FILESYSTEM();
  for (const f of walk(DIR)) fs.Write(relative(DIR, f), readFileSync(f));
  unmount = wxMountFileSystem('/spice_netlists', fs);
});
afterAll(() => {
  unmount();
  SetPgm(null);
});

function exportNetlist(aName: string, aFormat: 'spice' | 'spicemodel') {
  const base = join(DIR, aName, aName);
  const project = new PROJECT();
  const pro = `/spice_netlists/${aName}/${aName}.kicad_pro`;
  project.setProjectFullName(pro);
  const projectFile = new PROJECT_FILE(pro);
  project.setProjectFile(projectFile);
  if (existsSync(`${base}.kicad_pro`))
    projectFile.LoadFromFile(JSON.parse(readFileSync(`${base}.kicad_pro`, 'utf8')));

  const schematic = LoadSchematic(
    `/spice_netlists/${aName}/${aName}.kicad_sch`,
    project,
    (path) => {
      const real = path.replace('/spice_netlists', DIR);
      return existsSync(real) ? readFileSync(real, 'utf8') : null;
    },
  )!;
  const reporter = new WX_STRING_REPORTER();
  const [file] = WriteNetListText(
    aFormat,
    schematic,
    aName,
    undefined,
    aFormat === 'spice' ? OPTION_SIM_COMMAND : 0,
    reporter,
  );
  return { text: file!.text, messages: reporter.GetMessages() };
}

const NAMES = readdirSync(DIR).filter((d) => !['libraries', 'oracle'].includes(d));

describe.each(['spice', 'spicemodel'] as const)('kicad-cli --format %s', (format) => {
  it.each(NAMES)('%s', (name) => {
    expect(exportNetlist(name, format).text).toBe(
      readFileSync(join(DIR, 'oracle', `${name}.${format}`), 'utf8'),
    );
  });
});

// generic_opamp_bip names ${KICAD7_SYMBOL_DIR}/Simulation_SPICE.sp, which KiCad installs with its
// symbol libraries: nothing mounts it here, so it is the copy the simulator brings.
it.runIf(existsSync('/usr/share/kicad/symbols/Simulation_SPICE.sp'))(
  "the stock simulation models are the installed KiCad's, byte for byte",
  () => {
    MountStockSimModels();
    expect(
      Buffer.from(wxReadFileSync('/usr/share/kicad/symbols/Simulation_SPICE.sp')!).toString(),
    ).toBe(readFileSync('/usr/share/kicad/symbols/Simulation_SPICE.sp', 'utf8'));
  },
);
