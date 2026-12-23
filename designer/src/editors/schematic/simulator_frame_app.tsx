// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The program's side of the simulator: what `eeschema/sim/simulator_frame_ui_base.tsx`'s
 * `SIMULATOR_FRAME_APP` asks for, wired to what `designer` has.
 */
import { type JSX, useEffect } from 'react';
import { FRAME_T } from '@ziroeda/common/frame_type.js';
import type { KIWAY } from '@ziroeda/common/kiway.js';
import type { SCH_EDIT_FRAME } from '@ziroeda/eeschema/sch_edit_frame.js';
import type { SIMULATOR_FRAME } from '@ziroeda/eeschema/sim/simulator_frame.js';
import {
  type SIMULATOR_FRAME_APP,
  SimulatorFrame,
} from '@ziroeda/eeschema/sim/simulator_frame_ui_base.js';
import { PreferencesDialog } from '../../dialogs/PreferencesDialog.js';
import { settings } from '../../prefs/settings.js';
import { useCommonSettings, useSettingsVersion } from '../../prefs/useSettings.js';
import { HomeLink } from '../../ui/HomeLink.js';

const APP: SIMULATOR_FRAME_APP = {
  HomeLink: ({ onClick }) => <HomeLink onClick={onClick} />,
  PreferencesDialog: (props) => <PreferencesDialog {...props} frameOwner="schematic" />,
  useSettingsVersion,
  useLanguage: () => [
    useCommonSettings().system.language,
    (aLabel) =>
      settings.updateCommon((c) => {
        c.system.language = aLabel;
      }),
  ],
};

/** `SIMULATOR_FRAME`, handed this program's app and the schematic it is raised from. */
export function Simulator({
  kiway,
  projectName,
  onFrame,
  onClose,
  onExitToHome,
}: {
  kiway: KIWAY;
  projectName: string;
  onFrame: (aFrame: SIMULATOR_FRAME | null) => void;
  onClose: () => void;
  onExitToHome: () => void;
}): JSX.Element | null {
  const schematicFrame = kiway.GetPlayerFrame(FRAME_T.FRAME_SCH) as SCH_EDIT_FRAME | null;

  // `Kiway().Player( FRAME_SCH, false )`: without a schematic there is nothing to simulate
  useEffect(() => {
    if (!schematicFrame) onClose();
  }, [schematicFrame, onClose]);

  return schematicFrame ? (
    <SimulatorFrame
      app={APP}
      kiway={kiway}
      schematicFrame={schematicFrame}
      projectDir={projectName ? `/${projectName}` : null}
      onFrame={onFrame}
      onClose={onClose}
      onExitToHome={onExitToHome}
    />
  ) : null;
}
