// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `EESCHEMA_APP` (`@ziroeda/eeschema/browser/eeschema_app.ts`): what the Schematic
 * Editor's window reaches through the app object, wired to what designer
 * actually has — the same job `pcb/pcbnew_app.tsx` does for `PCBNEW_APP` and
 * `cvpcb_app.tsx` for `CVPCB_APP`. `eeschema` never imports `designer`; this
 * is the one file that answers its interface.
 */
import { registerAiBridge } from '@ziroeda/ai';
import { schBridge } from '@ziroeda/ai/sch_bridge.js';
import { registerLearnSch } from '../../learn/learn_host.js';
import type { SchScriptApi } from '@ziroeda/eeschema';
import { useMemo } from 'react';
import type { EESCHEMA_APP } from '@ziroeda/eeschema/browser/eeschema_app.js';
import { PreferencesDialog } from '../../dialogs/PreferencesDialog.js';
import { OpenFileDialog } from '../../fs/OpenFileDialog.js';
import { SaveAsDialog } from '../../fs/SaveAsDialog.js';
import { HomeLink } from '../../ui/HomeLink.js';
import { useToolbarEntries } from '../../ui/useToolbarEntries.js';
import { DialogSymLibTable } from '../../widgets/dialog_sym_lib_table.js';
import { loadFootprintIndex } from '../../widgets/footprint_list.js';
import { hostedFootprintLibs, loadLibraryFootprint } from '../pcb/footprint_lib_adapter_app.js';
import { FootprintChooserFrame } from '../pcb/dialogs/footprint_chooser_frame.js';
import { libraryUri, loadIndex, loadSymbol, symbolsBase } from './symbols/index.js';
import { preloadSchematicLibraries } from './preload.js';
import { remapEvent } from './hotkey_bindings.js';
import { applyHotkeyOverrides } from './hotkey_list.js';
import { useProjectSync } from '../../sync/ProjectSyncProvider.js';
import { useAuth } from '../../auth/AuthProvider.js';
import { PresencePanel } from '../../ui/PresencePanel.js';
import { DialogAssignFootprints } from '@ziroeda/cvpcb/cvpcb_mainframe_ui.js';
import { useCvpcbApp } from './cvpcb_app.js';
import { DialogSymbolChooser } from './dialogs/dialog_symbol_chooser.js';
import { DialogRescueEach } from './dialogs/dialog_rescue_each.js';
import { SymbolChooserFrame } from '@ziroeda/eeschema/symbol_chooser_frame.js';
import { SYMBOL_CHOOSER_APP } from './symbol_chooser_app.js';
import {
  CROSS_PROBE_FLASH_INTERVAL_MS,
  CROSS_PROBE_FLASH_LAST_PHASE,
  crossProbeFlashSelection,
  crossProbeViewChange,
} from '@ziroeda/pcbnew/cross-probing.js';
import type { ComponentProps, JSX } from 'react';
import { SchematicEditor } from '@ziroeda/eeschema/sch_edit_frame_ui.js';
import { ZiroPartBomModal } from '../../ziropart/ZiroPartBomModal.js';
import { registerZiroPartSchApi } from '../../ziropart/store.js';

/** CvPcb's window with the program's own `CVPCB_APP` — a component so the
 *  `useCvpcbApp()` hook runs inside it. */
function AssignFootprintsWithApp(
  props: Omit<ComponentProps<typeof DialogAssignFootprints>, 'app'>,
): JSX.Element {
  const cvpcbApp = useCvpcbApp();
  return <DialogAssignFootprints app={cvpcbApp} {...props} />;
}
import { settings } from '../../prefs/settings.js';
import {
  overrideItemColorsFor,
  useCommonSettings,
  useEeschemaSettings,
  useHotkeyOverrides,
  useSchematicTheme,
} from '../../prefs/useSettings.js';

/** One object per mount; every member is stable across renders. */
export function useEeschemaApp(): EESCHEMA_APP {
  return useMemo<EESCHEMA_APP>(
    () => ({
      settings,
      useEeschemaSettings,
      useCommonSettings,
      useHotkeyOverrides,
      useSchematicTheme,
      overrideItemColorsFor,
      DialogSymbolChooser: (props) => <DialogSymbolChooser {...props} />,
      DialogRescueEach: (props) => <DialogRescueEach {...props} />,
      SymbolChooserFrame: (props) => (
        <SymbolChooserFrame
          app={SYMBOL_CHOOSER_APP}
          preselect={props.preselect}
          historyList={props.historyList}
          onOk={props.onOk}
          onCancel={props.onCancel}
        />
      ),
      PreferencesDialog: (props) => <PreferencesDialog {...props} />,
      HomeLink: (props) => <HomeLink {...props} />,
      OpenFileDialog: (props) => <OpenFileDialog {...props} />,
      SaveAsDialog: (props) => <SaveAsDialog {...props} />,
      DialogSymLibTable: (props) => <DialogSymLibTable {...props} />,
      FootprintChooserFrame: (props) => (
        <FootprintChooserFrame {...props} loadFootprintIndex={loadFootprintIndex} />
      ),

      useToolbarEntries,

      loadFootprintIndex,
      // The footprint's pad numbers, which ERC's footprint pin tests compare.
      loadFootprint: (libId) =>
        loadLibraryFootprint(libId).then((fp) =>
          fp ? { pads: fp.Pads().map((p) => ({ number: p.GetNumber() })) } : null,
        ),

      loadFootprintLibraries: (files) =>
        hostedFootprintLibs().then((store) => store.SetProjectLibraries(files)),

      loadIndex,
      loadSymbol,
      symbolsBase,
      libraryUri,
      preloadSchematicLibraries,
      // ZIRO Components, where this build is told where it is served from.
      defaultRemoteProviderUrl: () => import.meta.env.VITE_ZIRO_COMPONENTS_URL || null,

      // The schematic's own registry (remapEvent's default `app`).
      remapEvent: (e, overrides) => remapEvent(e, overrides),
      applyHotkeyOverrides,

      useProjectSync,
      useAuth,
      PresencePanel: (props) => <PresencePanel {...props} />,

      AssignFootprints: (props) => <AssignFootprintsWithApp {...props} />,
      ZiroPartBomModal: (props) => <ZiroPartBomModal {...props} />,
    }),
    [],
  );
}

/** The AI pane, Learn guide, and ZIROPART dock drive whichever schematic frame is shown. */
const registerAiScriptApi = (api: SchScriptApi) => {
  const offAi = registerAiBridge(schBridge(api));
  // The Learn guide reads the same frame: what is on the sheet and which tool is on.
  const offLearn = registerLearnSch(api);
  const offZiroPart = registerZiroPartSchApi(api);
  return () => {
    offAi();
    offLearn();
    offZiroPart();
  };
};

/**
 * The Schematic Editor's window with the program's own `EESCHEMA_APP` —
 * what `App.tsx` mounts, the way it mounts `PcbEditorMount`. Lazily loaded
 * with the frame, so neither lands in the entry chunk.
 */
export function SchematicEditorMount(
  props: Omit<ComponentProps<typeof SchematicEditor>, 'app'>,
): JSX.Element {
  const app = useEeschemaApp();
  return <SchematicEditor app={app} registerScriptApi={registerAiScriptApi} {...props} />;
}
