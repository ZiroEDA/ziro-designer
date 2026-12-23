// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * KiCad's spice_netlists projects, mounted at /spice_netlists and loaded as kicad-cli loads them,
 * and NGSPICE with its engine in this process: every message goes the way it does through the
 * Worker, by structured clone.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { PGM_BASE, SETTINGS_MANAGER, SetPgm } from '@ziroeda/common/pgm_base.js';
import { PROJECT } from '@ziroeda/common/project.js';
import { PROJECT_FILE } from '@ziroeda/common/project/project_file.js';
import { LoadSchematic } from '@ziroeda/eeschema/eeschema_helpers.js';
import type { SCHEMATIC } from '@ziroeda/eeschema/schematic.js';
import type { NGSPICE_PORT } from '@ziroeda/eeschema/sim/ngspice.js';
import { NGSPICE_ENGINE } from '@ziroeda/eeschema/sim/ngspice_engine.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem } from '@ziroeda/wx/filefn.js';
import { afterAll, beforeAll } from 'vitest';

const DATA = resolve(__dirname, '../../../data/eeschema');
export const DIR = join(DATA, 'spice_netlists');

const walk = (aDir: string): string[] =>
  readdirSync(aDir).flatMap((f) =>
    statSync(join(aDir, f)).isDirectory() ? walk(join(aDir, f)) : [join(aDir, f)],
  );

export function mountSpiceProjects(): void {
  let unmount = (): void => {};

  beforeAll(() => {
    SetPgm(new PGM_BASE(null, new SETTINGS_MANAGER()));
    const unmounts = ['spice_netlists', 'sim_regressions', 'ibis'].map((dir) => {
      const fs = new MEMORY_FILESYSTEM();
      for (const f of walk(join(DATA, dir)))
        fs.Write(relative(join(DATA, dir), f), readFileSync(f));
      return wxMountFileSystem(`/${dir}`, fs);
    });
    unmount = () => {
      for (const each of unmounts) each();
    };
  });

  afterAll(() => {
    unmount();
    SetPgm(null);
  });
}

/** \a aPath without its extension: `spice_netlists/opamp/opamp`. */
function load(aPath: string): SCHEMATIC {
  const project = new PROJECT();
  const projectFile = new PROJECT_FILE(`/${aPath}.kicad_pro`);

  project.setProjectFullName(`/${aPath}.kicad_pro`);
  project.setProjectFile(projectFile);

  if (existsSync(join(DATA, `${aPath}.kicad_pro`))) {
    projectFile.LoadFromFile(JSON.parse(readFileSync(join(DATA, `${aPath}.kicad_pro`), 'utf8')));
  }

  return LoadSchematic(`/${aPath}.kicad_sch`, project, (path) => {
    const real = join(DATA, path);
    return existsSync(real) ? readFileSync(real, 'utf8') : null;
  })!;
}

export const loadSpiceProject = (aName: string): SCHEMATIC =>
  load(`spice_netlists/${aName}/${aName}`);

export const loadIbisProject = (aName: string): SCHEMATIC => load(`ibis/${aName}`);

export const loadRegression = (aName: string): SCHEMATIC => load(`sim_regressions/${aName}`);

export function enginePort(): NGSPICE_PORT {
  const port: NGSPICE_PORT = {
    onmessage: null,
    onerror: null,
    postMessage: (request) => engine.Ask(structuredClone(request)),
    terminate: () => {
      port.onmessage = null;
      engine.Ask({ t: 'halt', id: -1 });
    },
  };
  const engine = new NGSPICE_ENGINE((message, transfer) => {
    const data = structuredClone(message, { transfer: transfer ?? [] });
    setImmediate(() => port.onmessage?.({ data }));
  }, setImmediate);

  return port;
}
