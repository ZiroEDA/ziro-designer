// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `PCBNEW_APP` (`@ziroeda/pcbnew/browser/pcbnew_app.ts`): what the program gives
 * `PcbEditor.tsx`, the way `cvpcb/cvpcb_mainframe_ui.tsx`'s `CVPCB_APP` and
 * `pagelayout_editor/pl_editor_frame_ui.tsx`'s `PL_EDITOR_APP` reach theirs.
 * `pcbnew` never imports `designer`; this is the one file that wires its
 * interface back to what designer actually has.
 */
import { registerAiBridge } from '@ziroeda/ai';
import { pcbBridge } from '@ziroeda/ai/pcb_bridge.js';
import { registerLearnPcb } from '../../learn/learn_board.js';
import type { PcbScriptApi } from '@ziroeda/pcbnew/browser/pcb_script_api.js';
import { type ComponentProps, useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { PCBNEW_APP } from '@ziroeda/pcbnew/browser/pcbnew_app.js';
import { PcbEditor } from '@ziroeda/pcbnew/pcb_edit_frame_ui.js';
import { PreferencesDialog } from '../../dialogs/PreferencesDialog.js';
import { HomeLink } from '../../ui/HomeLink.js';
import { SaveAsDialog } from '../../fs/SaveAsDialog.js';
import { FAB_QUOTE_URL } from '../../order/fab_quotes.js';
import { OrderPcbButton } from '../../order/order_pcb_button.js';
import { FootprintChooserFrame } from './dialogs/footprint_chooser_frame.js';
import { Viewer3DFrame, type Viewer3DFrameProps } from './Viewer3DFrame.js';
import { FootprintModelPreview3D } from './widgets/footprint_model_preview_3d.js';
import { commonSettingsOf, storeCommonDoNotShowAgain, windowSettingsOf } from '../../pgm_app.js';
import { useToolbarEntries } from '../../ui/useToolbarEntries.js';
import { EMPTY_PCB } from '../../home/new_project.js';
import { settings } from '../../prefs/settings.js';
import {
  useCommonSettings,
  usePcbnewSettings,
  useUserColors,
  useUserThemes,
} from '../../prefs/useSettings.js';
import {
  footprintChooserIndex,
  hostedFootprintLibs,
  loadLibraryFootprint,
  setProjectFootprintLibraries,
} from './footprint_lib_adapter_app.js';
import { preloadBoardLibraries } from './preload.js';
import { formatSchematicNetlist } from '@ziroeda/eeschema/cross-probing.js';
import { setHeadlessNetlistProvider } from '@ziroeda/pcbnew/browser/headless_netlist.js';

// PCB_EDIT_FRAME::FetchNetlistFromSchematic's headless answer, what an off-screen SCH_EDIT_FRAME
// would send back: pcbnew may not import eeschema, so the app wires it in. Here, with the board
// editor it serves, rather than at startup - it carries SCH_EDIT_FRAME and its tools.
setHeadlessNetlistProvider(formatSchematicNetlist);
import { cleanup3dCache } from './model_cache.js';
import { installPgm, reloadUserColorSettings } from './pcb_canvas.js';
import { addNetclassAssignment } from '@ziroeda/eeschema/tools/assign_netclass.js';

/**
 * Builds the `PCBNEW_APP` `PcbEditor` is handed. One object per mount, like
 * `DrawingSheetEditor.tsx`'s `PL_EDITOR_APP` and `cvpcb_app.tsx`'s
 * `useCvpcbApp()` — everything on it is stable across renders except the
 * settings snapshots React itself must track.
 */
export function usePcbnewApp(): PCBNEW_APP {
  const pcbCfg = usePcbnewSettings();
  const commonCfg = useCommonSettings();
  const userColors = useUserColors();
  const userThemes = useUserThemes();

  return useMemo<PCBNEW_APP>(
    () => ({
      PreferencesDialog: (props) => <PreferencesDialog {...props} />,
      HomeLink: (props) => <HomeLink {...props} />,
      SaveAsDialog: (props) => <SaveAsDialog {...props} />,
      FootprintChooserFrame: (props) => <FootprintChooserFrame {...props} />,
      ModelPreview3D: (props) => <FootprintModelPreview3D {...props} />,
      // `PCBNEW_APP.Viewer3DFrame` takes an untyped prop bag (pcbnew/ does
      // not import 3d-viewer's types), so PcbEditor.tsx's own call site is
      // what actually shapes the props; this cast just re-attaches that
      // real shape for the designer-side component.
      //
      // [ours] Drawn on the page itself, out of the board editor's box: the window dock tiles it
      // and slides it as a window of its own, and the box it would sit in moves with a transform
      // - the containing block of any fixed frame inside it. React events still bubble to the
      // board editor through the portal. `ze-app-detached`: a `.ze-app` root with no box, for
      // the shell's element rules.
      Viewer3DFrame: (props) =>
        createPortal(
          <div className="ze-app ze-app-detached">
            <Viewer3DFrame {...(props as unknown as Viewer3DFrameProps)} />
          </div>,
          document.body,
        ),

      pcbnewSettings: pcbCfg,
      commonSettings: commonCfg,
      updatePcbnewSettings: (mutate) => settings.updatePcbnew(mutate),
      updateCommonSettings: (mutate) => settings.updateCommon(mutate),
      commonInputImmediateActionsLive: () => settings.common.input.immediate_actions,
      commonSettingsOf,
      storeCommonDoNotShowAgain,
      windowSettingsOf,
      installPgm: () => void installPgm(),
      reloadUserColorSettings,
      userColors,
      userThemes,

      useToolbarEntries,
      // Without a quote service there is nothing to order from: a self-hosted build has no button.
      ...(FAB_QUOTE_URL ? { TopToolbarExtra: OrderPcbButton } : {}),

      loadFootprintIndex: footprintChooserIndex,
      loadFootprint: loadLibraryFootprint,
      setProjectFootprintLibraries,
      footprintLibAdapter: hostedFootprintLibs,
      preloadBoardLibraries,
      cleanup3dCache,

      EMPTY_PCB,
      addNetclassAssignment,
    }),
    [pcbCfg, commonCfg, userColors, userThemes],
  );
}

/**
 * The PCB editor with its `PCBNEW_APP`. The hooks `usePcbnewApp` calls only
 * run while this is mounted, as `PcbEditor`'s own settings subscriptions did
 * before the move.
 */
/** The AI pane drives the board editor while its frame exists. */
const registerAiScriptApi = (api: PcbScriptApi) => {
  const offAi = registerAiBridge(pcbBridge(api));
  // The Learn guide reads the same frame: what is on the board and which tool is on.
  const offLearn = registerLearnPcb(api);
  return () => {
    offAi();
    offLearn();
  };
};

export function PcbEditorMount(props: Omit<ComponentProps<typeof PcbEditor>, 'app'>): JSX.Element {
  const app = usePcbnewApp();
  return <PcbEditor app={app} registerScriptApi={registerAiScriptApi} {...props} />;
}
