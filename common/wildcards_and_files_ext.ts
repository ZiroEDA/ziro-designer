// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The strings in the file chooser's type combo.
 *
 * `common/wildcards_and_files_ext.cpp`. KiCad never writes one of these by
 * hand either: every wxFileDialog asks `FILEEXT::SomethingWildcard()`, which
 * builds the label from a translated noun phrase and the extension list, so
 * `KiCad project files (*.kicad_pro)` reads the same in all 93 of them.
 *
 * Ported the same way round — {@link fileFilter} is `AddFileExtListToFilter`
 * (`:85`), and each exported filter below is one `FILEEXT::` function — so a
 * caller names the filter it wants rather than typing a label. The alternative
 * is 93 chances to write `Kicad Project Files (*.kicad_pro)` with the wrong
 * capitalisation.
 *
 * Only the wildcards that have a caller are here. Adding one means reading its
 * function in that file, not guessing at its wording.
 */

import type { ChooserFilter } from '@ziroeda/wx/filedlg.js';
import { _HKI } from '@ziroeda/include/i18n_utility.js';

/**
 * `AddFileExtListToFilter`, which is where the ` (*.a; *.b)` suffix comes
 * from.
 *
 * The separator is `; ` (`:102`). An empty extension list is upstream's "all
 * files" case, which on this platform is `*.*`; here it is the empty list,
 * because the chooser filters by extension rather than by matching a pattern.
 */
export function fileFilter(label: string, extensions: readonly string[]): ChooserFilter {
  if (extensions.length === 0) return { label: `${label} (*)`, extensions: [] };
  return {
    label: `${label} (${extensions.map((e) => `*.${e}`).join('; ')})`,
    extensions,
  };
}

/** `FILEEXT::AllFilesWildcard` (`:234`). */
export const allFilesWildcard = (): ChooserFilter => fileFilter('All files', []);

/** `FILEEXT::ProjectFileWildcard` (`:247`). */
export const projectFileWildcard = (): ChooserFilter =>
  fileFilter('KiCad project files', ['kicad_pro']);

/** `FILEEXT::LegacyProjectFileWildcard` (`:253`). */
export const legacyProjectFileWildcard = (): ChooserFilter =>
  fileFilter('KiCad legacy project files', ['pro']);

/** `FILEEXT::AllProjectFilesWildcard` (`:260`). */
export const allProjectFilesWildcard = (): ChooserFilter =>
  fileFilter('All KiCad project files', ['kicad_pro', 'pro']);

/**
 * What Open Existing Project offers, in upstream's order.
 *
 * `KICAD_MANAGER_CONTROL::openProject` joins exactly these three with `|`
 * (`kicad/tools/kicad_manager_control.cpp:488-490`), so the combo opens on
 * "All KiCad project files" — the first entry is the one wx selects.
 */
export const OPEN_PROJECT_FILTERS: readonly ChooserFilter[] = [
  allProjectFilesWildcard(),
  projectFileWildcard(),
  legacyProjectFileWildcard(),
];

/**
 * What the "New Project Folder" dialog offers.
 *
 * The window `KICAD_MANAGER_CONTROL::NewProject` puts up after the template
 * selector passes one wildcard and no more:
 *
 *     wxFileDialog dlg( m_frame, title, default_dir, wxEmptyString,
 *                       FILEEXT::ProjectFileWildcard(),
 *                       wxFD_SAVE | wxFD_OVERWRITE_PROMPT );
 *
 * (`kicad/tools/kicad_manager_control.cpp:281-285`). A new project is a
 * `.kicad_pro` and nothing else, so there is no "all project files" entry and
 * no legacy `.pro` - you cannot create one of those.
 */
export const NEW_PROJECT_FOLDER_FILTERS: readonly ChooserFilter[] = [projectFileWildcard()];

/** `FILEEXT::DrillFileWildcard` (`:406-410`). `DrillFileExtension` is "drl". */
export const drillFileWildcard = (): ChooserFilter =>
  fileFilter('Drill files', ['drl', 'nc', 'xnc', 'txt']);

/**
 * `FILEEXT::DrawingSheetFileWildcard` (`wildcards_and_files_ext.cpp:390-394`):
 * "Drawing sheet files" over the one `kicad_wks` extension.
 */
/**
 * `FILEEXT::KiCadSchematicFileWildcard` (wildcards_and_files_ext.cpp:281-285).
 */
export const kicadSchematicWildcard = (): ChooserFilter =>
  fileFilter('KiCad s-expression schematic files', ['kicad_sch']);

/** `FILEEXT::FootprintAssignmentFileWildcard` (wildcards_and_files_ext.cpp:398-402). */
export const footprintAssignmentWildcard = (): ChooserFilter =>
  fileFilter('KiCad symbol footprint link files', ['cmp']);

/** `FILEEXT::PcbFileWildcard` (:356-360). */
export const kicadPcbWildcard = (): ChooserFilter =>
  fileFilter('KiCad printed circuit board files', ['kicad_pcb']);

/** `FILEEXT::KiCadSymbolLibFileWildcard` (:240-244). */
export const kicadSymbolLibWildcard = (): ChooserFilter =>
  fileFilter('KiCad symbol library files', ['kicad_sym']);

/** `FILEEXT::KiCadFootprintLibPathWildcard` (:369-373). */
export const kicadFootprintLibWildcard = (): ChooserFilter =>
  fileFilter('KiCad footprint library paths', ['pretty']);

/** `FILEEXT::KiCadFootprintLibFileWildcard` (`:363-366`): one `.kicad_mod` file, not a `.pretty`. */
export const kicadFootprintFileWildcard = (): ChooserFilter =>
  fileFilter('KiCad footprint files', ['kicad_mod']);

/** `FILEEXT::ImageFileWildcard` (`:585-588`). */
export const imageFileWildcard = (): ChooserFilter =>
  fileFilter('Image files', ['png', 'jpg', 'jpeg', 'bmp', 'gif']);

/** `FILEEXT::PSFileWildcard` (`:443-446`). */
export const psFileWildcard = (): ChooserFilter => fileFilter('PostScript files', ['ps']);

export const drawingSheetWildcard = (): ChooserFilter =>
  fileFilter('Drawing sheet files', ['kicad_wks']);

/** `FILEEXT::EquFileWildcard` (`:515-518`) — what
 *  `DIALOG_CONFIG_EQUFILES::OnAddFiles` opens its wxFileDialog with. */
export const equFileWildcard = (): ChooserFilter =>
  fileFilter('Symbol footprint association files', ['equ']);

/** `FILEEXT::ZipFileWildcard` (`:521-524`). */
export const zipFileWildcard = (): ChooserFilter => fileFilter('Zip file', ['zip']);

/** `FILEEXT::ReportFileWildcard()`: "Report files" on `ReportFileExtension`, rpt. */
export const reportFileWildcard = (): ChooserFilter => fileFilter('Report files', ['rpt']);

/** `FILEEXT::IpcD356FileWildcard()` (`:559-563`) on `IpcD356FileExtension`, d356. */
export const ipcD356FileWildcard = (): ChooserFilter =>
  fileFilter('IPC-D-356 Test Files', ['d356']);

/**
 * `FILEEXT::FootprintAssignmentFileWildcard()` (`:398-402`) on
 * `FootprintAssignmentFileExtension`, cmp: the cvpcb symbol to footprint link file.
 */
export const footprintAssignmentFileWildcard = (): ChooserFilter =>
  fileFilter('KiCad symbol footprint link files', ['cmp']);

/** `FILEEXT::GencadFileWildcard()` (`:527-530`) on `GencadFileExtension`, cad. */
export const gencadFileWildcard = (): ChooserFilter =>
  fileFilter('GenCAD 1.4 board files', ['cad']);

/** `FILEEXT::CsvFileWildcard()`: "CSV Files" on `CsvFileExtension`, csv. */
export const csvFileWildcard = (): ChooserFilter => fileFilter('CSV Files', [CsvFileExtension]);

/** `FILEEXT::CsvTsvFileWildcard()`: "CSV/TSV Files" on `CsvFileExtension` and `TsvFileExtension`. */
export const csvTsvFileWildcard = (): ChooserFilter =>
  fileFilter('CSV/TSV Files', [CsvFileExtension, TsvFileExtension]);

/** `FILEEXT::WorkbookFileExtension` */
export const WorkbookFileExtension = 'wbk';

/** `FILEEXT::WorkbookFileWildcard()` (`:566-570`): the simulator's workbook. */
export const workbookFileWildcard = (): ChooserFilter =>
  fileFilter('Workbook file', [WorkbookFileExtension]);

/** `FILEEXT::JsonFileWildcard()`: "Json files" on `JsonFileExtension`, json. */
export const jsonFileWildcard = (): ChooserFilter => fileFilter('Json files', ['json']);

/** `FILEEXT::GerberJobFileWildcard` (`:539-542`). The extension is "gbrjob". */
export const gerberJobFileWildcard = (): ChooserFilter => fileFilter('Gerber job file', ['gbrjob']);

/**
 * Open Autodetected File(s).
 *
 *     return LoadFileOrShowDialog( aFileName, FILEEXT::AllFilesWildcard(),
 *                                  _( "Open Autodetected File(s)" ), 2 );
 *                                          gerbview/files.cpp:200-205
 *
 * ONE filter, and it is All files — autodetection is the whole point of the
 * entry, so narrowing it would defeat it. Ours offered the Gerber list here,
 * which is both the wrong set and the wrong idea.
 */
export const GERBVIEW_AUTODETECT_FILTERS: readonly ChooserFilter[] = [allFilesWildcard()];

/**
 * Open Gerber File(s) — `GERBVIEW_FRAME::LoadGerberFiles`
 * (`gerbview/files.cpp:208-247`), which builds fourteen entries by hand and
 * ends with All files.
 *
 * The first entry is upstream's `g*` catch-all, and its comment says why:
 * "Mainly internal copper layers do not have specific extension, and filenames
 * are like *.g1, *.g2 *.gb1 ...". The LABEL is that verbatim, because a label
 * is data. The extension list behind it cannot be — a browser file picker
 * matches literal extensions and has no glob — so it carries the concrete
 * `g*` names GerbView's own special entries below enumerate, plus the numbered
 * ones that comment names. A file with an extension outside that set is still
 * reachable through the All files entry at the end, exactly as on a platform
 * where the glob fails to match.
 */
export const GERBVIEW_GERBER_FILTERS: readonly ChooserFilter[] = [
  {
    label: 'Gerber files (*.g*; *.pho)',
    extensions: [
      'gbr',
      'gbx',
      'gtl',
      'gbl',
      'gbs',
      'gts',
      'gbo',
      'gto',
      'gbp',
      'gtp',
      'gko',
      'gpt',
      'gpb',
      'gm1',
      'gm2',
      'gm3',
      'gm4',
      'gm5',
      'gm6',
      'gm7',
      'gm8',
      'gm9',
      'g1',
      'g2',
      'g3',
      'g4',
      'g5',
      'g6',
      'g7',
      'g8',
      'g9',
      'gb1',
      'gb2',
      'gb3',
      'gt1',
      'gt2',
      'gt3',
      'pho',
    ],
  },
  fileFilter(_HKI('Top layer'), ['gtl']),
  fileFilter(_HKI('Bottom layer'), ['gbl']),
  fileFilter(_HKI('Bottom solder resist'), ['gbs']),
  fileFilter(_HKI('Top solder resist'), ['gts']),
  fileFilter(_HKI('Bottom overlay'), ['gbo']),
  fileFilter(_HKI('Top overlay'), ['gto']),
  fileFilter(_HKI('Bottom paste'), ['gbp']),
  fileFilter(_HKI('Top paste'), ['gtp']),
  fileFilter(_HKI('Keep-out layer'), ['gko']),
  fileFilter(_HKI('Mechanical layers'), [
    'gm1',
    'gm2',
    'gm3',
    'gm4',
    'gm5',
    'gm6',
    'gm7',
    'gm8',
    'gm9',
  ]),
  fileFilter(_HKI('Top Pad Master'), ['gpt']),
  fileFilter(_HKI('Bottom Pad Master'), ['gpb']),
  allFilesWildcard(),
];

/**
 * Open NC (Excellon) Drill File(s) — `GERBVIEW_FRAME::LoadExcellonFiles`
 * (`gerbview/files.cpp:250-258`): the drill wildcard, then All files.
 */
export const GERBVIEW_DRILL_FILTERS: readonly ChooserFilter[] = [
  drillFileWildcard(),
  allFilesWildcard(),
];

/**
 * Open Gerber Job File — `GERBVIEW_FRAME::LoadGerberJobFile`
 * (`gerbview/job_file_reader.cpp:190-195`). One filter and NO All files entry,
 * unlike the two above; that asymmetry is upstream's.
 */
export const GERBVIEW_JOB_FILTERS: readonly ChooserFilter[] = [gerberJobFileWildcard()];

/**
 * Open Zip File — `GERBVIEW_FRAME::LoadZipArchiveFile`
 * (`gerbview/files.cpp:660-663`). One filter, again with no All files.
 */
export const GERBVIEW_ZIP_FILTERS: readonly ChooserFilter[] = [zipFileWildcard()];

/** `FILEEXT::KiCadDesignBlockLibPathExtension` (:192): a design block library, a directory. [data] */
export const KiCadDesignBlockLibPathExtension = 'kicad_blocks';
/** `FILEEXT::KiCadDesignBlockPathExtension` (:193): one design block, a directory. [data] */
export const KiCadDesignBlockPathExtension = 'kicad_block';
/** `FILEEXT::KiCadSchematicFileExtension`. [data] */
export const KiCadSchematicFileExtension = 'kicad_sch';

/** `FILEEXT::KiCadSymbolLibFileExtension`. [data] */
export const KiCadSymbolLibFileExtension = 'kicad_sym';

/** `FILEEXT::SVGFileExtension` (:174). [data] */
export const SVGFileExtension = 'svg';

/** `FILEEXT::LegacySymbolLibFileExtension`. [data] */
export const LegacySymbolLibFileExtension = 'lib';
/** `FILEEXT::KiCadPcbFileExtension`. [data] */
export const KiCadPcbFileExtension = 'kicad_pcb';
/** `FILEEXT::KiCadFootprintFileExtension`. [data] */
export const KiCadFootprintFileExtension = 'kicad_mod';
/** `FILEEXT::JsonFileExtension`. [data] */
export const JsonFileExtension = 'json';
/** `FILEEXT::CsvFileExtension`. [data] */
export const CsvFileExtension = 'csv';
/** `FILEEXT::TsvFileExtension`. [data] */
export const TsvFileExtension = 'tsv';

/** `FILEEXT::KiCadDesignBlockLibPathWildcard` (:383-387). */
export const kicadDesignBlockLibPathWildcard = (): ChooserFilter =>
  fileFilter('KiCad design block library paths', [KiCadDesignBlockLibPathExtension]);

/** `FILEEXT::AltiumProjectFilesWildcard` (`wildcards_and_files_ext.cpp:288-291`). */
export const altiumProjectFilesWildcard = (): ChooserFilter =>
  fileFilter('Altium Project files', ['PrjPcb']);

/** `FILEEXT::CadstarArchiveFilesWildcard` (`:294-297`). */
export const cadstarArchiveFilesWildcard = (): ChooserFilter =>
  fileFilter('CADSTAR Archive files', ['csa', 'cpa']);

/** `FILEEXT::EagleFilesWildcard` (`:300-303`). */
export const eagleFilesWildcard = (): ChooserFilter =>
  fileFilter('Eagle XML files', ['sch', 'brd']);

/** `FILEEXT::PADSProjectFilesWildcard` (`:306-309`). */
export const padsProjectFilesWildcard = (): ChooserFilter =>
  fileFilter('PADS ASCII files', ['asc', 'txt']);

/** `FILEEXT::GedaProjectFilesWildcard` (`:312-315`). */
export const gedaProjectFilesWildcard = (): ChooserFilter =>
  fileFilter('gEDA / Lepton EDA project files', ['prj', 'sch', 'pcb']);

/** `FILEEXT::EasyEdaArchiveWildcard` (`:344-347`). */
export const easyEdaArchiveWildcard = (): ChooserFilter =>
  fileFilter('EasyEDA (JLCEDA) Std backup archive', ['zip']);

/** `FILEEXT::EasyEdaProFileWildcard` (`:350-353`). */
export const easyEdaProFileWildcard = (): ChooserFilter =>
  fileFilter('EasyEDA (JLCEDA) Pro files', ['epro', 'zip']);

/** `FILEEXT::CadstarSchematicFileExtension` (:140). [data] */
export const CadstarSchematicFileExtension = 'csa';

/** `FILEEXT::CadstarPartsLibraryFileExtension` (:141). [data] */
export const CadstarPartsLibraryFileExtension = 'lib';
