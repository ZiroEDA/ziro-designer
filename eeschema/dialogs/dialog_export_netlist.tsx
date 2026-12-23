// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * Export Netlist dialog. Counterpart: `eeschema/dialogs/dialog_export_netlist.cpp`
 * (DIALOG_EXPORT_NETLIST), a notebook with one page per exporter — the seven
 * built-in ones upstream installs, in its order; each page has an Export
 * Netlist button that writes the file.
 * Allegro is the exception to "one page, one file": it is a netlist plus a
 * sibling `devices/` directory of package definitions. With a project sink each
 * file lands in its own place; without one a browser download cannot create a
 * folder, so the set goes out as a `.zip` rather than as names with the slashes
 * flattened out of them.
 *
 * (Custom command-line generators are a desktop-only feature and omitted.)
 */

import { useState, type JSX } from 'react';
import { strToU8, zipSync } from 'fflate';
import { RPT_SEVERITY_ACTION, RPT_SEVERITY_ERROR, type ReportLine } from '@ziroeda/common';
import { WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { RPT_SEVERITY_ALL } from '@ziroeda/common/widgets/wx_html_report_panel.js';
import type { NETLIST_LIBRARY_URI } from '../netlist_exporters/netlist_exporter_xml.js';
import {
  OPTION_CUR_SHEET_AS_ROOT,
  OPTION_SAVE_ALL_CURRENTS,
  OPTION_SAVE_ALL_DISSIPATIONS,
  OPTION_SAVE_ALL_EVENTS,
  OPTION_SAVE_ALL_VOLTAGES,
  OPTION_SIM_COMMAND,
} from '../netlist_exporters/netlist_exporter_spice.js';
import { type NetlistFormat, WriteNetListText } from '../netlist_exporters/netlist_generator.js';
import type { SCHEMATIC } from '../schematic.js';
import { DIALOG_EXPORT_NETLIST_BASE } from './dialog_export_netlist_base.js';
import { _ } from '@ziroeda/wx/translation.js';
import { _HKI } from '@ziroeda/include/i18n_utility.js';

interface Props {
  /** `m_editFrame->Schematic()`. */
  schematic: SCHEMATIC;
  /** Where the symbol libraries the netlist names are kept (the `sym-lib-table`). */
  symbolLibraryUri?: NETLIST_LIBRARY_URI;
  /** Suggested output base name (sheet/project name, no extension). */
  baseName: string;
  /**
   * Hand the netlist to the App, which downloads it, as plotting does. When
   * absent the dialog streams the download itself.
   */
  onOutputFile?: (path: string, bytes: Uint8Array, mime: string) => void;
  onClose: () => void;
}

// The constructor's page order and titles, each with the label its Install* adds
// (dialog_export_netlist.cpp:270-297, 345-401).
const TABS: { id: NetlistFormat; label: string; ext: string; note: string }[] = [
  { id: 'kicadxml', label: 'KiCad', ext: 'xml', note: _HKI('Export netlist in KiCad format') },
  {
    id: 'orcadpcb2',
    label: 'OrcadPCB2',
    ext: 'net',
    note: _HKI('Export netlist in OrcadPCB2 format'),
  },
  // A netlist plus a devices/ folder of package definitions; see doExport.
  { id: 'allegro', label: 'Allegro', ext: 'txt', note: _HKI('Export netlist in Allegro format') },
  { id: 'cadstar', label: 'CadStar', ext: 'frp', note: _HKI('Export netlist in CadStar format') },
  { id: 'pads', label: 'PADS', ext: 'asc', note: _HKI('Export netlist in PADS format') },
  { id: 'spice', label: 'SPICE', ext: 'cir', note: _HKI('Export netlist in SPICE format') },
  {
    // `InstallPageSpiceModel`. Its type has no `FilenamePrms` case, so upstream's save dialog
    // proposes the bare project name under the all-files filter - no extension.
    id: 'spicemodel',
    label: 'SPICE Model',
    ext: '',
    note: _HKI('Export netlist as a SPICE .subckt model'),
  },
];

export function DialogExportNetlist({
  schematic,
  symbolLibraryUri,
  baseName,
  onOutputFile,
  onClose,
}: Props): JSX.Element {
  // Project-relative output folder; '' is the project's own folder, matching
  // the Plot dialog's "Output directory".
  const [outputDir, setOutputDir] = useState('');
  const [messages, setMessages] = useState<readonly ReportLine[]>([]);
  const [severities, setSeverities] = useState<number>(RPT_SEVERITY_ALL);
  const report = (message: string, severity: number): void =>
    setMessages((prev) => [...prev, { message, severity, location: 'body' }]);
  const [tab, setTab] = useState<NetlistFormat>('kicadxml');
  // The Spice page's options (DIALOG_EXPORT_NETLIST's spice checkboxes).
  const [saveAllVoltages, setSaveAllVoltages] = useState(false);
  const [saveAllCurrents, setSaveAllCurrents] = useState(false);
  const [saveAllDissipations, setSaveAllDissipations] = useState(false);
  // m_CurSheetAsRoot, one per page that has it.
  const [curSheetAsRoot, setCurSheetAsRoot] = useState<Partial<Record<NetlistFormat, boolean>>>({});
  const [saveAllEvents, setSaveAllEvents] = useState(false);
  const active = TABS.find((t) => t.id === tab)!;

  const doExport = (): void => {
    // Allegro is the one format that is not a single file: a netlist plus a
    // sibling devices/ directory of package definitions. Through the App's sink
    // the set downloads as one zip with its folders (output_downloads.ts);
    // without one the dialog zips it itself, rather than flattening the slashes
    // out of the names.
    if (tab === 'allegro') {
      const filename = `${baseName}.${active.ext}`;
      const files = WriteNetListText('allegro', schematic, filename);
      if (onOutputFile) {
        for (const f of files) {
          const path = outputDir ? `${outputDir}/${f.path}` : f.path;
          onOutputFile(path, new TextEncoder().encode(f.text), 'text/plain');
          report(`Netlist written to '${path}'.`, RPT_SEVERITY_ACTION);
        }
      } else {
        const entries: Record<string, Uint8Array> = {};
        for (const f of files) entries[f.path] = strToU8(f.text);
        const zip = `${baseName}-allegro.zip`;
        const url = URL.createObjectURL(new Blob([zipSync(entries)], { type: 'application/zip' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = zip;
        a.click();
        URL.revokeObjectURL(url);
        report(`Netlist downloaded as '${zip}'.`, RPT_SEVERITY_ACTION);
      }
      onClose();
      return;
    }

    const reporter = new WX_STRING_REPORTER();
    // DIALOG_EXPORT_NETLIST::TransferDataFromWindow: only the Spice page has save options, and
    // only the two Spice pages a sheet to start from.
    let options = 0;
    if (tab === 'spice') {
      options = OPTION_SIM_COMMAND;
      if (saveAllVoltages) options |= OPTION_SAVE_ALL_VOLTAGES;
      if (saveAllCurrents) options |= OPTION_SAVE_ALL_CURRENTS;
      if (saveAllDissipations) options |= OPTION_SAVE_ALL_DISSIPATIONS;
      if (saveAllEvents) options |= OPTION_SAVE_ALL_EVENTS;
    }
    if (curSheetAsRoot[tab]) options |= OPTION_CUR_SHEET_AS_ROOT;
    const text = WriteNetListText(tab, schematic, baseName, symbolLibraryUri, options, reporter)[0]!
      .text;
    const mime = tab === 'kicadxml' ? 'application/xml' : 'text/plain';
    const filename = active.ext === '' ? baseName : `${baseName}.${active.ext}`;
    // The netlist is downloaded through the App's sink, as a plot is; without one, directly.
    if (onOutputFile) {
      const path = outputDir ? `${outputDir}/${filename}` : filename;
      onOutputFile(path, new TextEncoder().encode(text), mime);
      report(`Netlist written to '${path}'.`, RPT_SEVERITY_ACTION);
    } else {
      const url = URL.createObjectURL(new Blob([text], { type: mime }));
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      report(`Netlist downloaded as '${filename}'.`, RPT_SEVERITY_ACTION);
    }
    // Spice errors are worth reading, so they go to the panel and the dialog
    // stays open to show them.
    for (const line of reporter.lines) report(line.message, RPT_SEVERITY_ERROR);
    if (!reporter.HasMessage()) onClose();
  };

  const check = (label: string, title: string, value: boolean, set: (v: boolean) => void) => ({
    label,
    title,
    value,
    onChange: set,
  });

  const curSheetAsRootCheck = (page: NetlistFormat) => ({
    ...check(
      _('Use current sheet as root'),
      _('Export netlist only for the current sheet'),
      curSheetAsRoot[page] ?? false,
      (v) => setCurSheetAsRoot((prev) => ({ ...prev, [page]: v })),
    ),
    grow: true,
  });

  return (
    <DIALOG_EXPORT_NETLIST_BASE
      m_outputPath={outputDir}
      onOutputPath={setOutputDir}
      selection={TABS.findIndex((t) => t.id === tab)}
      onPageChanged={(i) => setTab(TABS[i]!.id)}
      pages={TABS.map((t) => ({
        title: t.label,
        label: t.note,
        checks:
          t.id === 'spice'
            ? [
                curSheetAsRootCheck(t.id),
                check(
                  _('Save all voltages'),
                  _('Write a directive to save all voltages (.save all)'),
                  saveAllVoltages,
                  setSaveAllVoltages,
                ),
                check(
                  _('Save all currents'),
                  _('Write a directive to save all currents (.probe alli)'),
                  saveAllCurrents,
                  setSaveAllCurrents,
                ),
                check(
                  _('Save all power dissipations'),
                  _('Write directives to save power dissipation of all items (.probe p(<item>))'),
                  saveAllDissipations,
                  setSaveAllDissipations,
                ),
                check(
                  _('Save all digital event data'),
                  _(
                    'If not set, write a directive to prevent the saving of digital event data (esave none)',
                  ),
                  saveAllEvents,
                  setSaveAllEvents,
                ),
              ]
            : t.id === 'spicemodel'
              ? [curSheetAsRootCheck(t.id)]
              : [],
      }))}
      m_MessagesBox={{
        lines: messages,
        fileName: 'netlist-report.txt',
        visibleSeverities: severities,
        onVisibleSeveritiesChange: setSeverities,
      }}
      onOK={doExport}
      onCancel={onClose}
    />
  );
}
