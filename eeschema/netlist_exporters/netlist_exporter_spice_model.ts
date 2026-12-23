// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/netlist_exporters/netlist_exporter_spice_model.{h,cpp}`
 * (`NETLIST_EXPORTER_SPICE_MODEL`): the SPICE netlist as a `.subckt` named after the project, its
 * hierarchical labels the ports.
 */
import type { Reporter } from '@ziroeda/common/reporter.js';
import type { OUTPUTFORMATTER } from '@ziroeda/common/richio.js';
import { KICAD_T } from '@ziroeda/core/typeinfo.js';
import { LABEL_FLAG_SHAPE, type SCH_LABEL_BASE } from '../sch_label.js';
import { NETLIST_EXPORTER_SPICE } from './netlist_exporter_spice.js';

interface PORT_INFO {
  name: string;
  dir: LABEL_FLAG_SHAPE;
}

const PORT_DIR: Partial<Record<LABEL_FLAG_SHAPE, string>> = {
  [LABEL_FLAG_SHAPE.L_INPUT]: 'input',
  [LABEL_FLAG_SHAPE.L_OUTPUT]: 'output',
  [LABEL_FLAG_SHAPE.L_BIDI]: 'inout',
  [LABEL_FLAG_SHAPE.L_TRISTATE]: 'tristate',
  [LABEL_FLAG_SHAPE.L_UNSPECIFIED]: 'passive',
};

export class NETLIST_EXPORTER_SPICE_MODEL extends NETLIST_EXPORTER_SPICE {
  private readonly m_ports = new Map<string, PORT_INFO>();

  protected override WriteHead(aFormatter: OUTPUTFORMATTER, _aNetlistOptions: number): void {
    aFormatter.Print(0, '*\n');
    aFormatter.Print(0, '\n');
    aFormatter.Print(0, `.subckt ${this.m_schematic.Project().GetProjectName()}\n`);

    // A std::map upstream: by net name
    for (const [, port] of [...this.m_ports].sort(([a], [b]) => (a < b ? -1 : 1))) {
      aFormatter.Print(0, `+       ${port.name} ; ${PORT_DIR[port.dir] ?? ''}\n`);
    }

    aFormatter.Print(0, '\n\n');
  }

  protected override WriteTail(aFormatter: OUTPUTFORMATTER, _aNetlistOptions: number): void {
    aFormatter.Print(0, '\n.ends\n');
  }

  override ReadSchematicAndLibraries(aNetlistOptions: number, aReporter: Reporter): boolean {
    this.readPorts(aNetlistOptions);

    return super.ReadSchematicAndLibraries(aNetlistOptions, aReporter);
  }

  protected override GenerateItemPinNetName(
    aNetName: string,
    aNcCounter: { value: number },
  ): string {
    return super.GenerateItemPinNetName(this.m_ports.get(aNetName)?.name ?? aNetName, aNcCounter);
  }

  private readPorts(aNetlistOptions: number): void {
    for (const sheet of this.BuildSheetList(aNetlistOptions)) {
      for (const item of sheet.LastScreen()?.Items().OfType(KICAD_T.SCH_HIER_LABEL_T) ?? []) {
        const label = item as unknown as SCH_LABEL_BASE;
        const conn = label.Connection(sheet);

        if (conn && !this.m_ports.has(conn.Name())) {
          this.m_ports.set(conn.Name(), {
            name: label.GetShownText(sheet, false),
            dir: label.GetShape() as unknown as LABEL_FLAG_SHAPE,
          });
        }
      }
    }
  }
}
