// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * NETLIST_EXPORTER_SPICE_MODEL (netlist_exporter_spice_model.ts) against `kicad-cli sch export
 * netlist --format spicemodel`, whole file, for three single-sheet designs in qa/data/eeschema -
 * the same designs netlist_formats_oracle.test.ts holds to the other five formats. KiCad's own
 * simulation projects are in netlist_exporter_spice_oracle.test.ts.
 */
import { readFileSync } from 'node:fs';
import { WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { loadProjectSchematic } from '@ziroeda/eeschema/cross-probing.js';
import { WriteNetListText } from '@ziroeda/eeschema/netlist_exporters/netlist_generator.js';
import { describe, expect, it } from 'vitest';

const DATA = new URL('../../data/eeschema/netlist_oracle/', import.meta.url).pathname;

describe('kicad-cli --format spicemodel', () => {
  it.each([
    'issue16003/untitled',
    'issue16003/untitled2',
    'issue14657/issue14657_2',
  ])('%s matches byte for byte', (name) => {
    const file = `${name.split('/')[1]}.kicad_sch`;
    const schematic = loadProjectSchematic(
      [{ name: file, text: readFileSync(`${DATA}${name}.kicad_sch`, 'utf8') }],
      file,
    )!;
    // kicad-cli ran on sheets with no .kicad_pro beside them, so GetProjectName() was empty.
    schematic.Project().setProjectFullName('');
    const reporter = new WX_STRING_REPORTER();
    const [out] = WriteNetListText('spicemodel', schematic, file, undefined, 0, reporter);

    expect(reporter.GetMessages()).toBe('');
    expect(out!.text).toBe(readFileSync(`${DATA}${name}.kicad-cli.spicemodel.net`, 'utf8'));
  });
});
