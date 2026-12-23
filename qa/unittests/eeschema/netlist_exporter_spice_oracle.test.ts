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
import { PGM_BASE, SETTINGS_MANAGER, SetPgm } from '@ziroeda/common/pgm_base.js';
import { PROJECT } from '@ziroeda/common/project.js';
import { PROJECT_FILE } from '@ziroeda/common/project/project_file.js';
import { WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { LoadSchematic } from '@ziroeda/eeschema/eeschema_helpers.js';
import { OPTION_SIM_COMMAND } from '@ziroeda/eeschema/netlist_exporters/netlist_exporter_spice.js';
import { WriteNetListText } from '@ziroeda/eeschema/netlist_exporters/netlist_generator.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem } from '@ziroeda/wx/filefn.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DIR = resolve(__dirname, '../../data/eeschema/spice_netlists');
let unmount = (): void => {};

const walk = (aDir: string): string[] =>
  readdirSync(aDir).flatMap((f) =>
    statSync(join(aDir, f)).isDirectory() ? walk(join(aDir, f)) : [join(aDir, f)],
  );

beforeAll(() => {
  SetPgm(new PGM_BASE(null, new SETTINGS_MANAGER()));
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
