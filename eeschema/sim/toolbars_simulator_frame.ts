// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/toolbars_simulator_frame.cpp`: `SIMULATOR_TOOLBAR_SETTINGS::DefaultToolbarConfig`
 * and `SIMULATOR_FRAME::doReCreateMenuBar`, as the actions they are made of. What is live and what
 * is checked is the frame's setupUIConditions.
 */
import { ACTIONS } from '@ziroeda/common/tool/actions.js';
import type { TOOL_ACTION } from '@ziroeda/common/tool/tool_action.js';
import { _HKI } from '@ziroeda/include/i18n_utility.js';
import { SCH_ACTIONS } from '../tools/sch_actions.js';

/** An action, or a separator. */
export type SIMULATOR_BAR_ENTRY = TOOL_ACTION | 'sep';

const ZOOMS: readonly TOOL_ACTION[] = [
  ACTIONS.zoomInCenter,
  ACTIONS.zoomOutCenter,
  ACTIONS.zoomInHorizontally,
  ACTIONS.zoomOutHorizontally,
  ACTIONS.zoomInVertically,
  ACTIONS.zoomOutVertically,
  ACTIONS.zoomFitScreen,
];

/** `TOOLBAR_LOC::TOP_MAIN`. */
export const SIMULATOR_TOOLBAR: readonly SIMULATOR_BAR_ENTRY[] = [
  SCH_ACTIONS.openWorkbook,
  SCH_ACTIONS.saveWorkbook,
  'sep',
  SCH_ACTIONS.newAnalysisTab,
  SCH_ACTIONS.simAnalysisProperties,
  'sep',
  SCH_ACTIONS.runSimulation,
  SCH_ACTIONS.stopSimulation,
  'sep',
  ...ZOOMS,
  'sep',
  SCH_ACTIONS.simProbe,
  SCH_ACTIONS.simTune,
  'sep',
  SCH_ACTIONS.editUserDefinedSignals,
  SCH_ACTIONS.showNetlist,
];

/** The menus before Help. File ends with `AddClose( _( "Simulator" ) )`, which the window adds. */
export const SIMULATOR_MENUS: readonly {
  label: string;
  entries: readonly SIMULATOR_BAR_ENTRY[];
}[] = [
  {
    label: _HKI('File'),
    entries: [
      SCH_ACTIONS.newAnalysisTab,
      'sep',
      SCH_ACTIONS.openWorkbook,
      SCH_ACTIONS.saveWorkbook,
      SCH_ACTIONS.saveWorkbookAs,
      'sep',
      SCH_ACTIONS.exportPlotAsPNG,
      SCH_ACTIONS.exportPlotAsCSV,
      'sep',
      SCH_ACTIONS.exportPlotToClipboard,
      SCH_ACTIONS.exportPlotToSchematic,
      'sep',
    ],
  },
  {
    label: _HKI('View'),
    entries: [
      SCH_ACTIONS.toggleSimSidePanel,
      SCH_ACTIONS.toggleSimConsole,
      'sep',
      ACTIONS.zoomUndo,
      ACTIONS.zoomRedo,
      'sep',
      ...ZOOMS,
      'sep',
      ACTIONS.toggleGrid,
      SCH_ACTIONS.toggleLegend,
      SCH_ACTIONS.toggleDottedSecondary,
      SCH_ACTIONS.toggleDarkModePlots,
    ],
  },
  {
    label: _HKI('Simulation'),
    entries: [
      SCH_ACTIONS.newAnalysisTab,
      SCH_ACTIONS.simAnalysisProperties,
      SCH_ACTIONS.runSimulation,
      'sep',
      SCH_ACTIONS.simProbe,
      SCH_ACTIONS.simTune,
      'sep',
      SCH_ACTIONS.editUserDefinedSignals,
      SCH_ACTIONS.showNetlist,
    ],
  },
  { label: _HKI('Preferences'), entries: [ACTIONS.openPreferences] },
];

/** The rows added with `ACTION_MENU::CHECK`. */
export const SIMULATOR_CHECK_ACTIONS: ReadonlySet<TOOL_ACTION> = new Set([
  SCH_ACTIONS.toggleSimSidePanel,
  SCH_ACTIONS.toggleSimConsole,
  ACTIONS.toggleGrid,
  SCH_ACTIONS.toggleLegend,
  SCH_ACTIONS.toggleDottedSecondary,
  SCH_ACTIONS.toggleDarkModePlots,
]);
