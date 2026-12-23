// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/eeschema_helpers.cpp`/`.h`: `EESCHEMA_HELPERS`, the headless
 * schematic loader `kicad-cli`/Python scripting/the IPC API use to load a
 * `SCHEMATIC` outside a `SCH_EDIT_FRAME` GUI session — resolve or load the
 * project, pick a format plugin, parse the file, migrate/prune/annotate the
 * loaded sheets, then rebuild the connection graph.
 *
 * `LoadSchematic` is the load `kicad-cli` runs before `sch erc` and `sch export
 * netlist`, so it is what the kicad-cli oracles here are compared through. Not here:
 * the `SETTINGS_MANAGER` project resolution (the caller hands in the PROJECT) and the
 * legacy plugin.
 *
 * `SetSchEditFrame`'s "is the project already the live one" shortcut
 * (`s_SchEditFrame && project == &mgr.Prj()`) is not ported: it exists to
 * hand back the GUI frame's already-loaded `SCHEMATIC` instead of
 * re-parsing, and there is exactly one `SCH_EDIT_FRAME` GUI window here
 * anyway, so nothing needs a second, headless load path to short-circuit
 * against.
 */
import type { TOP_LEVEL_SHEET_INFO } from '@ziroeda/common/project/project_file.js';
import { KICAD_SCHEMATIC_FILE_EXTENSION } from '@ziroeda/common/common.js';
import { wxNormalizePath } from '@ziroeda/wx/filefn.js';
import type { PROJECT } from '@ziroeda/common/project.js';
import { SCH_CLEANUP_FLAGS, SCHEMATIC } from './schematic.js';
import { SCH_SCREENS } from './sch_screen.js';
import {
  SCH_IO_KICAD_SEXPR,
  type SCH_FILE_READER,
} from './sch_io/kicad_sexpr/sch_io_kicad_sexpr.js';
import { _ } from '@ziroeda/wx/translation.js';

/** `SCH_IO_MGR::SCH_FILE_T`, as far as `LoadSchematic`'s dispatch needs it. */
export enum SCH_FILE_T {
  SCH_KICAD = 0,
  SCH_LEGACY = 1,
}

/** `FILEEXT::LegacySchematicFileExtension` (wildcards_and_files_ext.cpp:139). */
const LEGACY_SCHEMATIC_FILE_EXTENSION = 'sch';

/**
 * `EESCHEMA_HELPERS::LoadSchematic(aFileName, aSetActive, aForceDefaultProject, …)`
 * (eeschema_helpers.cpp:49-61): which format plugin to parse `aFileName`
 * with. `.kicad_sch` is `SCH_KICAD`, `.sch` is `SCH_LEGACY`, and anything
 * else — "as fall back for any other kind" — is `SCH_LEGACY` too, exactly
 * as upstream falls back.
 */
export function chooseSchFileFormat(aFileName: string): SCH_FILE_T {
  const lower = aFileName.toLowerCase();

  if (lower.endsWith(`.${KICAD_SCHEMATIC_FILE_EXTENSION}`)) return SCH_FILE_T.SCH_KICAD;

  if (lower.endsWith(`.${LEGACY_SCHEMATIC_FILE_EXTENSION}`)) return SCH_FILE_T.SCH_LEGACY;

  // "as fall back for any other kind use the legacy format" (eeschema_helpers.cpp:59-60).
  return SCH_FILE_T.SCH_LEGACY;
}

/**
 * `EESCHEMA_HELPERS::LoadSchematic`'s root-sheet-name resolution
 * (eeschema_helpers.cpp:132-149): when the loaded root sheet has no name of
 * its own, find the `schematic.top_level_sheets` entry (`PROJECT_FILE`)
 * whose path matches the loaded file and use its display name; "Root"
 * ($( _( "Root" ) )) when none matches.
 *
 * @param aTopLevelSheets `project->GetProjectFile().GetTopLevelSheets()`.
 * @param aProjectDir `project->GetProjectPath()` — the project directory,
 * with its trailing separator (`PROJECT.GetProjectPath()`'s own contract).
 * @param aSchFilePath the loaded schematic file's absolute path.
 */
export function resolveRootSheetName(
  aTopLevelSheets: readonly TOP_LEVEL_SHEET_INFO[],
  aProjectDir: string,
  aSchFilePath: string,
): string {
  const wantPath = wxNormalizePath(aSchFilePath);

  for (const info of aTopLevelSheets) {
    if (info.name === '') continue;

    const candidatePath = wxNormalizePath(aProjectDir + info.filename);

    if (candidatePath === wantPath) return info.name;
  }

  return _('Root');
}

/**
 * `EESCHEMA_HELPERS::LoadSchematic( aFileName, SCH_KICAD, aSetActive, aForceDefaultProject,
 * aProject, aCalculateConnectivity )` (eeschema_helpers.cpp:68-222): read a `.kicad_sch`
 * and its hierarchy into a new `SCHEMATIC` the way `kicad-cli` does, migrate the loaded
 * sheets, and (when asked) build its `CONNECTION_GRAPH`.
 *
 * The project is the caller's (`aProject`): there is no settings manager to resolve one
 * from the file name, so a caller hands the `PROJECT` it loaded from the `.kicad_pro`
 * beside the file. Files are read through `aReadFile` (absolute path -> text), since
 * there is no disk.
 *
 * @return the schematic, or null when the root file will not load.
 */
export function LoadSchematic(
  aFileName: string,
  aProject: PROJECT,
  aReadFile: SCH_FILE_READER,
  aCalculateConnectivity = true,
): SCHEMATIC | null {
  const project = aProject;
  const pi = new SCH_IO_KICAD_SEXPR('eeschema');

  const schematic = new SCHEMATIC(project);
  schematic.CreateDefaultScreens();

  const schFile = aFileName;

  try {
    const rootSheet = pi.LoadSchematicFile(schFile, schematic, project.GetProjectPath(), aReadFile);

    schematic.SetTopLevelSheets([rootSheet]);

    // Make ${SHEETNAME} work on the root sheet until we properly support naming the root
    // sheet.  Prefer the display name from the matching schematic.top_level_sheets entry in
    // the project file so CLI/API exports show the same name the GUI does.
    if (rootSheet.GetName() === '')
      rootSheet.SetName(
        resolveRootSheetName(
          project.GetProjectFile().GetTopLevelSheets(),
          project.GetProjectPath(),
          schFile,
        ),
      );
  } catch {
    return null;
  }

  const sheetList = schematic.BuildSheetListSortedByPageNumbers();
  const screens = new SCH_SCREENS(schematic.Root());

  for (let screen = screens.GetFirst(); screen; screen = screens.GetNext())
    screen.UpdateLocalLibSymbolLinks();

  const rootScreen = schematic.RootScreen()!;

  if (rootScreen.GetFileFormatVersionAtLoad() < 20221002)
    sheetList.UpdateSymbolInstanceData(rootScreen.GetSymbolInstances());

  sheetList.UpdateSheetInstanceData(rootScreen.GetSheetInstances());

  if (rootScreen.GetFileFormatVersionAtLoad() < 20230221) screens.FixLegacyPowerSymbolMismatches();

  for (let screen = screens.GetFirst(); screen; screen = screens.GetNext())
    screen.MigrateSimModels();

  schematic.LoadVariants();

  let projectName = project.GetProjectName();

  if (projectName === '') {
    const base = schFile.slice(schFile.lastIndexOf('/') + 1);
    projectName = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
  }

  // Check must run before pruning so variant data on a stale instance path is migrated
  // onto the new instance before the orphan is removed.
  sheetList.CheckForMissingSymbolInstances(projectName);
  screens.PruneOrphanedSymbolInstances(projectName, sheetList);
  screens.PruneOrphanedSheetInstances(projectName, sheetList);

  sheetList.AnnotatePowerSymbols();

  if (sheetList.AllSheetPageNumbersEmpty()) sheetList.SetInitialPageNumbers();
  else sheetList.RepairPageNumbers();

  schematic.SetCurrentSheet(sheetList[0]!);
  schematic.ConnectionGraph().Reset();

  if (aCalculateConnectivity)
    schematic.RecalculateConnections(null, SCH_CLEANUP_FLAGS.GLOBAL_CLEANUP);

  schematic.ResolveERCExclusionsPostUpdate();

  schematic.SetSheetNumberAndCount();
  schematic.RecomputeIntersheetRefs();

  for (const sheet of sheetList) {
    sheet.UpdateAllScreenReferences();
    sheet.LastScreen()!.TestDanglingEnds(null, null);
  }

  if (aCalculateConnectivity) schematic.ConnectionGraph().Recalculate(sheetList, true);

  return schematic;
}
