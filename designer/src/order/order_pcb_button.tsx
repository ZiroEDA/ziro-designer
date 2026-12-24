// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/** [ours] The Order PCB button at the end of the board editor's top toolbar, and its window. */
import { type JSX, useState } from 'react';
import { RPT_SEVERITY_EXCLUSION } from '@ziroeda/common/reporter.js';
import type { PcbnewToolbarExtraProps } from '@ziroeda/pcbnew/browser/pcbnew_app.js';
import { PCB_ACTIONS } from '@ziroeda/pcbnew/tools/pcb_actions.js';
import { Button } from '@ziroeda/wx/controls.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxLaunchDefaultBrowser } from '@ziroeda/wx/utils.js';
import { startDownload } from '../output_downloads.js';
import { DialogOrderPcb } from './dialog_order_pcb.js';
import { type BOARD_FACTS, boardFacts, fabZip } from './fab_files.js';
import './order_pcb.css';

export function OrderPcbButton({ frame, fileName }: PcbnewToolbarExtraProps): JSX.Element {
  const [shown, setShown] = useState<{ facts: BOARD_FACTS | null; violations: number } | null>(
    null,
  );

  const open = (): void => {
    const board = frame()?.GetBoard();

    if (!board) return;

    setShown({
      facts: boardFacts(board),
      violations: board.Markers().filter((m) => m.GetSeverity() !== RPT_SEVERITY_EXCLUSION).length,
    });
  };

  const download = async (): Promise<string | null> => {
    const f = frame();
    const board = f?.GetBoard();

    if (!f || !board) return null;

    // ZONE_FILLER_TOOL::CheckAllZones, as DIALOG_PLOT asks before it plots.
    const filler = f.GetToolManager()?.FindTool('pcbnew.ZoneFiller') as {
      CheckAllZones(aCaller: unknown): Promise<void>;
    } | null;
    await filler?.CheckAllZones(f);

    const zip = fabZip(board, fileName);
    startDownload({ ...zip, mime: 'application/zip' });
    return zip.name;
  };

  return (
    <>
      <span className="ze-sep" />
      <Button
        label={_('Order PCB')}
        title={_('See live prices and order this board')}
        className="ze-order-btn"
        onClick={open}
      />
      {/* Drawn here, ahead of the editor's own dialogs, not on the page: the zone check asks its
          question in one of those, and it has to come up over this window. */}
      {shown && (
        <DialogOrderPcb
          facts={shown.facts}
          violations={shown.violations}
          onRunDrc={() => {
            setShown(null);
            frame()?.GetToolManager()?.RunAction(PCB_ACTIONS.runDRC);
          }}
          onDownload={download}
          onOpenPage={wxLaunchDefaultBrowser}
          onClose={() => setShown(null)}
        />
      )}
    </>
  );
}
